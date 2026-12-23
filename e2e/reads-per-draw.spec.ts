import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { READS_LOG } from "../scripts/ci/slow-request-env.mjs";
import { casualRoundInTheDatabase, seedCasual, teardownCasual } from "./casual-fixture.mjs";
import { live } from "./live";
import { ANN, BEA, play, startCasual, startNassau } from "./nassau-on-a-phone";
import { dropClub, makeClub, makeEvent, memberSession, prisma, returnCard, signInWith } from "./rounds-fixture";
import { READ_BUDGETS, readBreaches, readsIn, readsLine, tablesOf, type CountedScreen, type TableReads } from "./read-budgets";

/**
 * HOW OFTEN A SCREEN ASKS THE DATABASE TO DRAW ITSELF ONCE, COUNTED ON THE REAL SERVER.
 *
 * A casual round's screen asked 323 times (counted from the code, 14 Dec 2026), most of them the same rows over again. The
 * rows of one draw are now read once and shared, and this is what holds it: the ceilings are in `read-budgets.ts`.
 *
 * Asked with the context's own request and no page open, so nothing is fetched ahead and no screen refreshes itself while
 * the count is taken; one worker runs the whole suite, so nobody else is asking. Each screen is asked once first, so what
 * the server keeps between draws is already kept, and the SECOND ask is the one counted. A page closed just before may still be
 * being drawn on the server (14 Dec 2026: 245 reads where 139 is the screen's own), so the count starts once nothing is read.
 *
 * And what sharing must never do: hand one person's round to another, or let a save through on a lock read earlier.
 */
test.describe.configure({ timeout: 90_000 });

const LOG = join(process.cwd(), READS_LOG);
const ORGANIZER = join(process.cwd(), ".e2e", "organizer.json");

test.beforeEach(async ({ context, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "a server's reads are the same on every size of screen");
  await context.addCookies([{ name: "ng_session", value: process.env.READS_SESSION!, url: baseURL! }]);
});

test.beforeAll(async () => {
  const { session } = await seedCasual();
  process.env.READS_SESSION = session;
});
test.afterAll(async () => {
  rmSync(LOG, { force: true });
  await teardownCasual();
});

/** Waits until nothing has been written for `ms`: the server has finished reading. */
async function readingStops(ms: number, what: string) {
  const until = Date.now() + 15_000;
  let seen = -1;
  for (let length = readFileSync(LOG, "utf8").length; length !== seen; length = readFileSync(LOG, "utf8").length) {
    if (Date.now() > until) throw new Error(what);
    seen = length;
    await new Promise((done) => setTimeout(done, ms));
  }
}

/** Ask once and count, from a server that is reading nothing, until the count has not moved for 300 ms: a read may land just after the answer does. */
async function countedAsk(request: APIRequestContext, path: string): Promise<{ status: number; body: string; location: string; tables: TableReads }> {
  mkdirSync(dirname(LOG), { recursive: true });
  // The server writes only while this file is there.
  writeFileSync(LOG, "");
  try {
    await readingStops(1_000, `something was still reading the database 15 seconds before ${path} was asked`);
    writeFileSync(LOG, "");
    const answer = await request.get(path, { maxRedirects: 0 });
    const body = await answer.text();
    await readingStops(300, `${path} was still reading the database 15 seconds after it answered`);
    return { status: answer.status(), body, location: answer.headers()["location"] ?? "", tables: tablesOf(readFileSync(LOG, "utf8")) };
  } finally {
    rmSync(LOG, { force: true });
  }
}

/** The second ask of a screen, printed for `read-budgets.ts` and held to it. */
async function held(request: APIRequestContext, screen: CountedScreen, path: string) {
  const warm = await request.get(path, { maxRedirects: 0 });
  await warm.text();
  const counted = await countedAsk(request, path);
  console.log(readsLine(screen, counted.tables));
  expect.soft(readBreaches(READ_BUDGETS[screen], counted.tables), `${screen}: what it read, against read-budgets.ts`).toEqual([]);
  return counted;
}

/**
 * The first hole tapped, and WRITTEN. A casual match is kept on Score entry's own card (`ScoreEntryClient`), which has no
 * mark on each hole as a phone's card has: one line under the match answers the last press.
 */
async function holeOneIsWritten(page: Page) {
  const blank = await casualRoundInTheDatabase();
  expect(blank, "the round just set up has no match to score").not.toEqual([]);
  await play(page, { 1: ANN }, 1, 1);
  await expect(page.getByRole("status").filter({ hasText: /^\s*Saved\s*$/ }), "the first hole was not answered").toBeVisible({ timeout: 20_000 });
  expect(await casualRoundInTheDatabase(), "the screen says Saved over a row nobody wrote").not.toEqual(blank);
}

test("a casual round's screen, and the step through the dashboard to it, read the database no more than they may", async ({ context, page }) => {
  await startNassau(page, "20");
  await holeOneIsWritten(page);
  await page.close();

  const entry = await held(context.request, "casual-entry", "/entry");
  expect(entry.status).toBe(200);
  expect(entry.body, "the round that was set up is not the one drawn").toContain(ANN);
  // THE CONTROL: a counter that is not connected counts nothing, and nothing is under every ceiling.
  expect(readsIn(entry.tables), "the server wrote down next to no reads: it is not counting (E2E_COUNT_READS, scripts/ci/slow-request-env.mjs)").toBeGreaterThan(50);
  expect(Object.keys(entry.tables)).toContain("Event");

  // A casual round has no dashboard: this is the cost of being sent on.
  const step = await held(context.request, "casual-dashboard", "/dashboard");
  // The redirect itself: a dashboard that WAS drawn holds the address too, in its menu.
  expect(step.status === 307 ? step.location : step.body, "/dashboard did not send a casual round to its own screen").toMatch(step.status === 307 ? /\/entry/ : /NEXT_REDIRECT;\w+;\/entry|url=\/entry/);
  expect(readsIn(step.tables), "/dashboard was sent on without one read: it was not this server's answer").toBeGreaterThan(0);
  expect(existsSync(LOG), "the count was left running").toBe(false);
});

test("a skins round of four, counted", async ({ context, page }) => {
  await startCasual(page, { format: "Stroke Play", game: "Skins", stake: "5", names: [ANN, BEA, "Cat Zed", "Dee Zed"] });
  await expect(page.getByRole("heading", { level: 1, name: "The round" })).toBeVisible();
  await page.close();
  const entry = await held(context.request, "casual-skins-entry", "/entry");
  expect(entry.status).toBe(200);
  expect(entry.body).toContain("Dee Zed");
});

test("the organizer's dashboard, counted", async ({ browser, baseURL }) => {
  // A club of its own: the shared one is as the specs before this left it, and a count would move with them.
  const mark = "zz-reads-per-draw";
  const organizer = await browser.newContext();
  try {
    const club = await makeClub(mark);
    const { event } = await makeEvent(club, "Medal", { status: "live", stages: [{}, {}], players: 8 });
    await signInWith(organizer, baseURL!, club.session, event.id);
    const dashboard = await held(organizer.request, "organizer-dashboard", "/dashboard");
    expect(dashboard.status).toBe(200);
    expect(dashboard.body, "the dashboard drawn is not this tournament's").toContain(`${mark} Medal`);
  } finally {
    await organizer.close();
    await dropClub(mark);
  }
});

/** The tournament above has nothing scored. What a screen asks about a course only once there are scores on its card is counted here. */
test("the organizer's dashboard and Score entry of a round scored on a typed card, counted", async ({ browser, baseURL }) => {
  const mark = "zz-reads-scored";
  const organizer = await browser.newContext();
  try {
    const club = await makeClub(mark);
    const { event, stages, players } = await makeEvent(club, "Medal", { status: "live", stages: [{}, {}], players: 8 });
    expect([event.courseId, event.customPars], "fixture: the tournament is not on a typed card").toEqual([null, expect.stringMatching(/^\[\d/)]);
    for (const p of players) await returnCard(event.id, stages[0].id, p.id);
    await signInWith(organizer, baseURL!, club.session, event.id);
    const dashboard = await held(organizer.request, "scored-dashboard", "/dashboard");
    expect(dashboard.status).toBe(200);
    expect(dashboard.body, "the dashboard drawn is not this tournament's").toContain(`${mark} Medal`);
    const entry = await held(organizer.request, "scored-entry", `/entry?round=${stages[0].id}`);
    expect(entry.status).toBe(200);
    expect(entry.body, "the round drawn is not this tournament's").toContain(players[0].name);
  } finally {
    await organizer.close();
    await dropClub(mark);
  }
});

test("two people asking at the same moment are each shown their own round", async ({ browser, context, page }) => {
  await startNassau(page, "20");
  await expect(page.getByRole("button", { name: `Hole 1 to ${ANN}` })).toBeVisible();
  await page.close();

  const organizer = await browser.newContext({ storageState: ORGANIZER });
  try {
    const bodyOf = async (request: APIRequestContext) => {
      const answer = await request.get("/entry", { maxRedirects: 0 });
      expect(answer.status()).toBe(200);
      return answer.text();
    };
    // Four at a time, the two people by turns, so each draw has the other person's in flight beside it.
    for (let round = 0; round < 3; round += 1) {
      const [casual, club, casualAgain, clubAgain] = await Promise.all([context.request, organizer.request, context.request, organizer.request].map(bodyOf));
      for (const mine of [casual, casualAgain]) {
        expect(mine).toContain(BEA);
        expect(mine, "the casual round's screen holds the club's player").not.toContain("Ned Calloway");
      }
      for (const theirs of [club, clubAgain]) {
        expect(theirs).toContain("Ned Calloway");
        expect(theirs, "the club's screen holds the casual round's player").not.toContain(BEA);
      }
    }
  } finally {
    await organizer.close();
  }
});

/**
 * WHAT IT PROVES: a save never acts on a lock read for an earlier draw, or for an earlier save.
 *
 * A club's match, because completing one locks it and a casual round is never completed. Its player keeps it on My match
 * (`MatchKeeper`), tapped as `a-match-off-the-tenth-is-won-on-the-fifth.spec.ts` taps it.
 */
test("a tournament completed while its screen is open refuses the next hole in words, and keeps the card as it was", async ({ browser, baseURL }, testInfo) => {
  const mark = "zz-reads-completed";
  const phone = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  try {
    const club = await makeClub(mark);
    const { event, stages, players, flights } = await makeEvent(club, "Winter Matchplay", {
      status: "live",
      stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross" }],
      players: 2,
      flights: 1,
      event: { format: "match", scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const [player, opponent] = players;
    const { id } = await prisma.match.create({
      data: { eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: 1, playerAId: player.id, playerBId: opponent.id, holes: JSON.stringify(new Array(18).fill(null)) },
    });
    const card = () => prisma.match.findUniqueOrThrow({ where: { id } });
    const firstTwo = async () => (JSON.parse((await card()).holes) as (string | null)[]).slice(0, 2);

    const { session } = await memberSession(event.id, player.email, player.name);
    await signInWith(phone, baseURL!, session, event.id);
    const page = await phone.newPage();
    const answer = (hole: number, winner: string) => page.getByRole("group", { name: `Who won hole ${hole}`, exact: true }).getByRole("button", { name: `Hole ${hole} to ${winner}` });
    const chip = (hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole}, `) });

    await page.goto(`/me/match?m=${encodeURIComponent(id)}`);
    await expect(answer(1, player.name), "My match did not open on the 1st").toBeVisible({ timeout: 30_000 });
    await live(answer(1, player.name));
    await answer(1, player.name).click();
    await expect.poll(firstTwo, { message: "the first hole was not written", timeout: 20_000 }).toEqual(["A", null]);
    await expect(chip(1), "the first hole was not answered").toHaveAttribute("data-sync", "sent", { timeout: 20_000 });
    const before = await card();

    // Somebody else completes it; this screen was drawn before they did, and is not drawn again.
    await prisma.event.update({ where: { id: event.id }, data: { status: "completed", completedAt: new Date() } });
    await answer(2, opponent.name).click();
    await expect(page.getByRole("status").filter({ hasText: "Not sent: Locked because the tournament is completed." }), "the hole was taken on a completed tournament").toBeVisible({ timeout: 20_000 });
    await expect(chip(2), "the refused hole is not marked").toHaveAttribute("data-sync", "refused");
    expect(await card(), "the refused hole was written").toEqual(before);
  } finally {
    await phone.close();
    await dropClub(mark);
  }
});
