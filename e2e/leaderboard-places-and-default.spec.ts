import { test, expect } from "./coverage";
import type { Locator } from "@playwright/test";
import { watchPageErrors } from "./page-errors";
import { prisma, makeClub, dropClub, makeEvent, returnCard, signIn, signInWith, memberSession } from "./rounds-fixture";
import { LeaderboardPage } from "./console/leaderboard";
import { boardFactsOf, defaultBoardIs } from "../src/lib/domain/default-board-is";

/**
 * THE REDESIGNED LEADERBOARD: PLACES SHARED ON THE LINE, A FLIGHTED LINE, AND WHICH BOARD OPENS (R11 gate 1's G2, and B150 D4).
 * All `@redesign`: opened at the board's building address through `LeaderboardPage`, never by a position.
 *
 * LEVEL ON THE LINE. The board prints "T<place>" where nothing a player DID separates them (`placeText`; a place shared is the place
 * of the first of them, and the next place after it skips: 1, T2, T2, T4, T4, T4). Six players on gross cards that differ only by a
 * stroke a hole: one on par, two a stroke a hole over (two level), three two over (three level). The expectation is worked by hand from
 * the cards written here, never from the board. It starts with a CONTROL: the last of the three is a stroke worse on the 18th, so it
 * is alone in 6th ("6", never "T6") and the other two are still level; then that card is made level and the three share 4th. A
 * player reads the same places on their own phone, and a reload after each change looks again.
 *
 * A FLIGHTED LINE. The same six in two flights of three. "By flight" re-numbers each flight from one and keeps its dead heats
 * (`placesWithin`): flight A reads 1, T2, T2 (as overall), flight B reads T1, T1, 3 (overall it is T4, T4, 6): a flight's winner is
 * paid from this table, so two level at the top of a flight must both read T1. The press is on the Overall / By flight radios.
 *
 * WHICH BOARD OPENS. `defaultBoardIs` (the ONE rule; the page asks it) names the board for a stroke event, a knockout and a cup; the
 * expectation is that function's answer over the facts READ OFF THE FIXTURE's rows, and the screen must show that board and not the
 * others (each board's own marker is asserted present, the others absent). Then the B150 D4 edge: a straight knockout that also has
 * a stroke round, viewed on that stroke round, opens the TABLE, and the draw is then a tab to press, both ways.
 *
 * Saves nothing through the app, so the service worker is blocked anyway. One or two contexts, about 150 to 250 MB. A throwaway club
 * per test, dropped in `finally`.
 */

/** A whole card: every hole at par plus `over`, and `lastExtra` more on the 18th. Read from the event's own pars, never assumed. */
async function writeCard(eventId: string, stageId: string, playerId: string, over: number, lastExtra = 0) {
  const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { customPars: true } });
  const pars = JSON.parse(event.customPars ?? "[]") as number[];
  expect(pars, "the fixture's pars are not eighteen holes").toHaveLength(18);
  const strokes = pars.map((p, i) => p + over + (i === 17 ? lastExtra : 0));
  const data = { strokes: JSON.stringify(strokes), status: "approved" };
  const existing = await prisma.scorecard.findFirst({ where: { stageId, playerId } });
  if (existing) await prisma.scorecard.update({ where: { id: existing.id }, data });
  else await prisma.scorecard.create({ data: { eventId, stageId, playerId, ...data } });
}

/** The place cell of one player's row on the board that is drawn: the row found by the name, the cell by being the first. */
function placeOf(scope: Locator, name: string): Locator {
  return scope.getByRole("row").filter({ hasText: name }).first().getByRole("cell").first();
}

/** "T2" and "1" as the cell prints them: the figure leads, and a shared place may carry its working note after it. */
const placed = (text: string) => new RegExp(`^\\s*${text}(?![0-9])`);

// Per player: strokes over par on every hole. 0, then two level at +1, then three level at +2.
const OVER = [0, 1, 1, 2, 2, 2];

test.describe("@redesign level on the line on the leaderboard", () => {
  test("two level and three level share their place, a card a stroke worse does not, and a reload and a player read the same", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-lb-level-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    const guest = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages, players } = await makeEvent(club, "Level Line", {
        status: "live",
        stages: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" }],
        players: 6,
        event: { leaderboardVisibility: "public" },
      });
      for (const [i, p] of players.entries()) await writeCard(event.id, stages[0].id, p.id, OVER[i], i === 5 ? 1 : 0);

      await signIn(secretary, baseURL!, club, event.id);
      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");
      const board = new LeaderboardPage(page);
      const at = (i: number) => placeOf(board.region(), players[i].name);

      // CONTROL: the third of the three is a stroke worse on the last hole, so it is alone in 6th and the instrument can tell a solo
      // place ("6") from a shared one; the other two are still level and share 4th.
      await board.open();
      await expect(board.region().getByRole("heading", { level: 1 }), "the board did not draw").toHaveText("Leaderboard", { timeout: 30_000 });
      await expect(at(0), "the leader is alone").toHaveText(placed("1"));
      await expect(at(5), "a card a stroke worse is not level").toHaveText(placed("6"));
      await expect(at(5)).not.toHaveText(/^\s*T/);
      await expect(at(3)).toHaveText(placed("T4"));
      await expect(at(4)).toHaveText(placed("T4"));

      // Now the cards are level: 1, T2, T2, T4, T4, T4. The next place after a shared one skips (4th after two at 2nd).
      await writeCard(event.id, stages[0].id, players[5].id, OVER[5]);
      await page.reload();
      await board.region().waitFor({ state: "visible" });
      const expected = ["1", "T2", "T2", "T4", "T4", "T4"];
      for (const [i, want] of expected.entries()) {
        await expect(at(i), `${players[i].name} should read ${want}`).toHaveText(placed(want), { timeout: 30_000 });
      }
      // A solo place is never printed with the T.
      await expect(at(0)).not.toHaveText(/^\s*T/);

      // A player on their own phone reads the same places, and the same after a reload.
      const { session } = await memberSession(event.id, `${mark}-p0@example.invalid`, players[0].name);
      await signInWith(guest, baseURL!, session, event.id);
      const phone = await guest.newPage();
      watchPageErrors(phone, errors, "player");
      const theirs = new LeaderboardPage(phone);
      await theirs.open();
      await phone.reload();
      await theirs.region().waitFor({ state: "visible" });
      for (const [i, want] of expected.entries()) {
        await expect(placeOf(theirs.region(), players[i].name), `a player reads ${players[i].name} as ${want}`).toHaveText(placed(want), { timeout: 30_000 });
      }
    } finally {
      await secretary.close();
      await guest.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("by flight, each flight is numbered from one and keeps its dead heats: a flight's two level leaders both read T1", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    const mark = `zz-lb-flighted-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const { event, stages, players, flights } = await makeEvent(club, "Flighted Line", {
        status: "live",
        stages: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" }],
        players: 6,
        flights: 2,
        event: { leaderboardVisibility: "public" },
      });
      // The fixture's division, read from the rows: three to a flight, in entry order, as this test is written for.
      for (const [f, flight] of flights.entries()) {
        const ids = (await prisma.player.findMany({ where: { eventId: event.id, groupId: flight.id }, select: { id: true } })).map((p) => p.id).sort();
        expect(ids, `flight ${flight.name} is not the three this test is written for`).toEqual(players.slice(f * 3, f * 3 + 3).map((p) => p.id).sort());
      }
      // Overall 1, 2, 2, 4, 4, 6 (strokes over par a hole: 0, 1, 1, 2, 2, 3).
      const over = [0, 1, 1, 2, 2, 3];
      for (const [i, p] of players.entries()) await writeCard(event.id, stages[0].id, p.id, over[i]);

      await signIn(secretary, baseURL!, club, event.id);
      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");
      const board = new LeaderboardPage(page);
      await board.open();
      await expect(board.region().getByRole("heading", { level: 1 })).toHaveText("Leaderboard", { timeout: 30_000 });

      // CONTROL: overall, the second flight's two level players are 4th, not 1st: T4, T4, then 6.
      const overall = ["1", "T2", "T2", "T4", "T4", "6"];
      for (const [i, want] of overall.entries()) {
        await expect(placeOf(board.region(), players[i].name), `overall, ${players[i].name} should read ${want}`).toHaveText(placed(want), { timeout: 30_000 });
      }

      // Press By flight (a client component: pressed again until the flights are what is on screen).
      const seg = board.region().locator(".seg");
      const byFlight = seg.getByRole("radio", { name: "By flight" });
      await expect(byFlight).toBeEnabled();
      await expect(async () => {
        await seg.getByText("By flight", { exact: true }).click();
        await expect(byFlight).toBeChecked({ timeout: 2_000 });
        await expect(board.region().getByText(flights[1].name, { exact: true })).toBeVisible({ timeout: 2_000 });
      }, "By flight did not open").toPass({ timeout: 30_000 });

      // Flight A as overall (1, T2, T2); flight B numbered from one with its heat kept (T1, T1, 3).
      const byFlightPlaces = ["1", "T2", "T2", "T1", "T1", "3"];
      for (const [i, want] of byFlightPlaces.entries()) {
        await expect(placeOf(board.region(), players[i].name), `by flight, ${players[i].name} should read ${want}`).toHaveText(placed(want), { timeout: 30_000 });
      }

      // A fresh load returns to Overall (the view is the page's own state), so the places are the overall ones again: looked at twice.
      await page.reload();
      await board.region().waitFor({ state: "visible" });
      for (const [i, want] of overall.entries()) {
        await expect(placeOf(board.region(), players[i].name), `after a reload, ${players[i].name} should read ${want}`).toHaveText(placed(want), { timeout: 30_000 });
      }
    } finally {
      await secretary.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});

test.describe("@redesign which board opens by default on the leaderboard", () => {
  test("a stroke event, a knockout and a cup each open the board defaultBoardIs names, and a picked stroke round of a knockout opens the table with the draw a tab away", async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    const mark = `zz-lb-default-${testInfo.project.name}`;
    const club = await makeClub(mark);
    const secretary = await browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
    try {
      const stroke = await makeEvent(club, "Default Stroke", {
        status: "live",
        stages: [{ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" }],
        players: 4,
        event: { leaderboardVisibility: "public" },
      });
      for (const p of stroke.players) await returnCard(stroke.event.id, stroke.stages[0].id, p.id);

      const knockout = await makeEvent(club, "Default Knockout", {
        status: "live",
        stages: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
        players: 4,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
      });

      const cup = await makeEvent(club, "Default Cup", {
        status: "live",
        stages: [{ type: "Team Session", format: "Match Play", scoringBasis: "net" }],
        players: 4,
        flights: 2,
        event: { format: "match", leaderboardVisibility: "public" },
      });
      await prisma.stage.update({ where: { id: cup.stages[0].id }, data: { lineupPublished: true } });

      // A knockout that also has a stroke round: the B150 D4 edge.
      const mixed = await makeEvent(club, "Default Mixed", {
        status: "live",
        stages: [
          { type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" },
          { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" },
        ],
        players: 4,
        event: { shape: "knockout", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", leaderboardVisibility: "public" },
      });
      for (const p of mixed.players) await returnCard(mixed.event.id, mixed.stages[1].id, p.id);

      /** What the rule says opens, over the facts read off the fixture's own rows (never assumed). */
      const ruleSays = async (eventId: string, viewedStageId: string) => {
        const stagesOf = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true } });
        const teams = await prisma.group.count({ where: { eventId, stageId: null, isCarrier: false } });
        const hasSession = stagesOf.some((s) => s.type === "Team Session");
        return defaultBoardIs(
          boardFactsOf({
            stages: stagesOf,
            viewedStageType: stagesOf.find((s) => s.id === viewedStageId)?.type,
            // Only a round beside a team cup asks this, and no cup in this fixture holds one.
            roundPicked: false,
            weekReady: false,
            // The cup answers when it has two teams and a session (`cupBoard`): read from the rows.
            cupReady: hasSession && teams === 2,
          }),
        );
      };

      const page = await secretary.newPage();
      watchPageErrors(page, errors, "secretary");
      const board = new LeaderboardPage(page);
      const table = board.region().getByRole("columnheader", { name: "#", exact: true });
      const draw = board.region().locator("[data-tie]");
      const theCup = board.region().getByRole("region", { name: "The cup" });

      const expectBoard = async (which: "cup" | "bracket" | "board", where: string) => {
        // The positive marker first, then the absence of the others: a page not yet drawn passes an absence.
        const marker = which === "cup" ? theCup : which === "bracket" ? draw.first() : table.first();
        await expect(marker, `${where}: the ${which} board is not what opened`).toBeVisible({ timeout: 30_000 });
        if (which !== "cup") await expect(theCup, `${where}: a cup drew beside the ${which}`).toHaveCount(0);
        if (which !== "bracket") await expect(draw, `${where}: a draw drew beside the ${which}`).toHaveCount(0);
        if (which === "bracket") await expect(table, `${where}: a table drew beside the bracket`).toHaveCount(0);
      };

      // CONTROL: the rule's answers for the three shapes are three different boards, so a page that always drew one could not pass.
      const named = {
        stroke: await ruleSays(stroke.event.id, stroke.stages[0].id),
        knockout: await ruleSays(knockout.event.id, knockout.stages[0].id),
        cup: await ruleSays(cup.event.id, cup.stages[0].id),
      };
      expect(new Set(Object.values(named)).size, "the rule does not tell the three shapes apart").toBe(3);
      expect(named).toEqual({ stroke: "board", knockout: "bracket", cup: "cup" });

      for (const [label, built, which] of [
        ["a stroke event", stroke, named.stroke],
        ["a straight knockout", knockout, named.knockout],
        ["a team cup", cup, named.cup],
      ] as const) {
        await signIn(secretary, baseURL!, club, built.event.id);
        await board.open();
        await expectBoard(which, label);
        await page.reload();
        await board.region().waitFor({ state: "visible" });
        await expectBoard(which, `${label}, after a reload`);
      }

      // B150 D4: the knockout's own stroke round, picked. The rule over the same rows says the table, so the table opens, and the draw
      // (which the table no longer is) is a tab to press, and Board comes back.
      await signIn(secretary, baseURL!, club, mixed.event.id);
      const strokeRoundId = mixed.stages[1].id;
      const picked = await ruleSays(mixed.event.id, strokeRoundId);
      expect(picked, "a straight knockout viewed on a stroke round should open the table").toBe("board");
      await board.open(undefined, strokeRoundId);
      await expectBoard(picked, "a knockout's picked stroke round");
      await expect(board.tab("Bracket"), "the draw is not offered as a tab beside the table").toBeVisible();
      await expect(board.tab("Board")).toHaveAttribute("aria-current", "page");
      await board.tab("Bracket").click();
      await expect(page).toHaveURL(/view=bracket/);
      await expect(draw.first(), "the Bracket tab did not draw the knockout").toBeVisible({ timeout: 30_000 });
      await expect(table).toHaveCount(0);
      await page.reload();
      await expect(draw.first(), "a fresh load lost the Bracket view").toBeVisible({ timeout: 30_000 });
      // And the picked round, opened again, is the table again: looked at twice.
      await board.open(undefined, strokeRoundId);
      await expectBoard("board", "the picked stroke round, opened again");
    } finally {
      await secretary.close();
      await dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
