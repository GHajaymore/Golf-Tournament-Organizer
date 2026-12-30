import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { live } from "./live";
import { textContentsOf } from "./firefox-two-worlds"; // a Firefox 159 workaround; tripwire at Playwright 1.66
import { savedBeforeReload, prizesCard } from "./save-settled";

/**
 * A CARD CORRECTED AFTER THE ROUND IS CLOSED TAKES THE PRIZES BACK, AND THE SECRETARY GIVES THEM AGAIN (launch check of
 * the day that goes wrong, steps 4 and 5, 28 Dec 2026). Until this spec both were held by real rows only: nothing typed the
 * correction at Score entry, read the line beside the empty prize, or named the winners again from the list the screen offers.
 *
 * Walked as the secretary (the club's owner), at a desk and on a phone, on Score entry and on Prizes & side games:
 *
 *   1. a net medal of six, every card in, the round closed; she names the winner of three money prizes and of nearest the pin
 *   2. the 14th of the third player's card is corrected 4 to 6 on Score entry (the desk had typed it wrong)
 *   3. Prizes: each of the three lines the scores decide has no winner and says who it was; nearest the pin stands (CONTROL)
 *   4. she names the winners again from the list, which is in the corrected order: second and third have changed over
 *   5. CONTROL: the same card saved again as it stands takes nothing back
 *
 * THE FIGURES, BY HAND. One set of tees: par 72, course rating 71.4, slope 126. Net medal at 95%.
 * Rules of Handicapping 6.1 and 6.2: index x slope / 113 + (rating - par), the allowance taken of that exact figure, rounded once.
 *
 *   player            index   x 126/113   - 0.6      x 0.95    plays off
 *   zz-Maren Holt       4.3     4.7947     4.1947     3.985        4
 *   zz-Ilse Brandt     11.8    13.1575    12.5575    11.930       12
 *   zz-Odile Marsh     16.5    18.3982    17.7982    16.908       17
 *   zz-Petra Lund      20.9    23.3044    22.7044    21.569       22
 *   zz-Signe Aldous     8.7     9.7009     9.1009     8.646        9
 *   zz-Thora Wick      27.4    30.5522    29.9522    28.455       28   (rounding the course handicap first gives 29: wrong)
 *
 * Before (net is gross less the playing handicap; nobody is level):
 *   1 zz-Petra Lund 46 + 45 = 91, net 69 · 2 zz-Odile Marsh 44 + 43 = 87, net 70 · 3 zz-Ilse Brandt 41 + 42 = 83, net 71
 *   4 zz-Maren Holt 37 + 39 = 76, net 72 · 5 zz-Signe Aldous 40 + 43 = 83, net 74 · 6 zz-Thora Wick 52 + 51 = 103, net 75
 *   Winner 60 to Lund, Runner-up 40 to Marsh, Third place 20 to Brandt: 120 in all.
 *
 * The correction: Marsh's 14th is 6, not 4 (a committee's own mistake is corrected whenever it is found, Rule 20.2d). Her
 * second nine is 45, her gross 89, her net 72: level with Holt.
 * Committee Procedures 5A(6), a net tie: the last nine less half the handicap. Marsh 45 - 8.5 = 36.5. Holt 39 - 2 = 37.
 *
 * After:
 *   1 zz-Petra Lund 69 · 2 zz-Ilse Brandt 71 · 3 zz-Odile Marsh 72 (36.5 on the last nine) · 4 zz-Maren Holt 72 (37)
 *   5 zz-Signe Aldous 74 · 6 zz-Thora Wick 75
 *   Winner 60 to Lund, Runner-up 40 to Brandt, Third place 20 to Marsh: still 120.
 *
 * THE ONE ABSOLUTE ROW: zz-Odile Marsh, index 16.5, plays off 17, gross 89, net 72, third on the last nine, 36.5 to 37.
 * It tells three countbacks apart: on gross Holt is third (39 to 45); hole by hole on net they are level on the last nine
 * (37 each) and Holt is third on the last six (24 to 26); only the handicap taken off in fractions gives Marsh.
 *
 * The spec works every figure again below in whole numbers, from the cards and the indexes, and compares what it worked
 * with the tables above before it opens a screen. Nothing on a screen is compared with a figure read from the app.
 *
 * WHAT THE SAVE SAYS AT THE PRESS is read and kept with the run ("Saved." today). It says nothing of the prizes there;
 * that sentence is asked for elsewhere, so the spec writes down what is said and does not hold the silence as right.
 *
 * WHAT IT CANNOT SEE: the board, Home's What's next and Winners & money after the correction; a card that was approved or
 * certified before it was corrected (it is asked about first); two desks at once; no signal. A prize is the club's money and
 * is on no settle-up line, so "who is owed what" is read off the prize lines: the amount, and whose it is.
 *
 * Its own zz-marked club for each screen size, invented names, `@example.invalid`, dropped in the `finally`.
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });

const WALKED = ["desktop", "phone"];
const SOON = { timeout: 30_000 };

/** The course: par 72, every stroke index once. Invented. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const TEE = { rating: 71.4, slope: 126, par: 72 };
const ALLOWANCE = 95;

/** The field in entry order, each with the card the desk typed. Marsh's 14th (the fifth of her second nine) is the wrong 4. */
const FIELD = [
  { name: "zz-Maren Holt", index: 4.3, out: [4, 5, 3, 4, 5, 4, 3, 4, 5], back: [5, 5, 4, 4, 5, 4, 3, 5, 4] },
  { name: "zz-Ilse Brandt", index: 11.8, out: [5, 5, 4, 4, 5, 4, 4, 5, 5], back: [5, 4, 4, 5, 5, 5, 4, 6, 4] },
  { name: "zz-Odile Marsh", index: 16.5, out: [5, 6, 4, 5, 5, 4, 4, 5, 6], back: [5, 5, 4, 5, 4, 5, 4, 6, 5] },
  { name: "zz-Petra Lund", index: 20.9, out: [5, 6, 4, 5, 5, 5, 4, 5, 7], back: [5, 5, 4, 5, 6, 5, 4, 6, 5] },
  { name: "zz-Signe Aldous", index: 8.7, out: [5, 5, 3, 5, 4, 5, 3, 5, 5], back: [5, 5, 4, 5, 6, 5, 3, 6, 4] },
  { name: "zz-Thora Wick", index: 27.4, out: [6, 7, 5, 6, 6, 6, 4, 6, 6], back: [6, 6, 4, 6, 7, 6, 5, 6, 5] },
] as const;
const HOLT: string = FIELD[0].name;
const BRANDT: string = FIELD[1].name;
const MARSH: string = FIELD[2].name;
const LUND: string = FIELD[3].name;
const ALDOUS: string = FIELD[4].name;
const WICK: string = FIELD[5].name;
/** The hole put right, and what it is put right from and to. */
const HOLE = 14;
const WRONG = 4;
const RIGHT = 6;

/** The tables of the header, as a secretary would write them on the sheet. */
const PLAYS_OFF = [4, 12, 17, 22, 9, 28];
const BEFORE = [LUND, MARSH, BRANDT, HOLT, ALDOUS, WICK];
const AFTER = [LUND, BRANDT, MARSH, HOLT, ALDOUS, WICK];
const NETS_BEFORE = [69, 70, 71, 72, 74, 75];
const NETS_AFTER = [69, 71, 72, 72, 74, 75];

/** The prize list, in the committee's own order. Nearest the pin is measured on the course: no card decides it. */
const WINNER = "Winner";
const RUNNER_UP = "Runner-up";
const THIRD = "Third place";
const PIN = "Nearest the pin";
const PRIZES: ReadonlyArray<readonly [category: string, amount: number, detail: string]> = [
  [WINNER, 60, ""],
  [RUNNER_UP, 40, ""],
  [THIRD, 20, ""],
  [PIN, 0, "A sleeve of balls"],
];

/** The line beside a prize whose winner a corrected score took back, word for word. */
const asked = (was: string) => `Was ${was} until a score was corrected. Confirm the winner again.`;
/** The same on the tournament's record, which names the player by the row. */
const recorded = (category: string, winnerId: string) => `${category}: ${winnerId}, until a score was corrected. Confirm the winner again.`;

const sum = (holes: readonly number[]) => holes.reduce((a, b) => a + b, 0);

/**
 * Index x slope / 113 + (rating - par), 95% of that exact figure, rounded once, a half up: in tenths and whole numbers, so
 * no float decides a half. `over` is the course handicap times 1130.
 */
function playsOff(index: number): number {
  const over = Math.round(index * 10) * TEE.slope + (Math.round(TEE.rating * 10) - TEE.par * 10) * 113;
  return Math.floor((2 * ALLOWANCE * over + 113_000) / 226_000);
}

/** The field by net, a tie parted on the last nine less half the handicap (doubled, so the half stays whole). */
function finishingOrder(fourteenth: number): { names: string[]; nets: number[] } {
  const rows = FIELD.map((p) => {
    const back = p.name === MARSH ? p.back.map((s, i) => (i === HOLE - 10 ? fourteenth : s)) : [...p.back];
    const playing = playsOff(p.index);
    return { name: p.name, net: sum(p.out) + sum(back) - playing, lastNineDoubled: 2 * sum(back) - playing };
  }).sort((a, b) => a.net - b.net || a.lastNineDoubled - b.lastNineDoubled);
  return { names: rows.map((r) => r.name), nets: rows.map((r) => r.net) };
}

const main = (page: Page): Locator => page.getByRole("main");
/** A prize's winner list, the one on the screen: the list is drawn for a wide screen and for a narrow one. */
const winnerOf = (page: Page, category: string): Locator => page.getByLabel(`Winner of ${category}`, { exact: true }).locator("visible=true");
const amountOf = (page: Page, category: string): Locator => page.getByLabel(`Amount for ${category}`, { exact: true }).locator("visible=true");
/** Every line on the screen that asks for a winner to be confirmed again, in the order of the prize list. */
const askingLines = (page: Page): Locator => main(page).locator("[data-confirm-again]").locator("visible=true");
/** One of the cards over the prize list: "Total purse", "Awarded". */
const tally = (page: Page, kicker: string): Locator =>
  page.locator("main .card").filter({ has: page.locator(".card-kicker", { hasText: new RegExp(`^${kicker}$`) }) }).first();
/** A total under the full card ("Gross", "Net"): the figure beside its label, in the card that holds the Player list. */
const totalOf = (page: Page, label: string): Locator =>
  main(page)
    .locator('div.card:has(select[id$="-entry-player"])')
    .last()
    .locator("span.text-muted")
    .filter({ hasText: new RegExp(`^${label}\\s*$`, "i") })
    .locator("xpath=..")
    .locator("strong");

/** Press, and wait for the save's WHOLE answer: the app's own POST is listened for before the press and read to its end after. */
async function answered(page: Page, press: () => Promise<unknown>) {
  const answer = page.waitForResponse((r) => r.request().method() === "POST" && "next-action" in r.request().headers(), SOON);
  await press();
  await (await answer).finished();
}

/** Prizes & side games, drawn: the list is there once nearest the pin's winner list is. */
async function openPrizes(page: Page) {
  await page.goto(`/prizes?bust=${Date.now()}`);
  await expect(winnerOf(page, PIN), "Prizes does not draw the prize list").toBeVisible(SOON);
}

/** The names a prize's winner list gives a place to, in its own order: "1. Name". */
async function placed(page: Page, category: string): Promise<string[]> {
  const picker = winnerOf(page, category);
  await expect(picker, `the winner list of ${category} cannot be used`).toBeEnabled(SOON);
  const options = await textContentsOf(picker.locator("option"));
  return options.map((t) => t.split(" · ")[0].trim()).filter((t) => /^\d+\. /.test(t));
}

/** Score entry on the round, the full card of one player on the screen, as the desk types a returned card. */
async function openCardOf(page: Page, stageId: string, playerId: string) {
  await page.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
  const picker = page.locator(`select[id="${stageId}-entry-player"]`);
  await live(picker, "Score entry's Player list");
  await picker.selectOption(playerId);
  await expect(picker, "Score entry did not take the player chosen").toHaveValue(playerId);
  // A phone opens hole by hole; the desk's grid is one press away. Pressed until the page says it is the full card.
  const full = main(page).getByRole("button", { name: "Full card", exact: true });
  const box = main(page).getByLabel(`Hole ${HOLE}, par ${PARS[HOLE - 1]}`, { exact: true });
  // Under 768px the screen goes to hole by hole a moment after it is live: waited for, so the press is not made before it.
  const narrow = (page.viewportSize()?.width ?? 1280) <= 767;
  if (narrow) await expect(full, "a narrow screen did not open hole by hole").toHaveAttribute("aria-pressed", "false", SOON);
  await expect(async () => {
    if ((await full.getAttribute("aria-pressed")) !== "true") await full.click();
    await expect(full).toHaveAttribute("aria-pressed", "true", { timeout: 1_500 });
    await expect(box).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
  return { picker, box, save: main(page).getByRole("button", { name: "Save scorecard" }) };
}

test("a card corrected after the round is closed takes the scored prizes back, nearest the pin stands, and the winners are named again in the corrected order", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at a desk and on a phone: the prize list and Score entry have two shapes");
  test.setTimeout(300_000);

  // ── the hand figures, worked again here from the cards and the indexes, before any screen is opened ──
  expect(sum(PARS), "the card's par").toBe(TEE.par);
  expect(FIELD.map((p) => playsOff(p.index)), "what each plays off, by the Rules").toEqual(PLAYS_OFF);
  expect(FIELD.map((p) => [sum(p.out), sum(p.back)]), "each card's two nines, as typed").toEqual([[37, 39], [41, 42], [44, 43], [46, 45], [40, 43], [52, 51]]);
  expect(FIELD[2].back[HOLE - 10], "the 14th as the desk typed it").toBe(WRONG);
  expect(finishingOrder(WRONG), "the result the prizes were given on").toEqual({ names: BEFORE, nets: NETS_BEFORE });
  expect(finishingOrder(RIGHT), "the result after the 14th is put right").toEqual({ names: AFTER, nets: NETS_AFTER });

  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-k3walk-${testInfo.project.name}`;
  const club = await rf.makeClub(mark);
  try {
    // ── the fixture: a rated course, a net medal at 95%, six cards in, the round closed, four prizes offered ──
    const course = await rf.prisma.course.create({
      data: {
        organizationId: club.orgId,
        name: `${club.mark} Hollins Moss`,
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(PARS.map((p) => p * 100)),
        strokeIndex: JSON.stringify(SI),
      },
    });
    const tee = await rf.prisma.tee.create({
      data: { courseId: course.id, name: "White", courseRating: TEE.rating, slopeRating: TEE.slope, par: TEE.par, position: 0, gender: "any" },
    });
    const made = await rf.makeEvent(club, "Saturday Medal", {
      status: "live",
      stages: [{ scoringBasis: "net" }],
      players: FIELD.length,
      event: {
        launchedAt: new Date(),
        courseId: course.id,
        defaultTeeId: tee.id,
        course: course.name,
        customPars: JSON.stringify(PARS),
        customStrokeIndex: JSON.stringify(SI),
      },
    });
    const eventId = made.event.id;
    const stageId = made.stages[0].id;
    await rf.prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
    const idOf = new Map<string, string>();
    for (const [i, p] of FIELD.entries()) {
      const row = made.players[i];
      await rf.prisma.player.update({ where: { id: row.id }, data: { name: p.name, handicap: p.index } });
      await rf.prisma.scorecard.create({ data: { eventId, stageId, playerId: row.id, strokes: JSON.stringify([...p.out, ...p.back]), status: "entered" } });
      idOf.set(p.name, row.id);
    }
    const id = (name: string) => idOf.get(name) ?? "";
    await rf.prisma.stage.updateMany({ where: { eventId }, data: { handicapAllowance: ALLOWANCE, closedAt: new Date() } });
    for (const [i, [category, amount, detail]] of PRIZES.entries()) await rf.prisma.prize.create({ data: { eventId, category, amount, detail, position: i + 1 } });

    const prizeRows = async () =>
      (await rf.prisma.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { category: true, amount: true, winnerId: true } })).map((p) => [
        p.category,
        p.amount,
        p.winnerId,
      ]);
    const takenBack = async () =>
      (await rf.prisma.auditLog.findMany({ where: { eventId, action: "prize.confirm-again" }, select: { detail: true } })).map((l) => l.detail).sort();
    const cardOfMarsh = async () => JSON.parse((await rf.prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: id(MARSH) } })).strokes) as number[];
    const marshTyped = [...FIELD[2].out, ...FIELD[2].back];
    const marshRight = marshTyped.map((s, i) => (i === HOLE - 1 ? RIGHT : s));

    /** She names a winner from the list, by the line the list shows or (nearest the pin, where nobody has a place) by the player. */
    const award = async (category: string, choice: { label: string } | string, winner: string) => {
      const picker = winnerOf(page, category);
      await live(picker, `the winner list of ${category}`);
      await answered(page, () => picker.selectOption(choice));
      await expect
        .poll(async () => (await rf.prisma.prize.findFirstOrThrow({ where: { eventId, category } })).winnerId, { timeout: 20_000, message: `${category} was not given to ${winner}` })
        .toBe(id(winner));
      await expect(picker, `${category} does not show ${winner} once given`).toHaveValue(id(winner));
    };

    await rf.signIn(context, baseURL!, club, eventId);

    await test.step("1. the closed medal: what each plays off, the list in finishing order, and four prizes given on the screen", async () => {
      await page.goto(`/entry?round=${stageId}&bust=${Date.now()}`);
      const options = page.locator(`select[id="${stageId}-entry-player"] option`);
      await expect(options, "Score entry does not list the field").toHaveCount(FIELD.length, SOON);
      const lines = (await textContentsOf(options)).map((t) => t.trim()).sort();
      // "zz-Thora Wick (Index 27.4 · plays off 28)": the figure the Rules give, never 29.
      expect(lines, "what Score entry says each player plays off").toEqual(FIELD.map((p, i) => `${p.name} (Index ${p.index.toFixed(1)} · plays off ${PLAYS_OFF[i]})`).sort());

      await openPrizes(page);
      for (const category of [WINNER, RUNNER_UP, THIRD]) {
        expect(await placed(page, category), `the list ${category} offers, before the correction`).toEqual(BEFORE.map((name, i) => `${i + 1}. ${name}`));
      }
      await award(WINNER, { label: `1. ${LUND}` }, LUND);
      await award(RUNNER_UP, { label: `2. ${MARSH}` }, MARSH);
      await award(THIRD, { label: `3. ${BRANDT}` }, BRANDT);
      // Measured with a tape on the day: given by hand, to somebody the scores would never pick.
      await award(PIN, id(ALDOUS), ALDOUS);
      expect(await prizeRows(), "the prizes as given").toEqual([
        [WINNER, 60, id(LUND)],
        [RUNNER_UP, 40, id(MARSH)],
        [THIRD, 20, id(BRANDT)],
        [PIN, 0, id(ALDOUS)],
      ]);
      await expect(tally(page, "Total purse"), "the purse is not the three prizes: 60 + 40 + 20").toContainText("$120.00");
      await expect(tally(page, "Awarded"), "four prizes given are not counted as four").toContainText("4 / 4");
      await expect(askingLines(page), "CONTROL: a prize asks to be confirmed again before anything was corrected").toHaveCount(0);
      expect(await takenBack(), "CONTROL: something was taken back before anything was corrected").toEqual([]);
    });

    await test.step("2. the 14th of the third player's card is put right, 4 to 6, on Score entry in the closed round", async () => {
      const { picker, box, save } = await openCardOf(page, stageId, id(MARSH));
      await expect(box, "CONTROL: the card on the screen is not the one the desk typed").toHaveValue(String(WRONG));
      await expect(totalOf(page, "Gross"), "CONTROL: her gross before the correction, 44 + 43").toHaveText("87");
      await box.fill(String(RIGHT));
      await expect(box).toHaveValue(String(RIGHT));
      await answered(page, () => save.click());
      await expect(save, "the press never finished").toBeEnabled(SOON);
      await expect.poll(cardOfMarsh, { timeout: 20_000, message: "the corrected 14th did not reach the club, or another hole moved" }).toEqual(marshRight);

      // What the screen says at the press, read where the press was and kept with the run. Today it is "Saved." and no word of
      // the prizes: written down, not held as right (that sentence is asked for elsewhere).
      await save.scrollIntoViewIfNeeded();
      const said = main(page).getByRole("status").filter({ hasText: /^Saved\./ });
      await expect(said, "the save is not said beside the button").toBeVisible({ timeout: 20_000 });
      await expect(said, "what the save said is not on the screen where it was pressed").toBeInViewport();
      testInfo.annotations.push({ type: "said at the press", description: (await said.innerText()).trim() });

      // The absolute row, on the card: index 16.5, plays off 17, gross 89, net 72.
      const chosen = (await textContentsOf(picker.locator("option:checked"))).map((t) => t.trim());
      expect(chosen, "the card corrected is not hers, or she no longer plays off 17").toEqual([`${MARSH} (Index 16.5 · plays off 17)`]);
      await expect(totalOf(page, "Gross"), "her gross after the correction: 44 + 45").toHaveText("89");
      await expect(totalOf(page, "Net"), "her net after the correction: 89 less 17").toHaveText("72");

      // The record: the correction hole by hole, and each prize the scores decide taken back with who held it.
      await expect
        .poll(async () => (await rf.prisma.auditLog.findMany({ where: { eventId, action: "card.correct" }, select: { detail: true } })).map((l) => l.detail), {
          timeout: 20_000,
          message: "the correction is not on the record, hole by hole",
        })
        .toEqual([expect.stringMatching(new RegExp(`^${id(MARSH)}.* card corrected — hole ${HOLE}: ${WRONG} → ${RIGHT}$`))]);
      await expect
        .poll(takenBack, { timeout: 20_000, message: "the record does not say which prizes went back, and from whom" })
        .toEqual([recorded(WINNER, id(LUND)), recorded(RUNNER_UP, id(MARSH)), recorded(THIRD, id(BRANDT))].sort());
      expect(await prizeRows(), "after the correction a prize the scores decide still has its winner, or nearest the pin lost hers").toEqual([
        [WINNER, 60, null],
        [RUNNER_UP, 40, null],
        [THIRD, 20, null],
        [PIN, 0, id(ALDOUS)],
      ]);
    });

    await test.step("3. Prizes: the three scored lines have no winner and say who it was; nearest the pin stands", async () => {
      await openPrizes(page);
      // CONTROL, and the wait: the prize no card decides keeps the winner she gave it.
      await expect(winnerOf(page, PIN), "nearest the pin was taken back by a corrected card").toHaveValue(id(ALDOUS));
      // Lund's too, although she still leads: the question is what the prize stood on, never who would win now.
      await expect(askingLines(page), "the lines that ask for a winner again, in the order of the prize list").toHaveText([asked(LUND), asked(MARSH), asked(BRANDT)], SOON);
      for (const category of [WINNER, RUNNER_UP, THIRD]) await expect(winnerOf(page, category), `${category} still shows a winner`).toHaveValue("");
      await winnerOf(page, WINNER).scrollIntoViewIfNeeded();
      await expect(askingLines(page).first(), "the line is not on the screen with the list it is about").toBeInViewport();
      await expect(tally(page, "Awarded"), "only nearest the pin is still given").toContainText("1 / 4");
      await expect(tally(page, "Total purse"), "the purse moved, though no amount did").toContainText("$120.00");
    });

    await test.step("4. she names the winners again: the list is in the corrected order, second and third changed over", async () => {
      const corrected = AFTER.map((name, i) => `${i + 1}. ${name}`);
      for (const category of [WINNER, RUNNER_UP, THIRD]) {
        // "3. zz-Odile Marsh" over "4. zz-Maren Holt": level on 72, parted on the last nine less half the handicap.
        expect(await placed(page, category), `the list ${category} offers, after the correction`).toEqual(corrected);
      }
      await award(WINNER, { label: `1. ${LUND}` }, LUND);
      await award(RUNNER_UP, { label: `2. ${BRANDT}` }, BRANDT);
      await award(THIRD, { label: `3. ${MARSH}` }, MARSH);
      await expect(askingLines(page), "a prize given again still asks for its winner").toHaveCount(0);

      // Who is owed what, as the lines say it after a fresh load: the amount, and whose it is.
      await savedBeforeReload(prizesCard(page));
      await page.reload();
      await expect(winnerOf(page, WINNER), "after a reload the Winner is not Lund").toHaveValue(id(LUND), SOON);
      await expect(winnerOf(page, RUNNER_UP), "after a reload the Runner-up is not Brandt").toHaveValue(id(BRANDT));
      await expect(winnerOf(page, THIRD), "after a reload Third place is not Marsh").toHaveValue(id(MARSH));
      await expect(winnerOf(page, PIN), "after a reload nearest the pin is not Aldous").toHaveValue(id(ALDOUS));
      await expect(amountOf(page, WINNER)).toHaveValue("60");
      await expect(amountOf(page, RUNNER_UP)).toHaveValue("40");
      await expect(amountOf(page, THIRD)).toHaveValue("20");
      await expect(tally(page, "Total purse"), "the club still pays out 120").toContainText("$120.00");
      await expect(tally(page, "Awarded")).toContainText("4 / 4");
      await expect(askingLines(page), "a line still asks for a winner after all four are given").toHaveCount(0);
      // Brandt 40 where she had 20; Marsh 20 where she had 40; Lund and Aldous as they were.
      expect(await prizeRows(), "the prizes as given again").toEqual([
        [WINNER, 60, id(LUND)],
        [RUNNER_UP, 40, id(BRANDT)],
        [THIRD, 20, id(MARSH)],
        [PIN, 0, id(ALDOUS)],
      ]);
    });

    await test.step("5. CONTROL: the same card saved again as it stands takes nothing back", async () => {
      const { box, save } = await openCardOf(page, stageId, id(MARSH));
      await expect(box, "CONTROL: the card on the screen is not the corrected one").toHaveValue(String(RIGHT));
      await answered(page, () => save.click());
      await expect(save, "the press never finished").toBeEnabled(SOON);
      await expect(main(page).getByRole("status").filter({ hasText: /^Saved\./ }), "the save is not said").toBeVisible({ timeout: 20_000 });
      expect(await cardOfMarsh(), "saving the card as it stood changed it").toEqual(marshRight);
      // The save has answered in full, and the taking back is done before it answers: three lines, as after the correction.
      expect(await takenBack(), "a card saved as it was put a prize back to be confirmed").toHaveLength(3);
      await openPrizes(page);
      await expect(winnerOf(page, WINNER), "a card saved as it was took the Winner back").toHaveValue(id(LUND));
      await expect(winnerOf(page, RUNNER_UP), "a card saved as it was took the Runner-up back").toHaveValue(id(BRANDT));
      await expect(winnerOf(page, THIRD), "a card saved as it was took Third place back").toHaveValue(id(MARSH));
      await expect(winnerOf(page, PIN), "a card saved as it was took nearest the pin back").toHaveValue(id(ALDOUS));
      await expect(askingLines(page), "a card saved as it was left a line asking for a winner").toHaveCount(0);
      await expect(tally(page, "Awarded")).toContainText("4 / 4");
    });
  } finally {
    // Its events go first: they point at its course's tees.
    await rf.prisma.event.deleteMany({ where: { organizationId: club.orgId } });
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
