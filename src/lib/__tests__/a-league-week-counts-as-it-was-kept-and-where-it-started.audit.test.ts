import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { marginToHoles } from "@/lib/domain/match";
import { resultOnlyColumn, type ResultOnly } from "@/lib/domain/result-only";
import { leagueMeetings, leaguePlayoffs, leagueTable } from "@/lib/services/league";
import { teamMatchBoard } from "@/lib/services/teams";
import { roundCloseFactsFor } from "@/lib/services/tournament-facts";

/**
 * A LEAGUE WEEK COUNTS THE WAY IT WAS KEPT, AND FROM THE HOLE EACH MATCH STARTED ON (12 Dec 2026).
 *
 * Two clubs, a season week of two four-balls and a play-off final of one, gross. Nobody enters a stroke card unless a
 * test says so.
 *
 * KEPT BY TAPPING (a hunter's walk: every four-ball tapped and agreed, the table 0-0). By hand:
 *   first    A . . 16 halves . . A    2 UP on the 18th: 1 - 0.
 *   second   eighteen halves          halved: 1/2 each.
 *   The meeting 1 1/2 - 1/2, the week finished. Holes: 2 + 16/2 = 10 v 8, and 9 v 9: 19 - 17. Holes with the club's
 *   own bonus of 5: 15 v 8, and 11 1/2 each: 26 1/2 - 19 1/2.
 *
 * OFF THE 10TH, as a shotgun sends them. Rule 3.2a(3) counts the holes left to PLAY:
 *   WALKED_IN   home wins 10-15, halves 16-18 and 1-4: six up with five to play on the 4th, 6&5. The back nine was won
 *               5&4 on the 14th. The FRONT nine is level with five of its holes to come: a Nassau is not finished.
 *   PLAYED_OUT  the same, then away wins 5, 6 and 7: the front nine is away's, 3&2. Nassau 2 - 1.
 */

const prisma = new PrismaClient();
const TAG = "zz-league-kept-and-started";
const H = (n: number) => "H".repeat(n);
const TWO_UP = "A" + H(16) + "A";
const HALVED = H(18);
const WALKED_IN = "HHHH....." + "AAAAAA" + "HHH";
const PLAYED_OUT = "HHHHBBB.." + "AAAAAA" + "HHH";

let eventId = "";
let weekId = "";
let finalId = "";
let homeId = "";
let awayId = "";
/** Each match with its two sides, home first, and the four who play it. */
type Drawn = { id: string; home: string; away: string; players: string[] };
let week: Drawn[] = [];
let last: Drawn[] = [];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const stored = (s: string) => JSON.stringify([...s].map((c) => (c === "." ? null : c)));
const keep = (m: Drawn, holes: string) =>
  prisma.match.update({ where: { id: m.id }, data: { holes: stored(holes), scoreStatus: "confirmed", scoredAt: new Date() } });
/** The whole week and the final sent off the 10th, or no sheet at all. */
const sheet = async (stageId: string, matches: Drawn[], startHole: number | null) =>
  prisma.stage.update({
    where: { id: stageId },
    data: {
      teeSheet:
        startHole === null
          ? ""
          : JSON.stringify({
              savedAt: "2026-12-10T18:00:00.000Z",
              startType: "shotgun",
              groups: matches.map((m, i) => ({ name: `Group ${i + 1}`, startHole, time: "5:30 PM", playerIds: m.players })),
            }),
    },
  });

async function draw(stageId: string, carrier: string, n: number, name: string): Promise<Drawn> {
  const sides: string[] = [];
  const players: string[] = [];
  for (const [which, club] of [["home", homeId], ["away", awayId]] as const) {
    const side = await prisma.team.create({
      data: { eventId, stageId, name: `${TAG} ${name}${n} ${which}`, seed: n + 1, clubGroupId: club },
      select: { id: true },
    });
    sides.push(side.id);
    for (let i = 0; i < 2; i += 1) {
      const p = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${name}${n}${which}${i}`,
          email: `${TAG}-${name}${n}${which}${i}@example.invalid`,
          handicap: 0,
          seed: 1,
          status: "confirmed",
          groupId: club,
        },
        select: { id: true },
      });
      players.push(p.id);
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: p.id, position: i } });
    }
  }
  const m = await prisma.match.create({
    data: { eventId, stageId, groupId: carrier, round: 1, playerAId: "", playerBId: "", teamAId: sides[0], teamBId: sides[1], holes: "[]" },
    select: { id: true },
  });
  return { id: m.id, home: sides[0], away: sides[1], players };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} thursday night`,
      status: "live",
      shape: "series",
      format: "stroke",
      formationRule: "balanced",
      leaguePlayoffClubs: 2,
      leagueMatchBonus: 5,
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  eventId = event.id;
  homeId = (await prisma.group.create({ data: { eventId, name: `${TAG} home`, position: 0 }, select: { id: true } })).id;
  awayId = (await prisma.group.create({ data: { eventId, name: `${TAG} away`, position: 1 }, select: { id: true } })).id;
  const carrier = (await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true }, select: { id: true } })).id;
  const round = (position: number) =>
    prisma.stage.create({
      data: { eventId, position, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100, matchKeptBy: "holes" },
      select: { id: true },
    });
  weekId = (await round(0)).id;
  finalId = (await round(1)).id;
  week = [await draw(weekId, carrier, 0, "w"), await draw(weekId, carrier, 1, "w")];
  last = [await draw(finalId, carrier, 0, "f")];
}, 120_000);

beforeEach(async () => {
  await prisma.teamScorecard.deleteMany({ where: { eventId } });
  await prisma.match.updateMany({ where: { eventId }, data: { holes: "[]", scoreStatus: "pending", scoredAt: null } });
  await prisma.stage.updateMany({ where: { eventId }, data: { matchKeptBy: "holes", teeSheet: "", closedAt: null } });
  await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "match" } });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

type System = "match" | "holes" | "holes-and-match" | "nassau";
/** The week's meeting, home first. */
async function meeting(system: System) {
  const [m] = await leagueMeetings(eventId, weekId, system, 5);
  return { complete: m.complete, points: m.clubAId === homeId ? [m.pointsA, m.pointsB] : [m.pointsB, m.pointsA] };
}
async function table(system: System) {
  const t = await leagueTable(eventId, system, 5);
  const row = (id: string) => t.rows.find((r) => r.clubId === id)!;
  return [row(homeId), row(awayId)].map((r) => [r.played, r.won, r.points]);
}
/** One four-ball's two pairs on the pairs' own table: played and points, home first. */
async function pairs(m: Drawn, system: System) {
  await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: system } });
  const rows = await teamMatchBoard(eventId, weekId, "Four-Ball");
  return [m.home, m.away].map((id) => rows.find((r) => r.teamId === id)!).map((r) => [r.played, r.points]);
}
const cardFor = (m: Drawn, side: "home" | "away", gross: number) =>
  prisma.teamScorecard.create({
    data: {
      eventId, stageId: weekId, teamId: m[side], matchId: m.id,
      playerId: m.players[side === "home" ? 0 : 2],
      strokes: JSON.stringify(new Array(18).fill(gross)),
    },
  });

describe("a week kept by tapping who won each hole", () => {
  it("is worth what was tapped, in the meeting, the league table and the pairs' table", async () => {
    await keep(week[0], TWO_UP);
    await keep(week[1], HALVED);
    expect(await meeting("match")).toEqual({ complete: true, points: [1.5, 0.5] });
    expect(await meeting("holes")).toEqual({ complete: true, points: [19, 17] });
    expect(await meeting("holes-and-match")).toEqual({ complete: true, points: [26.5, 19.5] });
    expect(await table("match")).toEqual([[1, 1, 1.5], [1, 0, 0.5]]);
    expect(await pairs(week[0], "match")).toEqual([[1, 1], [1, 0]]);
    // The pairs' table pays the club's own bonus, five here, as the league table does.
    expect(await pairs(week[0], "holes-and-match")).toEqual([[1, 15], [1, 8]]);
  });

  it("is not finished while one four-ball is out, and a result in dispute is nobody's", async () => {
    await keep(week[0], TWO_UP);
    expect(await meeting("match")).toEqual({ complete: false, points: [1, 0] });
    await keep(week[1], HALVED);
    await prisma.match.update({ where: { id: week[0].id }, data: { scoreStatus: "disputed" } });
    expect(await meeting("match")).toEqual({ complete: false, points: [0.5, 0.5] });
  });

  it("is not rebuilt over by a stroke card left behind", async () => {
    await keep(week[0], TWO_UP);
    await keep(week[1], HALVED);
    await cardFor(week[0], "home", 6);
    await cardFor(week[0], "away", 4);
    expect(await meeting("match")).toEqual({ complete: true, points: [1.5, 0.5] });
  });
});

describe("a four-ball of a Nassau week given as a Final result", () => {
  it("counts its overall at once, waits for its nines, closing the round does not halve them, and giving them finishes the meeting", async () => {
    const resultIs = async (nines: ResultOnly) => {
      const card = marginToHoles("A", "2 UP", 18);
      await prisma.match.update({
        where: { id: week[0].id },
        data: { holes: JSON.stringify(card), resultOnly: resultOnlyColumn(card, nines), scoreStatus: "final" },
      });
    };
    await resultIs({ front: null, back: null });
    await keep(week[1], HALVED);
    // The overall is home's, 1 v 0, with the other four-ball's 1 1/2 each. The meeting is not Played: a nine can still turn it round.
    expect(await meeting("nassau")).toEqual({ complete: false, points: [2.5, 1.5] });
    expect(await pairs(week[0], "nassau")).toEqual([[1, 1], [1, 0]]);
    expect((await roundCloseFactsFor(eventId, weekId))?.halvedNines).toBe(0);
    await prisma.stage.update({ where: { id: weekId }, data: { closedAt: new Date() } });
    expect(await meeting("nassau")).toEqual({ complete: false, points: [2.5, 1.5] });
    // The front to away, the back to home: 2 v 1, with the other four-ball's 1 1/2 each.
    await resultIs({ front: "B", back: "A" });
    expect(await meeting("nassau")).toEqual({ complete: true, points: [3.5, 2.5] });
    expect(await pairs(week[0], "nassau")).toEqual([[1, 2], [1, 1]]);
    // CONTROL: the same eighteen with no mark, a card, is read hole by hole, the front halved and the back home's: 2 1/2 v 1/2.
    await keep(week[0], H(16) + "AA");
    await prisma.match.update({ where: { id: week[0].id }, data: { resultOnly: "" } });
    expect(await meeting("nassau")).toEqual({ complete: true, points: [4, 2] });
  });
});

describe("a week kept on stroke cards", () => {
  beforeEach(async () => {
    await prisma.stage.update({ where: { id: weekId }, data: { matchKeptBy: "cards" } });
  });

  it("counts a result given to a match nobody entered a card for, and reads the cards once there are any", async () => {
    await keep(week[0], TWO_UP);
    await keep(week[1], HALVED);
    expect(await meeting("match")).toEqual({ complete: true, points: [1.5, 0.5] });
    // Home's 6s against away's 4s: the cards are the match, and away wins it ten and eight.
    await cardFor(week[0], "home", 6);
    await cardFor(week[0], "away", 4);
    expect(await meeting("match")).toEqual({ complete: true, points: [0.5, 1.5] });
  });

  it("with no card and no result, is a week nobody has played", async () => {
    expect(await meeting("match")).toEqual({ complete: false, points: [0, 0] });
    expect(await table("match")).toEqual([[0, 0, 0], [0, 0, 0]]);
  });
});

describe("a week sent off the 10th", () => {
  it("a match won 6&5 on the 4th is finished, its holes counted in the order they were played", async () => {
    await sheet(weekId, week, 10);
    await keep(week[0], WALKED_IN);
    await keep(week[1], HALVED);
    expect(await meeting("match")).toEqual({ complete: true, points: [1.5, 0.5] });
    // 6 + 7/2 = 9.5 v 3.5, and 9 v 9.
    expect(await meeting("holes")).toEqual({ complete: true, points: [18.5, 12.5] });
    expect(await pairs(week[0], "holes")).toEqual([[1, 9.5], [1, 3.5]]);
    // Played on, away taking the 5th, 6th and 7th: those three are nobody's.
    await keep(week[0], PLAYED_OUT);
    expect(await meeting("holes")).toEqual({ complete: true, points: [18.5, 12.5] });
    // CONTROL: with no sheet saved it is read from the 1st, and holes 8 and 9 are missing from the middle of it.
    await sheet(weekId, week, null);
    expect((await meeting("match")).complete).toBe(false);
  });

  it("a result given as a winner and a margin is that result, whichever tee they went off", async () => {
    // "3&2" as it is stored: thirteen halves, then home's three, the 17th and 18th blank. 3 + 13/2 = 9.5 v 6.5.
    await sheet(weekId, week, 10);
    await keep(week[0], H(13) + "AAA" + "..");
    await keep(week[1], HALVED);
    expect(await meeting("holes")).toEqual({ complete: true, points: [18.5, 15.5] });
    expect(await pairs(week[0], "holes")).toEqual([[1, 9.5], [1, 6.5]]);
  });

  it("a Nassau is not Played while its FRONT nine is live, and the close is told it would halve one", async () => {
    await sheet(weekId, week, 10);
    await keep(week[0], WALKED_IN);
    await keep(week[1], HALVED);
    // The second is three halves, 1 1/2 each; the first waits whole, the back nine and the match included.
    expect(await meeting("nassau")).toEqual({ complete: false, points: [1.5, 1.5] });
    expect((await table("nassau")).map((r) => r[0])).toEqual([0, 0]);
    expect(await pairs(week[0], "nassau")).toEqual([[0, 0], [0, 0]]);
    expect((await roundCloseFactsFor(eventId, weekId))?.halvedNines).toBe(1);

    await prisma.stage.update({ where: { id: weekId }, data: { closedAt: new Date() } });
    expect(await meeting("nassau")).toEqual({ complete: true, points: [4, 2] });
    await prisma.stage.update({ where: { id: weekId }, data: { closedAt: null } });

    await keep(week[0], PLAYED_OUT);
    expect(await meeting("nassau")).toEqual({ complete: true, points: [3.5, 2.5] });
    expect(await pairs(week[0], "nassau")).toEqual([[1, 2], [1, 1]]);
    expect((await roundCloseFactsFor(eventId, weekId))?.halvedNines).toBe(0);
  });

  it("a play-off final does not ask for a play-off hole, nor name a champion, while a nine is live", async () => {
    await keep(week[0], TWO_UP);
    await keep(week[1], HALVED);
    await sheet(finalId, last, 10);
    await keep(last[0], WALKED_IN);
    const playoffs = async () => {
      const p = await leaguePlayoffs(eventId, "nassau", 5);
      return { awaitingHole: p!.rounds[0].awaitingHole, champion: p!.champion };
    };
    expect(await playoffs()).toEqual({ awaitingHole: [], champion: null });
    await keep(last[0], PLAYED_OUT);
    expect(await playoffs()).toEqual({ awaitingHole: [], champion: homeId });
  });
});
