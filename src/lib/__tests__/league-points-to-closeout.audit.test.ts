import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { resolveMatch } from "@/lib/domain/match";
import { nineUnfinished } from "@/lib/domain/league-meeting";
import { LEAGUE_POINTS_TO_CLOSEOUT_FROM } from "@/lib/domain/rule-dates";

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
 * finished before the fix, in a tournament still in play, reads the corrected
 * figure: the points and the holes columns lose the holes played on; who won,
 * by how much, Played and Won do not move; not one stored row is written; and
 * the table says the points were corrected.
 *
 * A TOURNAMENT COMPLETED BEFORE THE FIX KEEPS ITS TABLE (Golf Product Lead,
 * 12 Dec): its prizes were given on it. Every reader, the old figures.
 */

const prisma = new PrismaClient();
const TAG = "zz-league-closeout";
const session = { email: `${TAG}.sec@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
const { leagueMeetings, leagueTable } = await import("@/lib/services/league");
const { teamMatchBoard } = await import("@/lib/services/teams");
const { setRoundClosed } = await import("@/app/actions/tournament");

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
  session.eventId = event.id;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });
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

  it("a tournament begun before the fix is told its points were corrected; one begun after it never had the old ones", async () => {
    const said = async (createdAt: string, system: "match" | "holes" | "holes-and-match" | "nassau") => {
      await prisma.event.update({ where: { id: eventId }, data: { createdAt: new Date(createdAt) } });
      return (await leagueTable(eventId, system)).corrected;
    };
    expect(await said("2026-11-20T09:00:00Z", "holes")).toEqual(["to-the-closeout"]);
    expect(await said("2026-11-20T09:00:00Z", "holes-and-match")).toEqual(["to-the-closeout"]);
    // A point a match was never wrong, and a Nassau's holes after the closeout do count, for the back nine.
    expect(await said("2026-11-20T09:00:00Z", "match")).toEqual([]);
    expect(await said("2026-11-20T09:00:00Z", "nassau")).toEqual([]);
    expect(await said("2026-12-12T00:00:00Z", "holes")).toEqual([]);
    await prisma.event.update({ where: { id: eventId }, data: { createdAt: new Date("2026-11-20T09:00:00Z") } });
  });

  it("the pairs' board: 9.5 and 5.5 for the 4&3, 9.5 and 8.5 for the 1 UP", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "holes" } });
    const rows = await teamMatchBoard(eventId, stageId, "Four-Ball");
    const by = (name: string) => rows.find((r) => r.name === `${TAG} ${name}`)!;
    expect([by("p0 home").points, by("p0 away").points]).toEqual([9.5, 5.5]);
    expect([by("p1 home").points, by("p1 away").points]).toEqual([9.5, 8.5]);
  });
});

describe("a meeting already completed, in a tournament not finished before the fix", () => {
  const storedRows = async () => ({
    matches: await prisma.match.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
    cards: await prisma.teamScorecard.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
  });

  beforeAll(async () => {
    // The moment the corrected rules begin, whatever day this runs: the tournament was not finished before it.
    const done = LEAGUE_POINTS_TO_CLOSEOUT_FROM;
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

  it("a tournament COMPLETED before the fix keeps its table, on every reader, and is told nothing", async () => {
    const before = await storedRows();
    const completed = (completedAt: Date) => prisma.event.update({ where: { id: eventId }, data: { completedAt, leaguePoints: "holes" } });
    const boards = async () => (await teamMatchBoard(eventId, stageId, "Four-Ball")).map((r) => r.points).sort((x, y) => x - y);
    await completed(new Date("2026-12-11T23:59:00Z"));
    // Every hole on the cards: 9.5 and 8.5 for each four-ball, home 4 + 1 holes won and 3 lost.
    expect(await points("holes")).toEqual([19, 17]);
    expect(await boards()).toEqual([8.5, 8.5, 9.5, 9.5]);
    const old = await leagueTable(eventId, "holes");
    expect(old.rows.find((r) => r.clubId === homeId)).toMatchObject({ points: 19, holesWon: 5, holesLost: 3 });
    expect(old.corrected).toEqual([]);
    // CONTROL: completed a minute after the date, the same cards read the Rules.
    await completed(new Date("2026-12-12T00:01:00Z"));
    expect(await points("holes")).toEqual([19, 14]);
    expect(await boards()).toEqual([5.5, 8.5, 9.5, 9.5]);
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
    // Reopened: the nine is pending again, so the four-ball is not finished and nothing of it is in either table.
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
    expect(await points("nassau")).toEqual([2.5, 0.5]);
    expect(await board()).toEqual([0, 0]);
  });

  it("closing that week names how many nines it halves and what to do first if a side walked off, and halves that many", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "live", completedAt: null } });
    const closed = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt;
    const res = await setRoundClosed(stageId, true);
    expect(res).toMatchObject({ ok: false, needsUnsignedConfirm: true });
    expect(res.error).toMatch(/^1 match has a nine unfinished: closing (.+) halves it, so nobody wins that nine in a Nassau\. If one side gave it up, give the other side the holes left first\. Close \1 anyway\?$/);
    expect(await closed(), "asked, and closed anyway").toBeNull();
    expect(await points("nassau")).toEqual([2.5, 0.5]);
    expect(await setRoundClosed(stageId, true, true)).toEqual({ ok: true });
    expect(await closed()).not.toBeNull();
    expect(await points("nassau")).toEqual([5, 1]);
    const [m] = await leagueMeetings(eventId, stageId, "nassau");
    expect(m.pairings.filter((p) => nineUnfinished(p) === "back")).toHaveLength(1);
    // Any other way of scoring halves nothing, so the same cards close without a word.
    expect(await setRoundClosed(stageId, false)).toEqual({ ok: true });
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "holes" } });
    expect(await setRoundClosed(stageId, true)).toEqual({ ok: true });
    expect(await setRoundClosed(stageId, false)).toEqual({ ok: true });
    // And a Nassau week with every back nine played out has nothing to halve, so nothing to ask.
    await prisma.event.update({ where: { id: eventId }, data: { leaguePoints: "nassau" } });
    const short = (await prisma.match.findMany({ where: { eventId } })).filter((x) => x.holes.includes("null"));
    expect(short).toHaveLength(1);
    await prisma.match.update({ where: { id: short[0].id }, data: { holes: JSON.stringify([..."AAAA", ..."H".repeat(11), ..."BBB"]) } });
    expect(await setRoundClosed(stageId, true)).toEqual({ ok: true });
  });
});
