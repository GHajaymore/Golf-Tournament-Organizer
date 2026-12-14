import type { Page } from "@playwright/test";
import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { pressComplete, pressReopen } from "./end-early";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { pageSidewaysPx } from "./overflow";
import { NO_PLACE_ON_THE_LIST, readList, leadersOnToday } from "./final-boards";
import { seedCasual, teardownCasual } from "./casual-fixture.mjs";
import { STANDINGS_HELD } from "../src/lib/tournament-settings";

/**
 * THE TRAIN 4 WALK AT 375 WIDE (14 Dec 2026). Never merged: it exists to be run on GitHub (repeat-spec.yml, project phone) and its
 * pictures read. Seven short tests, one per item of the QA gate's section 3. Each sets the window to 375x812, asserts the rule it
 * walks, checks the page does not scroll sideways, and saves the window (and `main` whole where it runs below the fold).
 * The club, its events and players carry invented names. Every club is dropped in its finally.
 */
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ timeout: 180_000 });

const SIZE = { width: 375, height: 812 };
const day = () => rf.dayIn("UTC");
/** Par is the fixture's 71, handicap 0; the extras on top of it, hole by hole: none / the 18th / the first three / every hole: 71, 72, 74, 89. */
const EXTRAS = [[], [17], [0, 1, 2], Array.from({ length: 18 }, (_, h) => h)];
const card = (i: number) => JSON.stringify(rf.CARD_PARS.map((par, h) => par + (EXTRAS[i].includes(h) ? 1 : 0)));

async function newClub(mark: string, timeZone: string | undefined = "UTC") {
  const club = await rf.makeClub(mark, timeZone ? { timeZone } : {});
  await rf.prisma.organization.update({ where: { id: club.orgId }, data: { name: "Larchmere Golf Club" } });
  return club;
}
async function dropIt(club: rf.Club) {
  await rf.prisma.organization.deleteMany({ where: { id: club.orgId } });
  await rf.dropClub(club.mark);
}
const EVENT = { launchedAt: new Date(), course: "Hollins Moss" };

/** The window as a person sees it, after the page is checked for sideways scroll; `main` whole where it runs below the fold. */
async function shoot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string, whole = false) {
  await page.waitForTimeout(500);
  const over = await pageSidewaysPx(page);
  expect(over, `${name}: the page scrolls sideways by ${over}px at 375`).toBeLessThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath(`${name}-window.png`) });
  if (whole) {
    const main = page.locator("main");
    if (await main.count()) await main.first().screenshot({ path: testInfo.outputPath(`${name}-main.png`) });
    else await page.screenshot({ path: testInfo.outputPath(`${name}-full.png`), fullPage: true });
  }
}

/** Another person's phone: a fresh context at 375. */
async function phoneOf(browser: import("@playwright/test").Browser, baseURL: string, project: object, session?: string, eventId?: string) {
  const ctx = await browser.newContext({ ...project, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  if (session && eventId) await rf.signInWith(ctx, baseURL, session, eventId);
  const page = await ctx.newPage();
  await page.setViewportSize(SIZE);
  return { ctx, page };
}

/** A medal round closed with four cards, then a Single Match final between the first two. `played` holes are the match's. */
async function medalThenFinal(club: rf.Club, holes: Array<string | null> | null, finalClosed: boolean) {
  const { event, stages, players } = await rf.makeEvent(club, "Spring Championship", {
    status: "live",
    stages: [
      { playedOn: day(), scoringBasis: "gross" },
      { type: "Single Match Stage", format: "Match Play", playedOn: day(), scoringBasis: "gross" },
    ],
    players: 4,
    event: { ...EVENT, name: "Spring Championship", leaderboardVisibility: "public" },
  });
  const [round, final] = stages;
  await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
  for (const [i, p] of players.entries()) await rf.prisma.scorecard.create({ data: { eventId: event.id, stageId: round.id, playerId: p.id, strokes: card(i), status: "approved" } });
  await rf.prisma.stage.update({ where: { id: round.id }, data: { closedAt: new Date() } });
  await rf.prisma.stage.update({ where: { id: final.id }, data: { singleMatchRule: JSON.stringify({ kind: "named", a: players[0].id, b: players[1].id }), ...(finalClosed ? { closedAt: new Date() } : {}) } });
  const carrier = await rf.prisma.group.create({ data: { eventId: event.id, stageId: final.id, isCarrier: true, name: "Match Play — Round 2", position: 12 } });
  await rf.prisma.match.create({
    data: { eventId: event.id, stageId: final.id, groupId: carrier.id, round: 1, playerAId: players[0].id, playerBId: players[1].id, holes: JSON.stringify(holes ?? Array(18).fill(null)), scoreStatus: "confirmed" },
  });
  return { event, final, players, names: players.map((p) => p.name) };
}

test("1. a final still to be won: the board places nobody and says why; the last hole is entered and it names the winner; a player outside the final reads both", async ({ page, browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await page.setViewportSize(SIZE);
  const club = await newClub("zz-t4w-one");
  const opened: Array<import("@playwright/test").BrowserContext> = [];
  try {
    // Seventeen holes played, the first won: one up with one to play, so nothing is won yet (Rules of Golf 3.2a).
    const { event, players, names } = await medalThenFinal(club, ["A", ...Array(16).fill("H"), null], false);
    const [p1, p2, p3] = names;
    await rf.signIn(page.context(), baseURL!, club, event.id);
    const pub = await phoneOf(browser, baseURL!, testInfo.project.use);
    opened.push(pub.ctx);
    watchPageErrors(pub.page, errors, "public");
    const { session } = await rf.memberSession(event.id, `${club.mark}-p2@example.invalid`, p3);
    const mine = await phoneOf(browser, baseURL!, testInfo.project.use, session, event.id);
    opened.push(mine.ctx);
    watchPageErrors(mine.page, errors, "player outside the final");

    // BEFORE: nobody has a place, in the order the round gave, and the board says why.
    const unplaced = names.map((n) => [n, NO_PLACE_ON_THE_LIST]);
    await pub.page.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
    await expect.poll(() => readList(pub.page), { timeout: 30_000, message: "the public board gives somebody a place while the final is still to be won" }).toEqual(unplaced);
    await expect(pub.page.getByText(/is still to be won\. Nobody is first until it is over\./).locator("visible=true").first(), "the board does not say why nobody is first").toBeVisible();
    await shoot(pub.page, testInfo, "1a-public-before", true);
    await mine.page.goto(`/me?bust=${Date.now()}`);
    const before = await leadersOnToday(mine.page);
    await expect(before.getByText(/Position \d/), "Today places somebody while the final is still to be won").toHaveCount(0);
    await shoot(mine.page, testInfo, "1b-today-outside-before", true);

    // THE LAST HOLE, as the secretary enters it: the winner and "1 UP". Nothing else is pressed.
    await page.goto(`/entry?bust=${Date.now()}`);
    // Score entry opens this round on "Whole field" (a stroke card per player); the match is kept under "Match by match".
    await pressRadio(page.getByRole("radio", { name: "Match by match" }));
    const different = page.getByRole("button", { name: /Enter it a different way/ });
    const matchRow = page.locator(".entry-matchlist button").first();
    await expect(different.or(matchRow).first(), `Score entry offers no match: ${(await page.locator("main").innerText()).slice(0, 1500)}`).toBeVisible({ timeout: 25_000 });
    if (!(await different.isVisible())) await matchRow.click();
    await different.click({ timeout: 20_000 });
    await page.getByRole("button", { name: /Final result only/ }).click();
    await pressRadio(page.getByRole("radio", { name: p1 }));
    await page.getByPlaceholder("3&2").fill("1 UP");
    await shoot(page, testInfo, "1c-score-entry");
    await page.getByRole("button", { name: /Apply result/ }).click();
    await expect.poll(async () => (JSON.parse((await rf.prisma.match.findFirstOrThrow({ where: { eventId: event.id } })).holes) as unknown[]).filter((h) => h !== null).length, { timeout: 20_000, message: "the last hole was not stored" }).toBe(18);

    // AFTER: the board names the winner, the others follow, and the outside player is third.
    const placed = [[p1, "1"], [p2, "2"], [p3, "3"], [names[3], "4"]];
    await pub.page.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
    await expect.poll(() => readList(pub.page), { timeout: 30_000, message: "after the last hole the board does not name the winner" }).toEqual(placed);
    await expect(pub.page.getByText(`${p1} won the final`).locator("visible=true").first(), "the board does not say who won the final").toBeVisible();
    await shoot(pub.page, testInfo, "1d-public-after", true);
    await mine.page.goto(`/me?bust=${Date.now()}`);
    const after = await leadersOnToday(mine.page);
    await expect(after.getByText("Position 3, you,"), "Today does not put the outside player third once the final is won").toBeVisible({ timeout: 30_000 });
    await shoot(mine.page, testInfo, "1e-today-outside-after", true);
    expect(players.length).toBe(4);
  } finally {
    await closeAll(...opened);
    await dropIt(club);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("2. taken back: a play-off said, the tournament reopened, 'They share first place' saved: both finalists are T1 again", async ({ page, browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await page.setViewportSize(SIZE);
  const club = await newClub("zz-t4w-two");
  const opened: Array<import("@playwright/test").BrowserContext> = [];
  try {
    const { event, names } = await medalThenFinal(club, Array(18).fill("H"), true);
    const [p1, p2, p3, p4] = names;
    await rf.signIn(page.context(), baseURL!, club, event.id);
    const pub = await phoneOf(browser, baseURL!, testInfo.project.use);
    opened.push(pub.ctx);
    const status = async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status;
    const halved = `${p1} and ${p2} halved the final, so they share first place.`;
    const box = page.getByRole("alertdialog");
    const line = box.locator("[data-first-place-line]");

    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    await expect(line, "the box does not say the final was halved").toHaveText(halved, { timeout: 20_000 });
    await box.getByRole("button", { name: "Settled by a play-off?" }).click();
    await pressRadio(box.getByRole("radio", { name: new RegExp(`^${p2},`) }));
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(line).toHaveText(`First place: ${p2}, who won the play-off.`, { timeout: 30_000 });
    await box.getByRole("button", { name: "Make results final" }).click();
    await expect.poll(status, { timeout: 30_000, message: "the results were not made final" }).toBe("completed");
    await pub.page.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
    await expect.poll(() => readList(pub.page), { timeout: 30_000, message: "the play-off's winner is not first" }).toEqual([[p2, "1"], [p1, "2"], [p3, "3"], [p4, "4"]]);
    await shoot(pub.page, testInfo, "2a-public-play-off-said", true);

    // TAKEN BACK.
    await pressReopen(page);
    await expect.poll(status, { timeout: 30_000, message: "the tournament was not reopened" }).not.toBe("completed");
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    await expect(line, "the box has forgotten the play-off").toHaveText(`First place: ${p2}, who won the play-off.`, { timeout: 20_000 });
    await box.getByRole("button", { name: "Change" }).click();
    await pressRadio(box.getByRole("radio", { name: /They share first place/ }));
    await shoot(page, testInfo, "2b-box-they-share");
    await box.getByRole("button", { name: "Save", exact: true }).click();
    await expect(line, "taking the play-off back did not share first place again").toHaveText(halved, { timeout: 30_000 });
    await box.getByRole("button", { name: "Make results final" }).click();
    await expect.poll(status, { timeout: 30_000, message: "the results were not made final again" }).toBe("completed");
    await pub.page.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
    await expect.poll(() => readList(pub.page), { timeout: 30_000, message: "both finalists are not T1 again" }).toEqual([[p1, "T1"], [p2, "T1"], [p3, "3"], [p4, "4"]]);
    await shoot(pub.page, testInfo, "2c-public-taken-back", true);
  } finally {
    await closeAll(...opened);
    await dropIt(club);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

/** Six players in two flights, a stroke round and one final in each, both played: P4 led, lost his flight's final, so nobody is first. */
async function twoFlightFinals(club: rf.Club, visibility: string) {
  const { event, stages, players } = await rf.makeEvent(club, "Spring Championship", {
    status: "completed",
    stages: [
      { playedOn: day(), scoringBasis: "gross" },
      { type: "Single Match Stage", format: "Match Play", playedOn: day(), scoringBasis: "gross" },
      { type: "Single Match Stage", format: "Match Play", playedOn: day(), scoringBasis: "gross" },
    ],
    players: 6,
    flights: 2,
    event: { ...EVENT, name: "Spring Championship", completedAt: new Date(), leaderboardVisibility: visibility },
  });
  const [round, finalA, finalB] = stages;
  const [p1, p2, p5, p4] = [players[0], players[1], players[4], players[3]];
  // P4 71, P1 72, P5 73, P2 74, P3 79, P6 80 (par 71, handicap 0, one over on the holes named).
  const OVER = [[0], [0, 1, 2], Array.from({ length: 8 }, (_, h) => h), [], [0, 1], Array.from({ length: 9 }, (_, h) => h)];
  await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
  for (const [i, p] of players.entries()) {
    await rf.prisma.scorecard.create({ data: { eventId: event.id, stageId: round.id, playerId: p.id, strokes: JSON.stringify(rf.CARD_PARS.map((par, h) => par + (OVER[i].includes(h) ? 1 : 0))), status: "approved" } });
  }
  const holesOf = (up: number, played: number) => JSON.stringify(Array.from({ length: 18 }, (_, h) => (h >= played ? null : h < up ? "A" : "H")));
  const meet = async (stage: { id: string }, n: number, a: { id: string }, b: { id: string }, holes: string) => {
    await rf.prisma.stage.update({ where: { id: stage.id }, data: { singleMatchRule: JSON.stringify({ kind: "named", a: a.id, b: b.id }) } });
    const carrier = await rf.prisma.group.create({ data: { eventId: event.id, stageId: stage.id, isCarrier: true, name: `Match Play — Round ${n}`, position: 10 + n } });
    await rf.prisma.match.create({ data: { eventId: event.id, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: a.id, playerBId: b.id, holes, scoreStatus: "confirmed" } });
  };
  await meet(finalA, 2, p2, p1, holesOf(3, 16));
  await meet(finalB, 3, p5, p4, holesOf(2, 17));
  for (const s of stages) await rf.prisma.stage.update({ where: { id: s.id }, data: { closedAt: new Date() } });
  return { event, players };
}

test("3. 'Who has the title?' on /series: the list opens, pressing with nobody chosen says so, choosing one stores it", async ({ page, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await page.setViewportSize(SIZE);
  const club = await newClub("zz-t4w-three");
  try {
    const { event, players } = await twoFlightFinals(club, "public");
    await rf.signIn(page.context(), baseURL!, club, event.id);
    await page.goto(`/series?bust=${Date.now()}`);
    const board = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Honou?rs board$/ }) }).last();
    await expect(board, "the season screen has no honours board").toBeVisible({ timeout: 30_000 });
    const waiting = board.locator("div", { hasText: event.name }).filter({ has: page.getByRole("button", { name: "Put on the board" }) }).last();
    const choice = waiting.getByLabel(`Who has the title? ${event.name}`);
    await expect(choice, "the honours board does not ask who has the title").toBeVisible({ timeout: 30_000 });
    await choice.scrollIntoViewIfNeeded();
    const options = await choice.locator("option").evaluateAll((os) => os.map((o) => [o.textContent ?? "", (o as HTMLOptionElement).value]));
    expect(options[0][0], "the list does not open on the empty choice").toBe("Choose a player");
    for (const p of players) expect(options.some(([t]) => t.includes(p.name)), `${p.name} is not in the list`).toBe(true);
    await shoot(page, testInfo, "3a-who-has-the-title", true);

    const entries = () => rf.prisma.honoursEntry.findMany({ where: { eventId: event.id } });
    await waiting.getByRole("button", { name: "Put on the board" }).click();
    await expect(board.locator(".form-error"), "pressing with nobody chosen does not say so").toHaveText("Choose who has the title.", { timeout: 20_000 });
    expect(await entries(), "an entry was written with nobody named").toEqual([]);
    await shoot(page, testInfo, "3b-nobody-chosen");

    await live(choice);
    await choice.selectOption(options.find(([t]) => t.includes(players[4].name))![1]);
    await waiting.getByRole("button", { name: "Put on the board" }).click();
    await expect.poll(async () => (await entries()).map((e) => [e.playerId, e.note]), { timeout: 20_000, message: "the choice was not stored" }).toEqual([[players[4].id, "Named by the committee"]]);
    await shoot(page, testInfo, "3c-chosen", true);
  } finally {
    await dropIt(club);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("4. Today on a board the organizer keeps private: the player who played is told who keeps the standings, and is given no place", async ({ browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  const club = await newClub("zz-t4w-four");
  const opened: Array<import("@playwright/test").BrowserContext> = [];
  try {
    const { event, players } = await twoFlightFinals(club, "staff");
    const { session } = await rf.memberSession(event.id, `${club.mark}-p2@example.invalid`, players[2].name);
    const mine = await phoneOf(browser, baseURL!, testInfo.project.use, session, event.id);
    opened.push(mine.ctx);
    watchPageErrors(mine.page, errors, "player");
    await mine.page.goto(`/me?bust=${Date.now()}`);
    await expect(mine.page.getByText(STANDINGS_HELD), "Today does not say who keeps the standings").toBeVisible({ timeout: 30_000 });
    await expect(mine.page.getByText(/Position \d|^Not started$/), "Today places the player, or says he has not started, on a board the organizer keeps").toHaveCount(0);
    await shoot(mine.page, testInfo, "4a-today-private-board", true);
    await mine.page.goto(`/me/board?bust=${Date.now()}`);
    await shoot(mine.page, testInfo, "4b-board-private", true);
  } finally {
    await closeAll(...opened);
    await dropIt(club);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("5. a medal beside a cup: the public board and the phone open on the medal while it is played, with the cup one press away", async ({ browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  const club = await newClub("zz-t4w-five");
  const opened: Array<import("@playwright/test").BrowserContext> = [];
  try {
    const { event, stages, players, flights } = await rf.makeEvent(club, "Larchmere Cup", {
      status: "live",
      stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }, { scoringBasis: "net" }],
      players: 8,
      flights: 2,
      event: { ...EVENT, name: "Larchmere Cup", format: "match", leaderboardVisibility: "public" },
    });
    const [session0, medal] = stages;
    await rf.prisma.stage.update({ where: { id: session0.id }, data: { lineupPublished: true } });
    await rf.prisma.group.updateMany({ where: { id: { in: flights.map((f) => f.id) } }, data: { name: "Oakmere" } });
    await rf.prisma.group.update({ where: { id: flights[1].id }, data: { name: "Elmbridge" } });
    const carrier = await rf.prisma.group.create({ data: { eventId: event.id, stageId: session0.id, isCarrier: true, name: "Match Play — cup session", position: 10 } });
    // Four singles, each won 3&2 by the Oakmere player: the cup is 4 to 0.
    for (let i = 0; i < 4; i++) {
      await rf.prisma.match.create({
        data: { eventId: event.id, stageId: session0.id, groupId: carrier.id, round: i + 1, playerAId: players[i].id, playerBId: players[4 + i].id, holes: JSON.stringify([...Array(3).fill("A"), ...Array(13).fill("H"), null, null]), scoreStatus: "confirmed" },
      });
    }
    // The medal beside it: every card in, the round open.
    for (const [i, p] of players.entries()) await rf.prisma.scorecard.create({ data: { eventId: event.id, stageId: medal.id, playerId: p.id, strokes: card(i % 4), status: "approved" } });
    const HEADING = "Round 2, Medal (net). Own result, not in the cup.";

    const pub = await phoneOf(browser, baseURL!, testInfo.project.use);
    opened.push(pub.ctx);
    watchPageErrors(pub.page, errors, "public");
    await pub.page.goto(`/live/${event.shareToken}?bust=${Date.now()}`);
    await expect(pub.page.getByText(HEADING).locator("visible=true").first(), "the public link does not open on the medal while it is played").toBeVisible({ timeout: 30_000 });
    await expect(pub.page.locator("#cup-score"), "the cup's score is drawn over the medal").toHaveCount(0);
    await shoot(pub.page, testInfo, "5a-public-on-the-medal", true);
    await pub.page.locator("[data-own-result]").getByText("The cup", { exact: true }).first().click();
    await expect(pub.page.locator("#cup-score"), "'The cup' does not open the cup").toBeVisible({ timeout: 30_000 });
    await shoot(pub.page, testInfo, "5b-public-the-cup", true);

    const { session } = await rf.memberSession(event.id, `${club.mark}-p0@example.invalid`, players[0].name);
    const mine = await phoneOf(browser, baseURL!, testInfo.project.use, session, event.id);
    opened.push(mine.ctx);
    watchPageErrors(mine.page, errors, "player");
    await mine.page.goto(`/me/board?bust=${Date.now()}`);
    await expect(mine.page.getByText(HEADING).locator("visible=true").first(), "the phone's Board does not open on the medal while it is played").toBeVisible({ timeout: 30_000 });
    await shoot(mine.page, testInfo, "5c-phone-board", true);
    await mine.page.goto(`/me?bust=${Date.now()}`);
    await shoot(mine.page, testInfo, "5d-today", true);
  } finally {
    await closeAll(...opened);
    await dropIt(club);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test("6. a late league pair that waits for its meeting: the secretary's sheet says it waits; a player of that pair reads Today", async ({ page, browser, baseURL }, testInfo) => {
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  await page.setViewportSize(SIZE);
  const club = await newClub("zz-t4w-six", undefined);
  const opened: Array<import("@playwright/test").BrowserContext> = [];
  try {
    const made = await rf.makeEvent(club, "Two Evenings", {
      status: "live",
      stages: [{ type: "Round Robin", format: "Four-Ball", holes: 9, playedOn: rf.addDays(rf.dayIn(""), 7) }],
      players: 10,
      event: { ...EVENT, name: "Two Evenings", leaguePoints: "match", leaguePairs: 1 },
    });
    const week = made.stages[0];
    for (const [c, name] of ["Ardlui", "Balfron", "Cardross", "Drymen"].entries()) {
      const g = await rf.prisma.group.create({ data: { eventId: made.event.id, name, position: c } });
      const own = made.players.slice(c * 2, c * 2 + 2);
      await rf.prisma.player.updateMany({ where: { id: { in: own.map((p) => p.id) } }, data: { groupId: g.id } });
      await rf.prisma.team.create({
        data: { eventId: made.event.id, stageId: week.id, name: `${name} pair`, seed: 1, clubGroupId: g.id, members: { create: own.map((p, position) => ({ playerId: p.id, position })) } },
      });
      if (c === 0) await rf.prisma.player.updateMany({ where: { id: { in: made.players.slice(8).map((p) => p.id) } }, data: { groupId: g.id } });
    }
    await rf.signIn(page.context(), baseURL!, club, made.event.id);
    await page.goto(`/teams?round=${week.id}`);
    const draw = page.getByRole("button", { name: "Draw this week", exact: true });
    await live(draw, "Draw this week");
    await draw.click();
    const matches = () => rf.prisma.match.findMany({ where: { eventId: made.event.id, stageId: week.id }, orderBy: { round: "asc" } });
    await expect.poll(async () => (await matches()).length, { message: "the week's two four-balls were not stored" }).toBe(2);
    // One meeting has a score, so a second Ardlui pair has nobody to play.
    const [scored] = await matches();
    await rf.prisma.match.update({ where: { id: scored.id }, data: { holes: JSON.stringify(["A", ...JSON.parse(scored.holes).slice(1)]) } });
    await page.reload();
    const spare = made.players.slice(8).map((p) => page.getByRole("button").filter({ hasText: `${p.name} (` }));
    await live(spare[0], "the first spare member");
    for (const who of spare) await who.click();
    await page.getByRole("button", { name: /Nominate pair/ }).first().click();
    const late = page.getByRole("listitem").filter({ hasText: `${made.players[8].name} / ${made.players[9].name}` });
    await expect(late, "the late pair is not on the sheet, or not said to wait").toContainText("Waiting for an opponent. It scores nothing until one is named.", { timeout: 20_000 });
    expect(await matches(), "a match was made for a pair with nobody to play").toHaveLength(2);
    await late.scrollIntoViewIfNeeded();
    await shoot(page, testInfo, "6a-secretary-late-pair", true);

    const { session } = await rf.memberSession(made.event.id, `${club.mark}-p8@example.invalid`, made.players[8].name);
    const mine = await phoneOf(browser, baseURL!, testInfo.project.use, session, made.event.id);
    opened.push(mine.ctx);
    watchPageErrors(mine.page, errors, "player of the late pair");
    await mine.page.goto(`/me?bust=${Date.now()}`);
    await expect(mine.page.locator("main"), "the late pair's player gets no Today").toBeVisible({ timeout: 30_000 });
    await shoot(mine.page, testInfo, "6b-today-late-pair-player", true);
  } finally {
    await closeAll(...opened);
    await dropIt(club);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});

test.describe("7. a nine-hole night with a skins pot made eighteen", () => {
  test.beforeAll(async () => {
    const { session } = await seedCasual();
    process.env.CASUAL_SESSION = session;
  });
  test.afterAll(async () => {
    await teardownCasual();
  });

  test("the round says what happened to the pot, on its own screen and on the money page", async ({ page, context, baseURL }, testInfo) => {
    const errors: string[] = [];
    watchPageErrors(page, errors, "casual");
    await page.setViewportSize(SIZE);
    await context.addCookies([{ name: "ng_session", value: process.env.CASUAL_SESSION!, url: baseURL! }]);
    const SAID = "Skins is now played over all 18 holes.";
    await page.goto("/match/new");
    await page.getByRole("button", { name: /^Stroke Play\b/ }).click();
    await page.getByRole("button", { name: /play level \(gross\)/ }).click();
    await page.getByRole("button", { name: "9 holes", exact: true }).click();
    await expect(page.getByRole("button", { name: "9 holes", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Front nine", exact: true }).click();
    await page.getByRole("button", { name: "Skins", exact: true }).click();
    await page.getByLabel("Stake per player").fill("10");
    for (const [i, name] of ["Ann Zed", "Bea Zed", "Cat Zed"].entries()) {
      const box = page.getByRole("combobox", { name: `Player ${i + 1} name` });
      if (!(await box.count())) await page.getByRole("button", { name: /Add a player/ }).click();
      await box.fill(name);
    }
    const course = page.getByRole("combobox", { name: "Where are you playing?" });
    await course.click();
    await course.fill("Fairway Meadows");
    const option = page.locator('#course-picker-list [role="option"]', { hasText: "Fairway Meadows" }).first();
    await expect(option, "the course search found nothing").toBeVisible({ timeout: 20_000 });
    await option.click();
    const start = page.getByRole("button", { name: /Start the (round|match)/ });
    await expect(start).toBeEnabled();
    await start.click();
    await page.waitForURL((u) => !u.pathname.startsWith("/match/new"), { timeout: 30_000 });

    await page.goto(`/entry?bust=${Date.now()}`);
    const more = page.locator("summary", { hasText: /^More:/ });
    await expect(more, "the round screen has no More line").toBeVisible({ timeout: 30_000 });
    await more.click();
    const eighteen = page.getByRole("button", { name: "18 holes", exact: true });
    await expect(eighteen).toBeVisible({ timeout: 30_000 });
    await shoot(page, testInfo, "7a-round-on-nine", true);
    await eighteen.click();
    await expect(eighteen, "18 holes was pressed and the round did not take it").toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(page.getByRole("status").filter({ hasText: SAID }), "the press did not say what happened to the skins game").toBeVisible({ timeout: 30_000 });
    await shoot(page, testInfo, "7b-made-eighteen", true);

    await page.goto(`/group-games?bust=${Date.now()}`);
    await expect(page.getByText(SAID).first(), "the money page does not say the pot is now over 18 holes").toBeVisible({ timeout: 30_000 });
    await shoot(page, testInfo, "7c-money-page", true);
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
