import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

// The board is `unstable_cache`d in production. Identity here, so each read is the rows as they stand.
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { liveBoard } from "@/lib/services/live-board";
import { loadEventState } from "@/lib/services/tournament";
import { roundOutcomesFor } from "@/lib/services/tournament-result";
import { reportStandings } from "@/lib/services/event-report";

/**
 * THE ROUND'S NAMED WINNER IS THE BOARD'S WINNER (probe FC1, the Golf Product Lead's row 1, 8 Dec 2026).
 *
 * Two readers name who won a stroke round:
 *
 *   the board        `liveBoard` -> `reportStandings(board).rows`: places by the score, then the
 *                    countback (last 9, 6, 3, 1 on the round's basis; a net round by FRACTIONS of the
 *                    playing handicap, Committee Procedures 5A(6)), then shared
 *   the round line   `roundOutcomesFor` (services/tournament-result.ts): the "what happened" sentence
 *                    and the final report's each-round table and best round. It names EVERY complete
 *                    card on the best figure, "Tied: A and B", and asks no countback
 *
 * The round line's own header says it "must name the round winner the board names". On a ONE-round
 * event the round is the event, so where the countback separates two level cards the board prints one
 * winner and the round line prints two. Each cell below asserts two things, separately so that the
 * second can be an `it.fails` without hiding a broken fixture:
 *
 *   1. the board places who the Rules place (worked here on paper, by the route below, not the code's);
 *   2. the names the round line gives as the winner are exactly the players the board places 1st.
 *
 * Where (2) does not hold today it is `it.fails`, with the ruling beside it: that is FC1, REPORTED, not
 * fixed here (`services/tournament-result.ts` is held by draft #1467). When the fix lands those cells
 * go red as "expected to fail" and become plain `it`.
 *
 * THE TIE RULES. The app has ONE rule for a stroke round's places: the countback, and a tie it cannot
 * break is shared (T1, T1). A play-off exists only for the LAST PLACE AT A CUT (`Stage.cutTies`) and as
 * the committee's champion on the honours board (`HonoursEntry`), neither of which places a round, so
 * there is no "play-off" cell: there is no play-off setting for the board to follow.
 *
 * A ROUND INSIDE A 36-HOLE MEDAL (cell (e)): the product position, pending the Golf Pro's ruling, is that
 * a round with no prize of its own SHARES ("Tied"), and only a one-round event follows the board. That is
 * what the round line does today; asserted so a change to it is a decision, not an accident.
 *
 * The working, every cell: a card of eighteen 4s (par 72), stroke index 1..18 in hole order, no rating
 * (a Course Handicap IS the index), allowance 100%. A nine is the front nine, its index halved.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/round-winner-is-the-boards.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-fc1-round-winner";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

/** Fours on every hole of the round, with the holes named (1-based) changed. */
const card = (holes: 9 | 18, changed: Record<number, number> = {}) =>
  Array.from({ length: holes }, (_, i) => changed[i + 1] ?? 4);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const last = (xs: number[], n: number) => sum(xs.slice(xs.length - n));

type Player = { who: string; index: number; cards: number[][]; tee?: "white" | "gold" };
type Cell = {
  key: string;
  holes: 9 | 18;
  format: "Stroke Play" | "Stableford";
  basis: "gross" | "net";
  field: Player[];
  /** On a course with rated tees (the par-strokes cell) rather than the event's own card. */
  rated?: boolean;
};

const built = new Map<string, { eventId: string; stageIds: string[]; idOf: Record<string, string> }>();
let orgId = "";
let courseId = "";
const tee = { white: "", gold: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function build(cell: Cell) {
  const rounds = cell.field[0].cards.length;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${cell.key}`,
      status: "completed",
      shape: "single",
      format: "stroke",
      dates: "",
      course: cell.rated ? `${TAG} links` : "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${cell.key}-${process.pid}-${Date.now()}`,
      leaderboardVisibility: "public",
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
      ...(cell.rated ? { courseId, defaultTeeId: tee.white, teePolicy: "own" } : {}),
    },
  });
  if (cell.rated) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const stageIds: string[] = [];
  for (let r = 0; r < rounds; r += 1) {
    stageIds.push(
      (
        await prisma.stage.create({
          data: {
            eventId: event.id,
            position: r,
            description: `Round ${r + 1}`,
            type: "Stroke Play Round",
            format: cell.format,
            scoringBasis: cell.basis,
            handicapAllowance: 100,
            holes: cell.holes,
            ...(cell.holes === 9 ? { nine: "front" } : {}),
          },
        })
      ).id,
    );
  }
  const idOf: Record<string, string> = {};
  for (const [i, p] of cell.field.entries()) {
    idOf[p.who] = (
      await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${p.who}`,
          email: `${TAG}.${cell.key}.${p.who}@example.invalid`.toLowerCase(),
          seed: i + 1,
          status: "confirmed",
          handicap: p.index,
          ...(p.tee ? { teeId: tee[p.tee] } : {}),
        },
      })
    ).id;
    for (const [r, strokes] of p.cards.entries()) {
      await prisma.scorecard.create({
        data: { eventId: event.id, stageId: stageIds[r], playerId: idOf[p.who], strokes: JSON.stringify(strokes), status: "approved" },
      });
    }
  }
  built.set(cell.key, { eventId: event.id, stageIds, idOf });
}

/** The players the board places 1st, by name: `reportStandings` over the public board. */
async function boardFirst(key: string): Promise<string[]> {
  const board = await liveBoard(built.get(key)!.eventId);
  if (!board) throw new Error(`${key}: the board did not load`);
  return reportStandings(board).rows.filter((r) => r.ranked && r.rank === 1).map((r) => r.name).sort();
}

/** The names the round line gives as that round's winner. */
async function roundWinners(key: string, round = 0): Promise<string[]> {
  const state = await loadEventState(built.get(key)!.eventId);
  if (!state) throw new Error(`${key}: the event did not load`);
  const outcome = (await roundOutcomesFor(state))[round]?.outcome;
  if (!outcome || (outcome.kind !== "stroke" && outcome.kind !== "team")) {
    throw new Error(`${key}: round ${round + 1} has no winner line (${outcome?.kind})`);
  }
  return outcome.winners.map((w) => w.name).sort();
}

const named = (...who: string[]) => who.map((w) => `${TAG} ${w}`).sort();

/* ------------------------------------------------------------------ the cells, worked on paper */

/** (g) CONTROL: a clear winner by two strokes. Ann 70 (birdies at 1 and 2), Bea 72, Cal 74. */
const CONTROL: Cell = {
  key: "control",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Ann", index: 0, cards: [card(18, { 1: 3, 2: 3 })] },
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Cal", index: 0, cards: [card(18, { 1: 5, 2: 5 })] },
  ],
};

/**
 * GROSS, 18, LEVEL ON 72 AND SPLIT ON THE LAST NINE. Ann: a 5 at the 1st, a 3 at the 10th (37 + 35);
 * Bea: all fours (36 + 36). Last nine 35 against 36: Ann. Cal 75 behind them.
 */
const GROSS_LAST9: Cell = {
  key: "gross-18-last9",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] },
    { who: "Cal", index: 0, cards: [card(18, { 1: 5, 2: 5, 3: 5 })] },
  ],
};

/**
 * GROSS, 18, LEVEL THROUGH THE LAST NINE AND SPLIT ON THE LAST SIX. Ann: a 5 at the 10th, a 3 at the
 * 18th: 72, last nine 36, last six 23. Bea all fours: 72, 36, 24. Ann on the last six.
 */
const GROSS_LAST6: Cell = {
  key: "gross-18-last6",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 10: 5, 18: 3 })] },
  ],
};

/**
 * NET, 18, LEVEL ON 71 NET, SPLIT ON THE LAST NINE BY FRACTIONS. Ann 11.4 plays off 11, Bea 12.6 off 13.
 * Ann 82 (fives at 1-5 and 10-14: 41 + 41), net 71; Bea 84 (fives at 1-5 and 10-16: 41 + 43), net 71.
 * Last nine less half the playing handicap: Ann 41 - 5.5 = 35.5, Bea 43 - 6.5 = 36.5. Ann.
 * (Hole by hole the two are level on the last nine, 39 and 39: the method is the one that decides.)
 */
const fives = (holes: number[]) => Object.fromEntries(holes.map((h) => [h, 5]));
const NET_LAST9: Cell = {
  key: "net-18-last9",
  holes: 18,
  format: "Stroke Play",
  basis: "net",
  field: [
    { who: "Bea", index: 12.6, cards: [card(18, fives([1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15, 16]))] },
    { who: "Ann", index: 11.4, cards: [card(18, fives([1, 2, 3, 4, 5, 10, 11, 12, 13, 14]))] },
  ],
};

/**
 * STABLEFORD, 18, LEVEL ON 36 POINTS AND SPLIT ON THE LAST NINE. Both off scratch. Ann: a bogey at the
 * 1st (1 point), a birdie at the 10th (3): 17 + 19 = 36. Bea all pars: 18 + 18. Ann 19 to 18 on the
 * last nine, most points ahead.
 */
const STABLEFORD_LAST9: Cell = {
  key: "stableford-18-last9",
  holes: 18,
  format: "Stableford",
  basis: "net",
  field: [
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 })] },
  ],
};

/**
 * GROSS, NINE HOLES, LEVEL ON 36 AND SPLIT ON THE LAST SIX (a nine's ladder starts there). Ann: a 5 at
 * the 1st, a 3 at the 4th: 36, last six 23. Bea all fours: 36, 24. Ann.
 */
const GROSS_NINE: Cell = {
  key: "gross-9-last6",
  holes: 9,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(9)] },
    { who: "Ann", index: 0, cards: [card(9, { 1: 5, 4: 3 })] },
  ],
};

/**
 * NET, NINE HOLES. A nine's index is half the eighteen's: Ann 11.4 -> 5.7, plays off 6; Bea 15.6 -> 7.8,
 * off 8. Ann 42 (fives at 1-6), net 36; Bea 44 (fives at 1-8), net 36. The last six less two-thirds of the
 * playing handicap: Ann 27 - 4 = 23, Bea 29 - 5.33 = 23.67. Ann.
 */
const NET_NINE: Cell = {
  key: "net-9-last6",
  holes: 9,
  format: "Stroke Play",
  basis: "net",
  field: [
    { who: "Bea", index: 15.6, cards: [card(9, fives([1, 2, 3, 4, 5, 6, 7, 8]))] },
    { who: "Ann", index: 11.4, cards: [card(9, fives([1, 2, 3, 4, 5, 6]))] },
  ],
};

/** SHARED: identical cards of 72. No countback can split them: T1, T1, and both are the winner. */
const SHARED: Cell = {
  key: "gross-18-shared",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Ann", index: 0, cards: [card(18)] },
    { who: "Bea", index: 0, cards: [card(18)] },
    { who: "Cal", index: 0, cards: [card(18, { 1: 5, 2: 5 })] },
  ],
};

/**
 * (d) NET WITH STROKES FOR THE PARS. The course card is eighteen 4s (72). The whites play it: CR 72.0,
 * Slope 113. The golds have a card of their own, the 18th a par 5 (73): CR 73.0, Slope 113. Ann, 11.4 off
 * the whites: 11.4 x 113/113 + (72.0 - 72) = 11.4, plays off 11. Bea, 12.6 off the golds: 12.6 + (73.0 -
 * 73) = 12.6 -> 13, and one more for tees of a par one higher than the field's lowest (Rule 6.2b): 14.
 * Both scored on the round's card. Ann 82 (fives at 1-10), net 71; Bea 84 (fives at 1-12), net 70.
 */
const PAR_STROKES: Cell = {
  key: "net-18-par-strokes",
  holes: 18,
  format: "Stroke Play",
  basis: "net",
  rated: true,
  field: [
    { who: "Ann", index: 11.4, tee: "white", cards: [card(18, fives([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))] },
    { who: "Bea", index: 12.6, tee: "gold", cards: [card(18, fives([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))] },
  ],
};

/**
 * (e) A 36-HOLE MEDAL. Round 1: GROSS_LAST9's cards (Ann and Bea level on 72, Ann on the last nine).
 * Round 2: Ann 72, Bea 70. Bea wins the event on 142 to 144.
 */
const TWO_ROUNDS: Cell = {
  key: "gross-36",
  holes: 18,
  format: "Stroke Play",
  basis: "gross",
  field: [
    { who: "Bea", index: 0, cards: [card(18), card(18, { 1: 3, 2: 3 })] },
    { who: "Ann", index: 0, cards: [card(18, { 1: 5, 10: 3 }), card(18)] },
  ],
};

const CELLS = [CONTROL, GROSS_LAST9, GROSS_LAST6, NET_LAST9, STABLEFORD_LAST9, GROSS_NINE, NET_NINE, SHARED, PAR_STROKES, TWO_ROUNDS];

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG} links`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  courseId = course.id;
  tee.white = (
    await prisma.tee.create({ data: { courseId, name: `${TAG} white`, courseRating: 72.0, slopeRating: 113, par: 72, position: 0 } })
  ).id;
  tee.gold = (
    await prisma.tee.create({
      data: {
        courseId,
        name: `${TAG} gold`,
        courseRating: 73.0,
        slopeRating: 113,
        par: 73,
        pars: JSON.stringify([...new Array(17).fill(4), 5]),
        position: 1,
      },
    })
  ).id;
  for (const cell of CELLS) await build(cell);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the fixture's own facts, worked on paper", () => {
  it("the paper totals: level where a cell says level", () => {
    const totals = (c: Cell, r = 0) => c.field.map((p) => sum(p.cards[r]));
    expect(totals(GROSS_LAST9).slice(0, 2)).toEqual([72, 72]);
    expect(GROSS_LAST9.field.slice(0, 2).map((p) => last(p.cards[0], 9))).toEqual([36, 35]);
    expect(totals(GROSS_LAST6)).toEqual([72, 72]);
    expect(GROSS_LAST6.field.map((p) => [last(p.cards[0], 9), last(p.cards[0], 6)])).toEqual([[36, 24], [36, 23]]);
    expect(totals(NET_LAST9)).toEqual([84, 82]);
    expect(totals(GROSS_NINE)).toEqual([36, 36]);
    expect(totals(NET_NINE)).toEqual([44, 42]);
    expect(totals(PAR_STROKES)).toEqual([82, 84]);
  });

  it("each player plays off the handicap worked by hand (index halved for a nine; +1 for the par-73 golds)", async () => {
    const hcp = async (key: string, who: string) => {
      const b = built.get(key)!;
      return (await loadEventState(b.eventId))!.strokeHandicapFor(b.idOf[who], b.stageIds[0]);
    };
    expect([await hcp(NET_LAST9.key, "Ann"), await hcp(NET_LAST9.key, "Bea")]).toEqual([11, 13]);
    expect([await hcp(NET_NINE.key, "Ann"), await hcp(NET_NINE.key, "Bea")]).toEqual([6, 8]);
    expect([await hcp(PAR_STROKES.key, "Ann"), await hcp(PAR_STROKES.key, "Bea")]).toEqual([11, 14]);
  });
});

describe("(g) CONTROL: a clear winner by two strokes", () => {
  it("the board and the round line both name Ann alone", async () => {
    expect(await boardFirst(CONTROL.key)).toEqual(named("Ann"));
    expect(await roundWinners(CONTROL.key)).toEqual(named("Ann"));
  });
});

describe("a tie the countback cannot break is shared, by both readers", () => {
  it("identical 72s: the board places both 1st", async () => {
    expect(await boardFirst(SHARED.key)).toEqual(named("Ann", "Bea"));
  });
  it("and the round line names both", async () => {
    expect(await roundWinners(SHARED.key)).toEqual(await boardFirst(SHARED.key));
  });
});

/**
 * A ONE-ROUND EVENT, LEVEL ON THE SCORE, SEPARATED BY THE COUNTBACK. The board places Ann 1st alone;
 * the round line must name Ann alone (ruling: a one-round event's round winner IS the event's winner,
 * and an event names one winner where its own tie rule separated them).
 */
const SEPARATED: Array<{ cell: Cell; how: string }> = [
  { cell: GROSS_LAST9, how: "gross 18, last nine 35 to 36" },
  { cell: GROSS_LAST6, how: "gross 18, level through nine, last six 23 to 24" },
  { cell: NET_LAST9, how: "net 18 by fractions, last nine 35.5 to 36.5" },
  { cell: STABLEFORD_LAST9, how: "Stableford 18, last nine 19 points to 18" },
  { cell: GROSS_NINE, how: "gross 9, last six 23 to 24" },
  { cell: NET_NINE, how: "net 9 by fractions, last six 23 to 23.67" },
];

describe("a one-round event separated by countback: the board's winner", () => {
  for (const { cell, how } of SEPARATED) {
    it(`${how}: the board places Ann 1st alone`, async () => {
      expect(await boardFirst(cell.key)).toEqual(named("Ann"));
    });
  }
});

/**
 * FC1, FOUND 8 DEC 2026: all six disagree. The board places Ann 1st alone; `roundOutcomesFor` names
 * "Tied: Ann and Bea", so a one-round event's report and "what happened" line print two winners under a
 * board that prints one. RULING (the GPL's product position, for the Golf Pro): a one-round event's
 * round winner follows the board. `it.fails` until `services/tournament-result.ts` (held by #1467)
 * reads the board's rank; the fix turns these red, and they become plain `it`.
 */
describe("FC1: the round line names the board's winner", () => {
  for (const { cell, how } of SEPARATED) {
    it.fails(`${how}: the round line names Ann alone, as the board does`, async () => {
      expect(await roundWinners(cell.key)).toEqual(await boardFirst(cell.key));
    });
  }
});

/**
 * FC1 AS IT STANDS, pinned so the `it.fails` above cannot pass for another reason (a reader throwing,
 * a fixture gone): today the round line names BOTH level cards, the countback unasked.
 */
describe("FC1 as it stands: the round line names every level card", () => {
  for (const { cell, how } of SEPARATED) {
    it(`${how}: the round line reads Ann and Bea`, async () => {
      expect(await roundWinners(cell.key)).toEqual(named("Ann", "Bea"));
    });
  }
});

describe("(d) net with strokes for the pars: one figure in every reader", () => {
  it("the board's net is 71 for Ann and 70 for Bea, and Bea is 1st", async () => {
    const board = (await liveBoard(built.get(PAR_STROKES.key)!.eventId))!;
    const rows = reportStandings(board).rows;
    const net = (who: string) => rows.find((r) => r.name === `${TAG} ${who}`)?.net;
    expect([net("Ann"), net("Bea")]).toEqual([71, 70]);
    expect(await boardFirst(PAR_STROKES.key)).toEqual(named("Bea"));
  });

  it("the round line names Bea on the board's figure, 70 net", async () => {
    const state = (await loadEventState(built.get(PAR_STROKES.key)!.eventId))!;
    const outcome = (await roundOutcomesFor(state))[0].outcome;
    expect(outcome.kind).toBe("stroke");
    if (outcome.kind !== "stroke") return;
    expect(outcome.winners).toEqual([{ name: `${TAG} Bea`, score: "70" }]);
    expect(outcome.unit).toBe("net");
  });
});

describe("(e) a round inside a 36-hole medal, which has no prize of its own", () => {
  it("the board places Bea 1st on the 36 holes (142 to 144)", async () => {
    expect(await boardFirst(TWO_ROUNDS.key)).toEqual(named("Bea"));
  });

  it("round 1 (level on 72, Ann ahead on the last nine) reads as shared: both named", async () => {
    // The product position pending the Golf Pro's ruling: a round with no prize of its own shares.
    expect(await roundWinners(TWO_ROUNDS.key, 0)).toEqual(named("Ann", "Bea"));
  });

  it("round 2 names Bea alone, 70", async () => {
    expect(await roundWinners(TWO_ROUNDS.key, 1)).toEqual(named("Bea"));
  });
});
