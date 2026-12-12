import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { scoreForASide } from "./side-card-fixture";
import { freezeRoundHandicaps, joinerTakesSideFigure, roundHandicapsFor } from "../services/round-handicap";
import { teamsForStage, teamStandings } from "../services/teams";

/**
 * A BEST BALL SIDE PLAYS AT THE FIGURE FOR ITS OWN SHAPE, ON REAL ROWS (S7, 2026-12-06).
 *
 * `matrix-best-ball-allowance.test.ts` holds the arithmetic to Appendix C. This
 * holds the readers to it: the Teams screen and the board (`teamsForStage`),
 * the board's net (`teamStandings`), the round's handicap list
 * (`roundHandicapsFor`), and the freeze that writes the figure down.
 *
 * The field is unrated on purpose: with no tees the index IS the course
 * handicap before rounding, so every figure below is checked by hand.
 *
 *            exact    75%             85%              100%
 *     P1     12.4     9.3   -> 9      10.54  -> 11     12
 *     P2     18.7     14.025 -> 14    15.895 -> 16     19
 *     P3      5.2     3.9   -> 4      4.42   -> 4      5
 *     P4     22.0     16.5  -> 17     18.7   -> 19     22
 *
 * NEEDS THE A060 MIGRATION (`RoundHandicap.frozenAllowance`) applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/best-ball-allowance-per-side.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-BESTBALL-SIDE";

let eventId = "";
const stage: Record<string, string> = {};
const side: Record<string, string> = {};
const player: Record<string, string> = {};

const PARS = new Array(18).fill(4);
// Stroke index 1..18 in hole order, so a hole's number is its stroke index.
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const INDEX = [12.4, 18.7, 5.2, 22.0];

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
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  eventId = event.id;

  let seed = 0;
  const people = async (prefix: string, count: number, status = "confirmed") => {
    for (let i = 0; i < count; i += 1) {
      seed += 1;
      const who = `${prefix}${i + 1}`;
      const p = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${who}`,
          email: `${TAG}.${who}@example.invalid`.toLowerCase(),
          seed,
          status: who === "e4" ? "withdrawn" : status,
          handicap: INDEX[i],
        },
      });
      player[who] = p.id;
    }
  };
  // a: a four and b: a three in one round; c: a four in a round frozen before
  // the per-side figure; d: a four under a committee's 85%; e: a four whose
  // fourth has withdrawn.
  await people("a", 4);
  await people("b", 3);
  await people("c", 4);
  await people("d", 4);
  await people("e", 4);

  const round = async (key: string, position: number, countBest: number, handicapAllowance = 0) => {
    const s = await prisma.stage.create({
      data: { eventId, position, type: "Stroke Play Round", format: "Best Ball", scoringBasis: "net", holes: 18, countBest, handicapAllowance },
    });
    stage[key] = s.id;
  };
  await round("mixed", 0, 1);
  await round("before", 1, 3);
  await round("committee", 2, 1, 85);
  await round("withdrawn", 3, 1);

  const draw = async (key: string, stageKey: string, prefix: string, count: number) => {
    const t = await prisma.team.create({ data: { eventId, stageId: stage[stageKey], name: `${TAG} ${key}`, seed: 1 } });
    await prisma.teamMember.createMany({
      data: Array.from({ length: count }, (_, i) => ({ teamId: t.id, playerId: player[`${prefix}${i + 1}`], position: i })),
    });
    side[key] = t.id;
  };
  await draw("A", "mixed", "a", 4);
  await draw("B", "mixed", "b", 3);
  await draw("C", "before", "c", 4);
  await draw("D", "committee", "d", 4);
  await draw("E", "withdrawn", "e", 4);

  // Side A: a five on every hole for all four balls, so the side's best net on
  // a hole is five less the most strokes any of them receives there.
  const fives = JSON.stringify(new Array(18).fill(5));
  await prisma.teamScorecard.createMany({
    data: [1, 2, 3, 4].map((n) => ({ eventId, stageId: stage.mixed, teamId: side.A, playerId: player[`a${n}`], strokes: fives })),
  });

  // Round "before": frozen the way every round was until this change, the
  // course handicap kept and no allowance beside it.
  await prisma.roundHandicap.createMany({
    data: [1, 2, 3, 4].map((n) => ({
      eventId,
      stageId: stage.before,
      playerId: player[`c${n}`],
      frozen: Math.round(INDEX[n - 1]),
      frozenExact: INDEX[n - 1],
      frozenParStrokes: 0,
      frozenAt: new Date(),
    })),
  });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const playing = async (stageKey: string, sideKey: string) => {
  const teams = await teamsForStage(eventId, stage[stageKey], "Best Ball", 0, 18, [], null);
  const own = await prisma.stage.findUnique({ where: { id: stage[stageKey] }, select: { handicapAllowance: true } });
  const priced = own?.handicapAllowance
    ? await teamsForStage(eventId, stage[stageKey], "Best Ball", own.handicapAllowance, 18, [], null)
    : teams;
  return priced.find((t) => t.id === side[sideKey])!.members.map((m) => m.playing);
};

describe("one round, a side of four and a side of three, best 1", () => {
  it("the four plays at 75%: 9, 14, 4, 17", async () => {
    expect(await playing("mixed", "A")).toEqual([9, 14, 4, 17]);
  });

  it("the three keeps 85%, club convention: 11, 16, 4", async () => {
    expect(await playing("mixed", "B")).toEqual([11, 16, 4]);
  });

  it("the board's net is the four's at 75%: 73, where 85% would make it 71", async () => {
    // P4 at 17 has a stroke on holes 1 to 17, so the side is net 4 there and 5
    // on the 18th: 17 x 4 + 5 = 73. At 85% P4 is 19, two on the 1st: 3 + 17 x 4 = 71.
    const rows = await teamStandings(eventId, stage.mixed, "Best Ball", PARS, SI, "net", 0, [], 1);
    expect(rows.find((r) => r.teamId === side.A)!.net).toBe(73);
  });

  it("the round's handicap list says 75 for the four and 85 for the three", async () => {
    const list = await roundHandicapsFor(eventId, stage.mixed);
    const of = (id: string) => list.find((r) => r.playerId === id)!;
    expect([of(player.a1).allowance, of(player.a4).allowance, of(player.a4).playing]).toEqual([75, 75, 17]);
    expect([of(player.b1).allowance, of(player.b1).playing]).toEqual([85, 11]);
  });

  it("the freeze writes each player's side figure, and nothing moves", async () => {
    await freezeRoundHandicaps(eventId, stage.mixed);
    const rows = await prisma.roundHandicap.findMany({ where: { stageId: stage.mixed }, select: { playerId: true, frozenAllowance: true } });
    const of = (id: string) => rows.find((r) => r.playerId === id)?.frozenAllowance;
    expect([of(player.a1), of(player.a4), of(player.b1)]).toEqual([75, 75, 85]);
    expect(await playing("mixed", "A")).toEqual([9, 14, 4, 17]);
    expect(await playing("mixed", "B")).toEqual([11, 16, 4]);
  });
});

describe("a round frozen before the figure was worked per side", () => {
  it("best 3 of 4 keeps 85%: 11, 16, 4, 19, not 100%'s 12, 19, 5, 22", async () => {
    expect(await playing("before", "C")).toEqual([11, 16, 4, 19]);
  });

  it("a player frozen into it later is frozen the old way too, so the round stays one round", async () => {
    await freezeRoundHandicaps(eventId, stage.before);
    const rows = await prisma.roundHandicap.findMany({ where: { stageId: stage.before }, select: { frozenAllowance: true } });
    expect(rows.length).toBeGreaterThan(4);
    expect(rows.every((r) => r.frozenAllowance === null)).toBe(true);
    expect(await playing("before", "C")).toEqual([11, 16, 4, 19]);
  });
});

describe("a committee's figure wins for every side", () => {
  it("85% on a best 1 of 4: 11, 16, 4, 19", async () => {
    expect(await playing("committee", "D")).toEqual([11, 16, 4, 19]);
  });
});

describe("a partner who has withdrawn does not change the side", () => {
  it("drawn as four, the fourth withdrawn, best 1: the three who play stay at 75% (9, 14, 4)", async () => {
    const figures = await playing("withdrawn", "E");
    expect(figures.slice(0, 3)).toEqual([9, 14, 4]);
  });
});

describe("F-1515-1: a side changed after its first card keeps its frozen figure", () => {
  // Runs after "the freeze writes each player's side figure": the mixed round is frozen, A at 75, B at 85.
  it("P4 moved from the four to the three joins at the three's 85 [s3]; the four's others stay at 75", async () => {
    // Side B is out: its own first score is in (N-BBSTART: a side not yet scored would be priced again as a four).
    await scoreForASide({ eventId, stageId: stage.mixed, teamId: side.B, playerId: player.b1 });
    await prisma.teamMember.deleteMany({ where: { teamId: side.A, playerId: player.a4 } });
    await prisma.teamMember.create({ data: { teamId: side.B, playerId: player.a4, position: 3 } });
    await joinerTakesSideFigure(prisma, eventId, side.B, player.a4);
    const row = await prisma.roundHandicap.findUnique({
      where: { stageId_playerId: { stageId: stage.mixed, playerId: player.a4 } },
      select: { frozenAllowance: true },
    });
    expect(row?.frozenAllowance).toBe(85); // [s3]
    expect(await playing("mixed", "A")).toEqual([9, 14, 4]);
    // 85% of 12.4, 18.7, 5.2, 22.0: 11, 16, 4, 19 [s3]. Live, a four would be 75%: 9, 14, 4, 17.
    expect(await playing("mixed", "B")).toEqual([11, 16, 4, 19]);
  });
});
