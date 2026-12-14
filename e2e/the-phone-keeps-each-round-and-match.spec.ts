import type { BrowserContextOptions } from "@playwright/test";
import { test, expect, closeAll, type Browser, type BrowserContext, type Page } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, makeEvent, dropClub, signIn, signInWith, memberSession, dayIn, CARD_PARS } from "./rounds-fixture";
import { keepCardOf } from "./keep-on-play";
import { scoreFor, tileOf, tiles } from "./score-pad";

/**
 * A SCORE STAYS WITH THE ROUND, THE MATCH AND THE PLAYER IT WAS GIVEN TO (13 Dec 2026, H9).
 *
 * Each of these lost or moved a score, and no spec had walked one, because they all open the next round or match with a
 * fresh page. A person presses what is in front of them and stays on the screen:
 *
 *   My card          the 18th of Round 1, then Certify: Round 1 is signed, and Round 2 has no card until they open it
 *   Score entry      three holes of one match tapped, then the next match pressed: it opens blank, and takes its own holes
 *   My match         a match won: it stays on the screen, a correction goes to it, and the next one opens when it is pressed
 *   Final result     over holes the opponent's phone tapped: asked first, and "no" leaves them
 *   a casual round   the host's phone put away just after a tap: the hole a friend saved on their own phone is still there
 *
 * Its own throwaway club for each, invented names, `@example.invalid`, dropped in a `finally`.
 * WHAT IT CANNOT SEE: a phone that is really locked. The page is told it is hidden, as the phone tells it.
 */

test.describe.configure({ timeout: 180_000 });
test.afterAll(async () => {
  await prisma.$disconnect();
});

const markFor = (what: string, project: string) => `zz-keeps-${what}-${project.replace(/[^a-z]/gi, "").toLowerCase()}`;
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phoneOf = (browser: Browser, use: BrowserContextOptions, baseURL: string): Promise<BrowserContext> =>
  // A save the worker sends never meets `page.route` (e2e-traps.md), and nothing here is loaded offline.
  browser.newContext({ ...use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });

const chip = (page: Page, hole: number) => page.getByRole("button", { name: new RegExp(`^Hole ${hole},`) });
const whoWon = (page: Page, hole: number) => page.getByRole("group", { name: `Who won hole ${hole}`, exact: true });
/** One tap: the hole, to this side. The card is on that hole first. */
async function give(page: Page, hole: number, to: string) {
  await expect(whoWon(page, hole), `the card is not on hole ${hole}`).toBeVisible({ timeout: 30_000 });
  await whoWon(page, hole).getByRole("button", { name: new RegExp(`^Hole ${hole} to ${literal(to)}`) }).click();
}
/** A match's holes as the club's row has them, a dot for none. */
const holesOf = async (id: string) =>
  (JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id } })).holes) as (string | null)[]).map((h) => h ?? ".").join("");
const NINE = ".........";
const nineHoles = (said: string) => JSON.stringify(Array.from({ length: 9 }, (_, i) => (said[i] && said[i] !== "." ? said[i] : null)));

test("My card stays on Round 1 until it is signed, and Round 2 opens blank when it is pressed", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("rounds", testInfo.project.name);
  const ctx = await phoneOf(browser, testInfo.project.use, baseURL!);
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    // Round 2 is tomorrow: with both on one day the calendar names the second before a score is in, and that is another fault.
    const round = (on: Date) => ({ scoringBasis: "gross", playedOn: dayIn("UTC", on) });
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const { event, stages, players } = await makeEvent(club, "Two Round Medal", {
      status: "live",
      stages: [round(new Date()), round(tomorrow)],
      players: 1,
      event: { launchedAt: new Date(), scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const me = players[0];
    // Both rounds' sheets are out: Round 2 is ready the moment his Round 1 card is full.
    const teeSheet = JSON.stringify({
      savedAt: new Date().toISOString(),
      startType: "tee",
      groups: [{ name: "Group 1", startHole: 1, time: "9:00 AM", playerIds: [me.id] }],
    });
    await prisma.stage.updateMany({ where: { eventId: event.id }, data: { teeSheetPublished: true, teeSheet } });
    const seventeen = CARD_PARS.map((par, i) => (i < 17 ? par : null));
    await prisma.scorecard.create({
      data: {
        eventId: event.id,
        stageId: stages[0].id,
        playerId: me.id,
        strokes: JSON.stringify(seventeen),
        pickUpMarks: JSON.stringify(seventeen.map((s) => (s === null ? null : false))),
        status: "entered",
      },
    });
    const cardIn = async (i: number) => {
      const row = await prisma.scorecard.findFirst({ where: { stageId: stages[i].id, playerId: me.id } });
      return row && { strokes: JSON.parse(row.strokes) as (number | null)[], status: row.status };
    };

    const { session } = await memberSession(event.id, me.email!, me.name);
    await signInWith(ctx, baseURL!, session, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the player");
    const heading = (n: number) => page.getByRole("heading", { level: 1, name: new RegExp(`^Round ${n}\\b`) });

    await page.goto("/me/card");
    await expect(heading(1)).toBeVisible({ timeout: 30_000 });
    await expect(chip(page, 17)).toHaveAccessibleName(/complete/);
    const last = CARD_PARS[17] + 1;
    const pad = page.getByRole("group", { name: "Score for hole 18", exact: true });
    await expect(pad, "the card did not open on the hole left to play").toBeVisible();
    await pad.getByRole("button", { name: new RegExp(`^${last}\\s*\\D`) }).click();

    // The save is answered and the page drawn again: Round 2 is offered, and the card is still Round 1's.
    const offer = page.getByRole("region", { name: "Your card in another round" });
    await expect(offer, "Round 2 is ready and not offered").toContainText("Round 2 is ready", { timeout: 30_000 });
    await expect(heading(1), "the card moved on to Round 2 by itself").toBeVisible();
    await page.getByRole("button", { name: "Certify my card" }).click();
    await expect(page.getByRole("button", { name: "Certified" })).toBeVisible({ timeout: 30_000 });

    const played = [...CARD_PARS.slice(0, 17), last];
    expect(await cardIn(0), "Round 1 is not the card that was signed").toEqual({ strokes: played, status: "certified" });
    expect(await cardIn(1), "Round 1's scores were stored as a Round 2 card").toBeNull();

    // And on to Round 2, when he says so.
    await expect(heading(1)).toBeVisible();
    await offer.getByRole("link", { name: /Round 2/ }).click();
    await expect(heading(2)).toBeVisible({ timeout: 30_000 });
    await expect(chip(page, 1), "Round 2 opened with Round 1's scores on it").toHaveAccessibleName(/not scored/);
    await expect(chip(page, 18)).toHaveAccessibleName(/not scored/);
    expect(await cardIn(1), "opening Round 2 stored a card").toBeNull();
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(ctx);
    await dropClub(mark);
  }
});

test("Score entry: the next match pressed opens its own card, not the last one's holes", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("desk", testInfo.project.name);
  const ctx = await phoneOf(browser, testInfo.project.use, baseURL!);
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    const { event, stages, players } = await makeEvent(club, "Autumn Cup", {
      status: "live",
      stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "gross", holes: 9, playedOn: dayIn("UTC") }],
      players: 4,
      flights: 2,
      event: { launchedAt: new Date(), format: "match", scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const stageId = stages[0].id;
    await prisma.stage.update({ where: { id: stageId }, data: { lineupPublished: true, nine: "front" } });
    const carrier = await prisma.group.create({ data: { eventId: event.id, name: `${mark} singles`, position: 2, stageId, isCarrier: true } });
    const single = async (a: number, b: number) =>
      (await prisma.match.create({
        data: { eventId: event.id, stageId, groupId: carrier.id, round: 1, playerAId: players[a].id, playerBId: players[b].id, holes: nineHoles("") },
      })).id;
    const first = await single(0, 2);
    const second = await single(1, 3);

    await signIn(ctx, baseURL!, club, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the secretary");
    await page.goto(`/entry?round=${encodeURIComponent(stageId)}&m=${encodeURIComponent(first)}`);

    for (const hole of [1, 2, 3]) await give(page, hole, players[0].name);
    await expect.poll(() => holesOf(first), { message: "the first match's holes were not stored", timeout: 20_000 }).toBe("AAA......");

    await page.getByRole("navigation", { name: "Matches in this round" }).getByRole("link", { name: new RegExp(literal(players[1].name)) }).click();
    await expect(page.getByRole("heading", { level: 1, name: new RegExp(literal(players[1].name)) })).toBeVisible({ timeout: 30_000 });
    await expect(whoWon(page, 1), "the second match did not open on its 1st").toBeVisible();
    await expect(page.getByRole("button", { name: /^Hole \d, (won by|halved)/ }), "the first match's holes are on the second match's card").toHaveCount(0);

    await give(page, 1, players[3].name);
    await expect.poll(() => holesOf(second), { message: "the second match did not take its own hole", timeout: 20_000 }).toBe("B........");
    expect(await holesOf(first), "the first match changed").toBe("AAA......");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(ctx);
    await dropClub(mark);
  }
});

/** A round robin of nine-hole matches: the first player against each of the others. */
async function roundRobin(mark: string, starts: string[]) {
  const club = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages, players, flights } = await makeEvent(club, "Spring Round Robin", {
    status: "live",
    stages: [{ type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 9, playedOn: dayIn("UTC") }],
    players: starts.length + 1,
    flights: 1,
    event: { launchedAt: new Date(), format: "match", scoreEntryBy: "players", scoreEntryWindow: "during" },
  });
  await prisma.stage.update({ where: { id: stages[0].id }, data: { nine: "front" } });
  const matches: string[] = [];
  for (const [i, said] of starts.entries()) {
    const row = await prisma.match.create({
      data: { eventId: event.id, stageId: stages[0].id, groupId: flights[0].id, round: i + 1, playerAId: players[0].id, playerBId: players[i + 1].id, holes: nineHoles(said) },
    });
    matches.push(row.id);
  }
  return { event, players, matches };
}

test("My match: a match won stays on the screen, and a correction goes to it", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("won", testInfo.project.name);
  const ctx = await phoneOf(browser, testInfo.project.use, baseURL!);
  const errors: string[] = [];
  try {
    const { event, players, matches } = await roundRobin(mark, ["AAAA", ""]);
    const [me, won, next] = players;
    const { session } = await memberSession(event.id, me.email!, me.name);
    await signInWith(ctx, baseURL!, session, event.id);
    const page = await ctx.newPage();
    watchPageErrors(page, errors, "the player");
    const against = (name: string) => page.getByRole("heading", { level: 1, name: new RegExp(literal(name)) });

    // Nobody says which match: it opens on the one being played.
    await page.goto("/me/match");
    await expect(against(won.name)).toBeVisible({ timeout: 30_000 });
    await give(page, 5, me.name); // five up with four to play
    await expect(page.getByText(/^Match over: /)).toBeVisible();
    await expect(chip(page, 5), "the 5th never reached the club").toHaveAttribute("data-sync", "sent", { timeout: 30_000 });
    expect(await holesOf(matches[0])).toBe("AAAAA....");
    await expect(against(won.name), "the next opponent's name came up over the match just won").toBeVisible();

    // The 5th was his opponent's after all.
    await chip(page, 5).click();
    await give(page, 5, won.name);
    await expect.poll(() => holesOf(matches[0]), { message: "the correction did not go to the match it was made on", timeout: 20_000 }).toBe("AAAAB....");
    expect(await holesOf(matches[1]), "the correction went to the next match").toBe(NINE);

    await page.getByRole("navigation", { name: "Your other matches" }).getByRole("link", { name: new RegExp(literal(next.name)) }).click();
    await expect(against(next.name)).toBeVisible({ timeout: 30_000 });
    await expect(whoWon(page, 1)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Hole \d, (won by|halved)/ })).toHaveCount(0);
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(ctx);
    await dropClub(mark);
  }
});

test("a Final result asks before it replaces holes the opponent's phone has tapped", async ({ browser, baseURL }, testInfo) => {
  const mark = markFor("final", testInfo.project.name);
  const [mine, theirs] = [await phoneOf(browser, testInfo.project.use, baseURL!), await phoneOf(browser, testInfo.project.use, baseURL!)];
  const errors: string[] = [];
  try {
    const { event, players, matches } = await roundRobin(mark, [""]);
    const open = async (ctx: BrowserContext, who: (typeof players)[number]) => {
      const { session } = await memberSession(event.id, who.email!, who.name);
      await signInWith(ctx, baseURL!, session, event.id);
      const page = await ctx.newPage();
      watchPageErrors(page, errors, who.name);
      await page.goto("/me/match");
      await expect(whoWon(page, 1)).toBeVisible({ timeout: 30_000 });
      return page;
    };
    const page = await open(mine, players[0]);
    const other = await open(theirs, players[1]);
    await give(other, 1, players[0].name);
    await give(other, 2, players[1].name);
    await expect.poll(() => holesOf(matches[0]), { message: "the opponent's holes were not stored", timeout: 20_000 }).toBe("AB.......");

    const said: string[] = [];
    page.on("dialog", (d) => {
      said.push(d.message());
      void (said.length === 1 ? d.dismiss() : d.accept());
    });
    await page.getByText("Final result", { exact: true }).click();
    await page.getByText("Halved", { exact: true }).click();
    const save = page.getByRole("button", { name: "Save result" });
    await save.click();
    await expect(page.getByText("Not saved. The 2 holes entered somewhere else are on the card.")).toBeVisible({ timeout: 30_000 });
    expect(said[0], "he was not asked about the holes on the other phone").toContain("2 holes of this match have been entered somewhere else");
    expect(await holesOf(matches[0]), "the answer was no, and the holes are gone").toBe("AB.......");

    // He has seen them now. Pressed again, and yes.
    await save.click();
    await expect(page.getByRole("button", { name: "Result saved" })).toBeVisible({ timeout: 30_000 });
    expect(said).toHaveLength(2);
    expect(await holesOf(matches[0])).not.toContain("B");
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(mine, theirs);
    await dropClub(mark);
  }
});

test("a casual round: the host's phone put away just after a tap wipes nothing a friend saved", async ({ browser, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "kept on phones, hole by hole");
  const mark = markFor("casual", testInfo.project.name);
  const [hosts, friends] = [await phoneOf(browser, testInfo.project.use, baseURL!), await phoneOf(browser, testInfo.project.use, baseURL!)];
  const errors: string[] = [];
  try {
    const club = await makeClub(mark, { timeZone: "UTC" });
    await prisma.organization.update({ where: { id: club.orgId }, data: { kind: "personal" } });
    const { event, stages, players } = await makeEvent(club, "Sunday Round", {
      status: "live",
      stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC") }],
      players: 2,
      event: { shape: "match", launchedAt: new Date(), playerAccess: "code", scoreEntryBy: "players", scoreEntryWindow: "during" },
    });
    const ann = players[0];
    const alphabet = "ABCDEFGHJKMNPQRTWXYZ2346789";
    const code = "ZZ" + Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
    await prisma.stage.update({ where: { id: stages[0].id }, data: { accessCode: code, scoreKeeping: "each" } });
    /** Her first three holes, as the club's row has them. */
    const stored = async () => {
      const row = await prisma.scorecard.findFirst({ where: { stageId: stages[0].id, playerId: ann.id } });
      const card = row ? (JSON.parse(row.strokes) as (number | null)[]) : [];
      return [0, 1, 2].map((i) => card[i] ?? null);
    };

    // The host's card is open before she scores anything.
    await signIn(hosts, baseURL!, club, event.id);
    const host = await hosts.newPage();
    watchPageErrors(host, errors, "the host");
    await host.goto("/entry");
    await expect(tiles(host).first()).toBeVisible({ timeout: 30_000 });

    const friend = await friends.newPage();
    watchPageErrors(friend, errors, "the friend");
    await friend.goto("/play");
    await expect(friend.getByLabel("Your code")).toBeEnabled({ timeout: 30_000 });
    await friend.getByLabel("Your code").fill(code);
    await friend.getByRole("button", { name: "Continue" }).click();
    await keepCardOf(friend, ann.name);
    await expect(friend.getByLabel("Strokes on hole 1")).toBeVisible({ timeout: 30_000 });
    await chip(friend, 2).click();
    await expect(friend.getByLabel("Strokes on hole 2")).toBeVisible();
    await friend.getByRole("button", { name: /Birdie$/ }).click();
    const second = CARD_PARS[1] - 1;
    await expect.poll(stored, { message: "her 2nd was not stored", timeout: 20_000 }).toEqual([null, second, null]);

    // The host gives her a score on the 1st. Its save is held on the way, and the phone goes into a pocket.
    let letGo = () => {};
    const gate = new Promise<void>((go) => (letGo = go));
    let held = 0;
    await host.route("**/entry**", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      held += 1;
      await gate;
      await route.continue().catch(() => {});
    });
    const firstHole = CARD_PARS[0] + 1;
    await scoreFor(host, ann.name, 1, firstHole);
    await expect.poll(() => held, { message: "the host's save was never sent, so nothing was held", timeout: 20_000 }).toBeGreaterThan(0);
    const seen = (state: "hidden" | "visible") =>
      host.evaluate((now) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => now });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await seen("hidden");
    letGo();
    await expect.poll(async () => (await stored())[0], { message: "the host's score never reached the club", timeout: 20_000 }).toBe(firstHole);
    // Watched, not read once at the end: a phone that stays open puts her hole back a second after it wiped it. One that is
    // really locked does not.
    const gone: string[] = [];
    for (const until = Date.now() + 4_000; Date.now() < until; await host.waitForTimeout(50)) {
      const now = await stored();
      if (now[1] !== second) gone.push(JSON.stringify(now));
    }
    expect(gone, "the hole she saved on her own phone was wiped while the host's phone was away").toEqual([]);

    // Out of the pocket for the 3rd. It goes behind whatever putting the phone away sent, so the card is settled after it.
    await seen("visible");
    await chip(host, 3).click();
    await scoreFor(host, ann.name, 3, CARD_PARS[2] + 1);
    await expect.poll(async () => (await stored())[2], { message: "the 3rd never reached the club", timeout: 20_000 }).toBe(CARD_PARS[2] + 1);
    expect(await stored(), "the hole she saved on her own phone is gone").toEqual([firstHole, second, CARD_PARS[2] + 1]);
    await chip(host, 2).click();
    await expect(tileOf(host, ann.name, 2), "her 2nd is not on the host's card").toHaveAttribute("aria-label", new RegExp(`: ${second}\\b`), { timeout: 20_000 });
    expect(errors, errors.join("\n")).toEqual([]);
  } finally {
    await closeAll(hosts, friends);
    await dropClub(mark);
  }
});
