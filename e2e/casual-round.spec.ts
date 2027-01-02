import { test, expect, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { seedCasual, teardownCasual } from "./casual-fixture.mjs";
import { keepCardOf } from "./keep-on-play";
import { expectAtLeastPx } from "./at-least-px";
import { namesOnCard, padOn, parOnTile, scoreLit, tileOf, tiles } from "./score-pad";
import { innerTextsOf } from "./firefox-two-worlds";
import { live } from "./live";

/**
 * A CASUAL ROUND, PLAYED THE WAY IT IS PLAYED: at the course, on a phone.
 *
 * Every casual-round fault of 2026-10-03/04 was found by walking this by hand:
 * the course search that found nothing, players asked before the format that
 * decides them, a review queue on a friendly, a foursomes side shortened as if
 * it were a person, the match result shown as a points table. Each walk found
 * the next one, and each was a separate fix. This walks it on every push.
 *
 * One test per format, each from the empty setup screen to the result:
 *
 *   set up    format, gross or net, the players, the course found by search
 *   score     every hole on the hole-by-hole card, as the scorer taps it
 *   keep      the card read back after a reload holds all eighteen holes
 *   result    the round's one screen says who won, by what, in golf's words
 *
 * ITS FIRST RUN FOUND TWO FAULTS THE HAND WALKS HAD NOT:
 *
 *   - a match card said "Saved" while most of its taps were still queued, so
 *     leaving the screen on that word kept 12 holes of 18;
 *   - a Modified Stableford round's dashboard said "Nothing to rank here yet"
 *     over two finished cards.
 *
 * THE SCORES ARE CHOSEN SO A WRONG RESULT LOOKS DIFFERENT. Everybody makes par
 * except the first side, which drops a shot on the 3rd and the 6th. So the
 * second side wins every format — a board that read the sides the wrong way
 * round, or never counted a hole, cannot print the right answer.
 *
 * In net the handicaps are EQUAL, so in match play nobody gets a shot off
 * anybody and the net result must equal the gross one. Modified Stableford is
 * the exception that proves the strokes land: the tee is rated 72.0 / 113 over
 * par 72, so a 10 index is 10 shots, on stroke index 1 to 10, and the points
 * below are worked from that card by hand.
 */

const FIRST_SIDE_DROPS_ON = new Set([3, 6]);

/** The run's user owns no club, so the course comes from the search. */
test.beforeAll(async () => {
  const { session } = await seedCasual();
  process.env.CASUAL_SESSION = session;
});
test.afterAll(async () => {
  await teardownCasual();
});

test.beforeEach(async ({ context, baseURL }, testInfo) => {
  // A phone's walk. A desktop opens score entry on the full eighteen-hole
  // grid, by design, and a round at the course is not scored from one.
  test.skip(testInfo.project.name === "desktop", "scored on a phone, hole by hole");
  await context.addCookies([{ name: "ng_session", value: process.env.CASUAL_SESSION!, url: baseURL! }]);
});

const ANN = "Ann Zed";
const BEA = "Bea Zed";
const CAT = "Cat Zed";
const DOT = "Dot Zed";

/** Found by typing, the way it is at the course — not picked from a club library this person does not have. */
async function findTheCourse(page: Page) {
  const course = page.getByRole("combobox", { name: "Where are you playing?" });
  await course.click();
  await course.fill("Fairway Meadows");
  const option = page.locator('#course-picker-list [role="option"]', { hasText: "Fairway Meadows" }).first();
  await expect(option, "the course search found nothing").toBeVisible({ timeout: 20_000 });
  await option.click();
  await expect(course).toHaveValue(/Fairway Meadows/);
}

/** The setup screen, top to bottom, in the order it asks. */
async function setUp(
  page: Page,
  format: string,
  net: boolean,
  names: string[],
  money?: { game: string; stake: string },
  /** Each player's handicap on a net round, in the order typed; 10 for all if not given. */
  handicaps?: Array<number | string>,
  /** "Who keeps the card?": each player their own, pressed on the setup's one line (2026-11-05). */
  eachKeepsOwn = false,
  /** "How many holes?": played over nine, the front or the back, pressed on the setup's own two lines. */
  nineHoles?: "front" | "back",
) {
  const errors: string[] = [];
  // With the page it came from: "a screen threw" is no use without which one.
  watchPageErrors(page, errors);

  await page.goto("/match/new");
  await page.getByRole("button", { name: new RegExp(`^${format}\\b`) }).click();
  await page.getByRole("button", { name: net ? /off handicaps \(net\)/ : /play level \(gross\)/ }).click();
  // One line, one phone for the group by default.
  await expect(page.getByRole("button", { name: "One phone for the group" })).toHaveAttribute("aria-pressed", "true");
  if (eachKeepsOwn) await page.getByRole("button", { name: "Each player their own" }).click();
  if (nineHoles) {
    await page.getByRole("button", { name: "9 holes", exact: true }).click();
    await expect(page.getByRole("button", { name: "9 holes", exact: true }), "9 holes was pressed and is not chosen").toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: nineHoles === "front" ? "Front nine" : "Back nine", exact: true }).click();
    await expect(page.getByRole("button", { name: nineHoles === "front" ? "Front nine" : "Back nine", exact: true })).toHaveAttribute("aria-pressed", "true");
  }

  if (money) {
    await page.getByRole("button", { name: money.game, exact: true }).click();
    await page.getByLabel("Stake per player").fill(money.stake);
  }

  for (const [i, name] of names.entries()) {
    const box = page.getByRole("combobox", { name: `Player ${i + 1} name` });
    if (!(await box.count())) await page.getByRole("button", { name: /Add a player/ }).click();
    await box.fill(name);
    if (net) await page.getByRole("textbox", { name: `Handicap for ${name}` }).fill(String(handicaps?.[i] ?? 10));
  }

  await findTheCourse(page);

  const start = page.getByRole("button", { name: /Start the (round|match)/ });
  await expect(start, "Start is refused with every question answered").toBeEnabled();
  await start.click();
  await page.waitForURL((u) => !u.pathname.startsWith("/match/new"), { timeout: 30_000 });
  expect(errors, "the setup screen threw").toEqual([]);
}

/**
 * Every hole, every card on it, one tap each.
 * The first side's cards come first on the hole, in the order they were typed.
 *
 * Then the card is READ BACK from a reload, which is the only proof it was
 * kept. The screen's own "Saved" is what the scorer goes by, so that is what
 * this waits for — no extra grace period a person would not give it.
 */
async function scoreEveryHole(page: Page, firstSideCards: number) {
  await scoreHoles(page, (hole, card) => (FIRST_SIDE_DROPS_ON.has(hole) && card < firstSideCards ? 1 : 0));
}

/**
 * One hole, every card on it, at par plus `toPar(name, card)`: one tap each, and
 * the light goes to the next player, and then the group to the next hole, by itself.
 */
async function scoreHole(page: Page, hole: number, names: string[], toPar: (name: string, card: number) => number) {
  for (const [i, name] of names.entries()) {
    await scoreLit(page, name, hole, (await parOnTile(page, name, hole)) + toPar(name, i));
  }
}

/**
 * Every hole, every card on it, at par plus `toPar(hole, card)`. Cards come on
 * the hole in the order the players were typed, and nobody presses Next.
 */
async function scoreHoles(page: Page, toPar: (hole: number, card: number) => number) {
  await page.goto("/entry");
  await expect(tiles(page).first(), "the hole-by-hole card did not open").toBeVisible({ timeout: 30_000 });
  const names = await namesOnCard(page);

  // ONE SCREEN (2026-10-06): on the first tee every player on the card, and
  // every score key, is on the phone without scrolling — measured at 393x727,
  // where the fourth row first ended at 808. A phone shorter than that (the
  // 568px small-phone project) cannot hold them, and is not asked to.
  const tall = page.viewportSize()!.height >= 727;
  if (tall) {
    const last = await padOn(page, 1).boundingBox();
    expect(last!.y + last!.height, "the last score key on hole 1 is below the first screen").toBeLessThanOrEqual(727);
  }

  for (let hole = 1; hole <= 18; hole += 1) await scoreHole(page, hole, names, (_, card) => toPar(hole, card));

  // Every casual card keeps itself since 2026-10-06 — there is no Save button
  // to press, and the test must not find one: a card that needs one is a
  // round lost the day somebody walks off the 18th without pressing it.
  await expect(page.getByRole("button", { name: /^Save (scorecard|scores)/ })).toHaveCount(0);
  await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(/\bSaved\b/).first()).toBeVisible({ timeout: 30_000 });

  await page.goto(`/entry?bust=${Date.now()}`);
  await expect(tiles(page).first()).toBeVisible({ timeout: 30_000 });
  // A tile carries no progress since 12 Dec 2026: the strip's chips say which holes are complete for everybody on the card.
  await expect(page.getByRole("button", { name: /^Hole \d+, complete/ }), "the card lost holes once the screen said Saved").toHaveCount(18);
}

/**
 * THE ROUND'S ONE SCREEN (2026-10-06), read fresh, past any cache — reached
 * the way a host reaches it from anywhere else in the app, through the
 * dashboard, which sends a casual round there.
 *
 * It must be ONE screen: the card, where the round stands and the money on
 * it, with no console tab bar or sidebar offering other doors to the same
 * facts.
 */
async function roundScreen(page: Page) {
  await page.goto(`/dashboard?bust=${Date.now()}`);
  await page.waitForURL(/\/entry/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 1, name: "The round" }), "the round screen has not drawn its heading").toBeVisible();
  const text = await page.locator("main").innerText();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide, "the round screen scrolls sideways").toBeLessThanOrEqual(0);
  // Nor does a table on it hide its last column in a sideways scroll: that
  // column — To par, Points — is the one a row is read for. Clipped at 320px
  // by 9px until 2026-10-07.
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll("main table tr > :last-child")].flatMap((c) => {
      const r = c.getBoundingClientRect();
      const wrap = (c.closest("table")!.parentElement as HTMLElement).getBoundingClientRect();
      const edge = Math.min(wrap.right, window.innerWidth);
      return r.width > 0 && r.right > edge + 0.5 ? [`${c.textContent?.trim()} ends ${Math.round(r.right)} > ${Math.round(edge)}`] : [];
    }),
  );
  expect(cut, "a table's last column is cut off").toEqual([]);
  // A friendly has no reviewer — #773.
  expect(text).not.toMatch(/awaiting review|confirm (the )?card|dispute/i);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The round");
  // A stroke card's players, or a gross match's "who won the hole".
  await expect(
    page.getByRole("button", { name: /^.+, hole \d+(, par \d+)?: |^Hole \d+ (to |halved$)/ }).first(),
    "the card is not on the round screen",
  ).toBeVisible();
  await expect(page.locator(".m-tabbar"), "a console tab bar beside the one screen").toHaveCount(0);
  await expect(page.locator(".app-sidebar"), "a console sidebar beside the one screen").toHaveCount(0);
  return text;
}

/**
 * A MATCH WON EARLY, WITH SKINS STILL TO PLAY FOR (QA 95.4, 2 Jan 2027).
 *
 * The sentence both screens print over a round that is final while a game of it is not. Typed here, not imported: the
 * test says what a person reads.
 */
const MONEY_NOT_FINAL = "A game with money in it is not final yet. What everybody owes can change until then.";

/** Ann takes the odd holes of the first ten and then the 11th to the 15th; Bea the even ones, and the last three. */
const annWinsHole = (hole: number) => (hole <= 10 ? hole % 2 === 1 : hole <= 15);

/**
 * Holes `from` to `to` of that match, through the card's own pad: the winner of the hole a birdie, the other a par.
 * The card is opened fresh, so it must open where the round has got to, and the save is waited out on the card's word.
 */
async function playTheMatch(page: Page, from: number, to: number) {
  await page.goto(`/entry?bust=${Date.now()}`);
  await expect(tiles(page).first(), "the match card did not open").toBeVisible({ timeout: 30_000 });
  await live(tiles(page).first(), "the match card");
  const names = await namesOnCard(page);
  expect(names.length, "the match card does not hold its two players, Ann first").toBe(2);
  for (let hole = from; hole <= to; hole += 1) {
    await scoreHole(page, hole, names, (_, card) => ((card === 0) === annWinsHole(hole) ? -1 : 0));
  }
  await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(/\bSaved\b/).first(), "the card never said the holes were saved").toBeVisible({ timeout: 30_000 });
}

/** $10 on the match itself, added on the round's money page the way two friends agree it on the first tee. */
async function putTenOnTheMatch(page: Page) {
  await page.goto(`/group-games?bust=${Date.now()}`);
  const add = page.locator("summary", { hasText: "Add a game" });
  await expect(add, "the money page has no Add a game").toBeVisible({ timeout: 30_000 });
  const stake = page.getByRole("textbox", { name: "Stake for The match", exact: true });
  // Skins are on already, so the games not being played are under a fold that is shut: nothing in it has a role until it opens.
  await live(add, "Add a game");
  await add.click();
  await expect(stake, "Add a game does not offer The match on a match").toBeVisible();
  await stake.fill("10");
  await stake.press("Tab");
  // The screen's own answer: the match is a game being played now, so its row has left the fold for the round's side games.
  await expect(page.getByText("Side games — this round", { exact: true }), "the $10 on the match was not taken").toBeVisible({ timeout: 30_000 });
  await expect(stake, "the match is on, and not at the $10 typed").toHaveValue(/^10(\.00)?$/);
}

/** What one of the two screens prints of the money: who pays whom, and (the money page only) where each name stands. */
interface MoneyPrinted {
  /** The sentence is there, and so nothing on the screen may read "square". */
  notFinal: boolean;
  pays: string[];
  stands: string[];
}

/** The round's own screen, the region "The money". It prints the payments and never the positions. */
async function moneyOnTheRound(page: Page, want: MoneyPrinted) {
  await roundScreen(page);
  await expect(page.locator("[data-match-line]"), "the match is not won 5 and 3").toHaveText(`${ANN} won 5&3`);
  const money = page.getByRole("region", { name: "The money", exact: true });
  const sentence = money.getByText(MONEY_NOT_FINAL, { exact: true });
  const pays = money.getByRole("listitem");
  if (want.notFinal) {
    await expect(sentence, "the round's screen does not say that a game of it can still change what is owed").toBeVisible();
  } else {
    await expect(pays, "the round's screen does not print the final payment").toHaveText(want.pays);
    await expect(sentence, "every hole is in, and the round's screen still says a game is not final").toHaveCount(0);
  }
  await expect(money.getByText(/square/i), "the round's screen says square").toHaveCount(0);
  if (want.pays.length > 0) await expect(pays, "the round's screen does not print what is owed").toHaveText(want.pays);
  else await expect(pays, "the round's screen prints a payment nobody owes yet").toHaveCount(0);
}

/** The round's money page, the region "Where the money ends up": each name's position, the payments, and the sentence. */
async function moneyOnTheMoneyPage(page: Page, want: MoneyPrinted) {
  await page.goto(`/group-games?bust=${Date.now()}`);
  const ends = page.getByRole("region", { name: "Where the money ends up", exact: true });
  const sentence = ends.getByText(MONEY_NOT_FINAL, { exact: true });
  const pays = ends.locator("li:not([data-position])");
  if (want.notFinal) {
    await expect(sentence, "the money page does not say that a game of the round can still change what is owed").toBeVisible({ timeout: 30_000 });
  } else {
    await expect(pays, "the money page does not print the final payment").toHaveText(want.pays, { timeout: 30_000 });
    await expect(sentence, "every hole is in, and the money page still says a game is not final").toHaveCount(0);
  }
  const stands = (await innerTextsOf(ends.locator("[data-position]"))).map((p) => p.replace(/\s+/g, " ").trim()).sort();
  expect(stands.filter((p) => /square/i.test(p)), "a name reads square on the money page").toEqual([]);
  await expect(ends.getByText(/square/i), "the money page says square").toHaveCount(0);
  expect(stands, "where each name stands on the money page").toEqual([...want.stands].sort());
  if (want.pays.length > 0) await expect(pays, "the money page does not print what is owed").toHaveText(want.pays);
  else await expect(pays, "the money page prints a payment nobody owes yet").toHaveCount(0);
}

test.describe("a casual round at the course", () => {
  test.describe.configure({ timeout: 180_000 });

  test("match play, net, two players", async ({ page }) => {
    await setUp(page, "Match Play", true, [ANN, BEA]);
    await scoreEveryHole(page, 1);
    await roundScreen(page);
    // Two down after the 6th and halved from there: over with one to play.
    await expect(page.locator("[data-match-line]")).toHaveText(`${BEA} won 2&1`);
  });

  test("match play, gross, two players, for a tenner: who won each hole", async ({ page }) => {
    /**
     * A gross match among friends is written down as who won each hole, not
     * strokes — and on the one screen that is one hole at a time, like every
     * other casual card (2026-10-07). It opened on the organizer's 900px grid
     * of eighteen 32px pickers, sideways-scrolling on a phone.
     *
     * Ann wins the 2nd and 4th, Bea the 11th, 13th and 15th, the rest are
     * halved: Bea wins 1 up, and "the match" for $10 is one handover.
     */
    await setUp(page, "Match Play", false, [ANN, BEA], { game: "The match", stake: "10" });
    await page.goto(`/entry?bust=${Date.now()}`);
    const first = page.getByRole("button", { name: `Hole 1 to ${BEA}` });
    await expect(first, "the hole-by-hole result card did not open").toBeVisible({ timeout: 30_000 });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide, "the match card scrolls the page sideways").toBeLessThanOrEqual(0);
    const box = (await first.boundingBox())!;
    // Thumb-sized on every phone — the grid's pickers are 32px, for a row of
    // eighteen — and inside the screen rather than in a sideways scroll.
    expectAtLeastPx(box.height, 44, "hole 1's answers are not thumb-sized");
    expect(box.x + box.width, "hole 1's answers run off the screen").toBeLessThanOrEqual(page.viewportSize()!.width);
    if (page.viewportSize()!.height >= 727) {
      expect(box.y + box.height, "hole 1's answers are below the first screen").toBeLessThanOrEqual(727);
    }

    const winner = (h: number) => ([2, 4].includes(h) ? ANN : [11, 13, 15].includes(h) ? BEA : null);
    for (let h = 1; h <= 18; h += 1) {
      const w = winner(h);
      // The card moves to the next hole by itself: wait for each one rather
      // than tapping ahead of it, as a scorer would.
      const answer = page.getByRole("button", { name: w ? `Hole ${h} to ${w}` : `Hole ${h} halved` });
      await expect(answer).toBeVisible();
      // The 1st is DOUBLE-tapped, as a thumb in a moving cart does: it must
      // stay pressed. A second press inside the advance cleared the hole and
      // moved on past it, blank (2026-10-09).
      if (h === 1) await answer.dblclick();
      else await answer.click();
      // What the card RECORDED, read off the strip of holes, which stays put.
      // The answer itself is pressed for 160ms before the card moves on, and a
      // slow machine looked for it after it had gone (Firefox, 2026-10-14).
      await expect(page.getByRole("button", { name: `Hole ${h}, ${w ? `won by ${w}` : "halved"}` })).toBeVisible();
      if (h === 9) {
        // At the turn, read fresh: the card reopens on the 10th, the match
        // stands where nine holes put it, and the money waits for the end —
        // in a match's words, since there is no card to wait for.
        await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
        const turn = await roundScreen(page);
        await expect(page.locator("[data-match-line]")).toHaveText(new RegExp(`^${ANN} 2 up through 9$`));
        expect(turn).toContain("Who pays whom shows here when the match is over.");
        expect(turn, "money settled at the turn").not.toMatch(/ pays [^\n]*\$\d/);
        await expect(page.getByRole("button", { name: "Hole 10 halved" })).toBeVisible();
      }
    }
    await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
    await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByText(/\bSaved\b/).first()).toBeVisible({ timeout: 30_000 });

    // Read back past every cache: the result, then the money, on the one screen.
    const text = await roundScreen(page);
    await expect(page.locator("[data-match-line]")).toHaveText(new RegExp(`^${BEA} won 1 up$`, "i"));
    expect(text).toContain(`${ANN} pays ${BEA} $10.00`);
    expect(text.match(/ pays /g)?.length, "more handovers than one bet needs").toBe(1);

    // "The money in full" says the same answer, and says it in full: where
    // each player ends up as well as the handover. It held three stake boxes
    // and never the result for every game but skins (2026-10-07).
    await page.goto(`/group-games?bust=${Date.now()}`);
    const result = page.getByRole("region", { name: "Where the money ends up" });
    await expect(result).toContainText(`${ANN} pays ${BEA} $10.00`);
    const positions = await result.locator("[data-position]").allInnerTexts();
    expect(positions.map((p) => p.replace(/\s+/g, " ").trim()).sort()).toEqual(
      [`${ANN} −$10.00`, `${BEA} +$10.00`].sort(),
    );

    // Only the game being played, then "Add a game" (2026-10-07). An empty
    // skins card and five blank stake boxes beside one $10 bet read, to the
    // owner, as "a bunch of rounds".
    await expect(page.getByText("The match", { exact: true })).toBeVisible();
    for (const idle of ["Low gross", "Birdie pot", "Nassau"]) {
      await expect(page.getByText(idle, { exact: true }), `${idle} is listed though nobody is playing it`).toBeHidden();
    }
    await expect(page.getByText(/Everyone in this round — Skins/)).toBeHidden();
    await page.locator("summary", { hasText: "Add a game" }).click();
    await expect(page.getByText("Low gross", { exact: true })).toBeVisible();
    await expect(page.getByText(/Everyone in this round — Skins/)).toBeVisible();
  });

  test("a hole entered just before leaving the screen is kept", async ({ page }) => {
    /**
     * The card saves itself 600ms after the last tap. Leaving inside that
     * window cleared the timer with the screen, and the hole never went
     * (2026-10-07) — enter the 18th, tap Export, and the round's last hole
     * was gone. Now a waiting save goes the moment the screen does.
     */
    await setUp(page, "Stroke Play", false, [ANN, BEA]);
    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(tiles(page).first()).toBeVisible({ timeout: 30_000 });
    // More open first: it is beside the card and changes nothing on it.
    await page.locator("summary", { hasText: /^More:/ }).click();
    const leave = page.getByRole("link", { name: /Export this round/ });
    await expect(leave).toBeVisible();
    // Par for both, and straight out — no wait for "Saved".
    await scoreHole(page, 1, [ANN, BEA], () => 0);
    /**
     * The waiting save goes AS the screen is left — which means its request
     * leaves just after the next screen has arrived, not before. This went
     * straight on to RELOAD the page, a hundred milliseconds later, and on
     * WebKit that tore the page down before the request had left it: the
     * spec, not the player, lost the hole (2026-10-11). Somebody who has just
     * tapped Export is still looking at Export.
     *
     * So the save is listened for before leaving and waited for after. It
     * still has to go by itself, with nothing more pressed; a save that never
     * leaves fails here, by name.
     */
    const saved = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 15_000 });
    await leave.click();
    await page.waitForURL(/\/reports/);
    await saved.catch(() => {
      throw new Error("the hole entered before leaving was never sent");
    });

    await expect(async () => {
      await page.goto(`/entry?bust=${Date.now()}`);
      await expect(tiles(page).first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Hole 1, complete/ }), "the hole entered before leaving was lost").toBeVisible();
    }).toPass({ timeout: 20_000 });
  });

  test("a Nassau whose overall is won early still plays the back nine for money", async ({ page }) => {
    /**
     * $10 a bet. Ann wins the 1st-5th and 10th-12th, the rest halved so far:
     * the front is Ann's 5&4 and the overall Ann's 8&6 after the 12th — but
     * the BACK nine is Ann 3 up with six to play, and they play on for it.
     * Bea wins the 13th-18th and takes the back 3 up. Front +10 Ann, overall
     * +10 Ann, back +10 Bea: Bea pays Ann $10.
     *
     * The round's money was called final on the 12th green and said "Bea
     * pays Ann $20.00" for six holes before changing (2026-10-07).
     */
    await setUp(page, "Match Play", false, [ANN, BEA], { game: "Nassau", stake: "10" });
    await page.goto(`/entry?bust=${Date.now()}`);
    const winner = (h: number) => ([1, 2, 3, 4, 5, 10, 11, 12].includes(h) ? ANN : h >= 13 ? BEA : null);
    const play = async (from: number, to: number) => {
      for (let h = from; h <= to; h += 1) {
        const w = winner(h);
        const answer = page.getByRole("button", { name: w ? `Hole ${h} to ${w}` : `Hole ${h} halved` });
        await expect(answer).toBeVisible();
        await answer.click();
        // Recorded, off the strip: the answer is pressed for only 160ms.
        await expect(page.getByRole("button", { name: `Hole ${h}, ${w ? `won by ${w}` : "halved"}` })).toBeVisible();
      }
      await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
    };

    await play(1, 12);
    const atTwelve = await roundScreen(page);
    await expect(page.locator("[data-match-line]")).toHaveText(new RegExp(`^${ANN} won 8&6$`, "i"));
    expect(atTwelve, "money settled with the back nine still being played for").not.toMatch(/ pays [^\n]*\$\d/);
    expect(atTwelve).toContain("Who pays whom shows here when the front, back and overall are all decided.");

    // The card is still open for the back nine: on to the 13th.
    await play(13, 18);
    const done = await roundScreen(page);
    expect(done).toContain(`${BEA} pays ${ANN} $10.00`);
    expect(done.match(/ pays [^\n]*\$\d/g)?.length, "more handovers than the bets need").toBe(1);
  });

  test("a player who leaves at the turn keeps their stake and what they made", async ({ page }) => {
    /**
     * A $10 birdie pot, everyone in. Cat birdies the 3rd and walks off after
     * the 9th; Ann birdies the 12th. Cat's $10 stays in — withdrawing is not a
     * refund — so the $40 pot divides by the two birdies made: Ann +$10, Cat
     * +$10, Bea and Dot -$10.
     *
     * Cat read "square" (2026-10-07): her default stake vanished with her
     * place in the field, and Ann's one birdie took a $30 pot.
     */
    await setUp(page, "Stroke Play", false, [ANN, BEA, CAT, DOT], { game: "Birdie pot", stake: "10" });
    const toPar = (h: number, name: string) => ((h === 3 && name === CAT) || (h === 12 && name === ANN) ? -1 : 0);
    const play = async (from: number, to: number) => {
      await page.goto(`/entry?bust=${Date.now()}`);
      await page.locator(".hole-nav-btn").nth(from - 1).click();
      const names = await namesOnCard(page);
      expect(names, "the card names nobody").not.toEqual([]);
      for (let h = from; h <= to; h += 1) await scoreHole(page, h, names, (name) => toPar(h, name));
      await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: 30_000 });
      await expect(page.getByText(/\bSaved\b/).first()).toBeVisible({ timeout: 30_000 });
    };

    await play(1, 9);
    await page.goto(`/entry?bust=${Date.now()}`);
    await page.locator("summary", { hasText: /^More:/ }).click();
    await page.getByRole("button", { name: `Take ${CAT} out of this round` }).click();
    await page.getByRole("button", { name: "Take them out" }).click();
    await expect(page.getByRole("button", { name: `Take ${CAT} out of this round` })).toHaveCount(0, { timeout: 20_000 });
    await play(10, 18);

    await page.goto(`/group-games?bust=${Date.now()}`);
    const result = page.getByRole("region", { name: "Where the money ends up" });
    const positions = (await result.locator("[data-position]").allInnerTexts()).map((p) => p.replace(/\s+/g, " ").trim()).sort();
    expect(positions, "the leaver's stake was refunded or their birdie lost").toEqual(
      [`${ANN} +$10.00`, `${CAT} +$10.00`, `${BEA} −$10.00`, `${DOT} −$10.00`].sort(),
    );
    // And the pot names who is in it, the leaver included.
    await expect(page.getByText(`${CAT} — left, stake kept`)).toBeVisible();
  });

  test("skins off handicaps: one shot wins a hole, and the carry follows it", async ({ page }) => {
    /**
     * Ann and Bea off 0, Cat off 1 — her one shot on stroke index 1, the 4th.
     * Gross par everywhere but Ann's birdie on the 18th. Holes 1-3 tie and
     * carry; Cat's net 3 on the 4th wins it outright, four skins. Holes 5-17
     * tie and carry into the 18th, which Ann wins: fourteen. $30 over 18
     * skins: Ann $23.33 (+$13.33), Cat $6.67 (-$3.33), Bea -$10.
     *
     * A gross reading pays Cat nothing; a carry that does not carry pays one
     * skin each; dividing by holes rather than skins won leaves $0 behind.
     */
    await setUp(page, "Stroke Play", true, [ANN, BEA, CAT], { game: "Skins", stake: "10" }, [0, 0, 1]);
    await scoreHoles(page, (hole, card) => (hole === 18 && card === 0 ? -1 : 0));
    await page.goto(`/group-games?bust=${Date.now()}`);
    const text = await page.locator("main").innerText();
    expect(text).toMatch(/Skins — net/i);
    const row = (name: string, skins: number, won: string, net: string) =>
      new RegExp(`${name}\\s+${skins}\\s+${won}\\s+${net}\\b`);
    expect(text).toMatch(row(ANN, 14, "23\\.33", "\\+13\\.33"));
    expect(text).toMatch(row(CAT, 4, "6\\.67", "[-−]3\\.33"));
    expect(text).toMatch(row(BEA, 0, "0\\.00", "[-−]10\\.00"));
  });

  test("a game added mid-round is everyone's, and two games settle as one", async ({ page }) => {
    /**
     * A $5 birdie pot set up with the round; a $10 low net added from the
     * money page, the way four friends agree it on the 5th tee. Ann and Bea
     * off 0, Cat and Dot off 4. Ann birdies the 1st (71); Cat and Dot make
     * two bogeys each (74 gross, 70 net); Bea pars round (72).
     *
     *   low net    Cat and Dot tie on 70 and split $40: +$10 each, Ann and
     *              Bea -$10
     *   birdies    Ann's one birdie takes $20: +$15, the rest -$5
     *   together   Ann +$5, Cat +$5, Dot +$5, Bea -$15 — one settle-up
     *
     * A game added later sat at "In the pot (0)" and settled nothing, under a
     * heading saying "Everyone in this round is in" (2026-10-07). Skins
     * started later did the same.
     */
    await setUp(page, "Stroke Play", true, [ANN, BEA, CAT, DOT], { game: "Birdie pot", stake: "5" }, [0, 0, 4, 4]);
    await page.goto(`/group-games?bust=${Date.now()}`);
    const fold = page.locator("details", { has: page.locator("summary", { hasText: "Add a game" }) });
    if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open))) await page.locator("summary", { hasText: "Add a game" }).click();
    const lowNet = page.locator("div").filter({ has: page.getByText("Low net", { exact: true }) }).last().locator('input[placeholder="0.00"]');
    await lowNet.fill("10");
    await lowNet.press("Tab");
    await expect(async () => {
      await page.goto(`/group-games?bust=${Date.now()}`);
      const text = (await page.locator("main").innerText()).replace(/\s+/g, " ");
      const at = text.indexOf("Low net");
      expect(text.slice(at, at + 400), "a game added mid-round started with nobody in it").toContain("In the pot (4)");
    }).toPass({ timeout: 20_000 });

    // Skins started later is everyone's too.
    if (!(await fold.evaluate((d) => (d as HTMLDetailsElement).open))) await page.locator("summary", { hasText: "Add a game" }).click();
    await page.getByLabel(/Buy-in/).fill("2");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(async () => {
      await page.goto(`/group-games?bust=${Date.now()}`);
      await expect(page.getByText(/In the pot — 4 players/i)).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    // Take the skins back off, so the figures below are the two games'.
    await page.getByLabel(/Buy-in/).fill("0");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForLoadState("networkidle");

    await scoreHoles(page, (hole, card) =>
      hole === 1 && card === 0 ? -1 : (card === 2 && (hole === 5 || hole === 6)) || (card === 3 && (hole === 7 || hole === 8)) ? 1 : 0,
    );
    await page.goto(`/group-games?bust=${Date.now()}`);
    const positions = (await page.getByRole("region", { name: "Where the money ends up" }).locator("[data-position]").allInnerTexts())
      .map((p) => p.replace(/\s+/g, " ").trim())
      .sort();
    expect(positions).toEqual([`${ANN} +$5.00`, `${BEA} −$15.00`, `${CAT} +$5.00`, `${DOT} +$5.00`].sort());
  });

  test("stroke play, gross, three players", async ({ page }) => {
    await setUp(page, "Stroke Play", false, [ANN, BEA, CAT]);
    await scoreEveryHole(page, 1);
    const text = await roundScreen(page);
    const bea = text.search(new RegExp(`${BEA}\\s+72\\s+E\\b`));
    const cat = text.search(new RegExp(`${CAT}\\s+72\\s+E\\b`));
    const ann = text.search(new RegExp(`${ANN}\\s+74\\s+\\+2\\b`));
    expect([bea, cat, ann], "a row is missing or wrong").not.toContain(-1);
    expect(ann, "the dropped shots are not last").toBeGreaterThan(Math.max(bea, cat));
  });

  test("a skins game for money, gross, three players", async ({ page }) => {
    /**
     * Ten dollars each, so a thirty-dollar pot. Everybody pars every hole but
     * two: Ann birdies the 3rd, taking it and the two tied holes carried into
     * it — 3 skins — and Bea birdies the 10th, taking holes 4 to 10 — 7 skins.
     * Holes 11 to 18 are all tied, so nobody wins them.
     *
     * The pot divides by the skins actually WON (skins-pot.ts), ten of them:
     * Ann 3/10 of $30 = $9, Bea 7/10 = $21, Cat nothing. Net: Ann -$1, Bea
     * +$11, Cat -$10, which sums to nothing — money is moved between players,
     * never made or lost.
     *
     * A carry that did not carry gives Ann 1 skin and Bea 1; a pot divided by
     * all eighteen holes pays Bea $11.67; a game read as net from a gross
     * round, or the local currency lost, prints different words. None of them
     * prints this table.
     */
    await setUp(page, "Stroke Play", false, [ANN, BEA, CAT], { game: "Skins", stake: "10" });
    await scoreHoles(page, (hole, card) => ((hole === 3 && card === 0) || (hole === 10 && card === 1) ? -1 : 0));

    await page.goto(`/group-games?bust=${Date.now()}`);
    await expect(page.getByText(/10 skins actually won/).first(), "the money page has not drawn its skins line").toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text, "the pot is still provisional with every card in").not.toMatch(/Provisional/);
    // Headings are capitals on screen — CSS, which innerText reports.
    expect(text, "the money is not in the local currency").toMatch(/Won \(\$\)/i);
    expect(text).toMatch(/10 skins actually won/);
    // Player, skins, won, net. No "in" column: everyone's in is the buy-in,
    // which the pot line states once ("3 × $10.00").
    expect(text).toMatch(/3 × \$10\.00 = \$30\.00/);
    const row = (name: string, skins: number, won: string, net: string) =>
      new RegExp(`${name}\\s+${skins}\\s+${won}(\\.00)?\\s+${net}(\\.00)?\\b`);
    expect(text).toMatch(row(BEA, 7, "21", "\\+11"));
    expect(text).toMatch(row(ANN, 3, "9", "[-−]1"));
    expect(text).toMatch(row(CAT, 0, "0", "[-−]10"));
    // What they actually do on the eighteenth green: two handovers, both to Bea.
    expect(text).toContain(`${CAT} pays ${BEA} $10.00`);
    expect(text).toContain(`${ANN} pays ${BEA} $1.00`);
    // Counted per section: the page's own result card (2026-10-07) and the
    // pot's settling-up say the same two handovers, and neither may add one.
    const result = await page.getByRole("region", { name: "Where the money ends up" }).innerText();
    expect(result.match(/ pays /g)?.length, "more handovers than the pot needs").toBe(2);
    expect(result).toContain(`${CAT} pays ${BEA} $10.00`);
    expect(result).toContain(`${ANN} pays ${BEA} $1.00`);
    expect(text.match(/ pays /g)?.length, "a handover said by only one of the two").toBe(4);
    // Each player's net is the figure they read for, so it is on the phone's
    // screen without scrolling the table sideways: at 393px a fifth column
    // pushed it past the edge (2026-10-07).
    const nets = await page.locator("td[data-net]").evaluateAll((cells) =>
      cells.map((c) => {
        const box = c.getBoundingClientRect();
        const wrap = (c.closest("table")?.parentElement ?? document.body).getBoundingClientRect();
        return { text: c.textContent, right: Math.round(box.right), edge: Math.round(Math.min(wrap.right, innerWidth)) };
      }),
    );
    expect(nets.length, "no net figures on the money page").toBe(3);
    for (const n of nets) expect(n.right, `net ${n.text} is cut off`).toBeLessThanOrEqual(n.edge);

    // The record of what was agreed, as the host reads it back under Export:
    // in dollars, named as the setup named it. It read "Skins at 1000c a head".
    await page.goto(`/reports?bust=${Date.now()}`);
    await expect(page.getByText("Skins at $10.00 a head, 3 in").first(), "the change log has not drawn the skins line").toBeVisible();
    const log = await page.locator("main").innerText();
    expect(log).toContain("Skins at $10.00 a head, 3 in");
    expect(log, "money in the change log in raw cents").not.toMatch(/\d+c a head/);
    // A finished round kept on the host's phone is IN, the way its money is —
    // it read "Cards in 0/3" and "Nothing returned for this round yet".
    expect(log).toMatch(/cards in\s*3\/3/i);
    expect(log).toContain("Every card is in — this is the result.");
    expect(log).not.toMatch(/Nothing returned/);
    // And none of a tournament's furniture: no flights, nobody advancing.
    expect(log).not.toMatch(/\bflights\b|advancing|flight results|weekly sign-up|tee sheet/i);
    // The table the round's own screen shows: on a level round nobody gets
    // shots, so a Net column only repeats the Gross — and it pushed To par
    // off a 320px phone (2026-10-07).
    await expect(page.getByRole("columnheader", { name: "Net", exact: true })).toHaveCount(0);
    const cutOnExport = await page.evaluate(() =>
      [...document.querySelectorAll("main table tr > :last-child")].flatMap((c) => {
        const r = c.getBoundingClientRect();
        const edge = Math.min((c.closest("table")!.parentElement as HTMLElement).getBoundingClientRect().right, innerWidth);
        return r.width > 0 && r.right > edge + 0.5 ? [`${c.textContent?.trim()} ends ${Math.round(r.right)}`] : [];
      }),
    );
    expect(cutOnExport, "the export's last column is cut off").toEqual([]);

    // And on the round's one screen, under the card, the same two handovers —
    // the money once it is final, without opening the money page.
    const one = await roundScreen(page);
    expect(one).toContain(`${CAT} pays ${BEA} $10.00`);
    expect(one).toContain(`${ANN} pays ${BEA} $1.00`);
  });

  test("a skins game set up over nine holes and made eighteen", async ({ page }) => {
    /**
     * Set up as a front nine at $10 each (a $30 pot), then made 18 holes on the round's screen before a score is in.
     * Everybody pars every hole but Bea, who birdies the 10th.
     *
     * By hand, Rules of Golf (skins: a hole is won outright by the lowest score, a tied hole carries): holes 1 to 9
     * are all par, so tied, and carry; the 10th is Bea's birdie, so she takes it and the nine carried: 10 skins.
     * Holes 11 to 18 are tied and win nothing. All 10 skins are Bea's, so she takes the whole $30 pot: +$20 net
     * ($30 won less her $10 in). Ann and Cat won none: $0 won, -$10 net each. Two handovers, both to Bea, $10.00.
     * Had the game stayed on the front nine nobody would win a skin, so this cannot pass by luck.
     */
    const SAID = "Skins is now played over all 18 holes.";
    await setUp(page, "Stroke Play", false, [ANN, BEA, CAT], { game: "Skins", stake: "10" }, undefined, false, "front");

    // The press: the round's one screen, under More, 9 holes is what it plays now and 18 holes is pressed.
    await page.goto(`/entry?bust=${Date.now()}`);
    const more = page.locator("summary", { hasText: /^More:/ });
    await expect(more, "the round screen has no More line").toBeVisible();
    await more.click();
    const eighteen = page.getByRole("button", { name: "18 holes", exact: true });
    await expect(eighteen, "the round's holes switch has not drawn").toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "9 holes", exact: true }), "the round was not set up over nine holes").toHaveAttribute("aria-pressed", "true");
    await eighteen.click();
    await expect(eighteen, "18 holes was pressed and the round did not take it").toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(page.getByRole("status").filter({ hasText: SAID }), "the press did not say what happened to the skins game").toBeVisible({ timeout: 30_000 });

    // Before a score, the money page says the same of the pot.
    await page.goto(`/group-games?bust=${Date.now()}`);
    await expect(page.getByText(SAID).first(), "the money page does not say the pot is now over 18 holes").toBeVisible({ timeout: 30_000 });

    await scoreHoles(page, (hole, card) => (hole === 10 && card === 1 ? -1 : 0));

    await page.goto(`/group-games?bust=${Date.now()}`);
    await expect(page.getByText(/10 skins actually won/).first(), "the money page has not drawn its skins line").toBeVisible({ timeout: 30_000 });
    const text = await page.locator("main").innerText();
    expect(text).toMatch(/3 × \$10\.00 = \$30\.00/);
    const row = (name: string, skins: number, won: string, net: string) =>
      new RegExp(`${name}\\s+${skins}\\s+${won}(\\.00)?\\s+${net}(\\.00)?\\b`);
    expect(text, "Bea's row is not 10 skins, $30, +$20").toMatch(row(BEA, 10, "30", "\\+20"));
    expect(text, "Ann's row is not 0 skins, $0, -$10").toMatch(row(ANN, 0, "0", "[-−]10"));
    expect(text, "Cat's row is not 0 skins, $0, -$10").toMatch(row(CAT, 0, "0", "[-−]10"));
    expect(text).toContain(`${ANN} pays ${BEA} $10.00`);
    expect(text).toContain(`${CAT} pays ${BEA} $10.00`);
    expect(text, "the sentence about the change is still on a settled pot").not.toContain(SAID);
  });

  /**
   * A MATCH WITH SKINS, WON BEFORE THE 18TH: NEITHER SCREEN CALLS THE MONEY FINAL UNTIL THE LAST HOLES ARE IN
   * (QA 95.4 item 3, 2 Jan 2027: one row per screen that reads it, skins alone and with the match bet).
   *
   * The round's screen printed "Everyone's square" (skins alone) or the match bet as the last word, while the two played
   * on for the skins. Every hole here goes in through the card's own pad, the last three after the match is won.
   *
   * BY HAND, from the Rules and the stakes, not from the code. Gross, Ann against Bea; the winner of a hole makes a
   * birdie and the other a par, so no hole is halved (Rule 3.2a(1): the hole goes to the fewer strokes).
   *   The match   Ann wins 1, 3, 5, 7, 9 and Bea 2, 4, 6, 8, 10: all square after ten. Ann wins 11 to 15: 5 up with
   *               3 to play, which is more holes up than remain, so it is won 5 and 3 (Rule 3.2a(3)).
   *               $10 on the match: Bea pays Ann $10.00.
   *   The skins   $9 each, an $18 pot. No hole is tied, so nothing carries: one skin a hole. After 15 holes Ann has
   *               10 and Bea 5, with three to come: Bea can still take three, so nothing of the pot is settled.
   *               Bea wins 16, 17 and 18: Ann 10 skins, Bea 8, eighteen won in all, $18 / 18 = $1.00 a skin.
   *               Ann takes $10.00 for her $9.00 in: +$1.00. Bea takes $8.00 for her $9.00: -$1.00.
   *   Together    Skins alone: Bea pays Ann $1.00. With the match: Ann +$11.00, and Bea pays Ann $11.00.
   * A pot shared over the fifteen holes played before the end, or paid on the match's result, prints none of these.
   */
  for (const bet of [true, false]) {
    const title = bet
      ? "a match with skins and a tenner on it, won 5 and 3: the money is not final on either screen until the last three holes are in"
      : "a match with skins alone, won 5 and 3: nobody reads square on either screen until the last three holes are in";
    test(title, async ({ page }) => {
      await setUp(page, "Match Play", false, [ANN, BEA], { game: "Skins", stake: "9" });
      if (bet) await putTenOnTheMatch(page);

      await playTheMatch(page, 1, 15);
      // CONTROL: fifteen holes are in and the last three are not, read off a fresh card.
      await page.goto(`/entry?bust=${Date.now()}`);
      await expect(page.getByRole("button", { name: /^Hole \d+, complete/ }), "the first fifteen holes are not all in").toHaveCount(15, { timeout: 30_000 });
      await expect(page.getByRole("button", { name: /^Hole 16, not scored/ }), "the 16th is not waiting to be played").toBeVisible();

      // Won 5 and 3, three holes of skins to come: the match bet is owed and said, the skins are not, and nobody is square.
      const soFar: MoneyPrinted = bet
        ? { notFinal: true, pays: [`${BEA} pays ${ANN} $10.00`], stands: [`${ANN} +$10.00`, `${BEA} −$10.00`] }
        : { notFinal: true, pays: [], stands: [] };
      await moneyOnTheRound(page, soFar);
      await moneyOnTheMoneyPage(page, soFar);

      // They play on for the skins: the card's own door takes the 16th, 17th and 18th of a match already won.
      await playTheMatch(page, 16, 18);
      await page.goto(`/entry?bust=${Date.now()}`);
      await expect(page.getByRole("button", { name: /^Hole \d+, complete/ }), "a hole entered after the match was won was not kept").toHaveCount(18, { timeout: 30_000 });

      const atTheEnd: MoneyPrinted = bet
        ? { notFinal: false, pays: [`${BEA} pays ${ANN} $11.00`], stands: [`${ANN} +$11.00`, `${BEA} −$11.00`] }
        : { notFinal: false, pays: [`${BEA} pays ${ANN} $1.00`], stands: [`${ANN} +$1.00`, `${BEA} −$1.00`] };
      await moneyOnTheRound(page, atTheEnd);
      await moneyOnTheMoneyPage(page, atTheEnd);

      // One absolute row of the pot itself, on the money page: eighteen skins won, ten to eight, a dollar each.
      const text = (await page.locator("main").innerText()).replace(/\s+/g, " ");
      expect(text, "the pot is not two stakes of $9.00 over eighteen skins, every one of them won").toMatch(/2 × \$9\.00 = \$18\.00 over 18 skins\./);
      const row = (name: string, skins: number, won: string, net: string) => new RegExp(`${name}\\s+${skins}\\s+${won}(\\.00)?\\s+${net}(\\.00)?\\b`);
      expect(text, "Ann's row is not 10 skins, $10, +$1").toMatch(row(ANN, 10, "10", "\\+1"));
      expect(text, "Bea's row is not 8 skins, $8, -$1").toMatch(row(BEA, 8, "8", "[-−]1"));
    });
  }

  test("the host who plays reads their own money and board as one round's", async ({ page }) => {
    /**
     * The host left in as Player 1, the way the form prefills them, against
     * Bea for $10 gross skins. The host birdies the 3rd, which takes the three
     * skins carried to it; the rest are halved and unclaimed, so the host is
     * +$10 and Bea -$10.
     *
     * Their player screens spoke tournament until 2026-10-07: Money said
     * "You're up over the whole tournament" over a lone "Round 1" line that
     * repeated the total, and Board put "Flight 1" beside both names, a word
     * the round shows nowhere else.
     */
    const HOST = "Casey Fairway";
    await setUp(page, "Stroke Play", false, [HOST, BEA], { game: "Skins", stake: "10" });
    await scoreHoles(page, (hole, card) => (hole === 3 && card === 0 ? -1 : 0));

    await page.goto(`/me/money?bust=${Date.now()}`);
    const money = (await page.locator("main").innerText()).replace(/\s+/g, " ");
    expect(money).toMatch(/You.re up on this round \+\$10\.00/);
    expect(money).not.toMatch(/whole tournament|Round 1/);
    const positionsOn = async (path: string) => {
      await page.goto(`${path}?bust=${Date.now()}`);
      return (await page.locator("main [data-position]").allInnerTexts()).map((p) => p.replace(/\s+/g, " ").trim()).sort();
    };
    const mine = await positionsOn("/me/money");
    expect(mine).toEqual([`${BEA} −$10.00`, `${HOST} +$10.00`]);
    // And word for word what the round's own money page says: the host reads
    // both, and the first draft printed "-$10.00" here against "−$10.00" there.
    expect(mine, "the player's money and the round's money spell one figure two ways").toEqual(await positionsOn("/group-games"));

    await page.goto(`/me/board?bust=${Date.now()}`);
    const board = (await page.locator("main").innerText()).replace(/\s+/g, " ");
    // The control: the board is the round's, with both players on it.
    expect(board).toMatch(new RegExp(`1 ${HOST} F -1 2 ${BEA} F E`));
    expect(board).not.toContain("Flight");

    // NO SIGNATURE (Ajay, 2026-10-07). Today read "Every hole in — not yet
    // certified" one line above "Every card is in — this is the result."
    // Today and the card both say the card is done, and offer nothing to
    // sign or to flag to a committee there is not.
    for (const path of ["/me", "/me/card"]) {
      await page.goto(`${path}?bust=${Date.now()}`);
      const text = (await page.locator("main").innerText()).replace(/\s+/g, " ");
      expect(text, path).toMatch(/Every hole in — that.s your card/i);
      expect(text, path).not.toMatch(/certif|Something on this card is wrong/i);
    }
  });

  test("two friends score their own cards by the round code, on their own phones", async ({ page, browser, baseURL }, testInfo) => {
    /**
     * The round is set up on one phone and the code read out on the first
     * tee. Each friend opens the app with NO ACCOUNT, types the code, taps
     * their own name and keeps their own card — the one-player pad that moves
     * to the next hole by itself.
     *
     * Ann pars every hole: 72. Bea birdies the 5th: 71. So Bea leads by a
     * shot on the host's own screen, gross. A card that never reached the
     * server, a score filed under the other friend, or a hole the pad skipped
     * past prints something else.
     *
     * EACH ON THEIR OWN CARD is a choice now (2026-11-04): a new round starts
     * with one scorer per group, where Ann's first save makes her the keeper and
     * Bea's phone is told "Ann Zed is keeping score for your group" — which is
     * what this walk found on its first run under it. The friends here keep a
     * card each, so the host says so on the setup's one line, "Who enters
     * scores?" → Each player their own (2026-11-05).
     */
    await setUp(page, "Stroke Play", false, [ANN, BEA], undefined, undefined, true);
    // First in the round screen's More, named there (2026-10-06): most groups
    // keep one card on one phone, so the code is not on the screen all round.
    await page.goto(`/entry?bust=${Date.now()}`);
    const more = page.locator("summary", { hasText: /^More: Friends’ code|^More: Friends' code/ });
    await expect(more, "More does not name the friends' code").toBeVisible();
    await more.click();
    const code = (await page.locator("code").filter({ hasText: /^[A-Z0-9-]{6,}$/ }).first().innerText()).trim();
    expect(code, "the round screen shows no round code").toMatch(/^[A-Z0-9-]{6,}$/);

    const phone = async (name: string, birdieOn: number | null) => {
      const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
      try {
        const p = await ctx.newPage();
        await p.goto("/play");
        await p.getByLabel("Your code").fill(code);
        await p.getByRole("button", { name: "Continue" }).click();
        // A round with no tee sheet lists the names; the name is confirmed once.
        await keepCardOf(p, name);
        await expect(p.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 30_000 });
        // BOGEY ON THE FIRST SCREEN (2026-10-07). The pad's second row — the
        // commonest score in the amateur game — sat below the fold at 393x727
        // under the mic's own row and notes. Measured against 727 on any phone
        // at least that tall; the 568px small-phone cannot hold the pad.
        if (p.viewportSize()!.height >= 727) {
          const bogey = await p.getByRole("button", { name: /Bogey$/ }).boundingBox();
          expect(bogey, "no Bogey on the pad").not.toBeNull();
          expect(bogey!.y + bogey!.height, "Bogey is below the first screen").toBeLessThanOrEqual(727);
        }
        for (let hole = 1; hole <= 18; hole += 1) {
          // The pad moves on by itself; the hole on screen is the proof it did.
          await expect(p.getByLabel(`Strokes on hole ${hole}`)).toBeVisible();
          await p.getByRole("button", { name: hole === birdieOn ? /Birdie$/ : /Par$/ }).click();
        }
        await expect(p.getByText("18/18 holes")).toBeVisible();
        // Reached the host AS PLAYED — the round is followed hole by hole.
        await expect(async () => {
          await page.goto(`/entry?bust=${Date.now()}`);
          await expect(tiles(page).first()).toBeVisible();
          await page.getByRole("button", { name: /^Hole 18,/ }).click();
          await expect(tileOf(page, name, 18), `${name}'s 18th is not on the host's card`).toHaveAttribute("aria-label", /: \d+/);
        }).toPass({ timeout: 30_000 });
        // A casual card is not signed (Ajay, 2026-10-07): the last hole in is
        // the card done, and it says so with nothing more to press.
        await expect(p.getByText(/Every hole in — that.s your card/)).toBeVisible();
        await expect(p.getByRole("button", { name: /Certif/ })).toHaveCount(0);
      } finally {
        await ctx.close();
      }
    };
    await phone(ANN, null);
    await phone(BEA, 5);

    const text = await roundScreen(page);
    const bea = text.search(new RegExp(`${BEA}\\s+71\\s+[-−]1\\b`));
    const ann = text.search(new RegExp(`${ANN}\\s+72\\s+E\\b`));
    expect([bea, ann], `a friend's card did not reach the host's screen:\n${text}`).not.toContain(-1);
    expect(ann, "the shot saved is not in front").toBeGreaterThan(bea);
  });

  test("a friend keeps a gross match on their own phone by the round code", async ({ page, browser, baseURL }, testInfo) => {
    /**
     * Bea joins Ann's match by the code and keeps the match herself, one hole
     * at a time: one answer is Ann and the other is Bea, each by name
     * (2026-10-07 — it was eighteen tiles of 28px "Me / ½ / Opp" buttons; "Me"
     * itself went on 2026-10-18, see PlayClient). She taps the MATCH, not her
     * name, and the card is the match as drawn, Ann first, whoever holds it
     * (2026-11-04 — it used to turn round to face her and flip what she
     * tapped). Ann wins the 2nd and 4th, Bea the 11th, 13th and 15th: Bea wins
     * 1 up on the HOST's screen. A card the wrong way round prints Ann.
     */
    await setUp(page, "Match Play", false, [ANN, BEA]);
    await page.goto(`/entry?bust=${Date.now()}`);
    await page.locator("summary", { hasText: /^More: Friends/ }).click();
    const code = (await page.locator("code").filter({ hasText: /^[A-Z0-9-]{6,}$/ }).first().innerText()).trim();

    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
    try {
      const p = await ctx.newPage();
      await p.goto("/play");
      await p.getByLabel("Your code").fill(code);
      await p.getByRole("button", { name: "Continue" }).click();
      await keepCardOf(p, BEA);
      const mine = p.getByRole("button", { name: `Hole 1 to ${BEA}` });
      await expect(mine, "the friend's match card did not open on hole 1").toBeVisible({ timeout: 30_000 });
      const box = (await mine.boundingBox())!;
      expectAtLeastPx(box.height, 44, "the friend's answers are not thumb-sized");
      expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), "/play scrolls sideways").toBeLessThanOrEqual(0);

      for (let h = 1; h <= 18; h += 1) {
        const name = [2, 4].includes(h) ? `Hole ${h} to ${ANN}` : [11, 13, 15].includes(h) ? `Hole ${h} to ${BEA}` : `Hole ${h} halved`;
        const answer = p.getByRole("button", { name });
        await expect(answer).toBeVisible();
        await answer.click();
        // Recorded, off the strip: the answer is pressed for only 160ms.
        const said = [2, 4].includes(h) ? `won by ${ANN}` : [11, 13, 15].includes(h) ? `won by ${BEA}` : "halved";
        await expect(p.getByRole("button", { name: new RegExp(`^Hole ${h}, ${said}`) })).toBeVisible();
      }
      await expect(p.getByText("18/18 holes")).toBeVisible();
      await expect(async () => {
        await page.goto(`/entry?bust=${Date.now()}`);
        await expect(page.locator("[data-match-line]")).toHaveText(new RegExp(`^${BEA} won 1 up$`, "i"), { timeout: 1_000 });
      }).toPass({ timeout: 30_000 });
    } finally {
      await ctx.close();
    }
  });

  test("a match card that is still loading does not take a tap it would lose", async ({ page, browser, baseURL, browserName }, testInfo) => {
    // Chromium only: Safari's engine served the reload's scripts from its own
    // cache, past `page.route`, so nothing could be held back there — the
    // control below said so on round G155 (2026-10-19) rather than pass on a
    // page that was never slow. The fix itself is engine-blind.
    test.skip(browserName !== "chromium", "scripts cannot be held back on this engine: its cache answers the reload past page.route");
    /**
     * Picking your name reloaded the page then (it no longer does; reopening
     * the card still does), so the card arrives drawn by the server before
     * its script. A tap in that gap went nowhere: found by a
     * round on a small phone (2026-10-18), where "Hole 1 halved" was pressed
     * and the hole stayed "not played". On one bar of signal the gap is
     * seconds. So the script is HELD BACK here, as `typed-before-load.spec.ts`
     * does, and the answers must say they cannot act yet — then take the tap
     * once they can.
     */
    test.skip(testInfo.project.name !== "phone", "one phone is enough: this is about time, not width");
    await setUp(page, "Match Play", false, [ANN, BEA]);
    await page.goto(`/entry?bust=${Date.now()}`);
    await page.locator("summary", { hasText: /^More: Friends/ }).click();
    const code = (await page.locator("code").filter({ hasText: /^[A-Z0-9-]{6,}$/ }).first().innerText()).trim();

    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
    try {
      const p = await ctx.newPage();
      await p.goto("/play");
      await p.getByLabel("Your code").fill(code);
      await p.getByRole("button", { name: "Continue" }).click();
      // Picking the match now draws the card in the same trip, with no reload
      // (`claimName`, 2026-10-25). The card is still drawn by the server ahead
      // of its script whenever the page is opened again — the player's link
      // reopened, the phone woken — so that is the page held back here.
      await keepCardOf(p, BEA);
      const halved = p.getByRole("button", { name: "Hole 1 halved" });
      await expect(halved, "picking the name did not open the card").toBeVisible({ timeout: 30_000 });
      // From here every script arrives four seconds late (a route also turns
      // the browser's cache off, so the reload cannot borrow the last copy).
      let held = 0;
      await p.route("**/_next/static/**/*.js", async (route) => {
        held += 1;
        await new Promise((r) => setTimeout(r, 4000));
        await route.continue();
      });
      await p.reload({ waitUntil: "commit" });
      await expect(halved, "the reloaded card was not drawn by the server").toBeVisible({ timeout: 30_000 });
      // CONTROL: the page really is not live yet — its scripts are still held.
      expect(held, "no script was held back: the card was not reloaded").toBeGreaterThan(0);
      await expect(halved, "an answer on a card whose script has not arrived looks pressable, and its tap is lost").toBeDisabled();

      await expect(halved, "the answers never woke up").toBeEnabled({ timeout: 30_000 });
      await halved.click();
      await expect(p.getByRole("button", { name: /^Hole 1, halved/ }), "a tap once the card was live was not kept").toBeVisible();
    } finally {
      await ctx.close().catch(() => {});
    }
  });

  test("a friend keeping a net match by the code sees who gets a shot, where the host's card does", async ({ page, browser, baseURL }, testInfo) => {
    /**
     * Ann plays off 8 and Bea off 12. The tee is rated 72.0 / 113 over par
     * 72, so those are their course handicaps, and in match play the higher
     * receives the difference: Bea gets four shots, on stroke index 1 to 4 —
     * the 4th, 13th, 2nd and 11th on this card. None on the 1st (SI 7).
     *
     * Bea keeps the match by the code, tapping who won each hole — and that
     * turns on the shots, which her screen did not show (2026-10-07). It must
     * show them on the same holes as the host's own card for the same match,
     * or the two phones disagree about who won.
     */
    await setUp(page, "Match Play", true, [ANN, BEA], undefined, [8, 12]);
    // The host's card: Bea's dot on the 2nd, none on the 1st.
    await page.goto(`/entry?bust=${Date.now()}`);
    const beaRow = (hole: number) =>
      // The match card names its two players by first name.
      tileOf(page, /Bea(?: Zed)?/, hole);
    await expect(beaRow(1)).toBeVisible({ timeout: 30_000 });
    await expect(beaRow(1), "the host's card gives Bea a shot on SI 7").not.toContainText("•");
    await page.getByRole("button", { name: /^Next/ }).click();
    await expect(beaRow(2), "the host's card gives Bea no shot on SI 3").toContainText("•");

    await page.locator("summary", { hasText: /^More: Friends/ }).click();
    const code = (await page.locator("code").filter({ hasText: /^[A-Z0-9-]{6,}$/ }).first().innerText()).trim();
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, storageState: undefined, serviceWorkers: "block" });
    try {
      const p = await ctx.newPage();
      await p.goto("/play");
      await p.getByLabel("Your code").fill(code);
      await p.getByRole("button", { name: "Continue" }).click();
      // The match is the group: tapped, then confirmed once (2026-11-04).
      await keepCardOf(p, BEA);
      // Hole 1 (SI 7): nobody gets a shot. Exact names — a substring match
      // would accept ", who gets a shot" on the end and prove nothing.
      await expect(p.getByRole("button", { name: `Hole 1 to ${BEA}`, exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(p.getByRole("button", { name: `Hole 1 to ${ANN}`, exact: true })).toBeVisible();
      await p.getByRole("button", { name: "Hole 1 halved" }).click();
      // Hole 2 (SI 3): Bea's shot, on her own answer and not on Ann's.
      const mine2 = p.getByRole("button", { name: `Hole 2 to ${BEA}, who gets a shot`, exact: true });
      await expect(mine2, "the friend's screen gives Bea no shot where the host's card does").toBeVisible();
      await expect(mine2).toContainText("•");
      await expect(p.getByRole("button", { name: `Hole 2 to ${ANN}`, exact: true })).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test("a handicap corrected after the first hole is the one the round plays off", async ({ page }) => {
    /**
     * Both typed as 10 on the first tee; Bea is really a 20. The tee is rated
     * 72.0 / 113 over par 72, so a 10 gets a shot on stroke index 1-10 and a
     * 20 on every hole, two on SI 1-2. The 5th is SI 15: no shot for a 10,
     * one for a 20.
     *
     * The round froze both at 10 when the first hole went in, and the
     * correction in More saved to the roster and was ignored by the round —
     * the panel read 20 and the card still gave Bea a 10's shots (2026-10-07).
     */
    await setUp(page, "Stroke Play", true, [ANN, BEA]);
    await page.goto(`/entry?bust=${Date.now()}`);
    await scoreHole(page, 1, [ANN, BEA], () => 0);
    await expect(page.getByText(/\bSaved\b/).first()).toBeVisible({ timeout: 30_000 });

    const beaDotsOn = async (hole: number) => {
      await page.goto(`/entry?bust=${Date.now()}`);
      await page.locator(".hole-nav-btn").nth(hole - 1).click();
      const row = tileOf(page, BEA, hole);
      await expect(row).toBeVisible();
      return ((await row.innerText()).match(/•/g) ?? []).length;
    };
    expect(await beaDotsOn(5), "a 10 gets a shot on SI 15").toBe(0);

    await page.goto(`/entry?bust=${Date.now()}`);
    await page.locator("summary", { hasText: /^More:/ }).click();
    const box = page.getByRole("textbox", { name: `${BEA}'s handicap` });
    await box.fill("20");
    await box.press("Tab");
    await expect(async () => {
      expect(await beaDotsOn(5), "the round still plays Bea off the 10 typed on the first tee").toBe(1);
    }).toPass({ timeout: 20_000 });
    expect(await beaDotsOn(4), "a 20 gets two shots on SI 1").toBe(2);
  });

  test("set up on a keypad whose decimal key is a comma: 2,50 a head, and a handicap of 12,4", async ({ page }) => {
    /**
     * A casual round takes its currency from where it is set up, and a phone
     * in Germany, France or Spain has a comma on its decimal keypad and no
     * point. Until 2026-10-13 this screen had a stake reader of its own that
     * threw every comma away — 2,50 a head was stored as 250.00 — and a
     * handicap typed 12,4 was read as nothing, so the player was put on
     * scratch without a word. Found by asking what else reads a figure, the
     * night the club's stake boxes were found doing the same.
     *
     * Three players at 2,50 is a pot of 7.50, which no other reading gives:
     * 250 a head is 750.00, and a stake of nothing is no pot at all.
     */
    await setUp(page, "Stroke Play", true, [ANN, BEA, CAT], { game: "Skins", stake: "2,50" }, ["12,4", "8", "+1,5"]);
    await page.goto(`/group-games?bust=${Date.now()}`);
    await expect(page.getByText(/3 × \$2\.50/).first()).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text, `a stake typed 2,50 is not two fifty a head:\n${text.slice(0, 600)}`).toMatch(/3 × \$2\.50 = \$7\.50/);

    const more = async () => {
      await page.goto(`/entry?bust=${Date.now()}`);
      await page.locator("summary", { hasText: /^More:/ }).click();
    };
    await more();
    const handicap = (name: string) => page.getByRole("textbox", { name: `${name}'s handicap` });
    await expect(handicap(ANN), "a handicap typed 12,4 on the first tee was not read as 12.4").toHaveValue("12.4");
    await expect(handicap(BEA), "CONTROL: a whole handicap is not what was typed").toHaveValue("8");
    await expect(handicap(CAT), "a plus handicap typed +1,5 was not read as +1.5").toHaveValue("+1.5");

    // And corrected afterwards, the same way: it used to snap back to the old figure, silently.
    await handicap(BEA).fill("9,6");
    await handicap(BEA).press("Tab");
    await expect(async () => {
      await more();
      await expect(handicap(BEA), "a correction typed 9,6 was not kept as 9.6").toHaveValue("9.6", { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  });

  test("setting up: a handicap that cannot be read, or that no golfer has, stops the round beside its box", async ({ page }) => {
    /**
     * "abc" started the player on 0 and "124", typed for 12.4, on 54, and the
     * screen said nothing (2026-12-18). Both are refused now, in words under
     * the box, with the start button shut. Everything else is answered first,
     * so the handicap is the only thing that can be shutting it.
     *
     * CONTROLS: an empty box still starts on scratch, and a plus handicap still
     * counts as better than scratch. Both are read back off the round made.
     */
    const errors: string[] = [];
    watchPageErrors(page, errors);
    await page.goto("/match/new");
    await page.getByRole("button", { name: /^Stroke Play\b/ }).click();
    const net = page.getByRole("button", { name: /off handicaps \(net\)/ });
    await net.click();
    await expect(net).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("combobox", { name: "Player 1 name" }).fill(ANN);
    await page.getByRole("combobox", { name: "Player 2 name" }).fill(BEA);
    await findTheCourse(page);

    const ann = page.getByRole("textbox", { name: `Handicap for ${ANN}` });
    const bea = page.getByRole("textbox", { name: `Handicap for ${BEA}` });
    // The button reads "Start the match" until the round can be made, so it is found by either name.
    const start = page.getByRole("button", { name: /Start the (round|match)/ });
    const refusal = page.locator('p[role="alert"]').filter({ hasText: `${ANN}:` });
    const type = async (text: string) => {
      await ann.click();
      await ann.fill("");
      await ann.pressSequentially(text);
      await ann.press("Tab");
    };
    await expect(start, "CONTROL: with both boxes empty there is nothing left to answer").toBeEnabled();

    for (const [typed, why] of [
      ["abc", "Enter the handicap as a number, like 12.4"],
      ["-", "Enter the handicap as a number, like 12.4"],
      // Last, so the line by the button in the next step can only have come from the "+".
      ["124", "A handicap index runs from +10 to 54."],
    ] as const) {
      await type(typed);
      await expect(refusal, `"${typed}" was taken without a word`).toContainText(why);
      await expect(ann, `"${typed}" is not marked as the box that is wrong`).toHaveAttribute("aria-invalid", "true");
      await expect(bea, "CONTROL: the other player's box was marked too").not.toHaveAttribute("aria-invalid", "true");
      await expect(ann, `"${typed}" was changed for the player`).toHaveValue(typed);
      await expect(start, `a round can be started on "${typed}"`).toBeDisabled();
      const b = (await ann.boundingBox())!;
      const r = (await refusal.boundingBox())!;
      const apart = Math.max(r.y - (b.y + b.height), b.y - (r.y + r.height), 0);
      expect(apart, `the reason "${typed}" was refused is said ${Math.round(apart)}px from the box`).toBeLessThanOrEqual(60);
    }

    // A lone "+" is the first key of "+2.4": no alert under the box while it is being typed, and still no round
    // on it. The line by the button is waited for first: it is drawn with the alert, so by then one would be there.
    await ann.fill("");
    await ann.pressSequentially("+");
    await expect(ann).toHaveValue("+");
    await expect(
      page.locator('p:not([role="alert"])').filter({ hasText: `${ANN}: Enter the handicap as a number` }),
      'the line by the button does not say why a lone "+" cannot start',
    ).toBeVisible();
    await expect(refusal, 'a lone "+" was called wrong before the first digit').toHaveCount(0);
    await expect(ann, 'a lone "+" was marked as a wrong box').not.toHaveAttribute("aria-invalid", "true");
    await expect(start, 'a round can be started on a lone "+"').toBeDisabled();

    // Put right, the line goes and the round starts on what was typed.
    await type("+2.4");
    await expect(start, "a plus handicap was refused with the rest").toBeEnabled();
    await expect(refusal).toHaveCount(0);
    await start.click();
    await page.waitForURL((u) => !u.pathname.startsWith("/match/new"), { timeout: 30_000 });
    await page.goto(`/entry?bust=${Date.now()}`);
    await page.locator("summary", { hasText: /^More:/ }).click();
    await expect(page.getByRole("textbox", { name: `${ANN}'s handicap` }), "+2.4 did not start the round as a plus handicap").toHaveValue("+2.4");
    await expect(page.getByRole("textbox", { name: `${BEA}'s handicap` }), "an empty box did not start on scratch").toHaveValue("0");
    expect(errors, "the setup screen threw").toEqual([]);
  });

  test("a handicap box emptied, mistyped or out of range keeps its figure and says why, beside the box", async ({ page }) => {
    /**
     * Until 2026-10-13 this box read what was typed with `Number(…)`, and
     * `Number("")` is 0: clearing it and tapping away made the player a
     * scratch golfer without a word, and re-scored every hole of a net round.
     * "124" for 12.4 went to a server that stored it — six strokes a hole.
     *
     * Three refusals and a CONTROL. After each refusal the box holds the old
     * figure, the reason is said BESIDE the box (a refusal said at the top
     * of a panel the player has scrolled past is a box that seems to ignore
     * them), and a reload shows the server never took it. The control is a
     * real correction, which must still save — a box that refuses everything
     * passes the three above it.
     *
     * EIGHT PLAYERS, AND THE LAST ONE'S BOX — the most a casual round holds
     * and the lowest box the panel can draw. With two players the top of the
     * panel is on screen with every box at 393 and at 320 wide: moving the
     * refusal back up there left this test green at both sizes (2026-10-14),
     * so two players could not tell where the refusal was said.
     */
    const LAST = "Hal Zed";
    const field = [ANN, BEA, CAT, DOT, "Eve Zed", "Fay Zed", "Gus Zed", LAST];
    await setUp(page, "Stroke Play", true, field, undefined, [...new Array(7).fill("8"), "12.4"]);
    const more = async () => {
      await page.goto(`/entry?bust=${Date.now()}`);
      await page.locator("summary", { hasText: /^More:/ }).click();
    };
    const box = page.getByRole("textbox", { name: `${LAST}'s handicap` });
    const refusal = page.getByRole("alert").filter({ hasText: `${LAST}'s handicap was left as it was` });

    for (const [typed, why] of [
      ["", "an empty box is not scratch"],
      ["124", "an index runs from +10 to 54"],
      ["12.4x", "type it as a number"],
    ] as const) {
      await more();
      await expect(box, "CONTROL: the round starts on the figure typed on the first tee").toHaveValue("12.4");
      await box.fill(typed);
      await box.press("Tab");
      await expect(refusal, `"${typed}" was not refused in words`).toContainText(why);
      await expect(page.getByText("Saved", { exact: true }), `"${typed}" was refused and the panel says Saved (B137)`).toHaveCount(0);
      await expect(box, `"${typed}" was left in the box`).toHaveValue("12.4");
      // BESIDE the box, measured as a distance: "both on screen after a scroll"
      // depends on where the scroll lands, and failed on a small phone with the
      // reason 8px under the box and the box at the screen's bottom edge.
      const b = (await box.boundingBox())!;
      const r = (await refusal.boundingBox())!;
      const apart = Math.max(r.y - (b.y + b.height), b.y - (r.y + r.height), 0);
      expect(apart, `the reason "${typed}" was refused is said ${Math.round(apart)}px from the box`).toBeLessThanOrEqual(120);
      await more();
      await expect(box, `"${typed}" reached the server`).toHaveValue("12.4");
      await expect(page.getByRole("textbox", { name: `${ANN}'s handicap` }), "CONTROL: the other players were not touched").toHaveValue("8");
    }

    // CONTROL: a real correction is still taken.
    await more();
    await box.fill("13.1");
    await box.press("Tab");
    await expect(async () => {
      await more();
      await expect(box, "a real correction was refused with the rest").toHaveValue("13.1", { timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(refusal).toHaveCount(0);
  });

  test("switching to off handicaps after the first hole asks, then does it", async ({ page }) => {
    /**
     * The group starts level and decides on the 2nd tee to play off
     * handicaps. Both switches in More re-score the cards already in, so the
     * action answers "confirm first" once a card exists — and the panel threw
     * that answer away: after the first hole the buttons did nothing, under a
     * promise that nothing is locked (2026-10-07).
     */
    await setUp(page, "Stroke Play", false, [ANN, BEA]);
    await page.goto(`/entry?bust=${Date.now()}`);
    await scoreHole(page, 1, [ANN, BEA], () => 0);
    await expect(page.getByText(/\bSaved\b/).first()).toBeVisible({ timeout: 30_000 });

    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(page.locator("main")).toContainText("· level");
    await page.locator("summary", { hasText: /^More:/ }).click();
    await page.getByRole("button", { name: "Off handicaps" }).click();
    const ask = page.getByRole("alert").filter({ hasText: "re-scores" });
    await expect(ask, "the switch did nothing and said nothing").toContainText(
      "2 cards already have scores. Playing off handicaps re-scores them",
    );
    await ask.getByRole("button", { name: "Change it" }).click();
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Off handicaps" })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    // And the round itself says so, read fresh.
    await page.goto(`/entry?bust=${Date.now()}`);
    await expect(page.locator("main")).toContainText("· off handicaps");
  });

  test("modified stableford, net, two players", async ({ page }) => {
    await setUp(page, "Modified Stableford", true, [ANN, BEA]);
    await scoreEveryHole(page, 1);
    const text = await roundScreen(page);
    // Ten shots on stroke index 1 to 10. Bea pars everything: ten net birdies
    // at 2 points, 20. Ann loses a point on the 3rd (index 11, no shot) and
    // holds net par on the 6th (index 5, a shot): nine net birdies less one, 17.
    // Columns on the round screen: gross, points — the handicaps are behind
    // More and the holes are on the card (2026-10-06).
    expect(text).not.toMatch(/Nothing to rank here yet/);
    const bea = text.search(new RegExp(`${BEA}\\s+72\\s+20\\b`));
    const ann = text.search(new RegExp(`${ANN}\\s+74\\s+17\\b`));
    expect([bea, ann], "a row is missing or wrong").not.toContain(-1);
    expect(ann, "fewer points ranked first").toBeGreaterThan(bea);
    // The figure the table is RANKED on must be on the phone, not past its
    // edge behind a sideways scroll — the first walk found it there.
    const points = await page.getByRole("columnheader", { name: "Points" }).boundingBox();
    const width = page.viewportSize()!.width;
    expect(points, "no Points column").not.toBeNull();
    expect(points!.x + points!.width, "Points is off the edge of the phone").toBeLessThanOrEqual(width);
  });

  test("four-ball, net, four players", async ({ page }) => {
    await setUp(page, "Four-Ball", true, [ANN, BEA, CAT, DOT]);
    await scoreEveryHole(page, 2);
    await roundScreen(page);
    await expect(page.locator("[data-match-line]")).toHaveText(`${CAT} & ${DOT} won 2&1`);
    // A side's round is kept on one phone, so More offers no friends' code:
    // the code's surface has no side's card, and its promise would be false.
    const more = page.locator("summary", { hasText: /^More:/ });
    await expect(more).toBeVisible();
    await expect(more, "a four-ball offers a code nobody can score with").not.toContainText("Friends");
  });

  test("a four-ball played for $10 a man settles man to man", async ({ page }) => {
    /**
     * Ann & Bea drop a shot each on the 3rd and 6th; everything else is par.
     * Cat & Dot win those two holes and halve the rest: 2 up with one to
     * play after the 17th, so won 2&1. "The match" at $10 a man: each loser
     * pays a winner $10 — Ann -$10, Bea -$10, Cat +$10, Dot +$10.
     */
    await setUp(page, "Four-Ball", false, [ANN, BEA, CAT, DOT], { game: "The match", stake: "10" });
    await scoreEveryHole(page, 2);
    await roundScreen(page);
    await expect(page.locator("[data-match-line]")).toHaveText(`${CAT} & ${DOT} won 2&1`);
    await page.goto(`/group-games?bust=${Date.now()}`);
    const positions = (await page.getByRole("region", { name: "Where the money ends up" }).locator("[data-position]").allInnerTexts())
      .map((p) => p.replace(/\s+/g, " ").trim())
      .sort();
    expect(positions).toEqual([`${ANN} −$10.00`, `${BEA} −$10.00`, `${CAT} +$10.00`, `${DOT} +$10.00`].sort());
  });

  test("foursomes, gross, four players", async ({ page }) => {
    await setUp(page, "Foursomes", false, [ANN, BEA, CAT, DOT]);
    await scoreEveryHole(page, 1);
    await roundScreen(page);
    await expect(page.locator("[data-match-line]")).toHaveText(`${CAT} & ${DOT} won 2&1`);
  });
});
