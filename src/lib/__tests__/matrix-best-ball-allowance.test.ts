import { describe, it, expect } from "vitest";
import { courseHandicapExact } from "@/lib/domain/handicap";
import { roundFrozenBeforeSideAllowance } from "@/lib/domain/round-handicap";
import {
  BEST_BALL_BEFORE_PER_SIDE,
  BEST_BALL_MATCH_CONVENTION,
  BEST_BALL_EVERY_BALL_CONVENTION,
  BEST_BALL_SIDE_OF_THREE_CONVENTION,
  bestBallAllowance,
  bestBallAllowanceSaid,
  bestBallSideAllowances,
  bestBallSideHasBegun,
  figureAfterSideChange,
  joinerFrozenAllowance,
  keptFigureLine,
  playingHandicapInRound,
  shapeFigureWhereKept,
  sideAllowancesFor,
  teamAllowanceShort,
  teamAllowanceWords,
} from "@/lib/round-allowance";

/**
 * A CELL OF THE COMBINATION SWEEP: WHAT A BEST BALL SIDE PLAYS AT (S7, 2026-12-06).
 *
 * Rules of Handicapping (2024), Appendix C, the recommended allowances for the
 * formats where every player plays their own ball and some of the side's
 * scores count on each hole:
 *
 *     Four-ball (best 1 of 2)   stroke play 85%   match play 90%
 *     Best 1 ball of 4          stroke play 75%
 *     Best 2 balls of 4         stroke play 85%
 *     Best 3 balls of 4         stroke play 100%
 *     All 4 balls of 4          stroke play 100%
 *
 * And NO row for a pair counting both balls, or for any side of three (J20,
 * checked against the R&A's current table and the 2020 text, 8 Dec 2026). The
 * 2020 text's "Total score of 2, match play, 100%" is not in the R&A's current
 * table and the 2024 text is unread, so it is not CITED: open in the register.
 * Where every ball of such a side counts it plays 100 as a club convention
 * (Golf Product Lead, 9 Dec 2026), never as "the Rules' figure".
 *
 * Stableford takes the stroke-play figures (Appendix C gives the two the same
 * figure wherever it lists both). The app played Best Ball at 85% at stroke
 * play and 90% in a match whatever the side and whatever counted: best 1 of 4
 * ten points generous, best 3 of 4 fifteen short. The Golf Pro's ruling
 * (golfpro-s7-f1504g1, 6 Dec 2026): work the figure PER SIDE, from the side's
 * size AS DRAWN and the round's count. A side of three, a pair counting both
 * balls, and every side but a better-ball pair in a match have no row in the
 * table: a club convention. Golf Product Lead, 9 Dec 2026: every ball counting
 * is 100 (nothing is picked, so nothing is cut); a three counting one or two
 * 85; any other side in a match 90.
 *
 * The expectations are worked BY HAND, by another route than the code's: the
 * Course Handicap from 6.1 and the allowance from 6.2a, written out below with
 * every decimal, and only then compared with what the app gives.
 *
 * Tee: Course Rating 71.3, Slope 128, par 72. Exact CH = Index x 128/113 + (71.3 - 72).
 *
 *     P1  12.4   1587.2/113 = 14.046018 - 0.7 = 13.346018
 *     P2  18.7   2393.6/113 = 21.182301 - 0.7 = 20.482301
 *     P3   5.2    665.6/113 =  5.890265 - 0.7 =  5.190265
 *     P4  22.0   2816.0/113 = 24.920354 - 0.7 = 24.220354
 *
 * The allowance of the EXACT figure, rounded once (.5 up):
 *
 *      75%   10.009513 -> 10   15.361726 -> 15   3.892699 -> 4   18.165265 -> 18
 *      85%   11.344115 -> 11   17.409956 -> 17   4.411726 -> 4   20.587301 -> 21
 *      90%   12.011416 -> 12   18.434071 -> 18   4.671239 -> 5   21.798319 -> 22
 *     100%   13.346018 -> 13   20.482301 -> 20   5.190265 -> 5   24.220354 -> 24
 *
 * A second route for two of them, the allowance folded into the slope:
 *   P4 at 75%: 22 x 96/113 - 0.525 = 18.690265 - 0.525 = 18.165265 -> 18. Agrees.
 *   P1 at 85%: 12.4 x 108.8/113 - 0.595 = 11.939115 - 0.595 = 11.344115 -> 11. Agrees.
 */

const TEE = { courseRating: 71.3, slopeRating: 128, par: 72 };
const INDEX: Record<string, number> = { p1: 12.4, p2: 18.7, p3: 5.2, p4: 22.0 };
const EXACT: Record<string, number> = Object.fromEntries(
  Object.entries(INDEX).map(([who, index]) => [who, courseHandicapExact(index, TEE)]),
);

const STROKE = "Stroke Play Round";
const MATCH = "Round Robin";

/** Each player's own ball, priced the way every reader prices it. */
function playsOff(
  who: string,
  round: { type: string; scoringBasis?: string; handicapAllowance?: number },
  sideAllowance: number | undefined,
): number {
  // a1, b3, c2 ... are copies of P1, P3, P2 on other sides.
  const exact = EXACT[`p${who.replace(/\D/g, "")}`];
  return playingHandicapInRound(
    { format: "Best Ball", type: round.type, scoringBasis: round.scoringBasis ?? "net", handicapAllowance: round.handicapAllowance ?? 0 },
    { sideAllowance: sideAllowance ?? null },
    { whole: Math.round(exact), exact, parStrokes: 0 },
  );
}

/** The sides as drawn: ids, and who has left the field. */
const side = (ids: string[], withdrawn: string[] = []) => ids.map((playerId) => ({ playerId, withdrawn: withdrawn.includes(playerId) }));
const FOUR = ["p1", "p2", "p3", "p4"];

function strokesFor(
  sides: { playerId: string; withdrawn: boolean }[][],
  round: { type: string; countBest: number; scoringBasis?: string; handicapAllowance?: number },
  pinned = false,
): Record<string, number> {
  const figures = bestBallSideAllowances({ format: "Best Ball", type: round.type, countBest: round.countBest }, sides, pinned);
  const out: Record<string, number> = {};
  for (const s of sides) for (const m of s) out[m.playerId] = playsOff(m.playerId, round, figures.get(m.playerId));
  return out;
}

describe("the tee and the four players are as worked by hand", () => {
  it("CONTROL: the exact Course Handicaps", () => {
    expect(EXACT.p1).toBeCloseTo(13.346018, 5);
    expect(EXACT.p2).toBeCloseTo(20.482301, 5);
    expect(EXACT.p3).toBeCloseTo(5.190265, 5);
    expect(EXACT.p4).toBeCloseTo(24.220354, 5);
  });
});

describe("Appendix C, row by row", () => {
  it("sides of four at stroke play: best 1 is 75, best 2 is 85, best 3 and all four are 100", () => {
    expect(bestBallAllowance(4, 1, false)).toEqual({ pct: 75, rules: true });
    expect(bestBallAllowance(4, 2, false)).toEqual({ pct: 85, rules: true });
    expect(bestBallAllowance(4, 3, false)).toEqual({ pct: 100, rules: true });
    expect(bestBallAllowance(4, 4, false)).toEqual({ pct: 100, rules: true });
  });

  it("a pair: the better ball is a four-ball, 85 at stroke play and 90 in a match", () => {
    expect(bestBallAllowance(2, 1, false)).toEqual({ pct: 85, rules: true });
    expect(bestBallAllowance(2, 1, true)).toEqual({ pct: 90, rules: true });
  });

  it("9 Dec ruling, no row in the table: a pair counting both plays 100, at stroke play and in a match, said as convention", () => {
    expect(BEST_BALL_EVERY_BALL_CONVENTION).toBe(100);
    expect(bestBallAllowance(2, 2, false)).toEqual({ pct: 100, rules: false });
    // The 2020 "total of 2" (100) is unchecked against the 2024 text: the figure, never the Rules' label.
    expect(bestBallAllowance(2, 2, true)).toEqual({ pct: 100, rules: false });
  });

  it("9 Dec ruling, no row in the table: a side of three counting all three plays 100, said as convention", () => {
    expect(bestBallAllowance(3, 3, false)).toEqual({ pct: 100, rules: false });
    expect(bestBallAllowance(3, 3, true)).toEqual({ pct: 100, rules: false });
  });

  it("9 Dec ruling: a side of four counting all four in a match plays 100, convention (stroke play's is the Rules' row)", () => {
    expect(bestBallAllowance(4, 4, true)).toEqual({ pct: 100, rules: false });
    expect(bestBallAllowance(4, 4, false)).toEqual({ pct: 100, rules: true });
  });

  it("a count above the side's size counts the whole side: a pair asked for 3 is a pair counting both", () => {
    expect(bestBallAllowance(2, 3, false)).toEqual(bestBallAllowance(2, 2, false));
    expect(bestBallAllowance(4, 6, false)).toEqual({ pct: 100, rules: true });
  });

  it("no row in the table: a side of three counting one or two keeps today's 85, said as convention", () => {
    expect(BEST_BALL_SIDE_OF_THREE_CONVENTION).toBe(85);
    expect(bestBallAllowance(3, 1, false)).toEqual({ pct: 85, rules: false });
    expect(bestBallAllowance(3, 2, false)).toEqual({ pct: 85, rules: false });
  });

  it("no row in the table: a side bigger than a pair in a match, not every ball counting, keeps 90, said as convention", () => {
    expect(BEST_BALL_MATCH_CONVENTION).toBe(90);
    for (const count of [1, 2, 3]) expect(bestBallAllowance(4, count, true)).toEqual({ pct: 90, rules: false });
    for (const count of [1, 2]) expect(bestBallAllowance(3, count, true)).toEqual({ pct: 90, rules: false });
  });

  it("INVARIANT: at stroke play, a side of four never plays at less as more of its balls count", () => {
    const figures = [1, 2, 3, 4].map((n) => bestBallAllowance(4, n, false).pct);
    for (let i = 1; i < figures.length; i += 1) expect(figures[i]).toBeGreaterThanOrEqual(figures[i - 1]);
    expect(figures[0]).toBeLessThan(figures[3]);
  });
});

describe("the strokes each player receives, a side of four at stroke play", () => {
  const four = [side(FOUR)];
  it("best 1 of 4, 75%: 10, 15, 4, 18", () => {
    expect(strokesFor(four, { type: STROKE, countBest: 1 })).toEqual({ p1: 10, p2: 15, p3: 4, p4: 18 });
  });
  it("best 2 of 4, 85%: 11, 17, 4, 21", () => {
    expect(strokesFor(four, { type: STROKE, countBest: 2 })).toEqual({ p1: 11, p2: 17, p3: 4, p4: 21 });
  });
  it("best 3 of 4, 100%: 13, 20, 5, 24", () => {
    expect(strokesFor(four, { type: STROKE, countBest: 3 })).toEqual({ p1: 13, p2: 20, p3: 5, p4: 24 });
  });
  it("all 4 of 4, 100%: 13, 20, 5, 24", () => {
    expect(strokesFor(four, { type: STROKE, countBest: 4 })).toEqual({ p1: 13, p2: 20, p3: 5, p4: 24 });
  });
  it("a Stableford round takes the same figures", () => {
    expect(strokesFor(four, { type: STROKE, countBest: 1, scoringBasis: "stableford" })).toEqual({ p1: 10, p2: 15, p3: 4, p4: 18 });
    expect(strokesFor(four, { type: STROKE, countBest: 3, scoringBasis: "stableford" })).toEqual({ p1: 13, p2: 20, p3: 5, p4: 24 });
  });
});

describe("a pair", () => {
  const pair = [side(["p1", "p2"])];
  it("the better ball at stroke play, 85%: 11, 17", () => {
    expect(strokesFor(pair, { type: STROKE, countBest: 1 })).toEqual({ p1: 11, p2: 17 });
  });
  it("the better ball in a match, 90%: 12, 18", () => {
    expect(strokesFor(pair, { type: MATCH, countBest: 1 })).toEqual({ p1: 12, p2: 18 });
  });
  it("both balls count, no row, 100% by convention, at stroke play and in a match: 13, 20 (not J20's 11, 17 or 12, 18)", () => {
    expect(strokesFor(pair, { type: STROKE, countBest: 2 })).toEqual({ p1: 13, p2: 20 });
    expect(strokesFor(pair, { type: MATCH, countBest: 2 })).toEqual({ p1: 13, p2: 20 });
  });
});

describe("one round, sides of four, four and three", () => {
  // Sides B and C copy P1-P4 and P1-P3 with ids of their own.
  const sides = [side(["a1", "a2", "a3", "a4"]), side(["b1", "b2", "b3", "b4"]), side(["c1", "c2", "c3"])];
  const named = (r: Record<string, number>, ids: string[]) => ids.map((id) => r[id]);

  it("best 1: the fours at 75% (10, 15, 4, 18), the three at 85%, convention (11, 17, 4)", () => {
    const r = strokesFor(sides, { type: STROKE, countBest: 1 });
    expect(named(r, ["a1", "a2", "a3", "a4"])).toEqual([10, 15, 4, 18]);
    expect(named(r, ["b1", "b2", "b3", "b4"])).toEqual([10, 15, 4, 18]);
    expect(named(r, ["c1", "c2", "c3"])).toEqual([11, 17, 4]);
  });
  it("best 2: the fours at 85% (11, 17, 4, 21), the three at 85%, convention (11, 17, 4)", () => {
    const r = strokesFor(sides, { type: STROKE, countBest: 2 });
    expect(named(r, ["a1", "a2", "a3", "a4"])).toEqual([11, 17, 4, 21]);
    expect(named(r, ["c1", "c2", "c3"])).toEqual([11, 17, 4]);
  });
  it("best 3: the fours at 100% (13, 20, 5, 24), the three, every ball counting, at 100%, convention (13, 20, 5)", () => {
    // The ruling's reason 2: at 85 the three, who must count every ball, would play 11, 17, 4 — fewer
    // balls AND fewer strokes than the same players on a four.
    const r = strokesFor(sides, { type: STROKE, countBest: 3 });
    expect(named(r, ["a1", "a2", "a3", "a4"])).toEqual([13, 20, 5, 24]);
    expect(named(r, ["c1", "c2", "c3"])).toEqual([13, 20, 5]);
  });

  it("a committee's 85% wins, flat, for every side", () => {
    const r = strokesFor(sides, { type: STROKE, countBest: 1, handicapAllowance: 85 });
    expect(named(r, ["a1", "a2", "a3", "a4"])).toEqual([11, 17, 4, 21]);
    expect(named(r, ["c1", "c2", "c3"])).toEqual([11, 17, 4]);
  });
});

describe("a partner who makes no return does not change the side", () => {
  it("drawn as four, P4 withdrawn, best 1: P1 to P3 stay at 75% (10, 15, 4), not a three's 85% (11, 17, 4)", () => {
    const r = strokesFor([side(FOUR, ["p4"])], { type: STROKE, countBest: 1 });
    expect([r.p1, r.p2, r.p3]).toEqual([10, 15, 4]);
  });
});

describe("a round frozen before the figure was worked per side keeps the old one", () => {
  it("the marker: a frozen row with no frozen allowance", () => {
    expect(roundFrozenBeforeSideAllowance([{ frozen: 13, frozenAllowance: null }, { frozen: 20, frozenAllowance: null }])).toBe(true);
    expect(roundFrozenBeforeSideAllowance([{ frozen: 13, frozenAllowance: 100 }])).toBe(false);
    // Nothing frozen: the round has not started, and takes the new figures.
    expect(roundFrozenBeforeSideAllowance([{ frozen: null, frozenAllowance: null }])).toBe(false);
    expect(roundFrozenBeforeSideAllowance([])).toBe(false);
  });

  it("best 3 of 4 frozen before: still 85% (11, 17, 4, 21); the same round unfrozen is 100% (13, 20, 5, 24)", () => {
    expect(BEST_BALL_BEFORE_PER_SIDE).toEqual({ stroke: 85, match: 90 });
    expect(strokesFor([side(FOUR)], { type: STROKE, countBest: 3 }, true)).toEqual({ p1: 11, p2: 17, p3: 4, p4: 21 });
    expect(strokesFor([side(FOUR)], { type: STROKE, countBest: 3 }, false)).toEqual({ p1: 13, p2: 20, p3: 5, p4: 24 });
  });

  it("in a match, 90%: a pair counting both balls frozen before plays 12, 18, not 13, 20", () => {
    expect(strokesFor([side(["p1", "p2"])], { type: MATCH, countBest: 2 }, true)).toEqual({ p1: 12, p2: 18 });
  });
});

describe("only Best Ball is worked per side", () => {
  it("another format gets no per-side figure", () => {
    const figures = bestBallSideAllowances({ format: "Four-Ball", type: STROKE, countBest: 1 }, [side(["p1", "p2"])], false);
    expect(figures.size).toBe(0);
  });
});

describe("the rules sheet names the figure for each size of side", () => {
  const round = { format: "Best Ball", type: STROKE, handicapAllowance: 0, allowanceWeights: [] };
  it("sides of four and three, best 1: 75%, the Rules', and 85%, club convention", () => {
    const words = teamAllowanceWords(round, { sizes: [4, 3, 4], countBest: 1, pinned: false })!;
    expect(words).toContain("Sides of 3: 85%, club convention");
    expect(words).toContain("Sides of 4: 75%, the Rules'");
    expect(words.indexOf("Sides of 3")).toBeLessThan(words.indexOf("Sides of 4"));
  });
  it("pairs counting both balls are said at 100%, club convention, never the Rules' (J20 label, 9 Dec figure)", () => {
    const words = teamAllowanceWords(round, { sizes: [2, 2], countBest: 2, pinned: false })!;
    expect(words).toBe("Of each player's handicap. Sides of 2: 100%, club convention.");
  });
  it("a round frozen before says the figure it plays at", () => {
    const words = teamAllowanceWords(round, { sizes: [4], countBest: 3, pinned: true })!;
    expect(words).toContain("85%");
    expect(words).not.toContain("100%");
  });
  it("a committee's figure is said as the committee's, whatever the sides", () => {
    expect(teamAllowanceWords({ ...round, handicapAllowance: 85 }, { sizes: [4, 3], countBest: 1, pinned: false })).toBe(
      "85% of each player's handicap, set by the committee",
    );
  });
});

/**
 * F-1515-1: A SIDE'S MEMBERSHIP CHANGED AFTER ITS FIRST CARD (Golf Pro ruling golfpro-f1515-1, 6 Dec 2026).
 *
 * The allowance is a term of the competition, fixed by the shape the side STARTED in and frozen at
 * the round's first card. So on a frozen row the stored `frozenAllowance` is what the ball plays at
 * (after a committee's flat figure, which wins), then the old 85/90 pin for a round frozen without
 * one, and only a round with no card works the figure from the live shape. A move or a substitute
 * joins at the RECEIVING side's frozen figure; a withdrawal changes nobody's.
 *
 * Fixture: stroke play, best 1. Side A is P1-P4 (a1-a4); side B is Q1-Q3 (q1-q3, indexes 12.4, 18.7,
 * 5.2). A card is in, so every row is frozen: A at 75 (10, 15, 4, 18), B at 85 (11, 17, 4).
 *
 * [s3] marks a cell on the side-of-three club convention, 85 (closed by the 9 Dec 2026 ruling).
 */
describe("F-1515-1: a side changed after its first card keeps its frozen figure", () => {
  const ROUND = { format: "Best Ball", type: STROKE, countBest: 1 };
  type Row = { frozen: number | null; frozenAllowance: number | null };
  /** Every player frozen at their side's figure when the first card came in. */
  const frozenAt = (ids: string[], pct: number | null): [string, Row][] => ids.map((id) => [id, { frozen: 1, frozenAllowance: pct }]);
  const A = ["a1", "a2", "a3", "a4"];
  const B = ["q1", "q2", "q3"];
  const priced = (sides: string[][], rows: Map<string, Row>, handicapAllowance = 0, withdrawn: string[] = [], atChange = "") => {
    const figures = sideAllowancesFor(ROUND, sides.map((s) => side(s, withdrawn)), rows, atChange);
    const out: Record<string, number> = {};
    for (const s of sides) for (const id of s) out[id] = playsOff(id, { type: STROKE, handicapAllowance }, figures.get(id));
    return out;
  };
  const at = (r: Record<string, number>, ids: string[]) => ids.map((id) => r[id]);

  it("F6: the stored figure is read, not worked out: A's rows hold 90, so 12, 18, 5, 22 (the live shape would give 10, 15, 4, 18)", () => {
    const rows = new Map([...frozenAt(A, 90), ...frozenAt(B, 85)]);
    expect(at(priced([A, B], rows), A)).toEqual([12, 18, 5, 22]);
  });

  it("F1: P4 removed from A (a withdrawal recorded as a removal): A stays at 75, 10, 15, 4; B unchanged", () => {
    const rows = new Map([...frozenAt(A, 75), ...frozenAt(B, 85)]);
    const r = priced([["a1", "a2", "a3"], B], rows);
    // Live, A would now be a side of three at 85 [s3]: 11, 17, 4 [80: 11, 16, 4].
    expect(at(r, ["a1", "a2", "a3"])).toEqual([10, 15, 4]);
    expect(at(r, B)).toEqual([11, 17, 4]); // [s3]
  });

  it("F1b: a withdrawn partner left on the side changes nobody either", () => {
    const rows = new Map([...frozenAt(A, 75), ...frozenAt(B, 85)]);
    expect(at(priced([A, B], rows, 0, ["a4"]), ["a1", "a2", "a3"])).toEqual([10, 15, 4]);
  });

  it("F2: P4 moved from A to B, no re-price: A 10, 15, 4 at 75; B Q 11, 17, 4 and P4 21, all at B's 85 [s3]", () => {
    const before = new Map([...frozenAt(A, 75), ...frozenAt(B, 85)]);
    // The move writes P4's figure as the receiving side's: B's frozen figure.
    const joined = joinerFrozenAllowance(ROUND, B.map((id) => before.get(id)!), false, B.length + 1);
    expect(joined).toBe(85); // [s3] [80]
    const rows = new Map(before);
    rows.set("a4", { frozen: 1, frozenAllowance: joined });
    const r = priced([["a1", "a2", "a3"], [...B, "a4"]], rows);
    expect(at(r, ["a1", "a2", "a3"])).toEqual([10, 15, 4]);
    expect(at(r, [...B, "a4"])).toEqual([11, 17, 4, 21]); // [s3] [80: 11, 16, 4, 19]
    // One side, one figure: every frozen member of B holds the same one.
    expect(new Set([...B, "a4"].map((id) => rows.get(id)!.frozenAllowance)).size).toBe(1);
  });

  it("F4: P4 out of A, a substitute in (index 22.0): A 10, 15, 4 and the substitute 18, at A's 75, in either order", () => {
    const rows = new Map([...frozenAt(A, 75), ...frozenAt(B, 85)]);
    // Remove, then add: A's others are P1-P3. Add, then remove: A's others are P1-P4.
    const removeFirst = joinerFrozenAllowance(ROUND, ["a1", "a2", "a3"].map((id) => rows.get(id)!), false, 4);
    const addFirst = joinerFrozenAllowance(ROUND, A.map((id) => rows.get(id)!), false, 5);
    expect([removeFirst, addFirst]).toEqual([75, 75]);
    rows.set("s4", { frozen: 1, frozenAllowance: removeFirst });
    expect(at(priced([["a1", "a2", "a3", "s4"], B], rows), ["a1", "a2", "a3", "s4"])).toEqual([10, 15, 4, 18]);
  });

  it("F5: the same substitution in a round frozen before the per-side figure: the pin, 85, so 11, 17, 4 and the substitute 21", () => {
    const rows = new Map([...frozenAt(A, null), ...frozenAt(B, null)]);
    const joined = joinerFrozenAllowance(ROUND, ["a1", "a2", "a3"].map((id) => rows.get(id)!), true, 4);
    expect(joined).toBeNull();
    rows.set("s4", { frozen: 1, frozenAllowance: joined });
    expect(at(priced([["a1", "a2", "a3", "s4"], B], rows), ["a1", "a2", "a3", "s4"])).toEqual([11, 17, 4, 21]);
  });

  it("F7: a committee's flat 85 set after the freeze wins for every player on both sides", () => {
    const rows = new Map([...frozenAt(A, 75), ...frozenAt(B, 85)]);
    const r = priced([A, B], rows, 85);
    expect(at(r, A)).toEqual([11, 17, 4, 21]);
    expect(at(r, B)).toEqual([11, 17, 4]);
  });

  it("a round with no card yet still works the figure from the live shape: a three at 85 [s3], a four at 75", () => {
    const r = priced([["a1", "a2", "a3"], [...B, "a4"]], new Map());
    expect(at(r, ["a1", "a2", "a3"])).toEqual([11, 17, 4]); // [s3] [80: 11, 16, 4]
    expect(at(r, [...B, "a4"])).toEqual([10, 15, 4, 18]);
  });

  it("F8: a round of an event under way when the figure went per side (kept, ruling 9): no card yet, every side plays 85; once the committee moves it, A 75 and B 85 [s3]", () => {
    const kept = priced([A, B], new Map(), 0, [], "kept");
    expect(at(kept, A)).toEqual([11, 17, 4, 21]);
    expect(at(kept, B)).toEqual([11, 17, 4]);
    const moved = priced([A, B], new Map(), 0, [], "");
    expect(at(moved, A)).toEqual([10, 15, 4, 18]);
    expect(at(moved, B)).toEqual([11, 17, 4]);
    // "moved" (an event not started) takes the per-side figure, exactly as a round made since.
    expect(priced([A, B], new Map(), 0, [], "moved")).toEqual(moved);
  });
});

/**
 * A SIDE MADE UP AFTER THE ROUND FROZE (Fable second read, observation 3; 10 Dec 2026).
 *
 * The freeze writes every player on no side at the round's recommendation (85 at stroke play), and a side made
 * up afterwards, one `addTeamMember` at a time, never froze AS A SIDE: no card was priced at any figure of its
 * own. So until it has played it takes the figure for its shape — Appendix C's row, or the club convention where
 * the table has none — and it takes it at EVERY change, for every member. Until this cell, the first member was
 * priced as a side of ONE (85) and each partner inherited that, so a late four at best 1 played 85 (11, 17, 4, 21)
 * where the Rules give 75 (10, 15, 4, 18), and a late pair counting both played 85 (11, 17) where the convention
 * gives 100 (13, 20). A side that HAS begun is the F-1515-1 cell above and keeps its figure: the control here.
 */
describe("a side made up after the round froze is worked out from its shape until it has played", () => {
  type Row = { frozen: number | null; frozenAllowance: number | null };
  const ROUND = (type: string, countBest: number) => ({ format: "Best Ball", type, countBest });
  /** Every player frozen on no side, at the round's recommendation, then made up into one side in `order`. */
  function makeUp(order: string[], round: { format: string; type: string; countBest: number }, begun: boolean): Map<string, Row> {
    const offSide = round.type === STROKE ? 85 : 90;
    const rows = new Map<string, Row>(order.map((id) => [id, { frozen: 1, frozenAllowance: offSide }]));
    const on: string[] = [];
    for (const joiner of order) {
      on.push(joiner);
      const change = figureAfterSideChange(round, { joining: true, others: on.filter((id) => id !== joiner).map((id) => rows.get(id)), sizeAfter: on.length }, false, begun);
      for (const id of change!.everyone ? on : [joiner]) rows.set(id, { frozen: 1, frozenAllowance: change!.figure });
    }
    return rows;
  }
  const plays = (rows: Map<string, Row>, ids: string[], type: string) =>
    ids.map((id) => playsOff(id, { type }, sideAllowancesFor(ROUND(type, 1), [side(ids)], rows, "").get(id)));

  it("a late four at best 1 plays Appendix C's 75: 10, 15, 4, 18 (not the side of one's 85: 11, 17, 4, 21)", () => {
    const rows = makeUp(FOUR, ROUND(STROKE, 1), false);
    expect(FOUR.map((id) => rows.get(id)!.frozenAllowance)).toEqual([75, 75, 75, 75]);
    expect(plays(rows, FOUR, STROKE)).toEqual([10, 15, 4, 18]);
  });

  it("a late pair counting both plays 100, club convention: 13, 20 (not 85's 11, 17)", () => {
    const rows = makeUp(["p1", "p2"], ROUND(STROKE, 2), false);
    expect(["p1", "p2"].map((id) => rows.get(id)!.frozenAllowance)).toEqual([100, 100]);
  });

  it("INVARIANT: every shape, in every order, at stroke play and in a match, ends at its own figure on every member", () => {
    for (const type of [STROKE, MATCH]) {
      for (const size of [2, 3, 4]) {
        for (const countBest of [1, 2, 3, 4]) {
          const ids = FOUR.slice(0, size);
          const want = bestBallAllowance(size, countBest, type === MATCH).pct;
          for (const order of [ids, [...ids].reverse()]) {
            const rows = makeUp(order, ROUND(type, countBest), false);
            expect(ids.map((id) => rows.get(id)!.frozenAllowance), `${type} ${size} best ${countBest}`).toEqual(ids.map(() => want));
          }
        }
      }
    }
  });

  it("a late four that loses a member before it plays is a three, 85 [s3]: 11, 17, 4", () => {
    const rows = makeUp(FOUR, ROUND(STROKE, 1), false);
    const left = ["p1", "p2", "p3"];
    const change = figureAfterSideChange(ROUND(STROKE, 1), { joining: false, others: left.map((id) => rows.get(id)), sizeAfter: 3 }, false, false);
    expect(change).toEqual({ figure: 85, everyone: true });
  });

  it("CONTROL: a side that has begun keeps its figure (F-1515-1): a joiner takes B's 85, a removal writes nothing, a pinned round null", () => {
    const B = [{ frozen: 1, frozenAllowance: 85 }, { frozen: 1, frozenAllowance: 85 }, { frozen: 1, frozenAllowance: 85 }];
    expect(figureAfterSideChange(ROUND(STROKE, 1), { joining: true, others: B, sizeAfter: 4 }, false, true)).toEqual({ figure: 85, everyone: false });
    expect(figureAfterSideChange(ROUND(STROKE, 1), { joining: false, others: B, sizeAfter: 2 }, false, true)).toBeNull();
    expect(figureAfterSideChange(ROUND(STROKE, 1), { joining: true, others: B, sizeAfter: 4 }, true, false)).toEqual({ figure: null, everyone: false });
  });

  it("which sides have begun (N-BBSTART): one that scored while it had a member and still holds a card, and no other", () => {
    const scored = new Date("2026-12-10T08:05:00Z");
    const begun: string[] = [];
    for (const beganAt of [null, scored]) {
      for (const thereAtFreeze of [false, true]) {
        for (const members of [0, 1, 2, 3, 4]) {
          for (const holdsCard of [false, true]) {
            if (bestBallSideHasBegun({ beganAt, thereAtFreeze, members, holdsCard })) begun.push(`${beganAt ? "scored" : "never scored"} ${thereAtFreeze ? "there" : "late"} ${members} ${holdsCard ? "card" : "no card"}`);
          }
        }
      }
    }
    // Written out: never a side that has not scored (its players' cards from before, or its being there when another group
    // started, start nobody), never one whose only score was cleared, never an empty one.
    expect(begun).toEqual([
      "scored late 1 card", "scored late 2 card", "scored late 3 card", "scored late 4 card",
      "scored there 1 card", "scored there 2 card", "scored there 3 card", "scored there 4 card",
    ]);
  });

  it("a side there when the round froze, filled to four before it scores, ends at Appendix C's 75 whatever its rows said", () => {
    for (const held of [85, 100, 75]) {
      const others = ["p1", "p2", "p3"].map(() => ({ frozen: 12, frozenAllowance: held }));
      const begun = bestBallSideHasBegun({ beganAt: null, thereAtFreeze: true, members: 4, holdsCard: true });
      expect(figureAfterSideChange(ROUND(STROKE, 1), { joining: true, others, sizeAfter: 4 }, false, begun), `held ${held}`).toEqual({ figure: 75, everyone: true });
    }
  });
});

describe("F-1515-5: a Stableford round's figure for a side of four is the stroke-play one carried over", () => {
  it("says so, rather than 'the Rules' figure', which Appendix C gives only to a Stableford pair", () => {
    const round = { format: "Best Ball", type: STROKE, handicapAllowance: 0, allowanceWeights: [], scoringBasis: "stableford" };
    const words = teamAllowanceWords(round, { sizes: [4, 2], countBest: 1, pinned: false })!;
    expect(words).toContain("Sides of 4: 75%, the stroke-play figure");
    expect(words).toContain("Sides of 2: 85%, the Rules' figure");
  });
});

/**
 * HOW A SHEET SAYS THE ROUND'S FIGURE (PE review M2, 9 Dec 2026): the printed
 * card and the event report used to print one Best Ball figure while the board
 * priced each side by size and count. Worked from Appendix C by hand: a four
 * counting 1 is 75, a three counting 1 is 85 (club convention), a side the
 * committee set says that figure, a round frozen before per-side figures keeps
 * the four-ball figure it began at.
 */
describe("teamAllowanceShort says what the board prices", () => {
  const bb = { format: "Best Ball", type: "Stroke Play", handicapAllowance: 0 };
  it("a four and a three, best 1: each size its figure, largest first", () => {
    const sides = [{ size: 3, pct: 85 }, { size: 4, pct: 75 }, { size: 4, pct: 75 }];
    expect(teamAllowanceShort(bb, { sizes: [3, 4, 4], countBest: 1, pinned: false, sides })).toBe("75% for sides of 4, 85% for sides of 3");
  });
  it("every side a four, best 1: one figure", () => {
    expect(teamAllowanceShort(bb, { sizes: [4, 4], countBest: 1, pinned: false, sides: [{ size: 4, pct: 75 }, { size: 4, pct: 75 }] })).toBe("75%");
  });
  it("the committee's figure wins flat", () => {
    expect(teamAllowanceShort({ ...bb, handicapAllowance: 80 }, { sizes: [4], countBest: 1, pinned: false, sides: [{ size: 4, pct: 75 }] })).toBe("80%");
  });
  it("a round frozen before per-side figures keeps 85% at stroke play, 90% in a match", () => {
    expect(teamAllowanceShort(bb, { sizes: [4], countBest: 1, pinned: true, sides: [{ size: 4, pct: 85 }] })).toBe("85%");
    expect(teamAllowanceShort({ ...bb, type: "Round Robin" }, { sizes: [4], countBest: 1, pinned: true, sides: [{ size: 4, pct: 90 }] })).toBe("90%");
  });
  it("no sides drawn yet: the format's recommendation for the round", () => {
    expect(teamAllowanceShort(bb, null)).toBe("85%");
    expect(teamAllowanceShort({ format: "Four-Ball", type: "Round Robin", handicapAllowance: 0 }, null)).toBe("90%");
  });
});

/**
 * A SIDE THAT HAS BEGUN AND KEEPS ITS FIGURE, SAID AS THE FIGURE IT PLAYS (Golf Pro check, 10 Dec 2026, owed item 1).
 *
 * golfpro-f1515-1: a side's figure is fixed by the shape it began in; a side that has begun keeps it when somebody
 * joins, and only a committee re-prices it. So a side can play a figure its shape now does not give. The printed card
 * and the results report (`teamAllowanceShort`) and the notice at the join (`keptFigureLine`) must say the figure the
 * side's balls are PRICED at — never the shape's, which the side does not play.
 *
 * Worked from Appendix C by hand (the tee and the decimal indexes at the top of this file, 6.2a, rounded once):
 *
 *   A four that began as a three. The three began at 85 (club convention: Appendix C has no row for a side of three,
 *   Golf Product Lead 9 Dec), then a fourth joined. A four counting 1 is Appendix C's 75 (10, 15, 4, 18), but this
 *   side keeps 85:
 *       P1 13.346018 x 0.85 = 11.344115 -> 11     P2 20.482301 x 0.85 = 17.409956 -> 17
 *       P3  5.190265 x 0.85 =  4.411726 ->  4     P4 24.220354 x 0.85 = 20.587301 -> 21
 *   A second route for P2: 18.7 x (128 x 0.85)/113 - 0.7 x 0.85 = 18.7 x 108.8/113 - 0.595 = 18.004956 - 0.595
 *   = 17.409956 -> 17. Agrees. So the card says 85, and the strokes the board gives are 11, 17, 4, 21.
 *
 *   A pair that began as a side of one. Best 2, so a pair counts both balls: 100 by club convention (13, 20), but a
 *   side of one has no shape and was priced at the four-ball 85, which it keeps once it has begun:
 *       P1 13.346018 x 0.85 -> 11                 P2 20.482301 x 0.85 -> 17
 *   (at 100: 13.346018 -> 13, 20.482301 -> 20). So the card says 85, not 100.
 */
describe("a side that has begun and keeps its figure: the card and the join say the figure it plays", () => {
  type Row = { frozen: number | null; frozenAllowance: number | null };
  const bb = { format: "Best Ball", type: STROKE, handicapAllowance: 0 };
  /** The side's members frozen in `start`, then the rest joining one at a time, the side having begun. */
  function begunThenJoined(start: string[], joiners: string[], round: { format: string; type: string; countBest: number }, startFigure: number) {
    const rows = new Map<string, Row>(start.map((id) => [id, { frozen: 1, frozenAllowance: startFigure }]));
    const on = [...start];
    for (const joiner of joiners) {
      on.push(joiner);
      const change = figureAfterSideChange(round, { joining: true, others: on.filter((id) => id !== joiner).map((id) => rows.get(id)), sizeAfter: on.length }, false, true);
      rows.set(joiner, { frozen: 1, frozenAllowance: change!.figure });
    }
    return rows;
  }
  /** What the loader prices each ball at, and the figure the sheet is told for the side (`bestBallSheetFacts`). */
  function priced(rows: Map<string, Row>, ids: string[], round: { format: string; type: string; countBest: number }) {
    const figures = sideAllowancesFor(round, [side(ids)], rows, "");
    return { strokes: ids.map((id) => playsOff(id, { type: round.type }, figures.get(id))), figure: figures.get(ids[0])! };
  }

  it("a four that began as a three keeps 85: 11, 17, 4, 21 on the board, and the card says 85%, not the four's 75%", () => {
    const round = { format: "Best Ball", type: STROKE, countBest: 1 };
    const rows = begunThenJoined(["p1", "p2", "p3"], ["p4"], round, bestBallAllowance(3, 1, false).pct);
    const { strokes, figure } = priced(rows, FOUR, round);
    expect(strokes).toEqual([11, 17, 4, 21]);
    expect(figure).toBe(85);
    expect(teamAllowanceShort(bb, { sizes: [4], countBest: 1, pinned: false, sides: [{ size: 4, pct: figure }] })).toBe("85%");
  });

  it("beside a four drawn whole at 75 (10, 15, 4, 18): the card names both, the kept one as kept", () => {
    const sides = [{ size: 4, pct: 85 }, { size: 4, pct: 75 }];
    expect(strokesFor([side(FOUR)], { type: STROKE, countBest: 1 })).toEqual({ p1: 10, p2: 15, p3: 4, p4: 18 });
    expect(teamAllowanceShort(bb, { sizes: [4, 4], countBest: 1, pinned: false, sides })).toBe("75% for sides of 4, 85% kept by a side of 4");
    const two = [...sides, { size: 4, pct: 85 }, { size: 3, pct: 85 }];
    expect(teamAllowanceShort(bb, { sizes: [4, 4, 4, 3], countBest: 1, pinned: false, sides: two })).toBe(
      "75% for sides of 4, 85% kept by 2 sides of 4, 85% for sides of 3",
    );
  });

  it("a pair counting both that began as a side of one keeps 85: 11, 17, and the card says 85%, not 100%", () => {
    const round = { format: "Best Ball", type: STROKE, countBest: 2 };
    const rows = begunThenJoined(["p1"], ["p2"], round, bestBallAllowance(1, 2, false).pct);
    const { strokes, figure } = priced(rows, ["p1", "p2"], round);
    expect(strokes).toEqual([11, 17]);
    expect(figure).toBe(85);
    expect(teamAllowanceShort(bb, { sizes: [2], countBest: 2, pinned: false, sides: [{ size: 2, pct: figure }] })).toBe("85%");
    // Beside a pair drawn whole at the convention's 100 (13, 20).
    expect(strokesFor([side(["p1", "p2"])], { type: STROKE, countBest: 2 })).toEqual({ p1: 13, p2: 20 });
    expect(teamAllowanceShort(bb, { sizes: [2, 2], countBest: 2, pinned: false, sides: [{ size: 2, pct: 85 }, { size: 2, pct: 100 }] })).toBe(
      "100% for sides of 2, 85% kept by a side of 2",
    );
  });

  /**
   * The other way round: a THREE that began as a four keeps Appendix C's 75, where a side of three has no row and plays
   * 85 by club convention. From the exact figures at the top of this file:
   *
   *       P1 13.346018 x 0.75 = 10.009514 -> 10     (85: 11.344115 -> 11)
   *       P2 20.482301 x 0.75 = 15.361726 -> 15     (85: 17.409956 -> 17)
   *       P3  5.190265 x 0.75 =  3.892699 ->  4     (85:  4.411726 ->  4)
   *
   * Two sides of three on one card, 10, 15, 4 and 11, 17, 4: the round's card and Teams & pairs name both figures.
   */
  it("a three that began as a four keeps 75: 10, 15, 4, beside a three at 85, and every screen names both", () => {
    const round = { format: "Best Ball", type: STROKE, countBest: 1 };
    const began = new Map<string, Row>(FOUR.map((id) => [id, { frozen: 1, frozenAllowance: bestBallAllowance(4, 1, false).pct }]));
    const left = ["p1", "p2", "p3"];
    // A removal on a side that has begun writes nothing.
    expect(figureAfterSideChange(round, { joining: false, others: left.map((id) => began.get(id)), sizeAfter: 3 }, false, true)).toBeNull();
    const { strokes, figure } = priced(began, left, round);
    expect(strokes).toEqual([10, 15, 4]);
    expect(strokesFor([side(left)], { type: STROKE, countBest: 1 })).toEqual({ p1: 11, p2: 17, p3: 4 });
    const sheet = { sizes: [3, 3], countBest: 1, pinned: false, sides: [{ size: 3, pct: figure }, { size: 3, pct: 85 }] };
    const said = bestBallAllowanceSaid(bb, sheet)!;
    expect(`${said.figure}${said.rest}`).toBe("set for each side: 85% for sides of 3, 75% kept by a side of 3.");
    // With a fourth joining it again it is a four at the four's own 75: nothing is kept, and nothing is said.
    expect(keptFigureLine({ ...round, handicapAllowance: 0 }, { name: "Team 7", size: 4 }, joinerFrozenAllowance(round, left.map((id) => began.get(id)), false, 4), false)).toBeNull();
  });

  it("the join's one line names the side and both figures; nothing where the side plays its shape's", () => {
    const round = { format: "Best Ball", type: STROKE, countBest: 1, handicapAllowance: 0 };
    expect(keptFigureLine(round, { name: "Team 7", size: 4 }, 85, false)).toBe(
      "Team 7 keeps 85% in this round. A side of 4 counting 1 ball plays 75%.",
    );
    expect(keptFigureLine({ ...round, countBest: 2 }, { name: "Pair 3", size: 2 }, 85, false)).toBe(
      "Pair 3 keeps 85% in this round. A side of 2 counting both balls plays 100%.",
    );
    expect(shapeFigureWhereKept(85, 4, 1, false)).toBe(75);
    expect(shapeFigureWhereKept(75, 4, 1, false)).toBeNull();
    // CONTROLS: the side plays its shape's figure; a committee's figure; a round kept at the figure it began at; no figure.
    expect(keptFigureLine(round, { name: "Team 7", size: 4 }, 75, false)).toBeNull();
    expect(keptFigureLine({ ...round, handicapAllowance: 80 }, { name: "Team 7", size: 4 }, 85, false)).toBeNull();
    expect(keptFigureLine(round, { name: "Team 7", size: 4 }, 85, true)).toBeNull();
    expect(keptFigureLine(round, { name: "Team 7", size: 4 }, null, false)).toBeNull();
    expect(keptFigureLine({ ...round, format: "Four-Ball" }, { name: "Team 7", size: 2 }, 90, false)).toBeNull();
  });
});
