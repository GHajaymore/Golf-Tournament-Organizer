import type { BrowserContextOptions } from "@playwright/test";
import { test, expect, closeAll, type Browser, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, gotoStages, openRound, dayIn, CARD_PARS } from "./rounds-fixture";

/**
 * THE FINAL IS DRAWN AGAIN WHILE PHONES AND THE DESK STILL SHOW THE OLD ONE (n13, 23 Dec 2026).
 *
 * A medal, then first against second: a FINAL, as the app calls one (two players named by hand are "a match"). It is made as
 * Ann v Bea; Cat's medal card is put right, so the rule gives Cat v Ann, and the secretary draws it again on Rounds & formats.
 * What each person then sees, walked as them (the words are the Golf Product Lead's):
 *
 *   Ann's phone      her hole is refused, told what the final is now, marked "not saved", ONE press to open the new final,
 *                    and the next tap goes to the new final
 *   Bea's phone      told she is no longer in it, and offered no press
 *   the secretary    one line for each phone on Rounds until Got it; the lines stay in Recent changes
 *   Score entry      a hole pressed on the old page is refused, with the same one press; typing kept from before is SAID, never
 *                    put back, on every load until Got it
 *   Ann, no signal   a hole kept on her phone goes first: the card says so and takes no tap until the club has answered
 *
 * Its own throwaway club for each, invented names, `@example.invalid`, dropped in a `finally`.
 * WHAT IT CANNOT SEE: two presses in the same instant (the audit files hold those), and a stroke card (component rows).
 */

const WALKED = ["desktop", "phone"];
test.describe.configure({ timeout: 180_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const markFor = (what: string, project: string) => `zz-again-${what}-${project.replace(/[^a-z]/gi, "").toLowerCase()}`;
const phoneOf = (browser: Browser, use: BrowserContextOptions, baseURL: string): Promise<BrowserContext> =>
  // A save the worker sends never meets `page.route` (e2e-traps.md), and nothing here is loaded offline.
  browser.newContext({ ...use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });

const [ANN, BEA, CAT] = ["Zz Ann", "Zz Bea", "Zz Cat"];
const OLD_PAIR = `${ANN} v ${BEA}`;
const NOW = `${CAT} v ${ANN}`;
/** Ruling Q1, as a phone reads it. Straight or curly quotes. */
const TOLD_ANN = new RegExp(`This final was drawn again: it is now ${NOW}\\. Your ["“]hole 1 won by ${ANN}["”] was not saved, and the club has been told\\.`);
const TOLD_BEA = new RegExp(`This final was drawn again and you are no longer in it: it is now ${NOW}\\. Your ["“]hole 1 won by ${BEA}["”] was not saved, and the club has been told\\.`);
const TOLD_DESK = `This final was drawn again since this page was opened: it is now ${NOW}. Hole 1 was not saved.`;
/** 1-a and 1-b: the club's line for a phone, and the tail said once under the last. */
const clubsLine = (who: string) => new RegExp(`${who}['’]s phone sent hole 1 won by ${who} for ${OLD_PAIR}, after the final was drawn again as ${NOW}\\. It was not saved\\.`);
const TAIL = `If ${OLD_PAIR} had already begun, decide which match is the final.`;
/** 4.2-a, whole. */
const notPutBack = (held: string) => `Typing kept on this computer for ${OLD_PAIR} was not put back: the final was drawn again and is now ${NOW}. It held ${held}. Nothing was saved.`;
const NOT_PUT_BACK = notPutBack(`hole 1 won by ${ANN}, hole 2 halved`);
/** 4.3-a, three sentences. */
const BEING_SENT = `This phone holds holes entered for ${OLD_PAIR}, before the final was drawn again. They are being sent to the club. This card opens as soon as the club answers.`;

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
const whoWon = (page: Page, hole: number) => page.getByRole("group", { name: `Who won hole ${hole}`, exact: true });
async function give(page: Page, hole: number, to: string) {
  await expect(whoWon(page, hole), `the card is not on hole ${hole}`).toBeVisible({ timeout: 30_000 });
  const answer = whoWon(page, hole).getByRole("button", { name: new RegExp(`^Hole ${hole} to ${to}`) });
  await live(answer);
  await answer.click();
}
/** Every press the card offers for this hole, pressed at once: what a card that takes no tap must ignore. */
const pressAll = (page: Page, name: RegExp) =>
  page.getByRole("button", { name }).evaluateAll((all) => all.forEach((b) => (b as HTMLButtonElement).click()));
/** What this device keeps for the match, by key, as it stands now. */
const keptOnDevice = (page: Page, matchId: string) =>
  page.evaluate((id) => Object.keys(window.localStorage).filter((k) => k.includes(id)).sort().map((k) => `${k} = ${window.localStorage.getItem(k)}`), matchId);

/** A card level with par but for one hole, which is `by` over it. */
const parBut = (hole: number, by: number) => JSON.stringify(CARD_PARS.map((p, i) => (i === hole - 1 ? p + by : p)));

/** A live tournament: a medal finished with Ann first, Bea second and Cat third, then the final, made as Ann v Bea and kept by tapping who won each hole. */
async function finalOfTwo(mark: string) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players, flights } = await makeEvent(club, "Winter Final", {
    status: "live",
    stages: [
      { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
      { type: "Single Match Stage", format: "Match Play", scoringBasis: "gross", playedOn: dayIn("UTC") },
    ],
    players: 3,
    flights: 1,
    event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  const [ann, bea, cat] = players;
  for (const [i, name] of [ANN, BEA, CAT].entries()) await prisma.player.update({ where: { id: players[i].id }, data: { name } });
  const [medal, final] = stages;
  const stageId = final.id;
  // One handicap for all three, so the medal's order is the cards' and nothing else's.
  await prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 10 } });
  for (const [playerId, strokes] of [[ann.id, parBut(18, 0)], [bea.id, parBut(18, 1)], [cat.id, parBut(18, 2)]]) {
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: medal.id, playerId, strokes, status: "approved" } });
  }
  await prisma.stage.update({ where: { id: medal.id }, data: { closedAt: new Date() } });
  await prisma.stage.update({ where: { id: stageId }, data: { scoreInput: "hole-results", singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }) } });
  const match = await prisma.match.create({
    data: { eventId: event.id, stageId, groupId: flights[0].id, round: 1, playerAId: ann.id, playerBId: bea.id, holes: JSON.stringify(new Array(18).fill(null)) },
  });
  /** The first holes of the club's row, a dot for none. */
  const holes = async () =>
    (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).holes) as (string | null)[]).slice(0, 3).map((h) => h ?? ".").join("");
  /** Cat's medal card put right, to one under par: Cat is first and Ann second, so the rule gives Cat v Ann. */
  const ruleNow = () => prisma.scorecard.updateMany({ where: { eventId: event.id, stageId: medal.id, playerId: cat.id }, data: { strokes: parBut(1, -1) } });
  const pair = async () => {
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    return [m.playerAId, m.playerBId];
  };
  return { club, event, stageId, matchId: match.id, ann, bea, cat, holes, ruleNow, pair };
}
type Final = Awaited<ReturnType<typeof finalOfTwo>>;

/** The secretary draws the final again, on Rounds & formats, by the press that is there. */
async function drawAgain(rounds: Page, w: Final) {
  await w.ruleNow();
  await gotoStages(rounds);
  const card = await openRound(rounds, w.stageId);
  await card.getByRole("button", { name: "Draw this match again" }).click();
  await expect.poll(w.pair, { message: "the final was not drawn again as Cat v Ann", timeout: 20_000 }).toEqual([w.cat.id, w.ann.id]);
}
async function myMatch(ctx: BrowserContext, baseURL: string, w: Final, who: { email: string | null }, name: string, errors: string[]): Promise<Page> {
  const { session } = await memberSession(w.event.id, who.email!, name);
  await signInWith(ctx, baseURL, session, w.event.id);
  const page = await ctx.newPage();
  watchPageErrors(page, errors, name);
  await page.goto("/me/match");
  await expect(whoWon(page, 1), `${name}'s card has not opened on hole 1`).toBeVisible({ timeout: 30_000 });
  return page;
}

test("Ann is told and opens the new final with one press, Bea is told and offered none, and the club reads both until Got it", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const mark = markFor("phones", testInfo.project.name);
  const annsPhone = await phoneOf(browser, testInfo.project.use, baseURL!);
  const beasPhone = await phoneOf(browser, testInfo.project.use, baseURL!);
  const errors: string[] = [];
  watchPageErrors(page, errors, "the secretary");
  try {
    const w = await finalOfTwo(mark);
    await signIn(context, baseURL!, w.club, w.event.id);
    const ann = await myMatch(annsPhone, baseURL!, w, w.ann, ANN, errors);
    const bea = await myMatch(beasPhone, baseURL!, w, w.bea, BEA, errors);
    await drawAgain(page, w);

    await give(ann, 1, ANN);
    await expect(ann.getByText(TOLD_ANN).first(), "Ann is not told what the final is now").toBeVisible({ timeout: 30_000 });
    await expect(chip(ann, 1), "hole 1 does not read not saved").toHaveAccessibleName(/, not saved/i);
    const open = ann.getByRole("button", { name: `Open ${NOW}` });
    await expect(open, "Ann is not offered ONE press to open the new final").toHaveCount(1);

    await give(bea, 1, BEA);
    await expect(bea.getByText(TOLD_BEA).first(), "Bea is not told she is no longer in the final").toBeVisible({ timeout: 30_000 });
    await expect(bea.getByRole("button", { name: /^Open / }), "Bea is offered a final she is not in").toHaveCount(0);
    expect(await w.holes(), "a hole played for the old pair is on the new final").toBe("...");

    // The club's side: a line for each phone and one tail, on the draw's place.
    await gotoStages(page);
    const card = await openRound(page, w.stageId);
    await expect(card.getByText(clubsLine(ANN)).first(), "Rounds does not say what Ann's phone sent").toBeVisible();
    await expect(card.getByText(clubsLine(BEA)).first(), "Rounds does not say what Bea's phone sent").toBeVisible();
    expect((await card.innerText()).split(TAIL).length - 1, "the tail is not said once, under the last line").toBe(1);
    await card.getByRole("button", { name: "Got it" }).click();
    await expect(card.getByText(clubsLine(ANN)), "Got it did not put the notice away").toHaveCount(0, { timeout: 20_000 });
    await gotoStages(page);
    const again = await openRound(page, w.stageId);
    await expect(again.getByText(NOW).first(), "Rounds has not drawn the final").toBeVisible();
    await expect(again.getByText(clubsLine(BEA)), "the notice came back after Got it").toHaveCount(0);
    await page.goto(`/reports?bust=${Date.now()}`);
    await expect(page.locator("main"), "Got it took Ann's line out of Recent changes").toContainText(clubsLine(ANN), { timeout: 20_000 });
    await expect(page.locator("main"), "Got it took Bea's line out of Recent changes").toContainText(clubsLine(BEA));

    // One press, and the next tap is the new final's: Ann is its second-named player.
    await open.click();
    await expect(ann.getByRole("heading", { level: 1, name: new RegExp(`${CAT}.*${ANN}`) }), "the press did not open Cat v Ann").toBeVisible({ timeout: 30_000 });
    await give(ann, 1, ANN);
    await expect.poll(w.holes, { message: "a tap on the opened card did not reach the new final", timeout: 30_000 }).toBe("B..");
  } finally {
    await closeAll(annsPhone, beasPhone);
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("Score entry left open on the old final: the hole is refused with one press to open the new one", async ({ page, context, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const mark = markFor("desk", testInfo.project.name);
  const errors: string[] = [];
  watchPageErrors(page, errors, "Score entry");
  try {
    const w = await finalOfTwo(mark);
    await signIn(context, baseURL!, w.club, w.event.id);
    await page.goto(`/entry?round=${encodeURIComponent(w.stageId)}`);
    const toAnn = page.getByRole("button", { name: `Hole 1 to ${ANN}`, exact: true });
    await expect(toAnn).toBeEnabled({ timeout: 30_000 });
    await live(toAnn);
    const rounds = await context.newPage();
    watchPageErrors(rounds, errors, "Rounds & formats");
    await drawAgain(rounds, w);
    await rounds.close();

    await toAnn.click();
    await expect(page.getByText(TOLD_DESK).first(), "Score entry does not say the final was drawn again").toBeVisible({ timeout: 30_000 });
    expect(await w.holes(), "the desk's hole for the old pair is on the new final").toBe("...");
    await page.getByRole("button", { name: `Open ${NOW}` }).click();
    // The refused hole is on this computer still, and is the only copy: it is said, and the card opens on Got it (4.2-a).
    const heldHere = page.getByText(notPutBack(`hole 1 won by ${ANN}`));
    await expect(heldHere.first(), "the refused hole is not said on the opened card").toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Got it" }).click();
    await expect(heldHere, "Got it did not put the words away").toHaveCount(0);
    await page.getByRole("button", { name: `Hole 1 to ${CAT}`, exact: true }).click({ timeout: 30_000 });
    await expect.poll(w.holes, { message: "a hole on the opened card did not reach the new final", timeout: 30_000 }).toBe("A..");
  } finally {
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("Score entry: typing kept for the old final is said on every load and never put back, until Got it", async ({ browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const mark = markFor("typing", testInfo.project.name);
  const desk = await phoneOf(browser, testInfo.project.use, baseURL!);
  const errors: string[] = [];
  try {
    const w = await finalOfTwo(mark);
    await signIn(desk, baseURL!, w.club, w.event.id);
    const page = await desk.newPage();
    watchPageErrors(page, errors, "Score entry");
    let signal = true;
    await page.route("**/entry**", (r) => (r.request().method() === "POST" && !signal ? r.abort() : r.continue()));
    const hole = (n: number, to: string) => page.getByRole("button", { name: `Hole ${n} ${to}`, exact: true });
    await page.goto(`/entry?round=${encodeURIComponent(w.stageId)}`);
    await expect(hole(1, `to ${ANN}`)).toBeEnabled({ timeout: 30_000 });
    await live(hole(1, `to ${ANN}`));

    // Two holes with no signal: on this computer, and not at the club.
    signal = false;
    await hole(1, `to ${ANN}`).click();
    await hole(2, "halved").click();
    await expect.poll(async () => (await keptOnDevice(page, w.matchId)).join(), { message: "CONTROL: the two holes were not kept on this computer" }).toMatch(/"A","H"/);
    expect(await w.holes(), "CONTROL: the club has them already").toBe("...");

    const rounds = await desk.newPage();
    watchPageErrors(rounds, errors, "Rounds & formats");
    await drawAgain(rounds, w);
    await rounds.close();
    signal = true;

    const said = page.getByText(NOT_PUT_BACK);
    for (const load of ["first", "second"]) {
      await page.reload();
      await expect(said.first(), `the ${load} load does not say what was kept, in 4.2-a's words`).toBeVisible({ timeout: 30_000 });
      const before = await keptOnDevice(page, w.matchId);
      expect(before.join(), `the ${load} load forgot the only copy of those holes`).toMatch(/"A","H"/);
      // The card takes no typing until the words are answered: one press would write over that copy.
      await pressAll(page, /^Hole 3 (to |halved)/);
      expect(await keptOnDevice(page, w.matchId), `the ${load} load took typing over the kept copy`).toEqual(before);
    }
    expect(await w.holes(), "typing kept for the old pair reached the new final").toBe("...");

    await page.getByRole("button", { name: "Got it" }).click();
    await expect(said, "Got it did not put the words away").toHaveCount(0);
    await hole(1, `to ${CAT}`).click();
    await expect.poll(w.holes, { message: "the card did not open after Got it", timeout: 30_000 }).toBe("A..");
    await page.reload();
    await expect(hole(1, `to ${CAT}`), "the hole saved after Got it is not on the card").toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(said, "the words came back after Got it").toHaveCount(0);
  } finally {
    await closeAll(desk);
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("My match: a hole kept on the phone for the old final goes first, and the card opens when the club has answered", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(!WALKED.includes(testInfo.project.name), "walked at laptop and phone size");
  const mark = markFor("held", testInfo.project.name);
  const annsPhone = await phoneOf(browser, testInfo.project.use, baseURL!);
  const errors: string[] = [];
  watchPageErrors(page, errors, "the secretary");
  let answer = () => {};
  try {
    const w = await finalOfTwo(mark);
    await signIn(context, baseURL!, w.club, w.event.id);
    const ann = await myMatch(annsPhone, baseURL!, w, w.ann, ANN, errors);
    // No signal first; then a club that has the hole and has not answered yet; then the answer.
    const answered = new Promise<void>((go) => (answer = go));
    let signal = false;
    await ann.route("**/me/match**", async (r) => {
      if (r.request().method() !== "POST") return r.continue();
      if (!signal) return r.abort();
      await answered;
      return r.continue();
    });
    await give(ann, 1, ANN);
    await expect.poll(async () => (await keptOnDevice(ann, w.matchId)).join(), { message: "CONTROL: hole 1 was not kept on the phone" }).toMatch(/"A"/);
    await drawAgain(page, w);

    signal = true;
    await ann.reload();
    await expect(ann.getByText(BEING_SENT).first(), "the card does not say it waits for the club (4.3-a)").toBeVisible({ timeout: 30_000 });
    const before = await keptOnDevice(ann, w.matchId);
    expect(before.join(), "the old pair's hole left the phone before the club answered").toMatch(/"A"/);
    await pressAll(ann, /^Hole \d+ (to |halved)/);
    expect(await keptOnDevice(ann, w.matchId), "a tap was taken over the hole on its way").toEqual(before);

    answer();
    await expect(ann.getByText(TOLD_ANN).first(), "the club's answer is not said").toBeVisible({ timeout: 40_000 });
    await expect(ann.getByText(BEING_SENT), "the card still says it is waiting").toHaveCount(0);
    expect(await w.holes(), "the old pair's hole is on the new final").toBe("...");
    await give(ann, 1, ANN);
    await expect.poll(w.holes, { message: "the card did not open: a tap after the answer never reached the new final", timeout: 30_000 }).toBe("B..");
  } finally {
    answer();
    await closeAll(annsPhone);
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
