import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { courseHandicapExact } from "../domain/handicap";
import { playingHandicapInRound } from "../round-allowance";
import { roundHandicapRows } from "../services/round-handicap";
import { bestBallChangeNoticeFor, moveBestBallToTheRules } from "../services/best-ball-at-change";

/**
 * AN EVENT UNDER WAY KEEPS ITS STARTING FIGURE, AND THE COMMITTEE'S ONE PRESS MOVES ONLY WHAT IS UNPLAYED — on real
 * rows (Golf Product Lead ruling 9, 9 Dec 2026). A two-round Best Ball event, one side of four at best 1, stroke play:
 * round 1 played before the change (frozen with no figure written, the code's pin), round 2 marked "kept" by A061.
 * And an event made after the change, with nothing marked.
 *
 * Worked BY HAND from decimal indexes (tee: Slope 131, Course Rating 72.4, par 72; exact CH = index x 131/113 + 0.4;
 * the allowance of the exact figure, rounded once, a half up):
 *
 *   index   exact CH    85%            75%
 *    1.1    1.6752     1.424 ->  1    1.256 ->  1
 *   11.8   14.0796    11.968 -> 12   10.560 -> 11
 *   19.4   22.8903    19.457 -> 19   17.168 -> 17
 *   27.3   32.0487    27.241 -> 27   24.037 -> 24
 *
 * Needs migration A061's column (`Stage.bestBallAtChange`); the mark is written with SQL, as the migration writes it.
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-BESTBALL-UNDER-WAY";
const TEE = { courseRating: 72.4, slopeRating: 131, par: 72 };
const INDEXES = [1.1, 11.8, 19.4, 27.3];
const AT_85 = [1, 12, 19, 27];
const AT_75 = [1, 11, 17, 24];

let under = "";
let fresh = "";
const r: Record<string, { id: string; format: string; type: string; scoringBasis: string; handicapAllowance: number }> = {};
const players: Record<string, string[]> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function eventWithSide(organizationId: string, key: string): Promise<string> {
  const e = await prisma.event.create({
    data: { organizationId, name: `${TAG} ${key}`, dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${key}-${process.pid}-${Date.now()}` },
  });
  const ids: string[] = [];
  for (const [i, index] of INDEXES.entries()) {
    const p = await prisma.player.create({
      data: { eventId: e.id, name: `${TAG} ${key} p${i + 1}`, email: `${TAG}.${key}.p${i + 1}@example.invalid`.toLowerCase(), seed: i + 1, status: "confirmed", handicap: index },
    });
    ids.push(p.id);
  }
  const side = await prisma.team.create({ data: { eventId: e.id, stageId: null, name: `${TAG} ${key} side`, seed: 1 } });
  await prisma.teamMember.createMany({ data: ids.map((playerId, position) => ({ teamId: side.id, playerId, position })) });
  players[e.id] = ids;
  return e.id;
}

async function bestBallRound(eventId: string, key: string, position: number) {
  const s = await prisma.stage.create({ data: { eventId, position, type: "Stroke Play Round", format: "Best Ball", countBest: 1, scoringBasis: "net", holes: 18 } });
  r[key] = s;
  return s.id;
}

const markOf = async (stageId: string) =>
  (await prisma.$queryRawUnsafe<{ mark: string }[]>(`SELECT "bestBallAtChange" AS mark FROM "Stage" WHERE "id" = $1`, stageId))[0]?.mark;

/** Each player's playing handicap in the round, from the real rows and the hand-worked exact Course Handicaps. */
async function playsOff(eventId: string, key: string): Promise<number[]> {
  const rows = await roundHandicapRows(eventId, r[key].id);
  return players[eventId].map((id, i) => {
    const exact = courseHandicapExact(INDEXES[i], TEE);
    return playingHandicapInRound(r[key], rows.get(id) ?? null, { whole: Math.round(exact), exact, parStrokes: 0 });
  });
}

beforeAll(async () => {
  await cleanup();
  const club = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });

  under = await eventWithSide(club.id, "under");
  const r1 = await bestBallRound(under, "r1", 0);
  const r2 = await bestBallRound(under, "r2", 1);
  const side = await prisma.team.findFirstOrThrow({ where: { eventId: under } });
  await prisma.teamScorecard.create({ data: { eventId: under, stageId: r1, teamId: side.id, playerId: players[under][0], strokes: JSON.stringify([4, 5, 3, ...new Array(15).fill(null)]) } });
  // Round 1 froze before the per-side figure: a frozen row with no figure is the pin (85 for every side).
  await prisma.roundHandicap.createMany({
    data: players[under].map((playerId, i) => {
      const exact = courseHandicapExact(INDEXES[i], TEE);
      return { eventId: under, stageId: r1, playerId, frozen: Math.round(exact), frozenExact: exact, frozenParStrokes: 0, frozenAt: new Date() };
    }),
  });
  // What A061 writes on an unplayed round of an event under way.
  await prisma.$executeRawUnsafe(`UPDATE "Stage" SET "bestBallAtChange" = 'kept' WHERE "id" = $1`, r2);

  fresh = await eventWithSide(club.id, "fresh");
  await bestBallRound(fresh, "new1", 0);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("an event under way keeps 85% for its unplayed Best Ball round until the committee presses", () => {
  it("CONTROL: by hand, 85% gives 1, 12, 19, 27 and 75% gives 1, 11, 17, 24", () => {
    const at = (pct: number) => INDEXES.map((i) => Math.floor((courseHandicapExact(i, TEE) * pct) / 100 + 0.5 + 1e-9));
    expect(at(85)).toEqual(AT_85);
    expect(at(75)).toEqual(AT_75);
  });

  it("before the press: round 1 (played) and round 2 (kept) both play 85; the notice offers the Rules' figure from Round 2", async () => {
    expect(await playsOff(under, "r1")).toEqual(AT_85);
    expect(await playsOff(under, "r2")).toEqual(AT_85);
    const notice = await bestBallChangeNoticeFor(under);
    expect(notice?.kind).toBe("kept");
    expect(notice?.press).toBe("Use the Rules' figure from Round 2");
    expect(notice?.roundIds).toEqual([r.r2.id]);
  });

  it("the press moves round 2 to 75 and leaves round 1, its frozen rows and its card exactly as they were", async () => {
    const frozenBefore = await prisma.roundHandicap.findMany({ where: { stageId: r.r1.id }, orderBy: { playerId: "asc" } });
    const out = await moveBestBallToTheRules(under, "zz-organizer");
    expect(out.moved).toBe(1);
    expect(await markOf(r.r2.id)).toBe("");
    expect(await markOf(r.r1.id)).toBe("");
    expect(await playsOff(under, "r2")).toEqual(AT_75);
    expect(await playsOff(under, "r1")).toEqual(AT_85);
    expect(await prisma.roundHandicap.findMany({ where: { stageId: r.r1.id }, orderBy: { playerId: "asc" } })).toEqual(frozenBefore);
    const line = await prisma.auditLog.findFirst({ where: { eventId: under, action: "round.recomputed" } });
    expect(line?.actor).toBe("zz-organizer");
    expect(line?.detail).toBe("Best Ball: Round 2 moved from 85% to the Rules' figure for each side");
    expect(await bestBallChangeNoticeFor(under)).toBeNull();
    expect((await moveBestBallToTheRules(under, "zz-organizer")).moved).toBe(0);
  });

  it("an event made after the change takes Appendix C (75) and is never told anything", async () => {
    expect(await markOf(r.new1.id)).toBe("");
    expect(await playsOff(fresh, "new1")).toEqual(AT_75);
    expect(await bestBallChangeNoticeFor(fresh)).toBeNull();
  });
});
