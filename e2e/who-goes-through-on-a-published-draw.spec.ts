import type { Locator, Page, TestInfo } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { defaultClubZone } from "./club-zone";
import { openCorrectionFor } from "./committee-correction";
import { RoundsScreen } from "./console/rounds";
import { live } from "./live";
import { overflowing, pageSidewaysPx } from "./overflow";
import { NAMES, addDays, centre, dayIn, dropClub, gotoStages, makeClub, makeEvent, memberSession, openRound, prisma, saidBeside, signIn, signInWith } from "./rounds-fixture";

/**
 * THE ORGANIZER CHANGES HOW MANY GO THROUGH ONCE THE DRAW IS OUT (golf's rulings of 20 Dec 2026).
 *
 * Eight play a round the club scores by hand. It is closed, Top 4 is out to the players, and no tie has a result. The app never holds
 * the scores of such a round, so the draw is by handicap, lowest first. The order of entry is not the order of handicap, so the right
 * names are not there by luck. Best first:
 *
 *   1st  Mirela Szántó       3.2   entered 6th        5th  Ffion Arkwright-Delacroix  12.6   entered 1st
 *   2nd  Tomás Ó Briain      5.7   entered 2nd        6th  Prue Fairweather           15.9   entered 8th
 *   3rd  Dex Okonkwo-Hale    8.1   entered 7th        7th  Kiri Waititi-Moss          18.3   entered 3rd
 *   4th  Bea Lindqvist      10.4   entered 4th        8th  Oswin Pargeter             21.4   entered 5th
 *
 * Best plays worst. Of four: 1st v 4th and 2nd v 3rd. Of eight: 1st v 8th, 4th v 5th, 3rd v 6th, 2nd v 7th. By order of entry not one
 * of those six ties would be there.
 *
 *   Top 4 to Top 8   taken, and the whole answer is read where the press was
 *   and back again   taken the same way, so the press refused next is the very one that was taken
 *   a tie is won     Top 4 to Top 8 is REFUSED where the press was, the screen goes back to Top 4, and the draw has not moved
 *   it is taken back the same press is taken again
 *
 * THE THREE SCREENS IT SPEAKS ON, each in both tests or one: the knockout's card on Rounds & formats (the first test), the Draw line of
 * the redesigned Rounds & formats (the second, reached at its building address), and the Bracket, which says what the draw is made on
 * (both). Widths are the projects': 320 (small-phone), 393 (phone) and 1280 (desktop). In the first test the player whose opponent
 * changes reads it on the Board, and anybody with the public link reads the new ties.
 *
 * Golf's cases on real rows: `who-goes-through-once-a-tie-has-a-result.audit.test.ts`. Each test has its own club (`zz-goes-through-*`),
 * invented names, deleted in `finally`. Saves go through the app, so the service worker is blocked.
 */
/** Places in `NAMES` (and so in the order of entry), lowest handicap first, and the handicaps. */
const BEST_FIRST = [5, 1, 6, 3, 0, 7, 2, 4];
const HANDICAPS = [3.2, 5.7, 8.1, 10.4, 12.6, 15.9, 18.3, 21.4];
type Pair = readonly [string, string];
/** Written out from the table above, in the order they stand in the draw. */
const TOP_4: readonly Pair[] = [[NAMES[5], NAMES[3]], [NAMES[1], NAMES[6]]];
const TOP_8: readonly Pair[] = [[NAMES[5], NAMES[4]], [NAMES[3], NAMES[0]], [NAMES[6], NAMES[7]], [NAMES[1], NAMES[2]]];
/** The second tie of the four: the one that is played, and who wins it. The winner is also the player whose phone is looked at. */
const PLAYED = 1;
const ME = 1;
const [WINNER, LOSER] = TOP_4[PLAYED];
const NEW_OPPONENT = NAMES[2];

/** The words are what is tested, so they are written here and not imported. */
const CHANGED =
  "The draw has changed. Round 1 was scored by hand, so it takes the players by handicap, lowest first. Check on the Bracket that the right ones are in it, then tell the players.";
const REFUSED = "This knockout has results, so who goes through was not changed. Clear the results on the Bracket first.";
const MADE_ON = "Round 1 is scored by hand, so the draw is by handicap, lowest first.";
/** On the record it has no instruction in it: that was for the person who pressed. */
const recorded = (now: number, was: number) =>
  `The knockout now takes the top ${now} overall. It was the top ${was}. The draw has changed. Round 1 was scored by hand, so it takes the players by handicap, lowest first.`;

const named = ([a, b]: Pair) => `${a} v ${b}`;

async function topFourIsOut(mark: string) {
  const club = await makeClub(mark);
  const today = dayIn(defaultClubZone());
  const { event, stages, players } = await makeEvent(club, "Autumn Knockout", {
    status: "live",
    stages: [
      { type: "Stroke Play Round", format: "Other (scored by hand)", scoringBasis: "gross", playedOn: addDays(today, -1) },
      { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross", playedOn: today },
    ],
    players: NAMES.length,
    event: { shape: "series", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
  });
  for (const [place, entered] of BEST_FIRST.entries()) {
    await prisma.player.update({ where: { id: players[entered].id }, data: { handicap: HANDICAPS[place], handicapSource: "manual" } });
  }
  await prisma.stage.update({ where: { id: stages[0].id }, data: { closedAt: new Date(Date.now() - 24 * 60 * 60 * 1000) } });
  // As closing the round writes it: who is in it, best first, and the number it was made with.
  const four = BEST_FIRST.slice(0, 4).map((entered) => players[entered].id);
  await prisma.event.update({ where: { id: event.id }, data: { bracketDraw: JSON.stringify([...four, { by: "overall", top: 4 }]) } });
  // On a live tournament who goes through is fixed until a committee correction is open.
  await openCorrectionFor(prisma, event.id, "rounds");
  const member = await memberSession(event.id, players[ME].email, players[ME].name);
  await prisma.user.updateMany({ where: { email: { startsWith: mark } }, data: { emailVerifiedAt: new Date() } });
  return { club, eventId: event.id, shareToken: event.shareToken, knockout: stages[1].id, member: member.session };
}

/** One press that saves, and the whole of its answer. */
async function andItsAnswer(page: Page, press: () => Promise<unknown>) {
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), { timeout: 20_000 });
  await press();
  await (await answered).finished();
}

const stored = (eventId: string) =>
  prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { qualifyMode: true, qualifyOverall: true, bracketDraw: true, bracketWinners: { select: { key: true, winnerId: true } } } });

async function keepPicture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** Nothing runs off the side, on the screen as it stands: never a reload here, which would take the answer with it. */
async function nothingRunsOffTheSide(page: Page, where: string) {
  expect(await pageSidewaysPx(page), `${where}: the page scrolls sideways`).toBeLessThanOrEqual(0);
  expect(await overflowing(page), `${where}: something runs past the edge`).toEqual([]);
}

const EVERY_LINE = "every line can be read";
/**
 * Read without moving the page: every line of it is on the screen with nothing over it. Being inside the window is not enough: the
 * console's own bar sits over the top of it. Soft, so the walk goes on and says it of each answer: the test fails all the same.
 */
async function allOnTheScreen(words: Locator, where: string) {
  const read = () =>
    words.evaluate((el, whole) => {
      const lines: DOMRect[] = [];
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        lines.push(...[...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0));
      }
      const seen = lines.filter((r) => el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).length;
      return lines.length > 0 && seen === lines.length ? whole : `${seen} of its ${lines.length} lines can be read`;
    }, EVERY_LINE);
  await expect.configure({ soft: true }).poll(read, { message: `${where}: it is not all on the screen`, timeout: 5_000 }).toBe(EVERY_LINE);
}

/** The organizer's Bracket: what the draw is made on, the ties to play, and the names in every tie of the first round, in order. */
async function theBracketHas(desk: Page, testInfo: TestInfo, when: string, draw: readonly Pair[], toPlay: readonly Pair[] = draw) {
  await desk.goto(`/bracket?bust=${Date.now()}`);
  const main = desk.getByRole("main");
  await expect(main.getByRole("heading", { name: "To play", level: 2 })).toBeVisible({ timeout: 30_000 });
  const madeOn = main.getByText(MADE_ON);
  await expect(madeOn, `${when}: the Bracket does not say what the draw is made on`).toBeVisible();
  await allOnTheScreen(madeOn, `${when}, the Bracket's sentence`);
  for (const pair of toPlay) {
    await expect(main.getByRole("form", { name: `Result, ${named(pair)}`, exact: true }), `${when}: ${named(pair)} is not there to play`).toBeVisible();
  }
  await expect(main.getByRole("form", { name: /^Result, / }), `${when}: the ties to play`).toHaveCount(toPlay.length);
  await nothingRunsOffTheSide(desk, `${when}, the Bracket`);
  await keepPicture(desk, testInfo, `bracket ${when}`);
  const tab = main.getByRole("tab", { name: "The draw", exact: true });
  await live(tab);
  await tab.click();
  for (const [i, pair] of draw.entries()) {
    await expect(main.locator(`[data-tie="winners-0-${i}"] .bracket-name`), `${when}: tie ${i + 1} of the draw`).toHaveText([...pair]);
  }
  await expect(main.locator('[data-tie^="winners-0-"]'), `${when}: the ties of the first round`).toHaveCount(draw.length);
}

/** The second tie is won, on the Bracket's To play. */
async function theTieIsWon(desk: Page, eventId: string) {
  await desk.goto(`/bracket?bust=${Date.now()}`);
  const main = desk.getByRole("main");
  const tie = main.getByRole("form", { name: `Result, ${named(TOP_4[PLAYED])}`, exact: true });
  const won = tie.getByRole("radio", { name: `${WINNER} won`, exact: true });
  await expect(won).toBeVisible({ timeout: 30_000 });
  await live(won);
  // Pressed by its words, as a person does.
  await tie.getByText(`${WINNER} won`, { exact: true }).click();
  await expect(won).toBeChecked();
  await andItsAnswer(desk, () => tie.getByRole("button", { name: "Record result", exact: true }).click());
  await expect(main.getByRole("list", { name: "Just recorded" })).toContainText(`${WINNER} beat ${LOSER}`);
  expect((await stored(eventId)).bracketWinners, "one tie has a result").toHaveLength(1);
}

/** And taken back, on the draw: the winner's name pressed again. */
async function theResultIsTakenBack(desk: Page, eventId: string) {
  await desk.goto(`/bracket?view=draw&bust=${Date.now()}`);
  const seat = desk.getByRole("main").locator(`[data-tie="winners-0-${PLAYED}"]`).getByRole("button").filter({ hasText: WINNER });
  await expect(seat, "the draw does not show who won").toContainText("won", { timeout: 30_000 });
  await live(seat);
  await andItsAnswer(desk, () => seat.click());
  await expect.poll(async () => (await stored(eventId)).bracketWinners.length, { message: "the result was not taken back" }).toBe(0);
}

/** The record has a line for each change that was taken and none for the one refused, and never the instruction. */
async function recentChangesHas(desk: Page) {
  await desk.goto(`/reports?bust=${Date.now()}`);
  const record = desk.getByRole("main").getByRole("region", { name: "Recent changes", exact: true });
  const lines = (words: string) => record.getByRole("listitem").filter({ hasText: words });
  await expect(lines(recorded(8, 4)), "Top 4 to Top 8 was taken twice").toHaveCount(2, { timeout: 30_000 });
  await expect(lines(recorded(4, 8)), "Top 8 to Top 4 was taken once").toHaveCount(1);
  await expect(lines("The knockout now takes"), "a change that was refused is on the record").toHaveCount(3);
  await expect(lines("tell the players"), "the record tells its reader to do something").toHaveCount(0);
}

/** What one screen lets the organizer do: choose a number and press, and be told. */
interface WhereItIsPressed {
  takes: (top: number, when: string) => Promise<void>;
  refuses: (top: number, stands: number, when: string) => Promise<void>;
}

/** The whole of it, from Top 4 out to Top 8 out, with the press on one screen. `seen` is what the others see after each change. */
async function theWalk(desk: Page, testInfo: TestInfo, eventId: string, press: WhereItIsPressed, seen: (when: string, opponent: string, draw: readonly Pair[]) => Promise<void>) {
  await test.step("Top 4 is out", async () => {
    await theBracketHas(desk, testInfo, "before", TOP_4);
    await seen("before", LOSER, TOP_4);
  });
  await test.step("Top 4 to Top 8, no tie has a result: taken, and read where the press was", async () => {
    await press.takes(8, "Top 8");
    await theBracketHas(desk, testInfo, "Top 8", TOP_8);
    await seen("Top 8", NEW_OPPONENT, TOP_8);
  });
  await test.step("and back to Top 4: the first draw again", async () => {
    await press.takes(4, "Top 4 again");
    await theBracketHas(desk, testInfo, "Top 4 again", TOP_4);
  });
  await test.step("a tie is won, and Top 4 to Top 8 is refused: the draw and the result stand", async () => {
    await theTieIsWon(desk, eventId);
    const before = await stored(eventId);
    await press.refuses(8, 4, "a tie won");
    expect(await stored(eventId), "the number, the draw or the result moved").toEqual(before);
    await theBracketHas(desk, testInfo, "refused", TOP_4, TOP_4.filter((_, i) => i !== PLAYED));
  });
  await test.step("the result is taken back, and the same press is taken", async () => {
    await theResultIsTakenBack(desk, eventId);
    await press.takes(8, "Top 8 at last");
    await theBracketHas(desk, testInfo, "Top 8 at last", TOP_8);
    await seen("Top 8 at last", NEW_OPPONENT, TOP_8);
  });
  await test.step("Recent changes", () => recentChangesHas(desk));
}

/** TODAY'S ROUNDS & FORMATS: the knockout's card, "Top" beside Overall. The box saves as it is left, and Enter leaves it. */
function theKnockoutsCard(desk: Page, testInfo: TestInfo, knockout: string): WhereItIsPressed {
  const choose = async (top: number, from: number) => {
    await gotoStages(desk);
    const card = await openRound(desk, knockout);
    const box = card.getByRole("spinbutton", { name: "Top", exact: true });
    await expect(box, "the number on the screen is not the one stored").toHaveValue(String(from));
    await expect(box, "the number is fixed though a correction is open").toBeEnabled();
    await live(box);
    await centre(box);
    await box.fill(String(top));
    await andItsAnswer(desk, () => box.press("Enter"));
    return { card, box, answer: card.getByRole("status").filter({ hasText: /^The draw has changed/ }) };
  };
  return {
    takes: async (top, when) => {
      const { box, answer } = await choose(top, top === 8 ? 4 : 8);
      await expect(answer, `${when}: the answer is not on the knockout's card`).toHaveText(CHANGED, { timeout: 20_000 });
      // The first round's line says what goes into the next once the screen is drawn again: the answer is still there then.
      await expect(desk.getByRole("main"), `${when}: the screen was never drawn again`).toContainText(`Into Round 2: top ${top} overall`, { timeout: 20_000 });
      await expect(box).toBeEnabled();
      await expect(answer, `${when}: the answer went when the screen was drawn again`).toHaveText(CHANGED);
      await saidBeside(answer, box, `${when}, how many go through`);
      await allOnTheScreen(answer, `${when}, the answer on the card`);
      await nothingRunsOffTheSide(desk, `${when}, Rounds & formats`);
      await keepPicture(desk, testInfo, `card ${when}`);
    },
    refuses: async (top, stands, when) => {
      const { card, box, answer } = await choose(top, stands);
      const refused = card.getByRole("alert");
      await expect(refused, `${when}: who goes through was changed though a tie has a result`).toHaveText(REFUSED, { timeout: 20_000 });
      await expect(box, `${when}: the refused number is still in the box`).toHaveValue(String(stands));
      await expect(answer, `${when}: refused, and told the draw changed`).toHaveCount(0);
      await saidBeside(refused, box, `${when}, how many go through`);
      await allOnTheScreen(refused, `${when}, the refusal on the card`);
      await nothingRunsOffTheSide(desk, `${when}, Rounds & formats`);
      await keepPicture(desk, testInfo, `card ${when}`);
    },
  };
}

test("Top 4 becomes Top 8 on the knockout's card: the organizer, the player and the public read the new draw, and a result refuses it", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const mark = `zz-goes-through-card-${testInfo.project.name}`;
  const errors: string[] = [];
  const organizer = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const player = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  const anybody = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
  try {
    const t = await topFourIsOut(mark);
    await signIn(organizer, baseURL!, t.club, t.eventId);
    await signInWith(player, baseURL!, t.member, t.eventId);
    const desk = await organizer.newPage();
    watchPageErrors(desk, errors, "organizer");
    const phone = await player.newPage();
    watchPageErrors(phone, errors, "player");
    const visitor = await anybody.newPage();
    watchPageErrors(visitor, errors, "public board");
    await theWalk(desk, testInfo, t.eventId, theKnockoutsCard(desk, testInfo, t.knockout), async (when, opponent, draw) => {
      await phone.goto(`/me/board?bust=${Date.now()}`);
      const board = phone.getByRole("main");
      await expect(board.getByRole("heading", { name: "Board", level: 1 })).toBeVisible({ timeout: 30_000 });
      await expect(board.getByRole("region", { name: "Your tie" }), `${when}: the player reads who they play`).toContainText(`v ${opponent}`);
      await expect(board.getByText(/tell the players/), `${when}: the organizer's sentence is on the player's screen`).toHaveCount(0);
      await keepPicture(phone, testInfo, `player ${when}`);
      await visitor.goto(`/live/${t.shareToken}?bust=${Date.now()}`);
      await expect(visitor.getByRole("heading", { name: "Autumn Knockout", level: 1 })).toBeVisible({ timeout: 30_000 });
      await expect(visitor.getByRole("region", { name: "Still to play" }).getByRole("listitem"), `${when}: the ties on the public board`).toHaveText(draw.map(named));
      await keepPicture(visitor, testInfo, `public ${when}`);
    });
    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await closeAll(organizer, player, anybody);
    await dropClub(mark);
  }
});

test.describe("@redesign the Draw line of Rounds & formats, with the draw out", () => {
  /** THE REDESIGNED ROUNDS & FORMATS: the Draw line, its box and its Save in the dock. */
  function theDrawLine(desk: Page, testInfo: TestInfo): WhereItIsPressed {
    const rounds = new RoundsScreen(desk);
    const choose = async (top: number, from: number) => {
      await rounds.open();
      await expect(rounds.row("draw"), "the number on the screen is not the one stored").toContainText(`The top ${from}`);
      const box = (await rounds.change("draw")).getByLabel("How many go through", { exact: true });
      await expect(box).toHaveValue(String(from));
      await box.fill(String(top));
      await andItsAnswer(desk, () => rounds.save("Save the draw").click());
      return box;
    };
    return {
      takes: async (top, when) => {
        await choose(top, top === 8 ? 4 : 8);
        await expect(rounds.said(), `${when}: the answer is not on the card`).toHaveText(`The draw is saved. ${CHANGED}`, { timeout: 20_000 });
        await expect(rounds.row("draw"), `${when}: the line does not show the new number`).toContainText(`The top ${top}`);
        // What decides the draw is the Bracket's own sentence: Round 1 was scored by hand, so by handicap, never "the standings".
        await expect(rounds.row("draw"), `${when}: the Draw line does not say what the Bracket says decides the draw`).toContainText(MADE_ON.replace(/\.$/, ""));
        await expect(rounds.row("draw"), `${when}: the Draw line still says the standings decide it`).not.toContainText("standings");
        await allOnTheScreen(rounds.said(), `${when}, the answer on the new card`);
        await nothingRunsOffTheSide(desk, `${when}, the new Rounds & formats`);
        await keepPicture(desk, testInfo, `new card ${when}`);
        await rounds.reload();
        await expect(rounds.row("draw"), `${when}: a fresh load does not show the new number`).toContainText(`The top ${top}`);
      },
      refuses: async (top, stands, when) => {
        const box = await choose(top, stands);
        await expect(rounds.refusal(), `${when}: who goes through was changed though a tie has a result`).toContainText(REFUSED, { timeout: 20_000 });
        await allOnTheScreen(rounds.refusal(), `${when}, the refusal over the Save`);
        await nothingRunsOffTheSide(desk, `${when}, the new Rounds & formats`);
        await keepPicture(desk, testInfo, `new card ${when}`);
        // What was chosen waits in the open line; let go of, the line says what the club holds.
        await expect(box).toHaveValue(String(top));
        await rounds.dock().getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(rounds.row("draw"), `${when}: the refused number is still on the line`).toContainText(`The top ${stands}`);
      },
    };
  }

  test("Top 4 becomes Top 8 on the Draw line: the answer is read there, and a result refuses it", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const mark = `zz-goes-through-line-${testInfo.project.name}`;
    const errors: string[] = [];
    const organizer = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block" });
    try {
      const t = await topFourIsOut(mark);
      await signIn(organizer, baseURL!, t.club, t.eventId);
      const desk = await organizer.newPage();
      watchPageErrors(desk, errors, "organizer");
      await theWalk(desk, testInfo, t.eventId, theDrawLine(desk, testInfo), async () => {});
      expect(errors, "a screen threw").toEqual([]);
    } finally {
      await closeAll(organizer);
      await dropClub(mark);
    }
  });
});
