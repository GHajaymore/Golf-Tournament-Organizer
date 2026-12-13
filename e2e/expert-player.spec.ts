import type { TestInfo } from "@playwright/test";
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { pressRadio } from "./press-radio";
import { scoreFor, tileOf } from "./score-pad";
import { innerTextsOf } from "./firefox-two-worlds";
import { ScoreEntryPage } from "./console/scoreEntry";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, dayIn, type Club } from "./rounds-fixture";

/**
 * THE PLAYER EXPERT (12 Dec 2026): A STABLEFORD ON TWO PHONES, AND A FOUR-BALL CARD AT THE DESK, EVERY FIGURE WORKED BY HAND
 * TWICE BEFORE THE TEST WAS WRITTEN (the script and its second reading, by two routes, never the app's own arithmetic).
 *
 * What a PLAYER SEES on the phone is what is asserted, with the signal lost and back where the script says so; the database is
 * read beside the screen, never instead of it. Every amount, handicap and score below is a literal with its working beside it.
 *
 * FOUR TESTS, each with its own throwaway club (`zz-xp1-*` .. `zz-xp4-*`), invented names, `@example.invalid`, dropped in a `finally`:
 *   1  PART A, the day. A Stableford on two phones: Bea on "Me", Ann on "Group (4)", a pick-up pressed on three cards, Bea's
 *      signal lost and back (hole 7 changed while she was out: her 4 against the 5 Ann's phone stored, and only that hole asked
 *      about), Keep mine,
 *      the gross skins pot with seventeen holes in (provisional, nothing owed anywhere), then the close: places and the countback
 *      that parted the tie, the skins and each person's own Money screen.
 *   2  CONTROL C1, "Use theirs": the same lost signal, the other answer. Hole 7 is the 5 that was stored, and hole 8, which
 *      nobody else scored, keeps her 6 (it was dropped until 13 Dec 2026: the two whole cards were put to her).
 *   3  CONTROL C2, a score HOLED in exactly the pick-up figure. Written red (the phones sent the number only, so a 6
 *      holed on a par 4 with no stroke reads as a pick-up: Rule 3.3b, Rule 21.1b). Its own test, so the day above can go green. The phones have
 *      said which it was since the pick-up mark (A063), so this is green now and stands as the proof of it.
 *      NOT WEAKENED: the screen and the skin are both asserted as the Rules read them (expect.soft, so both are reported).
 *   4  PART B, the four-ball card at the desk (zz Pairs Medal, Four-Ball, net, 85 percent): three sides made on Teams & pairs, one
 *      partner withdrawn, three cards entered, the board.
 *
 * THE COURSE (both parts): par 72, rating 71.3, slope 128.
 *   par   4 5 3 4 4 4 3 4 5 | 4 4 3 4 5 4 3 4 5
 *   index 7 3 11 1 15 5 17 9 13 | 8 4 12 2 16 6 18 10 14
 *
 * THE PLAYING HANDICAPS (course handicap exact = Index x 128 / 113 + (71.3 - 72); the allowance is taken of the exact figure and
 * rounded ONCE):
 *   Part A, 95 percent:  Ann 12.4 -> 14.0460 - 0.7 = 13.3460 x .95 = 12.6787 -> 13;  Bea 19.6 -> 22.2018 - 0.7 = 21.5018 x .95 = 20.4267 -> 20;
 *                        Cat 5.5 -> 6.2301 - 0.7 = 5.5301 x .95 = 5.2536 -> 5;      Dan 27.9 -> 31.6035 - 0.7 = 30.9035 x .95 = 29.3584 -> 29.
 *   Part B, 85 percent:  Ann 11.3441 -> 11;  Bea 18.2765 -> 18;  Cat 4.7006 -> 5;  Dan 26.2680 -> 26;  Eve 9.0 -> 10.1947 - 0.7 = 9.4947 x .85 = 8.0705 -> 8;
 *                        Fay 15.0 -> 16.9912 - 0.7 = 16.2912 x .85 = 13.8475 -> 14 (until she withdraws).
 *   Hole 4 is index 1: Ann 1 stroke, Bea 2 (20 is 18 and 2), Cat 1, Dan 2.
 *
 * STABLEFORD (Part A): points = par + 2 + strokes - gross, never below 0; a pick-up scores 0 and is stored as par + 2 + strokes there
 * (Ann hole 5: 4 + 2 + 0 = 6; Dan 4 + 2 + 1 = 7; Bea hole 3: 3 + 2 + 1 = 6 and hole 5: 7). The points, hole by hole, are the A8 table in POINTS below.
 *   Ann 21 + 20 = 41, Bea 15 + 17 = 32, Cat 15 + 17 = 32, Dan 12 + 19 = 31.
 *   The running Gross on a phone says "–" from the first hole picked up, as the closed board does (only Cat holed every hole, 83; Rule 3.3c).
 *   What each card adds up to with the pick-up figures in, which no screen shows for the other three: Ann 40 + 40 = 80, Bea 49 + 47 = 96, Cat 44 + 39 = 83, Dan 58 + 49 = 107.
 *   Bea and Cat are level on 32 and on the last nine (17 each): parted on the last SIX, holes 13 to 18: Bea 2+2+2+2+2+2 = 12, Cat 2+2+2+2+2+1 = 11.
 *
 * THE GROSS SKINS (Part A): lowest gross among those who HOLED OUT takes the hole, a tie carries, a pick-up is no score.
 *   1 and 2 tie and carry; hole 3 Ann (3) takes three skins; hole 4 Bea (4) one; hole 5 Cat (7, the only one who holed out) one;
 *   6 to 9 tie and carry; hole 10 Cat (4) takes five; 11 to 17 Ann and Cat level every one (seven carries); hole 18 Dan (5) takes eight.
 *   Ann 3, Bea 1, Cat 6, Dan 8 = 18, none unclaimed. Pot 4 x 18.00 = 72.00, 72 / 18 = 4.00 a skin.
 *   Won 12.00, 4.00, 24.00, 32.00. Net of the 18.00: Ann -6.00, Bea -14.00, Cat +6.00, Dan +14.00 (sum 0).
 *   Settle-up, two payments: Bea pays Dan 14.00, Ann pays Cat 6.00.
 *
 * FOUR-BALL (Part B): each ball net, the better one counts: Ann and Bea 30 + 34 = 64 (hole 3 is 2: Ann's 3 less her stroke, Bea's blank is no
 *   score); Cat and Dan 38 + 35 = 73 (Dan's ball counts alone on holes 5, net 5 against Cat's 7, and 18, net 4 against 6); Eve alone 39 + 38 = 77.
 *   On the board: 1st Ann and Bea 64, 8 under; 2nd Cat and Dan 73, 1 over; 3rd Eve 77, 5 over.
 *
 * WHAT IS NOT PROVED, said where it is true:
 *   - The START of the gross skins pot is not proved: a tournament has no press that starts a GROSS pot (the screens offer the net one only),
 *     so the fixture writes that one row. The Prizes screen is then pressed for the buy-in and who paid in. When the gross/net choice is
 *     built, the press replaces `seedGrossPot` below.
 *   - The hole-by-hole POINTS of the A8 table are not drawn anywhere in the app (only the running Thru / Gross / Points on the player's own strip and the
 *     total on the board), so they are checked as that running figure on the two phones, hole after hole, and as the totals on the board.
 *   - A12 and A13 (what a wrong 5, or pick-ups counted as numbers, would have paid) are the wrong answers: the right figures above exclude them.
 *   - B7 (the handicap taken of a rounded figure, or never reduced): the right figures above exclude each.
 *   - Lost signal or a second phone in four-ball: there is no screen for it.
 *   - Part A's close is the committee's tick on Score entry ("Close Round 1" moved there), not the dashboard card.
 */

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const sum = (xs: Iterable<number>) => [...xs].reduce((a, b) => a + b, 0);

/** "-$29.00", "−$2.00", "+$7.33", "32.00" or "+14.00" as cents. */
function cents(text: string): number {
  const m = /([-−+]?)\s?\$?\s?([\d,]+)\.(\d\d)/.exec(text);
  if (!m) throw new Error(`no amount in "${text}"`);
  const n = Number(m[2].replace(/,/g, "")) * 100 + Number(m[3]);
  return m[1] === "-" || m[1] === "−" ? -n : n;
}

const markOf = (n: number, testInfo: TestInfo) => `zz-xp${n}-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;

/** A browser of its own, no service worker (a save spec's rule, and the offline press needs it), no sign-in unless the caller adds one. */
async function newContext(browser: Browser, baseURL: string | undefined, testInfo: TestInfo, laptop = false): Promise<BrowserContext> {
  return browser.newContext({
    ...testInfo.project.use,
    ...(laptop ? { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false } : {}),
    baseURL,
    serviceWorkers: "block",
    storageState: { cookies: [], origins: [] },
  });
}

/** A member's phone: a signed-in player of this tournament, in a context of its own. */
async function playerPhone(browser: Browser, baseURL: string, testInfo: TestInfo, session: string, eventId: string, errors: string[], who: string) {
  const ctx = await newContext(browser, baseURL, testInfo);
  await signInWith(ctx, baseURL, session, eventId);
  const page = await ctx.newPage();
  watchPageErrors(page, errors, who);
  return { ctx, page };
}

/** The one number a player's Money leads with, signed: owed is positive, owing negative, square 0. */
async function leadFigure(page: Page): Promise<number> {
  await page.goto(`/me/money?bust=${Date.now()}`);
  const heading = page.locator("main").getByText(/^You[’']re owed$|^You owe$|^You[’']re square$/).first();
  await expect(heading, "the Money screen does not lead with where I stand").toBeVisible({ timeout: 30_000 });
  const lines = (await page.locator("main").innerText()).split("\n").map((l) => l.trim()).filter(Boolean);
  const at = lines.findIndex((l) => /^You[’']re owed$|^You owe$|^You[’']re square$/.test(l));
  if (/square/i.test(lines[at])) return 0;
  return (/owed/.test(lines[at]) ? 1 : -1) * cents(lines[at + 1]);
}

async function openPrizes(desk: Page, stageId: string) {
  await desk.goto(`/prizes?round=${stageId}&bust=${Date.now()}`);
  await expect(desk.getByRole("heading", { level: 1, name: "Prizes & side games" }), "the Prizes screen has not drawn").toBeVisible({ timeout: 30_000 });
}

/** The close tick on Score entry, as the secretary presses it, answering the one question if it is asked. */
async function closeRound(desk: Page, stageId: string): Promise<string> {
  const screen = new ScoreEntryPage(desk);
  await screen.open(stageId);
  const section = await screen.openClose();
  // The last certified card may already have closed the round (the fold read "Round 1 is closed" when the tick failed); a
  // press on a ticked box REOPENS it, so the press is made only on a round still open.
  const already = (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt !== null;
  if (already) return "closed before the tick";
  await screen.finishedTick(section).click();
  await expect
    .poll(
      async () => {
        const shut = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { closedAt: true } })).closedAt !== null;
        if (await shut()) return true;
        const ask = section.getByRole("group", { name: "Close the round anyway?" });
        // A short press: a question that has gone by the time it is pressed must not hold the poll for the whole wait.
        if (await ask.count()) await ask.getByRole("button", { name: "Close anyway" }).click({ timeout: 5_000 }).catch(() => {});
        return shut();
      },
      { timeout: 120_000, message: "the close tick did not close the round in two minutes" },
    )
    .toBe(true)
    .catch(async (e) => {
      const mine = await prisma.stage.findUnique({ where: { id: stageId }, select: { eventId: true } });
      const all = mine ? await prisma.stage.findMany({ where: { eventId: mine.eventId }, select: { id: true, closedAt: true } }) : [];
      const ticked = await screen.finishedTick(section).isChecked().catch(() => "?");
      throw new Error(
        `${e}\nTHE CLOSE SECTION SAYS: ${flat(await section.innerText().catch(() => "?"))}\nTICK CHECKED: ${ticked}; ASKED FOR ${stageId}; STAGES: ${JSON.stringify(all)}; URL ${desk.url()}`,
      );
    });
  return "closed by the tick";
}

// ── PART A: the event and the cards ────────────────────────────────────────────────────────────────────────────────────────────────

type Key = "ann" | "bea" | "cat" | "dan";
const KEYS: Key[] = ["ann", "bea", "cat", "dan"];
const NAME: Record<Key, string> = { ann: "zz Ann", bea: "zz Bea", cat: "zz Cat", dan: "zz Dan" };
const INDEX: Record<Key, number> = { ann: 12.4, bea: 19.6, cat: 5.5, dan: 27.9 };

/**
 * What was STORED at the end of the day, hole 1 to 18: a pick-up is its figure (par + 2 + strokes there).
 * Ann hole 5 = 6, Bea hole 3 = 6 and hole 5 = 7, Dan hole 5 = 7; Bea's hole 7 is 4 (her own, not the 5 Ann's phone sent).
 */
const CARD: Record<Key, number[]> = {
  ann: [4, 5, 3, 5, 6, 4, 4, 4, 5, 5, 5, 3, 5, 5, 4, 3, 4, 6], // 40 + 40 = 80
  bea: [5, 6, 6, 4, 7, 5, 4, 6, 6, 5, 6, 4, 6, 6, 5, 4, 5, 6], // 49 + 47 = 96
  cat: [4, 5, 4, 5, 7, 4, 6, 4, 5, 4, 5, 3, 5, 5, 4, 3, 4, 6], // 44 + 39 = 83
  dan: [7, 7, 5, 7, 7, 6, 7, 5, 7, 6, 7, 4, 6, 6, 6, 4, 5, 5], // 58 + 49 = 107
};
/** The holes (1-based) that were PICKED UP rather than holed. */
const PICKED: Record<Key, number[]> = { ann: [5], bea: [3, 5], cat: [], dan: [5] };
/** A8: Stableford points hole by hole. */
const POINTS: Record<Key, number[]> = {
  ann: [3, 3, 3, 2, 0, 3, 1, 3, 3, 2, 2, 3, 2, 2, 3, 2, 3, 1], // 21 + 20 = 41
  bea: [2, 2, 0, 4, 0, 2, 2, 1, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2], // 15 + 17 = 32
  cat: [2, 3, 1, 2, 0, 3, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1], // 15 + 17 = 32
  dan: [1, 2, 2, 1, 0, 2, 0, 3, 1, 2, 1, 2, 2, 2, 2, 2, 3, 3], // 12 + 19 = 31
};
const upTo = (xs: number[], n: number) => sum(xs.slice(0, n));
/** The running Gross after hole `n`: none once a hole has been picked up (golf ruling 6: a gross total is a ball holed out on every hole). */
const grossTo = (k: Key, n: number) => (PICKED[k].some((h) => h <= n) ? null : upTo(CARD[k], n));

interface Day {
  club: Club;
  eventId: string;
  stageId: string;
  courseId: string;
  ids: Record<Key, string>;
  sessions: Record<Key, string>;
}

/**
 * THE SATURDAY STABLEFORD: one stroke play round, format Stableford, 18 holes, one group of four on a PUBLISHED tee sheet,
 * each player entering their own, players may enter and submit hole by hole. The gross skins pot is written here (see the header).
 * `cards`: cards already in (the controls start late in the day). `entrants`: the four are already in the pot at 18.00.
 */
async function buildDay(mark: string, today: string, opts: { cards?: Partial<Record<Key, (number | null)[]>>; entrants?: boolean } = {}): Promise<Day> {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const made = await makeEvent(club, "Saturday Stableford", {
    status: "live",
    stages: [{ type: "Stroke Play Round", format: "Stableford", scoringBasis: "net", playedOn: today }],
    players: 0,
    event: {
      launchedAt: new Date(),
      moneyMode: "split",
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      scoreApproval: "players",
    },
  });
  const eventId = made.event.id;
  const stageId = made.stages[0].id;
  // The tees: rating 71.3 and slope 128 on a par 72 card.
  const course = await prisma.course.create({
    data: {
      organizationId: club.orgId,
      name: `${mark} Hollins Moss`,
      pars: JSON.stringify(PARS),
      strokeIndex: JSON.stringify(SI),
      yards: JSON.stringify(new Array(18).fill(380)),
    },
  });
  const tee = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71.3, slopeRating: 128, par: 72 } });
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  await prisma.event.update({ where: { id: eventId }, data: { courseId: course.id, course: course.name, defaultTeeId: tee.id } });

  const ids = {} as Record<Key, string>;
  for (const [i, k] of KEYS.entries()) {
    ids[k] = (
      await prisma.player.create({
        data: { eventId, name: NAME[k], email: `${mark}-${k}@example.invalid`, handicap: INDEX[k], seed: i + 1, status: "confirmed" },
      })
    ).id;
  }
  // The tee sheet, published: one group of four. Without it there is no Group view.
  await prisma.stage.update({
    where: { id: stageId },
    data: {
      scoreKeeping: "each",
      teeSheetPublished: true,
      teeSheet: JSON.stringify({
        savedAt: new Date().toISOString(),
        startType: "tee",
        groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: KEYS.map((k) => ids[k]) }],
      }),
    },
  });
  if (opts.cards) {
    for (const k of KEYS) {
      const strokes = opts.cards[k];
      // Filed as a phone files it: the figures, and what was said of each hole (`Scorecard.pickUpMarks`). Without the mark a 6 is a score.
      const marks = strokes?.map((v, i) => (v === null ? null : PICKED[k].includes(i + 1)));
      if (strokes) await prisma.scorecard.create({ data: { eventId, stageId, playerId: ids[k], strokes: JSON.stringify(strokes), pickUpMarks: JSON.stringify(marks), status: "entered" } });
    }
  }
  // THE GROSS SKINS POT, FULL 18, NO BUY-IN AND NOBODY IN IT. No screen in a tournament starts a GROSS pot (the Prizes screen offers the net
  // one only), so the fixture writes the row. When the gross/net choice is built, the press replaces this row.
  await prisma.skinsPot.create({
    data: {
      eventId,
      stageId,
      net: false,
      scope: "full",
      groupKey: "",
      buyInCents: opts.entrants ? 1800 : 0,
      ...(opts.entrants ? { entrants: { create: KEYS.map((k) => ({ playerId: ids[k], confirmed: true })) } } : {}),
    },
  });
  const sessions = {} as Record<Key, string>;
  for (const k of KEYS) sessions[k] = (await memberSession(eventId, `${mark}-${k}@example.invalid`, NAME[k])).session;
  return { club, eventId, stageId, courseId: course.id, ids, sessions };
}

async function dropDay(mark: string, courseId?: string) {
  if (courseId) await prisma.tee.deleteMany({ where: { courseId } }).catch(() => undefined);
  await dropClub(mark);
  if (courseId) await prisma.course.deleteMany({ where: { id: courseId } }).catch(() => undefined);
}

/** The card the server holds for one player, hole 1 to 18. */
async function storedCard(day: Day, k: Key): Promise<(number | null)[]> {
  const row = await prisma.scorecard.findFirst({ where: { stageId: day.stageId, playerId: day.ids[k] }, select: { strokes: true } });
  return row ? (JSON.parse(row.strokes) as (number | null)[]) : [];
}

// ── the phone's screens ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
/** Solo card: the pad for one hole. */
const holePad = (page: Page, hole: number) => page.getByRole("group", { name: `Score for hole ${hole}`, exact: true });
/** The group card (C2b): one tile a player, "zz Ann, hole 5, par 4: 6, double bogey, receives 1 shot", and one pad for whoever is lit. */
const rowScore = (page: Page, who: Key, hole: number, said: string) =>
  page.getByRole("button", { name: new RegExp(`^${NAME[who]}, hole ${hole}(, par \\d+)?: ${said.replace(/ strokes$/, "")}(,|$)`) });
const rowAnyScore = (page: Page, who: Key, hole: number) => tileOf(page, NAME[who], hole);
const statusLine = (page: Page) => page.locator('[role="status"]').first();

/** The running Thru, Gross and Points on the strip above the card, as a player reads them. */
async function stripOf(page: Page): Promise<{ thru: string; gross: string; points: string }> {
  try {
    const section = page.locator("section.card").filter({ has: page.getByText("Thru", { exact: true }) }).first();
    const lines = (await section.innerText()).split("\n").map((s) => s.trim()).filter(Boolean);
    const at = (label: string) => {
      const i = lines.findIndex((l) => l.toLowerCase() === label);
      return i < 0 ? "" : (lines[i + 1] ?? "");
    };
    return { thru: at("thru"), gross: at("gross"), points: at("points") };
  } catch {
    return { thru: "", gross: "", points: "" };
  }
}
async function expectStrip(page: Page, thru: number, gross: number | null, points: number, why: string) {
  await expect
    .poll(() => stripOf(page), { timeout: 20_000, message: `${why}: the Thru / Gross / Points strip` })
    .toEqual({ thru: String(thru), gross: gross === null ? "–" : String(gross), points: String(points) });
}

/** BEA'S PAD (the one-press pad): press the key with the number, once the card has settled on the hole. */
async function padPress(page: Page, hole: number, strokes: number) {
  const key = holePad(page, hole).getByRole("button", { name: new RegExp(`^${strokes}\\s*\\D`) });
  await expect(key, `the pad for hole ${hole} has no ${strokes} key`).toBeEnabled({ timeout: 20_000 });
  await expect(key, `the pad for hole ${hole} is still holding taps`).not.toHaveAttribute("aria-disabled", "true", { timeout: 5_000 });
  await key.click();
}
async function soloPickUp(page: Page, who: Key, hole: number) {
  const button = page.getByRole("button", { name: `${NAME[who]} picked up on hole ${hole}`, exact: true });
  await expect(button, `no Picked up on hole ${hole}`).toBeEnabled({ timeout: 20_000 });
  await expect(button).not.toHaveAttribute("aria-disabled", "true", { timeout: 5_000 });
  await button.click();
}

/** THE GROUP CARD: tap the player's name, then the score. The card moves on by itself once all four are in, so either is the answer. */
async function groupScore(page: Page, who: Key, hole: number, score: number) {
  await scoreFor(page, NAME[who], hole, score);
  const answered = rowScore(page, who, hole, `${score} strokes`).or(rowAnyScore(page, who, hole + 1));
  await expect(answered, `${NAME[who]} on hole ${hole} does not read ${score}`).toBeVisible({ timeout: 10_000 });
}
/** Picked up, on the group card: for whoever's name is lit. */
async function groupToggle(page: Page, who: Key, hole: number) {
  await rowAnyScore(page, who, hole).click();
  const toggle = page.getByRole("button", { name: `${NAME[who]} picked up on hole ${hole}`, exact: true });
  await expect(toggle).toBeEnabled({ timeout: 20_000 });
  return toggle;
}
async function onHole(page: Page, hole: number) {
  await expect(rowAnyScore(page, "ann", hole), `Ann's group card is not on hole ${hole}`).toBeVisible({ timeout: 20_000 });
}
/** Its own button in the strip, not Next: the card may have moved on by itself, and Next would then skip a hole. */
async function nextHole(page: Page, to: number) {
  await groupToHole(page, to);
}
async function groupToHole(page: Page, hole: number) {
  await chip(page, hole).click();
  await onHole(page, hole);
}
/** Open the card and choose Group (4), as Ann does after every load. */
async function chooseGroup(page: Page) {
  const group = page.getByRole("radio", { name: /Group \(4\)/ });
  await expect(group, "there is no Group (4) beside Me: the tee sheet is not published to this player").toBeAttached({ timeout: 30_000 });
  await live(group, "Group (4)");
  await pressRadio(group);
}

/** The "changed while you were out of signal" question, as its table reads: hole numbers, Mine, Theirs. */
async function chooserTable(dialog: Locator) {
  const heads = (await innerTextsOf(dialog.locator("thead th"))).slice(1).map((t) => t.split("\n")[0].trim());
  const out: Record<string, string[]> = {};
  const rows = dialog.locator("tbody tr");
  for (let i = 0; i < (await rows.count()); i += 1) {
    const label = (await rows.nth(i).locator("th").innerText()).trim();
    out[label] = (await innerTextsOf(rows.nth(i).locator("td"))).map((t) => t.trim());
  }
  return { holes: heads, mine: out["Mine"] ?? [], theirs: out["Theirs"] ?? [] };
}

/** Bea's phone: signal off, and the page told so as the browser would. */
async function signalOff(ctx: BrowserContext) {
  await ctx.setOffline(true);
}
async function signalOn(ctx: BrowserContext, page: Page) {
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
}

const skinsCardOf = (desk: Page) => desk.locator("div.card", { has: desk.locator(".card-title", { hasText: "Skins — gross" }) }).first();

/** The skins table: name -> { skins, won, net } in cents. */
async function skinsTable(desk: Page) {
  const card = skinsCardOf(desk);
  await expect(card.getByText("4 × $18.00"), "the skins pot has not drawn its four stakes").toBeVisible({ timeout: 30_000 });
  const table = new Map<string, { skins: number; won: number; net: number }>();
  const rows = card.locator("tbody tr");
  for (let i = 0; i < (await rows.count()); i += 1) {
    const tds = await innerTextsOf(rows.nth(i).locator("td"));
    table.set(flat(tds[0]), { skins: Number(flat(tds[1])), won: cents(tds[2]), net: cents(tds[3]) });
  }
  return table;
}

// ── TEST 1: PART A, THE DAY ────────────────────────────────────────────────────────────────────────────────────────────────────────

test("PART A, the player: a Stableford on two phones, a pick-up on three cards, Bea's signal lost and back, the skins and the close", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(900_000);
  const errors: string[] = [];
  const mark = markOf(1, testInfo);
  const today = dayIn("UTC");
  const contexts: BrowserContext[] = [];
  let day: Day | undefined;
  try {
    day = await buildDay(mark, today);
    const { eventId, stageId } = day;

    // The treasurer's desk presses the gross pot's buy-in and who paid in, before the first tee.
    const deskCtx = await newContext(browser, baseURL, testInfo);
    contexts.push(deskCtx);
    await signIn(deskCtx, baseURL!, day.club, eventId);
    const desk = await deskCtx.newPage();
    watchPageErrors(desk, errors, "the desk");
    await openPrizes(desk, stageId);
    const pot = skinsCardOf(desk);
    await expect(pot, "the gross skins pot the fixture wrote is not drawn on Prizes & side games").toBeVisible({ timeout: 20_000 });
    const buyIn = pot.getByLabel(/^Buy-in/);
    await live(buyIn, "the buy-in box");
    await buyIn.fill("18");
    await pot.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(async () => (await prisma.skinsPot.findFirstOrThrow({ where: { stageId, net: false } })).buyInCents, { timeout: 20_000, message: "the buy-in did not save" }).toBe(1800);
    await pot.getByRole("button", { name: "Change", exact: true }).click();
    for (const k of KEYS) {
      const tick = pot.locator("label.radio", { hasText: NAME[k] });
      await tick.click();
      await expect(tick.locator("input"), `${NAME[k]} is not ticked as having paid in`).toBeChecked();
    }
    await pot.getByRole("button", { name: "Save who paid in" }).click();
    await expect(pot.getByText("In the pot — 4 players"), "the pot does not say four are in").toBeVisible({ timeout: 20_000 });
    await expect(pot.getByText("4 × $18.00"), "the pot is not 4 x 18.00").toBeVisible({ timeout: 20_000 });

    // ── THE TWO PHONES ───────────────────────────────────────────────────────────────────────────────────────────────────────────
    const bea = await playerPhone(browser, baseURL!, testInfo, day.sessions.bea, eventId, errors, "Bea's phone");
    const ann = await playerPhone(browser, baseURL!, testInfo, day.sessions.ann, eventId, errors, "Ann's phone");
    contexts.push(bea.ctx, ann.ctx);
    await bea.page.goto(`/me/card?bust=${Date.now()}`);
    await ann.page.goto(`/me/card?bust=${Date.now()}`);
    await expect(holePad(bea.page, 1), "Bea's card is not on the 1st").toBeVisible({ timeout: 30_000 });
    await chooseGroup(ann.page);
    await onHole(ann.page, 1);

    // A1: the dots on hole 4 (index 1): Ann 1, Bea 2, Cat 1, Dan 2 (playing handicaps 13, 20, 5, 29: working in the header).
    await groupToHole(ann.page, 4);
    const dots: Record<Key, number> = { ann: 1, bea: 2, cat: 1, dan: 2 };
    for (const k of KEYS) {
      const row = rowAnyScore(ann.page, k, 4);
      await expect(row, `${NAME[k]} gets ${dots[k]} on hole 4 (index 1)`).toHaveAttribute("aria-label", new RegExp(`, receives ${dots[k]} shots?$`));
      expect(flat(await row.innerText()), `${NAME[k]}'s dots on hole 4`).toMatch(new RegExp(`(^|[^•])•{${dots[k]}}([^•]|$)`));
    }
    await groupToHole(ann.page, 1);
    await chip(bea.page, 4).click();
    await expect(holePad(bea.page, 4)).toBeVisible();
    await expect(bea.page.getByText(/2 shots on this hole/).first(), "Bea's own phone does not say two shots on hole 4").toBeVisible();
    await chip(bea.page, 1).click();
    await expect(holePad(bea.page, 1)).toBeVisible();

    // ── STEP 2: Bea, holes 1 to 6, on her own phone: 5, 6, picked up, 4, picked up, 5 ─────────────────────────────────────────────
    for (let h = 1; h <= 6; h += 1) {
      await expect(holePad(bea.page, h), `Bea's card is not on hole ${h}`).toBeVisible({ timeout: 20_000 });
      if (PICKED.bea.includes(h)) await soloPickUp(bea.page, "bea", h);
      else await padPress(bea.page, h, CARD.bea[h - 1]);
    }
    await expect(holePad(bea.page, 7), "Bea's card did not move on to hole 7").toBeVisible({ timeout: 20_000 });
    // A2: Thru 6, no Gross (holes 3 and 5 were picked up), Points 2 + 2 + 0 + 4 + 0 + 2 = 10.
    await expectStrip(bea.page, 6, null, 10, "A2 Bea after six");
    for (let h = 1; h <= 6; h += 1) {
      await expect(chip(bea.page, h).and(bea.page.getByRole("button", { name: /, sent$/ })), `hole ${h} does not read Sent on Bea's phone`).toBeVisible({ timeout: 20_000 });
    }
    await expect(statusLine(bea.page)).toContainText("Sent — 6 of 18 holes in", { timeout: 20_000 });
    await expect.poll(async () => (await storedCard(day!, "bea")).slice(0, 6), { timeout: 20_000, message: "Bea's six holes are not stored" }).toEqual(CARD.bea.slice(0, 6));

    // ── STEP 3 and 4: Ann's phone keeps Ann, Cat and Dan, holes 1 to 6; on hole 5 two pick-ups and Cat's 7 ───────────────────────
    for (let h = 1; h <= 6; h += 1) {
      await onHole(ann.page, h);
      if (h === 5) {
        // Picked up for Ann and for Dan; Cat holed out in 7, and is NEVER an X.
        for (const k of ["ann", "dan"] as Key[]) {
          const toggle = await groupToggle(ann.page, k, 5);
          await expect(toggle).not.toHaveAttribute("aria-disabled", "true", { timeout: 5_000 });
          await toggle.click();
          await expect(rowScore(ann.page, k, 5, "picked up"), `${NAME[k]}'s pick-up on hole 5 was not taken`).toBeVisible();
        }
        await groupScore(ann.page, "cat", 5, 7);
        await groupToHole(ann.page, 5);
        // A3: Ann X, Dan X, Cat 7: one 7 on this hole was holed and two were not.
        await expect(rowScore(ann.page, "ann", 5, "picked up"), "A3 Ann's row on hole 5").toBeVisible();
        await expect(rowScore(ann.page, "dan", 5, "picked up"), "A3 Dan's row on hole 5").toBeVisible();
        await expect(rowScore(ann.page, "cat", 5, "7 strokes"), "A3 Cat's row on hole 5 reads a 7 he made, never an X").toBeVisible();
        await expect(await groupToggle(ann.page, "cat", 5), "Cat's pick-up is pressed though he holed out").toHaveAttribute("aria-pressed", "false");
      } else {
        for (const k of ["ann", "cat", "dan"] as Key[]) await groupScore(ann.page, k, h, CARD[k][h - 1]);
      }
      await expectStrip(ann.page, h, grossTo("ann", h), upTo(POINTS.ann, h), `Ann after hole ${h}`);
      if (h < 6) await nextHole(ann.page, h + 1);
    }
    // The numbers stored for the three pick-ups: Ann 4 + 2 + 0 = 6, Dan 4 + 2 + 1 = 7, Bea (on her own phone) 7.
    await expect
      .poll(async () => [(await storedCard(day!, "ann"))[4], (await storedCard(day!, "dan"))[4], (await storedCard(day!, "bea"))[4], (await storedCard(day!, "cat"))[4]], {
        timeout: 30_000,
        message: "A3 the figures stored on hole 5",
      })
      .toEqual([6, 7, 7, 7]);

    // ── STEP 5: Ann reloads, chooses Group (4) again: Bea's six holes are on her phone ──────────────────────────────────────────
    await ann.page.reload();
    await chooseGroup(ann.page);
    await groupToHole(ann.page, 5);
    await expect(rowScore(ann.page, "bea", 5, "picked up"), "Bea's hole 5 is not on Ann's phone as a pick-up").toBeVisible({ timeout: 20_000 });
    await groupToHole(ann.page, 6);
    await expect(rowScore(ann.page, "bea", 6, "5 strokes"), "Bea's hole 6 is not on Ann's phone").toBeVisible();
    await groupToHole(ann.page, 7);

    // ── STEP 6: Bea's signal goes off. She stays on the page. ──────────────────────────────────────────────────────────────────
    await signalOff(bea.ctx);

    // ── STEP 7: Ann, hole 7, still on line: Ann 4, Cat 6, Dan 7, and zz Bea 5 (a 5 is Bea's plain 5: she has a stroke on index 17) ─
    for (const k of ["ann", "cat", "dan"] as Key[]) await groupScore(ann.page, k, 7, CARD[k][6]);
    await groupScore(ann.page, "bea", 7, 5);
    await expectStrip(ann.page, 7, grossTo("ann", 7), upTo(POINTS.ann, 7), "Ann after hole 7");
    // The pad has moved on to hole 8 by itself, so hole 7 says it on its own button.
    await expect(chip(ann.page, 7), "Ann's phone never said Sent for hole 7").toHaveAttribute("data-sync", "sent", { timeout: 30_000 });
    await expect.poll(async () => (await storedCard(day!, "bea"))[6], { timeout: 30_000, message: "the stored card does not hold Bea 5 on hole 7" }).toBe(5);

    // ── STEP 8: Bea, still no signal. Hole 7: press 5. The card moves to hole 8. ───────────────────────────────────────────────
    await padPress(bea.page, 7, 5);
    await expect(holePad(bea.page, 8), "Bea's card did not move on to hole 8").toBeVisible({ timeout: 20_000 });
    await expect(statusLine(bea.page), "no word of the lost signal on Bea's phone").toContainText("No signal — your holes are saved on this phone and will send when it returns.", { timeout: 20_000 });
    // ── STEP 9: Previous, then 4. On hole 8 press 6. ───────────────────────────────────────────────────────────────────────────
    await bea.page.getByRole("button", { name: /Previous/ }).click();
    await expect(holePad(bea.page, 7)).toBeVisible();
    await padPress(bea.page, 7, 4);
    await expect(holePad(bea.page, 8), "Bea's card did not move on to hole 8 again").toBeVisible({ timeout: 20_000 });
    await padPress(bea.page, 8, 6);
    await expect(holePad(bea.page, 9)).toBeVisible({ timeout: 20_000 });
    await expect(statusLine(bea.page)).toContainText("No signal", { timeout: 20_000 });
    // On her phone, with no signal, her card already holds 7 and 8: Thru 8, Points 10 + 2 + 1 = 13.
    await expectStrip(bea.page, 8, null, 13, "Bea with no signal");
    expect((await storedCard(day, "bea"))[6], "while Bea is out of signal the stored hole 7 is still Ann's 5").toBe(5);

    // ── STEP 10: signal on. A4: it asks, and changes nothing by itself; it lists hole 7 only (hole 8 is nobody's but hers). ──────
    await signalOn(bea.ctx, bea.page);
    const chooser = bea.page.getByRole("alertdialog");
    await expect(chooser, "A4 the phone did not ask which card is right").toBeVisible({ timeout: 30_000 });
    await expect(chooser).toContainText("This card changed while you were out of signal");
    const table = await chooserTable(chooser);
    expect(table.holes, "A4 the chooser lists hole 7 only").toEqual(["7"]);
    expect(table.mine, "A4 Mine: hole 7 is her 4 (her earlier 5 is nowhere as hers)").toEqual(["4"]);
    expect(table.theirs, "A4 Theirs: hole 7 is the 5 on the card").toEqual(["5"]);
    await expect(chooser.getByRole("button", { name: "Use theirs" })).toBeVisible();
    await expect(chooser.getByRole("button", { name: "Keep mine" })).toBeVisible();
    expect((await storedCard(day, "bea"))[6], "the phone changed the stored card by itself when the signal came back").toBe(5);

    // ── STEP 11: Keep mine. A5: Thru 8, Points 13, "Sent — 8 of 18 holes in". ────────────────────────────────────────────
    await chooser.getByRole("button", { name: "Keep mine" }).click();
    await expect(chooser, "the question is still asked after Keep mine").toBeHidden({ timeout: 20_000 });
    await expect(statusLine(bea.page), "A5 the status line").toContainText("Sent — 8 of 18 holes in", { timeout: 30_000 });
    await expectStrip(bea.page, 8, null, 13, "A5 after Keep mine");
    await expect.poll(async () => (await storedCard(day!, "bea")).slice(0, 8), { timeout: 20_000, message: "Keep mine did not store Bea's 4 and 6" }).toEqual(CARD.bea.slice(0, 8));

    // ── STEP 12: Ann reloads, Group (4), hole 7: A6 Bea's 7 is 4 and 8 is 6. ───────────────────────────────────────────────────
    await ann.page.reload();
    await chooseGroup(ann.page);
    await groupToHole(ann.page, 7);
    await expect(rowScore(ann.page, "bea", 7, "4 strokes"), "A6 Bea's hole 7 on Ann's phone").toBeVisible({ timeout: 20_000 });
    await groupToHole(ann.page, 8);
    await expect(rowScore(ann.page, "bea", 8, "6 strokes"), "A6 Bea's hole 8 on Ann's phone").toBeVisible({ timeout: 20_000 });

    // ── STEP 13: holes 8 (9 for Bea) to 17, each phone its own cards ───────────────────────────────────────────────────────────
    const idx = (h: number) => h - 1; // the hole's index
    for (let h = 8; h <= 17; h += 1) {
      await onHole(ann.page, h);
      for (const k of ["ann", "cat", "dan"] as Key[]) await groupScore(ann.page, k, h, CARD[k][idx(h)]);
      await expectStrip(ann.page, h, grossTo("ann", h), upTo(POINTS.ann, h), `Ann after hole ${h}`);
      if (h < 17) await nextHole(ann.page, h + 1);
      if (h >= 9) {
        await chip(bea.page, h).click();
        await padPress(bea.page, h, CARD.bea[idx(h)]);
        await expectStrip(bea.page, h, grossTo("bea", h), upTo(POINTS.bea, h), `Bea after hole ${h}`);
      }
    }
    // The cards are on the server, seventeen holes each, before the desk looks.
    for (const k of ["ann", "cat", "dan", "bea"] as Key[]) {
      await expect.poll(async () => (await storedCard(day!, k)).slice(0, 17), { timeout: 40_000, message: `${NAME[k]}'s seventeen holes are not stored` }).toEqual(CARD[k].slice(0, 17));
    }

    // ── A7: seventeen in: the pot says Provisional, shows no settling up, and nobody's Money screen owes anything ───────────────
    await openPrizes(desk, stageId);
    await expect(skinsCardOf(desk).getByText("4 × $18.00"), "the pot has not drawn").toBeVisible({ timeout: 30_000 });
    await expect(skinsCardOf(desk).getByText("Provisional — some holes have no score yet."), "A7 the pot is not marked provisional with the 18th to come").toBeVisible();
    await expect(skinsCardOf(desk).getByText("Settling up", { exact: true }), "A7 the pot lists payments with the 18th to come").toHaveCount(0);
    const moneyPages: Record<Key, Page> = {} as Record<Key, Page>;
    for (const k of KEYS) {
      const m = await playerPhone(browser, baseURL!, testInfo, day.sessions[k], eventId, errors, `${NAME[k]}'s Money`);
      contexts.push(m.ctx);
      moneyPages[k] = m.page;
      expect(await leadFigure(m.page), `A7 ${NAME[k]} is shown an amount with the 18th to come`).toBe(0);
    }

    // ── STEP 14, 15: hole 18, then Certify my card ────────────────────────────────────────────────────────────────────────────
    await nextHole(ann.page, 18);
    for (const k of ["ann", "cat", "dan"] as Key[]) await groupScore(ann.page, k, 18, CARD[k][17]);
    await expectStrip(ann.page, 18, null, 41, "Ann after the 18th");
    await chip(bea.page, 18).click();
    await padPress(bea.page, 18, CARD.bea[17]);
    await expectStrip(bea.page, 18, null, 32, "Bea after the 18th");
    for (const [who, page] of [["ann", ann.page], ["bea", bea.page]] as const) {
      const certify = page.getByRole("button", { name: "Certify my card" });
      await expect(certify, `${NAME[who]}'s Certify my card does not arrive with the 18th`).toBeEnabled({ timeout: 40_000 });
      await certify.click();
      await expect(page.getByRole("button", { name: "Certified", exact: true }), `${NAME[who]}'s card did not certify`).toBeVisible({ timeout: 30_000 });
    }
    for (const k of KEYS) {
      await expect.poll(async () => storedCard(day!, k), { timeout: 30_000, message: `${NAME[k]}'s eighteen holes are not stored` }).toEqual(CARD[k]);
    }

    // ── STEP 16: the desk closes the round ────────────────────────────────────────────────────────────────────────────────────
    await closeRound(desk, stageId);

    // A8 and A9 on the board: points, gross, places; Bea and Cat level on 32 and parted on the last six. A gross total is a
    // stroke score and needs every hole holed out (Rule 3.3c): Cat holed all eighteen, 83; Ann, Bea and Dan picked up, so
    // they have their points and no gross (Golf Pro, ruling 6, 12 Dec 2026).
    await desk.goto(`/leaderboard?bust=${Date.now()}`);
    const rowOf = (k: Key) => desk.locator("table tbody tr").filter({ has: desk.locator("td:nth-child(2)", { hasText: NAME[k] }) }).first();
    await expect(rowOf("ann"), "the board has not drawn Ann").toBeVisible({ timeout: 30_000 });
    const board: Record<Key, { place: RegExp; gross: string; points: string }> = {
      ann: { place: /^1(st)?$/, gross: "—", points: "41" },
      bea: { place: /^2(nd)?$/, gross: "—", points: "32" },
      cat: { place: /^3(rd)?$/, gross: "83", points: "32" },
      dan: { place: /^4(th)?$/, gross: "—", points: "31" },
    };
    for (const k of KEYS) {
      const cells = (await innerTextsOf(rowOf(k).locator("td"))).map((t) => flat(t));
      const want = board[k];
      expect(cells[0], `A9 ${NAME[k]}'s place`).toMatch(want.place);
      expect(cells[cells.length - 2], `A8 ${NAME[k]}'s gross: a figure only where every hole was holed out`).toBe(want.gross);
      expect(cells[cells.length - 1], `A8 ${NAME[k]}'s points`).toBe(want.points);
    }
    // How the tie was parted: the countback over the last six holes, 12 points to 11.
    await rowOf("bea").locator("details[data-working] summary").click();
    const said = flat(await rowOf("bea").locator(".why-says").innerText());
    expect(said, "A9 the countback that parted Bea and Cat").toContain("Level with zz Cat on 32; ahead on the countback over the last 6 holes: 12 points to 11 points.");

    // A10 and A11: the gross skins, in dollars, and the settle-up.
    await openPrizes(desk, stageId);
    const won = await skinsTable(desk);
    await expect(skinsCardOf(desk).getByText("4 × $18.00"), "the closed pot has not drawn").toBeVisible();
    await expect(skinsCardOf(desk).getByText("Provisional — some holes have no score yet."), "a CLOSED round's pot is still provisional").toHaveCount(0);
    expect(Object.fromEntries(won), "A10 and A11 the skins, won and net").toEqual({
      "zz Ann": { skins: 3, won: 1200, net: -600 },
      "zz Bea": { skins: 1, won: 400, net: -1400 },
      "zz Cat": { skins: 6, won: 2400, net: 600 },
      "zz Dan": { skins: 8, won: 3200, net: 1400 },
    });
    expect(sum([...won.values()].map((w) => w.skins)), "the skins won are not all 18").toBe(18);
    expect(sum([...won.values()].map((w) => w.won)), "what the skins pay is not the 72.00 pot").toBe(7200);
    expect(sum([...won.values()].map((w) => w.net)), "the nets do not add to nothing").toBe(0);
    const pays = (await innerTextsOf(skinsCardOf(desk).locator("li", { hasText: " pays " }))).map(flat).sort();
    // All four stakes were ticked as paid in, so the organizer holds the $72 and pays out the skins won: 3, 1, 6 and 8 at $4.
    expect(pays, "A11 the settle-up: the pot pays each of the four").toEqual([
      "The organizer, from the pot pays zz Ann $12.00",
      "The organizer, from the pot pays zz Bea $4.00",
      "The organizer, from the pot pays zz Cat $24.00",
      "The organizer, from the pot pays zz Dan $32.00",
    ]);

    // And each player's own Money screen says the same, in the words a person reads: nobody who has paid in owes more.
    const lead: Record<Key, number> = { ann: 1200, bea: 400, cat: 2400, dan: 3200 };
    for (const k of KEYS) expect(await leadFigure(moneyPages[k]), `A11 ${NAME[k]}'s own Money screen`).toBe(lead[k]);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await dropDay(mark, day?.courseId);
  }
});

// ── TEST 2: CONTROL C1, USE THEIRS ─────────────────────────────────────────────────────────────────────────────────────────────────

test("CONTROL C1, the player: the same lost signal, and Use theirs: hole 7 is the 5 on the card, hole 8 keeps her 6, and she puts hole 7 right", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const mark = markOf(2, testInfo);
  const today = dayIn("UTC");
  const contexts: BrowserContext[] = [];
  let day: Day | undefined;
  try {
    // Bea has played six holes, all sent (5, 6, picked up, 4, picked up, 5): the day as it stood at step 5.
    const six = (card: number[]): (number | null)[] => card.map((v, i) => (i < 6 ? v : null));
    day = await buildDay(mark, today, { cards: { bea: six(CARD.bea) } });
    const bea = await playerPhone(browser, baseURL!, testInfo, day.sessions.bea, day.eventId, errors, "Bea's phone");
    contexts.push(bea.ctx);
    await bea.page.goto(`/me/card?bust=${Date.now()}`);
    await expect(holePad(bea.page, 7), "Bea's card is not on hole 7").toBeVisible({ timeout: 30_000 });
    await expectStrip(bea.page, 6, null, 10, "Bea at the start of the control");

    await signalOff(bea.ctx);
    await padPress(bea.page, 7, 5);
    await expect(holePad(bea.page, 8)).toBeVisible({ timeout: 20_000 });
    await expect(statusLine(bea.page)).toContainText("No signal — your holes are saved on this phone and will send when it returns.", { timeout: 20_000 });
    await bea.page.getByRole("button", { name: /Previous/ }).click();
    await padPress(bea.page, 7, 4);
    await expect(holePad(bea.page, 8)).toBeVisible({ timeout: 20_000 });
    await padPress(bea.page, 8, 6);
    await expect(holePad(bea.page, 9)).toBeVisible({ timeout: 20_000 });

    // While she was out of signal the card changed: Ann's phone stored a 5 on hole 7 (the card as it stood at step 7).
    const stored = await storedCard(day, "bea");
    stored[6] = 5;
    await prisma.scorecard.updateMany({ where: { stageId: day.stageId, playerId: day.ids.bea }, data: { strokes: JSON.stringify(stored) } });

    await signalOn(bea.ctx, bea.page);
    const chooser = bea.page.getByRole("alertdialog");
    await expect(chooser).toBeVisible({ timeout: 30_000 });
    const table = await chooserTable(chooser);
    expect(table.holes).toEqual(["7"]);
    expect(table.mine).toEqual(["4"]);
    expect(table.theirs).toEqual(["5"]);

    // C1: Use theirs. Hole 7 is the 5 on the card. Hole 8 was hers alone: it stays, and goes to the club by itself.
    await chooser.getByRole("button", { name: "Use theirs" }).click();
    await expect(chooser, "the question is still asked after Use theirs").toBeHidden({ timeout: 20_000 });
    // Thru 8, Points 10 + (3 + 2 + 1 - 5) + (4 + 2 + 1 - 6) = 12.
    await expectStrip(bea.page, 8, null, 12, "C1 after Use theirs");
    await expect(chip(bea.page, 7).and(bea.page.getByRole("button", { name: /complete/ })), "hole 7 is not on her card after Use theirs").toBeVisible();
    await expect(chip(bea.page, 8).and(bea.page.getByRole("button", { name: /complete/ })), "her hole 8 is gone from her card after Use theirs").toBeVisible();
    await expect.poll(async () => (await storedCard(day!, "bea")).slice(6, 8), { timeout: 20_000, message: "Use theirs did not store the 5 on the card and her own 6" }).toEqual([5, 6]);

    // What she does if the 4 was right after all: press it. The question was about that hole and no other.
    await chip(bea.page, 7).click();
    await padPress(bea.page, 7, 4);
    await expectStrip(bea.page, 8, null, 13, "C1 hole 7 put right");
    await expect(statusLine(bea.page)).toContainText("Sent — 8 of 18 holes in", { timeout: 30_000 });
    await expect.poll(async () => (await storedCard(day!, "bea")).slice(0, 8), { timeout: 20_000, message: "her 4 and 6 are not stored" }).toEqual(CARD.bea.slice(0, 8));
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await dropDay(mark, day?.courseId);
  }
});

// ── TEST 3: CONTROL C2, A SCORE HOLED IN THE PICK-UP FIGURE ───────────────────────────────────────

test("CONTROL C2, the player: a score HOLED in exactly the pick-up figure is a score, not a pick-up", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const mark = markOf(3, testInfo);
  const today = dayIn("UTC");
  const contexts: BrowserContext[] = [];
  let day: Day | undefined;
  try {
    // The day as it stood after the 18th: every card in, Ann's hole 5 the pick-up figure 6, the four in the pot at 18.00.
    day = await buildDay(mark, today, { cards: CARD, entrants: true });
    const ann = await playerPhone(browser, baseURL!, testInfo, day.sessions.ann, day.eventId, errors, "Ann's phone");
    contexts.push(ann.ctx);
    await ann.page.goto(`/me/card?bust=${Date.now()}`);
    await chooseGroup(ann.page);
    await groupToHole(ann.page, 5);
    // The day as it is: Ann's 6 on hole 5 is her pick-up.
    await expect(rowScore(ann.page, "ann", 5, "picked up"), "the seeded day: Ann picked up on hole 5").toBeVisible({ timeout: 20_000 });
    let toggle = await groupToggle(ann.page, "ann", 5);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    // C2: press "Picked up — tap to undo" for zz Ann, then 6. She HOLED OUT in 6.
    await toggle.click();
    await expect(rowScore(ann.page, "ann", 5, "not scored"), "undoing the pick-up did not clear the hole").toBeVisible({ timeout: 10_000 });
    await scoreFor(ann.page, NAME.ann, 5, 6);
    // All four are in, so the card moves on to 6 by itself. A tap on the strip in that instant is lost: the strip slides under it.
    await onHole(ann.page, 6);
    await groupToHole(ann.page, 5);
    toggle = await groupToggle(ann.page, "ann", 5);
    // By the Rules (3.3b, 21.1b) the row shows 6: she holed out, and a skin goes to a score made.
    await expect.soft(rowScore(ann.page, "ann", 5, "6 strokes"), "C2 FINDING: a 6 HOLED on hole 5 reads as picked up on Ann's own phone (the number is the pick-up figure and the phone sends the number only)").toBeVisible({ timeout: 10_000 });
    await expect.soft(toggle, "C2 FINDING: Picked up is still pressed under a score she holed").toHaveAttribute("aria-pressed", "false");
    // Her phone has sent everything it holds before the desk closes the round.
    await expect
      .poll(() => ann.page.evaluate(() => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:")).length), { timeout: 30_000, message: "Ann's phone still holds cards it has not sent" })
      .toBe(0);
    await expect.poll(async () => storedCard(day!, "ann"), { timeout: 30_000, message: "Ann's card is not stored as holed" }).toEqual(CARD.ann);

    // The close, and who wins the skin on hole 5: Ann with the 6 (against Cat's 7). Skins 4, 1, 5, 8; nets -2.00, -14.00, +2.00, +14.00.
    const deskCtx = await newContext(browser, baseURL, testInfo);
    contexts.push(deskCtx);
    await signIn(deskCtx, baseURL!, day.club, day.eventId);
    const desk = await deskCtx.newPage();
    watchPageErrors(desk, errors, "the desk");
    await closeRound(desk, day.stageId);
    await openPrizes(desk, day.stageId);
    const won = await skinsTable(desk);
    expect.soft(Object.fromEntries(won), "C2 FINDING: Cat keeps the skin on hole 5 that Ann holed out in 6 to win (Rule 3.3b)").toEqual({
      "zz Ann": { skins: 4, won: 1600, net: -200 },
      "zz Bea": { skins: 1, won: 400, net: -1400 },
      "zz Cat": { skins: 5, won: 2000, net: 200 },
      "zz Dan": { skins: 8, won: 3200, net: 1400 },
    });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await dropDay(mark, day?.courseId);
  }
});

// ── TEST 4: PART B, THE FOUR-BALL CARD AT THE DESK ─────────────────────────────────────────────────────────────────────────────────

const B: Record<"ann" | "bea" | "cat" | "dan" | "eve" | "fay", { name: string; index: number }> = {
  ann: { name: "zz Ann", index: 12.4 },
  bea: { name: "zz Bea", index: 19.6 },
  cat: { name: "zz Cat", index: 5.5 },
  dan: { name: "zz Dan", index: 27.9 },
  eve: { name: "zz Eve", index: 9.0 },
  fay: { name: "zz Fay", index: 15.0 },
};
/** The gross cards, hole 1 to 18; Bea's hole 3 is blank (left blank: nobody told the desk, so it is not said to be picked up). */
const BCARD: Record<"ann" | "bea" | "cat" | "dan" | "eve", (number | null)[]> = {
  ann: [4, 5, 3, 5, 5, 4, 4, 4, 5, 5, 5, 3, 5, 5, 4, 3, 4, 6], // 39 + 40 = 79
  bea: [5, 6, null, 4, 5, 5, 4, 6, 6, 5, 6, 4, 6, 6, 5, 4, 5, 6], // 41 + 47 = 88 on 17
  cat: [4, 5, 4, 5, 7, 4, 5, 4, 5, 4, 5, 3, 5, 5, 4, 3, 4, 6], // 43 + 39 = 82
  dan: [7, 7, 5, 7, 6, 6, 7, 5, 7, 6, 7, 4, 6, 6, 6, 4, 5, 5], // 57 + 49 = 106
  eve: [5, 6, 4, 5, 4, 5, 4, 5, 5, 5, 6, 3, 5, 5, 5, 4, 4, 5], // 43 + 42 = 85
};

test("PART B, the player: the four-ball card at the desk: three sides, a partner who does not arrive, three cards, the board", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  const mark = markOf(4, testInfo);
  const today = dayIn("UTC");
  const contexts: BrowserContext[] = [];
  let courseId: string | undefined;
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const made = await makeEvent(club, "Pairs Medal", {
      status: "draft",
      stages: [{ type: "Stroke Play Round", format: "Four-Ball", scoringBasis: "net", playedOn: today }],
      players: 0,
      event: { dates: "zz Pairs Saturday", startOn: today, endOn: today, customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(SI) },
    });
    const eventId = made.event.id;
    const stageId = made.stages[0].id;
    const course = await prisma.course.create({
      data: { organizationId: club.orgId, name: `${mark} Hollins Moss`, pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)) },
    });
    courseId = course.id;
    const tee = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71.3, slopeRating: 128, par: 72 } });
    await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
    await prisma.event.update({ where: { id: eventId }, data: { courseId: course.id, course: course.name, defaultTeeId: tee.id } });
    const pid = {} as Record<keyof typeof B, string>;
    for (const [i, k] of (Object.keys(B) as Array<keyof typeof B>).entries()) {
      pid[k] = (await prisma.player.create({ data: { eventId, name: B[k].name, email: `${mark}-${k}@example.invalid`, handicap: B[k].index, seed: i + 1, status: "confirmed" } })).id;
    }

    // One scorer, the organizer, signed in on a laptop.
    const deskCtx = await newContext(browser, baseURL, testInfo, true);
    contexts.push(deskCtx);
    await signIn(deskCtx, baseURL!, club, eventId);
    const desk = await deskCtx.newPage();
    watchPageErrors(desk, errors, "the desk");

    // ── STEP 1: Teams & pairs: Add a team, three times; Add player on each ───────────────────────────────────────────────────────────
    const SIDES: Array<{ name: string; who: Array<keyof typeof B>; playsOff: string }> = [
      { name: "zz Ann and Bea", who: ["ann", "bea"], playsOff: "Plays off 11 · 18" },
      { name: "zz Cat and Dan", who: ["cat", "dan"], playsOff: "Plays off 5 · 26" },
      { name: "zz Eve and Fay", who: ["eve", "fay"], playsOff: "Plays off 8 · 14" },
    ];
    await desk.goto(`/teams?bust=${Date.now()}`);
    const newName = desk.getByLabel("Add a team", { exact: true });
    await expect(newName, "Teams & pairs has not drawn").toBeVisible({ timeout: 30_000 });
    await live(newName, "Add a team");
    const sideCard = (name: string) => desk.locator("div.card").filter({ has: desk.getByLabel(`Name of ${name}`, { exact: true }) });
    for (const side of SIDES) {
      await newName.fill(side.name);
      await desk.getByRole("button", { name: "Add team" }).click();
      await expect(sideCard(side.name), `${side.name} was not added`).toBeVisible({ timeout: 20_000 });
      for (const k of side.who) {
        await sideCard(side.name).getByRole("button", { name: "Add player" }).click();
        await sideCard(side.name).getByLabel(`Add a player to ${side.name}`).selectOption(pid[k]);
        await expect(sideCard(side.name).locator("li", { hasText: B[k].name }).first(), `${B[k].name} is not on ${side.name}`).toBeVisible({ timeout: 20_000 });
      }
      // B1: Plays off, each partner's own figure at 85 percent, in the order the names are listed.
      await expect(sideCard(side.name).getByText(side.playsOff, { exact: true }), `B1 ${side.name}`).toBeVisible({ timeout: 20_000 });
    }

    // ── STEP 2: publish to players from the dashboard ────────────────────────────────────────────────────────────────────────────────────────
    await desk.goto(`/dashboard?bust=${Date.now()}`);
    const launch = desk.getByRole("button", { name: "Publish to players" }).first();
    await expect(launch, "Publish to players is not offered").toBeEnabled({ timeout: 30_000 });
    await launch.click();
    await desk.getByRole("dialog").getByRole("button", { name: "Publish to players" }).click();
    await expect.poll(async () => (await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status, { timeout: 30_000, message: "the press did not launch it" }).toBe("live");

    // ── STEP 3: Entries: Withdraw zz Fay, then Withdraw ──────────────────────────────────────────────────────────────────────────────
    await desk.goto(`/registration?bust=${Date.now()}`);
    const withdraw = desk.getByRole("button", { name: "Withdraw zz Fay", exact: true });
    await expect(withdraw, "Entries does not offer Withdraw zz Fay").toBeVisible({ timeout: 30_000 });
    await live(withdraw, "Withdraw zz Fay");
    await withdraw.click();
    await desk.getByRole("button", { name: "Withdraw", exact: true }).click();
    await expect.poll(async () => (await prisma.player.findUniqueOrThrow({ where: { id: pid.fay } })).status, { timeout: 20_000, message: "Fay did not withdraw" }).toBe("withdrawn");

    // ── STEP 4, B2: what Teams & pairs says about Eve's side ─────────────────────────────────────────────────────────────────────
    await desk.goto(`/teams?bust=${Date.now()}`);
    await expect(sideCard("zz Eve and Fay")).toBeVisible({ timeout: 30_000 });
    const teamsText = flat(await desk.locator("main").innerText());
    expect(teamsText, "B2 the screen does not say Fay has withdrawn and the side may substitute or play short").toContain("zz Fay has withdrawn — substitute or play short");
    expect(teamsText, "B2 the screen does not say the side has 1 of 2 players").toContain("has 1 of 2 players");
    // Eve plays off her own 8 alone now (Fay's 14 no longer stands beside it).
    await expect(sideCard("zz Eve and Fay").getByText("Plays off 8", { exact: true }), "B2 Eve's side does not play off her own 8 alone").toBeVisible();

    // ── STEP 5 to 6, B3 and B4: Score entry, Full card: type both cards under each side, Save card on each ───────────────────────────
    await desk.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
    const fullCard = desk.getByRole("button", { name: "Full card", exact: true });
    await expect(fullCard, "Score entry has not drawn its Full card button").toBeVisible({ timeout: 30_000 });
    await live(fullCard, "Full card");
    await fullCard.click();
    const sideEntry = (name: string) => desk.locator("div.card").filter({ has: desk.locator(".card-title", { hasText: name }) });
    const typeCard = async (who: keyof typeof B, card: (number | null)[]) => {
      for (let h = 1; h <= 18; h += 1) {
        const v = card[h - 1];
        if (v === null) continue;
        await desk.getByLabel(`${B[who].name}, hole ${h}, par ${PARS[h - 1]}`, { exact: true }).fill(String(v));
      }
    };
    const saveBoth = async (name: string) => {
      const saves = sideEntry(name).getByRole("button", { name: "Save card", exact: true });
      await expect(saves).toHaveCount(2);
      for (const i of [0, 1]) {
        await expect(saves.nth(i)).toBeEnabled({ timeout: 20_000 });
        await saves.nth(i).click();
      }
    };
    const sideLine = (name: string) => sideEntry(name).getByText(/\d+ gross · .+ net · \d+ holes/).first();

    await typeCard("ann", BCARD.ann);
    await typeCard("bea", BCARD.bea);
    await saveBoth("zz Ann and Bea");
    // B3: net 64, 18 holes (Bea's blank is no score and the hole is still returned).
    await expect(sideLine("zz Ann and Bea"), "B3 Ann and Bea: net 64 over 18 holes").toContainText("64 net · 18 holes", { timeout: 30_000 });

    await typeCard("cat", BCARD.cat);
    await typeCard("dan", BCARD.dan);
    await saveBoth("zz Cat and Dan");
    // B4: net 73 (Dan's ball counts alone on holes 5 and 18).
    await expect(sideLine("zz Cat and Dan"), "B4 Cat and Dan: net 73 over 18 holes").toContainText("73 net · 18 holes", { timeout: 30_000 });
    // A row for zz Fay is still drawn after she is withdrawn; it stays empty.
    await expect(desk.getByLabel("zz Fay, hole 1, par 4", { exact: true }), "Fay's row is not drawn on Score entry").toBeVisible();
    await expect(desk.getByLabel("zz Fay, hole 1, par 4", { exact: true })).toHaveValue("");

    // ── STEP 7: Hole by hole; Scoring: Eve's side. Eve on the pad, Fay left empty, Save scores ─────────────────────────
    await desk.getByRole("button", { name: "Hole by hole", exact: true }).click();
    const scoring = desk.getByLabel("Scoring", { exact: true });
    await expect(scoring).toBeVisible({ timeout: 20_000 });
    await scoring.selectOption({ label: "zz Eve and Fay" });
    // The card stays on the hole the first side was left on (hole 18); back to the 1st.
    await chip(desk, 1).click();
    await expect(tileOf(desk, "zz Eve", 1), "the hole card is not on Eve's side").toBeVisible({ timeout: 20_000 });
    for (let h = 1; h <= 18; h += 1) {
      await expect(tileOf(desk, "zz Eve", h)).toBeVisible({ timeout: 10_000 });
      await scoreFor(desk, "zz Eve", h, BCARD.eve[h - 1] as number);
      // Fay has no score, so the card waits on the hole for hers.
      await expect(tileOf(desk, "zz Eve", h)).toHaveAttribute("aria-label", new RegExp(`: ${BCARD.eve[h - 1]}(,|$)`));
      if (h < 18) await chip(desk, h + 1).click();
    }
    await desk.getByRole("button", { name: "Save scores" }).click();
    await expect(desk.getByText("Saved.", { exact: true }), "Save scores did not say Saved.").toBeVisible({ timeout: 30_000 });

    // ── STEP 8, B5: Full card: Eve's side's line ─────────────────────────────────────────────────────────────────────────────────────
    await desk.getByRole("button", { name: "Full card", exact: true }).click();
    await expect(sideLine("zz Eve and Fay"), "B5 Eve alone: net 77 over 18 holes on one ball").toContainText("77 net · 18 holes", { timeout: 30_000 });

    // ── STEP 9, B6: the board: order, net, to par ────────────────────────────────────────────────────────────────────────────────────
    await desk.goto(`/leaderboard?bust=${Date.now()}`);
    await expect(desk.getByText("zz Ann and Bea").first(), "the board has not drawn the sides").toBeVisible({ timeout: 30_000 });
    const boardText = flat(await desk.locator("main").innerText());
    const at = SIDES.map((s) => boardText.indexOf(s.name));
    expect(at.every((i) => i >= 0), `B6 a side is missing from the board: ${boardText.slice(0, 400)}`).toBe(true);
    expect(at[0] < at[1] && at[1] < at[2], "B6 the order is Ann and Bea, then Cat and Dan, then Eve").toBe(true);
    const segment = (i: number) => boardText.slice(at[i], i < 2 ? at[i + 1] : at[i] + 200);
    expect(segment(0), "B6 Ann and Bea: 64, 8 under").toMatch(/\b64\b[^]*[-−]8\b/);
    expect(segment(1), "B6 Cat and Dan: 73, 1 over").toMatch(/\b73\b[^]*\+1\b/);
    expect(segment(2), "B6 Eve: 77, 5 over").toMatch(/\b77\b[^]*\+5\b/);

    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await dropDay(mark, courseId);
  }
});

test.afterAll(async () => {
  await prisma.$disconnect();
});
