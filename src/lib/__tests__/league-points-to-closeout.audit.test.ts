import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { leagueMeetings, leagueTable } from "@/lib/services/league";
import { teamMatchBoard } from "@/lib/services/teams";
import { resolveMatch } from "@/lib/domain/match";

/**
 * LEAGUE POINTS COUNT ONLY UP TO THE CLOSEOUT, THROUGH THE WEEK SHEET
 * (foundation audit S3, 6 Dec 2026).
 *
 * Two clubs meet in one league week, one four-ball each of two kinds, scratch
 * and gross so the cards decide it:
 *
 *   closed out   home better ball wins holes 1-4, 5-15 halved, AWAY wins 16-18.
 *                Home leads 4 with 3 to play on the 15th: 4&3. The three holes
 *                the four played on are not part of the match.
 *   to the 18th  home wins hole 1, the rest halved: 1 UP, nothing to cut.
 *
 * By hand, holes system: closed out [4 + 11/2, 5.5] = [9.5, 5.5]; to the 18th
 * [1 + 17/2, 8.5] = [9.5, 8.5]; the meeting 19 v 14 (the old sum gave away 3).
 * Match system: home wins both, 2 v 0.
 *
 * A MEETING ALREADY COMPLETED (N-S3, 11 Dec 2026). A league's points are stored
 * nowhere: they are worked from the cards each time they are read. So a meeting
 * finished before the fix reads the corrected figure as well, and the last
 * describe says what that is and is not: the points and the holes columns lose
 * the holes played on; who won, by how much, Played and Won do not move; not
 * one stored row is written.
 */

const prisma = new PrismaClient();
const TAG = "zz-league-closeout";

let eventId = "";
let stageId = "";
let homeId = "";
let awayId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** Home's gross on each hole, and away's, from a string of who wins each hole. */
function strokes(cardOfHoles: string): { home: number[]; away: number[] } {
  const home: number[] = [];
  const away: number[] = [];
  for (const c of cardOfHoles) {
    home.push(c === "A" ? 3 : c === "B" ? 5 : 4);
    away.push(c === "A" ? 5 : c === "B" ? 3 : 4);
  }
  return { home, away };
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
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100 },
    select: { id: true },
  });
  stageId = stage.id;
  homeId = (await prisma.group.create({ data: { eventId, name: `${TAG} home`, position: 0 }, select: { id: true } })).id;
  awayId = (await prisma.group.create({ data: { eventId, name: `${TAG} away`, position: 1 }, select: { id: true } })).id;
  const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true }, select: { id: true } });

  const cards = ["AAAA" + "H".repeat(11) + "BBB", "A" + "H".repeat(17)];
  for (let p = 0; p < cards.length; p += 1) {
    const s = strokes(cards[p]);
    const sides: string[] = [];
    for (const [which, parent, gross] of [["home", homeId, s.home], ["away", awayId, s.away]] as const) {
      const side = await prisma.team.create({
        data: { eventId, stageId, name: `${TAG} p${p} ${which}`, seed: p + 1, clubGroupId: parent },
        select: { id: true },
      });
      sides.push(side.id);
      for (let i = 0; i < 2; i += 1) {
        const player = await prisma.player.create({
          data: {
            eventId,
            name: `${TAG} p${p}${which}${i}`,
            email: `${TAG}-p${p}${which}${i}@example.invalid`,
            handicap: 0,
            seed: 1,
            status: "confirmed",
            groupId: parent,
          },
          select: { id: true },
        });
        await prisma.teamMember.create({ data: { teamId: side.id, playerId: player.id, position: i } });
        await prisma.teamScorecard.create({
          data: { eventId, stageId, teamId: side.id, playerId: player.id, strokes: JSON.stringify(gross) },
        });
      }
    }
    await prisma.match.create({
      data: {
        eventId, stageId, groupId: carrier.id, round: 1, playerAId: "", playerBId: "",
        teamAId: sides[0], teamBId: sides[1],
        // The stored result, hole by hole, as score entry keeps it: what the pairs' own board reads.
        holes: JSON.stringify(cards[p].split("")),
      },
    });
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** The meeting's points, home first, whichever way round the sheet files the clubs. */
async function points(system: "match" | "holes" | "nassau") {
  const [m] = await leagueMeetings(eventId, stageId, system);
  return m.clubAId === homeId ? [m.pointsA, m.pointsB] : [m.pointsB, m.pointsA];
}

describe("the league week sheet counts holes only up to the closeout", () => {
  it("holes: the three holes played on after a 4&3 belong to nobody", async () => {
    // [9.5 + 9.5, 5.5 + 8.5]; summing every hole gave away [19, 17].
    expect(await points("holes")).toEqual([19, 14]);
  });

  it("match: both four-balls are home's", async () => {
    expect(await points("match")).toEqual([2, 0]);
  });

  it("nassau: the back nine is its own match, holes played after the eighteen's closeout count for it", async () => {
    // Closed out card: front A, overall A (4&3), back nine B 2&1 on the 17th = [2, 1].
    // 1 UP card: front A, back nine halved all played = 0.5 each, overall A = [2.5, 0.5].
    expect(await points("nassau")).toEqual([4.5, 1.5]);
  });
});

describe("every reader gives the same holes", () => {
  it("the league table: home five holes won and none lost, not five won and three lost", async () => {
    // Won 1-4 of the 4&3 and the 1st of the 1 UP. Away's 16-18 were played after the first was won.
    const { rows } = await leagueTable(eventId, "holes");
    const row = (id: string) => rows.find((r) => r.clubId === id)!;
    expect(row(homeId)).toMatchObject({ points: 19, holesWon: 5, holesLost: 0 });
    expect(row(awayId)).toMatchObject({ points: 14, holesWon: 0, holesLost: 5 });
  });

  it("the pairs' board: 9.5 and 5.5 for the 4&3, 9.5 and 8.5 for the 1 UP", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "holes" } });
    const rows = await teamMatchBoard(eventId, stageId, "Four-Ball");
    const by = (name: string) => rows.find((r) => r.name === `${TAG} ${name}`)!;
    expect([by("p0 home").points, by("p0 away").points]).toEqual([9.5, 5.5]);
    expect([by("p1 home").points, by("p1 away").points]).toEqual([9.5, 8.5]);
  });
});

describe("a meeting already completed", () => {
  const storedRows = async () => ({
    matches: await prisma.match.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
    cards: await prisma.teamScorecard.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
  });

  beforeAll(async () => {
    const done = new Date();
    await prisma.match.updateMany({ where: { eventId }, data: { scoreStatus: "confirmed", scoredAt: done } });
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: done } });
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt: done } });
  });

  it("keeps its results, Played and Won; its points are the holes that counted; nothing stored is written", async () => {
    const before = await storedRows();
    const [m] = await leagueMeetings(eventId, stageId, "holes");
    expect(m.complete).toBe(true);
    expect(m.pairings.map((p) => resolveMatch(p.holes).resultText).sort()).toEqual(["1 UP", "4&3"]);
    expect(await points("holes")).toEqual([19, 14]);
    expect(await points("match")).toEqual([2, 0]);
    expect(await points("nassau")).toEqual([4.5, 1.5]);
    const { rows } = await leagueTable(eventId, "holes");
    expect(rows.map((r) => [r.clubId, r.played, r.won])).toEqual([[homeId, 1, 1], [awayId, 1, 0]]);
    expect(await storedRows()).toEqual(before);
  });

  it("a Nassau whose players walked in has its back nine halved by the close, on the meeting and the pairs' board alike", async () => {
    // The 4&3, with 16-18 never played: front home's, overall home's, back nine level after six with three left.
    const [match] = await prisma.match.findMany({ where: { eventId }, orderBy: { id: "asc" }, take: 1 });
    const first = await prisma.team.findUniqueOrThrow({ where: { id: match.teamAId } });
    const p0 = first.name.includes("p0") ? match : (await prisma.match.findMany({ where: { eventId }, orderBy: { id: "asc" } }))[1];
    const cards = await prisma.teamScorecard.findMany({ where: { eventId, teamId: { in: [p0.teamAId, p0.teamBId] } } });
    for (const c of cards) {
      const strokes = (JSON.parse(c.strokes) as (number | null)[]).map((s, i) => (i < 15 ? s : null));
      await prisma.teamScorecard.update({ where: { id: c.id }, data: { strokes: JSON.stringify(strokes) } });
    }
    await prisma.match.update({
      where: { id: p0.id },
      data: { holes: JSON.stringify([..."AAAA", ..."H".repeat(11), null, null, null]) },
    });
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "nassau" } });
    const board = async () => {
      const rows = await teamMatchBoard(eventId, stageId, "Four-Ball");
      return [p0.teamAId, p0.teamBId].map((id) => rows.find((r) => r.teamId === id)!.points);
    };
    // Closed: [2.5, 0.5], and the 1 UP is [2.5, 0.5] again.
    expect(await points("nassau")).toEqual([5, 1]);
    expect(await board()).toEqual([2.5, 0.5]);
    // Reopened: the nine is pending again, worth nothing to either.
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
    expect(await points("nassau")).toEqual([4.5, 0.5]);
    expect(await board()).toEqual([2, 0]);
  });
});
