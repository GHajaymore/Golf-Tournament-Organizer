import { randomInt } from "node:crypto";
import type { BrowserContextOptions } from "@playwright/test";
import { test, expect, closeAll, type Browser, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, gotoStages, openRound, dayIn } from "./rounds-fixture";
import { keepCardOf } from "./keep-on-play";
import { expectFitsAt320, buttonFaults, pageSidewaysPx, LONG_NAMES } from "./overflow";

/**
 * A HOLE ENTERED WITH NO SIGNAL FINDS THE CLUB AFTER THE FINAL IS DRAWN AGAIN WITHOUT ITS PLAYER (23 Dec 2026; rows S1, S3,
 * S4 and S8 of the Golf Product Lead's ruling, and its budget: seen in 0 presses on 1 screen, cleared in 1 press).
 *
 * Ann v Bea is being kept on a phone with no signal: hole 1 won by Ann. The secretary draws the final again. The phone is
 * opened with signal, and its player has no match on the page any more. Walked as each of them:
 *
 *   the phone        "Not sent yet: on this phone only", over "no match", with the pair and the hole, and nothing to press;
 *                    then the club's answer and ONE press, Got it, still there after a reload; pressed, gone for good
 *   the secretary    what that phone held, by name, on the final's place on Rounds and in Recent changes; nothing of it on
 *                    the new final
 *   the club's doors ONE send, however often the page is opened
 *
 * By both doors, on a phone 393 wide and one 320 wide. Whose phone it is differs: signed in it is Bea's, and the redraw
 * drops Bea; at the round code a tapped match opens as its FIRST player, whoever holds the phone (`groupNeedsName`), so
 * there only the redraw that drops Ann leaves the phone with no match (S4). With Bea dropped the phone is still Ann's, and the
 * card itself says it and sends it (S4b: the component and database rows of the same name).
 *
 * Nobody chose the name at the round code, so there the answer says "this phone's" and never "you" or "your", and the club's
 * line says "A phone at the round code" and names nobody (Golf, 23 Dec evening, section 3a).
 *
 * Its own throwaway club for each, invented names, `@example.invalid`, dropped in a `finally`.
 * WHAT IT CANNOT SEE: a stroke card, a refusal with no line, another player on the phone, a full store, the club taking it after all, a
 * refusal that is only for now (component rows in `an-unsent-match-score-finds-the-club-after-a-new-draw.test.tsx`). And a page
 * OPENED with no signal, which nobody can see: the worker keeps four static files and no page (`public/sw.js`), so "with or without
 * signal" is true of a page already open.
 */

const WALKED = ["phone", "small-phone"];
test.describe.configure({ timeout: 180_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const markFor = (what: string, project: string) => `zz-unsent-${what}-${project.replace(/[^a-z]/gi, "").toLowerCase()}`;
const phoneOf = (browser: Browser, use: BrowserContextOptions, baseURL: string): Promise<BrowserContext> =>
  // A save the worker sends never meets `page.route` (e2e-traps.md), and nothing here is loaded offline.
  browser.newContext({ ...use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
/** The secretary is at the desk, whatever size the phone is. */
const deskOf = (browser: Browser, baseURL: string): Promise<BrowserContext> =>
  browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, storageState: { cookies: [], origins: [] } });
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const newCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

const CAT = "Zz Cat";
const NOT_SENT = "Not sent yet: on this phone only";
const TOLD = "Not saved: the club has been told";

/**
 * The final as Ann v Bea, live, kept by tapping who won each hole. `leaves`: which of the two the redraw drops. Its two players are picked
 * by the secretary, so the app calls it "this match" ("final" is said only where the rule makes it one: Golf 1-g, `matchCalledOf`).
 */
async function theFinal(mark: string, [ann, bea]: readonly [string, string], leaves: 0 | 1) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players, flights } = await makeEvent(club, "Winter Final", {
    status: "live",
    stages: [{ type: "Single Match Stage", format: "Match Play", scoringBasis: "gross", playedOn: dayIn("UTC") }],
    players: 3,
    flights: 1,
    event: { launchedAt: new Date(), format: "match", playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  for (const [i, name] of [ann, bea, CAT].entries()) await prisma.player.update({ where: { id: players[i].id }, data: { name } });
  const stageId = stages[0].id;
  const code = newCode();
  const rule = (a: string, b: string) => JSON.stringify({ kind: "named", a, b });
  await prisma.stage.update({ where: { id: stageId }, data: { accessCode: code, scoreInput: "hole-results", singleMatchRule: rule(players[0].id, players[1].id) } });
  const match = await prisma.match.create({
    data: { eventId: event.id, stageId, groupId: flights[0].id, round: 1, playerAId: players[0].id, playerBId: players[1].id, holes: JSON.stringify(new Array(18).fill(null)) },
  });
  const [stays, gone] = leaves === 1 ? [players[0], players[1]] : [players[1], players[0]];
  /** The match row as it is now: its two players, and the first holes, a dot for none. */
  const row = async () => {
    const m = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    return { pair: [m.playerAId, m.playerBId], holes: (JSON.parse(m.holes) as (string | null)[]).slice(0, 3).map((h) => h ?? ".").join("") };
  };
  return {
    club, eventId: event.id, stageId, matchId: match.id, code, ann, row,
    pair: `${ann} v ${bea}`,
    now: `${CAT} v ${leaves === 1 ? ann : bea}`,
    player: leaves === 1 ? bea : ann,
    email: gone.email!,
    newPair: [players[2].id, stays.id],
    ruleNow: () => prisma.stage.update({ where: { id: stageId }, data: { singleMatchRule: rule(players[2].id, stays.id) } }),
  };
}
type Final = Awaited<ReturnType<typeof theFinal>>;

type Door = {
  name: string;
  leaves: 0 | 1;
  /** What the title says of the player the redraw drops. */
  drops: string;
  /** What the page says with no match on it. */
  noMatch: RegExp;
  /** The door's own sentence, and the first words of the club's line. */
  told: (w: Final) => RegExp;
  sender: (w: Final) => string;
  open: (page: Page, w: Final, baseURL: string) => Promise<void>;
};
const DOORS: Record<"me" | "code", Door> = {
  me: {
    name: "My match",
    leaves: 1,
    drops: "without Bea, whose phone it is",
    noMatch: /^You have no match to keep in this tournament\./,
    told: (w) => new RegExp(`^This match was drawn again and you are no longer in it: it is now ${w.now}\\. Your ["“]hole 1 won by Zz Ann["”] was not saved, and the club has been told\\.$`),
    sender: (w) => `${w.player}['’]s phone`,
    open: async (page, w, baseURL) => {
      const { session } = await memberSession(w.eventId, w.email, w.player);
      await signInWith(page.context(), baseURL, session, w.eventId);
      await page.goto("/me/match");
    },
  },
  code: {
    name: "the round code's page",
    leaves: 0,
    drops: "without Ann, the player the page is opened as whoever holds the phone (S4)",
    noMatch: /^No match for you in /,
    told: (w) => new RegExp(`^This match was drawn again: it is now ${w.now}\\. This phone['’]s ["“]hole 1 won by Zz Ann["”] was not saved, and the club has been told\\.$`),
    sender: () => "A phone at the round code",
    open: async (page, w) => {
      await page.goto("/play");
      await expect(page.getByLabel("Your code"), "/play has not drawn its code box").toBeEnabled({ timeout: 20_000 });
      await page.getByLabel("Your code").fill(w.code);
      await page.getByRole("button", { name: "Continue" }).click();
      await keepCardOf(page, w.player);
    },
  },
};

/** The phone's signal to the club's match doors: none, or a club that has not answered yet, or fine. `sent`: what got through. */
async function signalOf(page: Page, matchId: string) {
  let answer = () => {};
  const signal = { is: "fine" as "none" | "slow" | "fine", sent: 0, answer: () => answer() };
  const answered = new Promise<void>((go) => (answer = go));
  await page.route(
    (url) => /^\/(play|me\/match)$/.test(url.pathname),
    async (route) => {
      const r = route.request();
      if (r.method() !== "POST" || !(r.postData() ?? "").includes(matchId)) return route.continue();
      if (signal.is === "none") return route.abort();
      signal.sent += 1;
      if (signal.is === "slow") await answered;
      return route.continue();
    },
  );
  return signal;
}

/** Hole 1 to Ann, with no signal: on the phone, and not at the club. */
async function holeOneWithNoSignal(page: Page, w: Final, signal: { is: string }) {
  const whoWon = page.getByRole("group", { name: "Who won hole 1", exact: true });
  await expect(whoWon, "the card has not opened on hole 1").toBeVisible({ timeout: 30_000 });
  const toAnn = whoWon.getByRole("button", { name: new RegExp(`^Hole 1 to ${literal(w.ann)}`) });
  await live(toAnn);
  signal.is = "none";
  await toAnn.click();
  await expect
    .poll(() => page.evaluate((id) => Object.keys(window.localStorage).filter((k) => k.startsWith("tourneyhq:pending-card:") && k.includes(id)).length, w.matchId), {
      message: "CONTROL: hole 1 was not kept on the phone",
    })
    .toBe(1);
  expect((await w.row()).holes, "CONTROL: the club has hole 1 already").toBe("...");
}

/** The secretary's own press, on Rounds & formats. */
async function drawAgain(rounds: Page, w: Final) {
  await w.ruleNow();
  await gotoStages(rounds);
  const card = await openRound(rounds, w.stageId);
  await card.getByRole("button", { name: "Draw this match again" }).click();
  await expect.poll(async () => (await w.row()).pair, { message: "the final was not drawn again", timeout: 20_000 }).toEqual(w.newPair);
}

for (const which of ["me", "code"] as const) {
  const door = DOORS[which];
  test(`${door.name}: a hole entered with no signal, the final drawn again ${door.drops}: shown, sent once, the club told, Got it`, async ({ browser, baseURL }, testInfo) => {
    test.skip(!WALKED.includes(testInfo.project.name), "walked on a phone 393 wide and one 320 wide");
    const mark = markFor(which, testInfo.project.name);
    const phone = await phoneOf(browser, testInfo.project.use, baseURL!);
    const desk = await deskOf(browser, baseURL!);
    const errors: string[] = [];
    let release = () => {};
    try {
      const w = await theFinal(mark, ["Zz Ann", "Zz Bea"], door.leaves);
      const page = await phone.newPage();
      watchPageErrors(page, errors, door.name);
      const signal = await signalOf(page, w.matchId);
      release = signal.answer;
      await door.open(page, w, baseURL!);
      await holeOneWithNoSignal(page, w, signal);

      await signIn(desk, baseURL!, w.club, w.eventId);
      const rounds = await desk.newPage();
      watchPageErrors(rounds, errors, "the secretary");
      await drawAgain(rounds, w);

      // Opened with signal; the club has the hole and has not answered yet. The old page goes first, with no signal: a card is
      // sent 0.6 seconds after its tap, and one it sent into a reload died there and was counted (PR #1935, 31 Dec).
      const at = page.url();
      await page.goto("about:blank");
      signal.is = "slow";
      await page.goto(at);
      const noMatch = page.getByText(door.noMatch);
      await expect(noMatch, `${door.name} has not drawn with no match`).toBeVisible({ timeout: 30_000 });
      const waiting = page.getByText(NOT_SENT, { exact: true });
      await expect(waiting, "the hole on this phone is on no screen, and nobody will ever hear of it").toHaveCount(1, { timeout: 20_000 });
      for (const words of [
        `${w.pair}, match`,
        `This phone holds holes entered for ${w.pair}. The club does not have them yet. They are being sent to the club.`,
        "Hole 1 won by Zz Ann.",
      ]) {
        await expect(page.getByText(words, { exact: true }), `the block does not say "${words}"`).toBeVisible();
      }
      expect((await waiting.boundingBox())!.y, "the block is under the words that say there is no match").toBeLessThan((await noMatch.boundingBox())!.y);
      await expect(page.getByRole("button", { name: /^(Got it|Remove from this phone)$/ }), "a hole on its way offers a press").toHaveCount(0);
      expect(await pageSidewaysPx(page), "the page scrolls sideways").toBeLessThanOrEqual(0);

      // The club answers.
      signal.answer();
      const told = page.getByText(TOLD, { exact: true });
      await expect(told, "the club's answer is not shown").toBeVisible({ timeout: 40_000 });
      const sentence = door.told(w);
      await expect(page.getByText(sentence), "not the door's own sentence").toBeVisible();
      await expect(waiting, "still said as not sent").toHaveCount(0);
      signal.is = "fine";
      await page.reload();
      await expect(noMatch).toBeVisible({ timeout: 30_000 });
      await expect(told, "gone on a reload, and it was never answered").toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(sentence)).toBeVisible();
      expect(await pageSidewaysPx(page), "the page scrolls sideways").toBeLessThanOrEqual(0);
      expect(await buttonFaults(page, "Got it")).toEqual([]);

      // The club is told: by name, on the final's place and in Recent changes, and nothing is on the new final.
      const line = new RegExp(`${door.sender(w)} sent hole 1 won by Zz Ann for ${w.pair}, after the match was drawn again as ${w.now}\\. It was not saved\\.`);
      await gotoStages(rounds);
      const card = await openRound(rounds, w.stageId);
      await expect(card.getByText(line).first(), "Rounds does not say what the phone held").toBeVisible();
      await rounds.goto(`/reports?bust=${Date.now()}`);
      await expect(rounds.locator("main"), "Recent changes does not say what the phone held").toContainText(line, { timeout: 20_000 });
      expect(await w.row(), "the old pair's hole is on the new final, or the new draw was undone").toEqual({ pair: w.newPair, holes: "..." });

      // ONE press, no question; and it stays gone.
      const gotIt = page.getByRole("button", { name: "Got it", exact: true });
      await expect(gotIt).toHaveCount(1);
      await gotIt.click();
      await expect(told, "Got it did not put it away in one press").toHaveCount(0);
      await page.reload();
      await expect(noMatch).toBeVisible({ timeout: 30_000 });
      await expect(told, "it came back after Got it").toHaveCount(0);
      expect(signal.sent, "not sent ONCE").toBe(1);
    } finally {
      release();
      await closeAll(phone, desk);
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

test("two long names fit a 320px phone, waiting and answered (S8)", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "the one phone that is taken down to 320 here");
  const mark = markFor("long", testInfo.project.name);
  const phone = await phoneOf(browser, testInfo.project.use, baseURL!);
  const desk = await deskOf(browser, baseURL!);
  const errors: string[] = [];
  try {
    const door = DOORS.me;
    const w = await theFinal(mark, LONG_NAMES, door.leaves);
    const page = await phone.newPage();
    watchPageErrors(page, errors, door.name);
    const signal = await signalOf(page, w.matchId);
    await door.open(page, w, baseURL!);
    await holeOneWithNoSignal(page, w, signal);
    await signIn(desk, baseURL!, w.club, w.eventId);
    const rounds = await desk.newPage();
    watchPageErrors(rounds, errors, "the secretary");
    await drawAgain(rounds, w);

    const pair = page.getByText(`${w.pair}, match`, { exact: true });
    await expectFitsAt320(page, page.locator("main"), "My match, a hole not sent yet", [page.getByText(NOT_SENT, { exact: true }), pair]);
    signal.is = "fine";
    await expectFitsAt320(page, page.locator("main"), "My match, the club told", [page.getByText(TOLD, { exact: true }), pair, page.getByRole("button", { name: "Got it", exact: true })]);
    expect(await buttonFaults(page, "Got it")).toEqual([]);
  } finally {
    await closeAll(phone, desk);
    await dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
