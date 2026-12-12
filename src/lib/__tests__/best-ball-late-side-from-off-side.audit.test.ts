import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { freezeRoundHandicaps, joinerTakesSideFigure, roundHandicapsFor, sideLostAMember } from "../services/round-handicap";
import { teamsForStage } from "../services/teams";

/**
 * A SIDE MADE UP LATE, IN A BEST BALL ROUND ALREADY FROZEN, FROM PLAYERS WHO FROZE ON NO SIDE
 * (probe of the Fable second read's observation 3, 10 Dec 2026).
 *
 * `freezeRoundHandicaps` freezes EVERY confirmed player in the event, and a player on no side in
 * that round is frozen at the round's recommendation (85 at stroke play). When the committee then
 * makes up a new side from those players (under the correction, one `addTeamMember` at a time, which
 * calls `joinerTakesSideFigure`), the side never froze AS A SIDE: no card was priced at any side
 * figure of theirs. So the figure the side should play is the one for its own shape.
 *
 * THE EXPECTATION, FROM THE RULES (Rules of Handicapping, Appendix C, stroke play), not from the code:
 *
 *   a side of four, best 1 of 4 ............ 75%   (Appendix C's own row)
 *   a pair, best 1 of 2 (four-ball) ........ 85%   (Appendix C's own row)
 *   a side of three, best 1 or 2 ........... 85%   club convention: Appendix C has NO row for any side
 *                                                  of three (J20, 8 Dec 2026; Golf Product Lead 9 Dec)
 *   a pair counting both balls ............. 100%  club convention: no row (Golf Product Lead 9 Dec)
 *
 * The observation guessed 75 for a three at best 1; the table has no such row, so it is 85, which is
 * also the off-side figure. That case cannot tell the defect from the rule, so the probe adds the two
 * shapes whose figure is NOT 85: a late four at best 1 (75) and a late pair counting both (100).
 *
 * THE ARITHMETIC, by a route the code does not take. The field is unrated, so the decimal index IS the
 * unrounded Course Handicap; the allowance is taken of it and rounded once, a half upwards (6.2a). Here
 * in whole numbers: tenths x percent is an exact count of thousandths of a stroke, and
 * `Math.floor((tenths * pct + 500) / 1000)` rounds half up with no floating point.
 *
 *            index   75%              85%              100%
 *     #1     12.4    9.300  -> 9      10.540 -> 11     12.4 -> 12
 *     #2     18.7    14.025 -> 14     15.895 -> 16     18.7 -> 19
 *     #3      5.2    3.900  -> 4      4.420  -> 4       5.2 -> 5
 *     #4     22.0    16.500 -> 17     18.700 -> 19     22.0 -> 22
 *
 * One absolute row: a late four at best 1 plays 9, 14, 4, 17 (75%); at the off-side 85 it would be
 * 11, 16, 4, 19.
 *
 * WHAT THE PROBE FOUND (10 Dec 2026, main 11a5f4eb5): confirmed, but not for the reason suspected. The
 * off-side 85 is overwritten when the first member joins; the side's figure is then that FIRST
 * joiner's, priced as a side of ONE (`bestBallAllowance` answers a side under two with the old 85/90),
 * and each later joiner inherits it as "the receiving side's frozen figure" (`joinerFrozenAllowance`
 * returns the first partner's stored figure). Measured: with the off-side figure mutated to 75 the late
 * three still played 85; with the side-of-one figure mutated to 70 the late threes and the best 1 pair
 * went red (no longer 85).
 *
 * THE FIX (10 Dec 2026): a side that has not BEGUN (`bestBallSideHasBegun`: made up after the round froze
 * and not yet played) is written the figure for its shape on EVERY member at each change of membership
 * (`figureAfterSideChange`), a join or a removal. A side that has begun keeps its figure (golfpro-f1515-1):
 * the last describe holds both halves.
 *
 * NEEDS A060 (`RoundHandicap.frozenAllowance`) and A061 (`Stage.bestBallAtChange`) applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/best-ball-late-side-from-off-side.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-late-side";

const INDEX_TENTHS = [124, 187, 52, 220];
const INDEX = INDEX_TENTHS.map((t) => t / 10);
/** Rule 6.2a in whole numbers: the allowance of the unrounded figure, rounded once, half up. */
const byHand = (count: number, pct: number) => INDEX_TENTHS.slice(0, count).map((t) => Math.floor((t * pct + 500) / 1000));

let eventId = "";
const stage: Record<string, string> = {};
const player: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open`,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;

  let seed = 0;
  const people = async (prefix: string, count: number) => {
    for (let i = 0; i < count; i += 1) {
      seed += 1;
      const who = `${prefix}${i + 1}`;
      const p = await prisma.player.create({
        data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`, seed, status: "confirmed", handicap: INDEX[i] },
      });
      player[who] = p.id;
    }
  };
  // a: the side drawn before the round began in "best1"; b: the one drawn in "best2".
  // q, t, p: on no side in "best1" when it freezes; r, s: on no side in "best2" when it freezes.
  await people("a", 4);
  await people("b", 4);
  await people("q", 4);
  await people("t", 3);
  await people("p", 2);
  await people("r", 2);
  await people("s", 3);
  // u, v: on no side in "best1" when it freezes; each later made up into a four that then loses a member.
  await people("u", 4);
  await people("v", 4);

  for (const [key, position, countBest] of [["best1", 0, 1], ["best2", 1, 2]] as const) {
    const s = await prisma.stage.create({
      data: { eventId, position, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest, handicapAllowance: 0 },
    });
    stage[key] = s.id;
  }

  // Each round has one side drawn before it began, which returns a card; the round then freezes.
  const fives = JSON.stringify(new Array(18).fill(5));
  for (const [key, prefix] of [["best1", "a"], ["best2", "b"]] as const) {
    const team = await prisma.team.create({ data: { eventId, stageId: stage[key], name: `${TAG} drawn ${key}`, seed: 1 } });
    await prisma.teamMember.createMany({
      data: [1, 2, 3, 4].map((n, i) => ({ teamId: team.id, playerId: player[`${prefix}${n}`], position: i })),
    });
    await prisma.teamScorecard.create({ data: { eventId, stageId: stage[key], teamId: team.id, playerId: player[`${prefix}1`], strokes: fives } });
    await freezeRoundHandicaps(eventId, stage[key]);
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** What `addTeamMember` does under the correction: an empty side, then each member, each through the joiner. */
async function makeUpLateSide(stageKey: string, prefix: string, count: number): Promise<string> {
  const team = await prisma.team.create({ data: { eventId, stageId: stage[stageKey], name: `${TAG} late ${stageKey} ${prefix}`, seed: 2 } });
  for (let i = 0; i < count; i += 1) {
    await prisma.teamMember.create({ data: { teamId: team.id, playerId: player[`${prefix}${i + 1}`], position: i } });
    await joinerTakesSideFigure(prisma, eventId, team.id, player[`${prefix}${i + 1}`]);
  }
  return team.id;
}

const playing = async (stageKey: string, teamId: string) =>
  (await teamsForStage(eventId, stage[stageKey], "Best Ball", 0, 18, [], null)).find((t) => t.id === teamId)!.members.map((m) => m.playing);

const allowances = async (stageKey: string, prefix: string, count: number) => {
  const list = await roundHandicapsFor(eventId, stage[stageKey]);
  return Array.from({ length: count }, (_, i) => list.find((r) => r.playerId === player[`${prefix}${i + 1}`])!.allowance);
};

describe("the premise: a frozen Best Ball round freezes its off-side players at the round's 85", () => {
  it("q, t, p (best1) and r, s (best2) are frozen, each at 85, before any late side exists", async () => {
    const rows = await prisma.roundHandicap.findMany({
      where: { eventId, playerId: { in: ["q1", "q4", "t1", "p2", "r1", "s3"].map((k) => player[k]) } },
      select: { frozen: true, frozenAllowance: true },
    });
    expect(rows).toHaveLength(12); // six players, two rounds each
    expect(rows.every((r) => typeof r.frozen === "number" && r.frozenAllowance === 85)).toBe(true);
  });

  it("the side drawn before the card froze at its shape: a four at best 1 plays 75%, 9, 14, 4, 17", async () => {
    const drawn = await prisma.team.findFirst({ where: { eventId, stageId: stage.best1 }, select: { id: true } });
    expect(byHand(4, 75)).toEqual([9, 14, 4, 17]);
    expect(await playing("best1", drawn!.id)).toEqual(byHand(4, 75));
  });
});

describe("best 1: a side made up late from players frozen on no side", () => {
  // Was the DEFECT (main 11a5f4eb5): the late four kept 85 (11, 16, 4, 19), the side of one its first member
  // was priced as, inherited by each partner. Fixed: a side that has not begun is priced at its shape at each change.
  it("a late four plays Appendix C's 75% for best 1 of 4: 9, 14, 4, 17", async () => {
    const team = await makeUpLateSide("best1", "q", 4);
    expect(await allowances("best1", "q", 4)).toEqual([75, 75, 75, 75]);
    expect(await playing("best1", team)).toEqual(byHand(4, 75));
    expect(byHand(4, 75)).toEqual([9, 14, 4, 17]);
  });

  // This three, this pair and the best 2 three are green on main only because their figure (85) is the same as the
  // side-of-one figure every late side inherits; they guard the figure, not the mechanism.
  it("a late three plays 85%, club convention (no Appendix C row for a three): 11, 16, 4", async () => {
    const team = await makeUpLateSide("best1", "t", 3);
    expect(await allowances("best1", "t", 3)).toEqual([85, 85, 85]);
    expect(await playing("best1", team)).toEqual(byHand(3, 85));
    expect(byHand(3, 85)).toEqual([11, 16, 4]);
  });

  it("a late pair plays Appendix C's four-ball 85%: 11, 16", async () => {
    const team = await makeUpLateSide("best1", "p", 2);
    expect(await allowances("best1", "p", 2)).toEqual([85, 85]);
    expect(await playing("best1", team)).toEqual(byHand(2, 85));
  });
});

describe("best 2: a side made up late from players frozen on no side", () => {
  // Was the DEFECT (main 11a5f4eb5): the late pair counting both balls kept 85 (11, 16) where the club
  // convention for a side counting every ball gives 100% (12, 19).
  it("a late pair counting both plays 100%, club convention: 12, 19", async () => {
    const team = await makeUpLateSide("best2", "r", 2);
    expect(await allowances("best2", "r", 2)).toEqual([100, 100]);
    expect(await playing("best2", team)).toEqual(byHand(2, 100));
    expect(byHand(2, 100)).toEqual([12, 19]);
  });

  it("a late three counting two plays 85%, club convention: 11, 16, 4", async () => {
    const team = await makeUpLateSide("best2", "s", 3);
    expect(await allowances("best2", "s", 3)).toEqual([85, 85, 85]);
    expect(await playing("best2", team)).toEqual(byHand(3, 85));
  });
});

describe("a side made up late keeps being worked out until it has played", () => {
  /** What `removeTeamMember` does: the membership row goes, then the side is asked again. */
  async function takeOut(teamId: string, who: string) {
    await prisma.teamMember.deleteMany({ where: { teamId, playerId: player[who] } });
    await sideLostAMember(prisma, eventId, teamId);
  }

  it("a late four, not yet played, loses a member: the three left play 85%, club convention: 11, 16, 4", async () => {
    const team = await makeUpLateSide("best1", "u", 4);
    expect(await allowances("best1", "u", 4)).toEqual([75, 75, 75, 75]);
    await takeOut(team, "u4");
    expect(await allowances("best1", "u", 3)).toEqual([85, 85, 85]);
    expect(await playing("best1", team)).toEqual(byHand(3, 85));
  });

  it("once it has returned a card it has begun: a member leaving changes nobody (golfpro-f1515-1): 9, 14, 4 at 75%", async () => {
    const team = await makeUpLateSide("best1", "v", 4);
    await prisma.teamScorecard.create({
      data: { eventId, stageId: stage.best1, teamId: team, playerId: player.v1, strokes: JSON.stringify(new Array(18).fill(5)) },
    });
    await takeOut(team, "v4");
    expect(await allowances("best1", "v", 3)).toEqual([75, 75, 75]);
    expect(await playing("best1", team)).toEqual(byHand(3, 75));
    expect(byHand(3, 75)).toEqual([9, 14, 4]);
  });
});
