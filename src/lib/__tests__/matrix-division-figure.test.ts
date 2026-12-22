import { describe, it, expect } from "vitest";
import { roundCourseHandicaps, type TeeWithCard } from "../services/handicaps";
import { divisionFigure, firstPlayingRound } from "../domain/division-figure";
import { formGroups } from "../domain/grouping";
import { wholeStrokes } from "../domain/handicap";
import type { FormationRule, Player } from "../domain/types";

/**
 * DIVISIONS TAKE ONE FIGURE, SWEPT (row 5a; the Golf Pro's ruling 3, 8 Dec 2026): the exact Course
 * Handicap for the tees each player plays in the FIRST PLAYING ROUND.
 *
 *   3 sets (the one some of the field is moved to: hard, easy, neutral)
 *   x 3 levels it is set at (the tournament's set, a flight's, one player's), through `teeIdFor`
 *   x 2 lengths of the first playing round (eighteen, nine)
 *   x 3 rules that order a field by handicap (divisions, the handicap snake, balanced)
 *   = 54 cells, counted.
 *
 * The figures come through the chain every round is priced by (`roundCourseHandicaps`, handed
 * `firstPlayingRound` of rounds listed out of order, whose SECOND round is the other length). The
 * expectations do not: each is the Rule worked in whole numbers (Rules of Handicapping 6.1, and 6.1b
 * for a nine: the index halved to a tenth, .05 to the larger, the rating and par halved).
 *
 *   eighteen   F  = (Index x 10) x Slope + (CR x 10 - Par x 10) x 113               in 1/1130ths
 *   nine       2F = (half index x 20) x Slope + (CR x 10 - Par x 10) x 113          in 1/2260ths
 *
 * Invariants, each against the Rule and not the code:
 *   (i)   the divisions are the Rule's order (F, then seed) cut into bands; the snake deals the
 *         Rule's order; balanced is what the sink makes of the Rule's own whole-number figures
 *   (ii)  on one set of tees the Rule's order is the Index order (control)
 *   (iii) two players level on the whole figure but apart on the exact one are never ordered by seed
 *   (iv)  the same field in another entry order draws the same flights
 *   and each player's figure is the Rule's VALUE, to the ninth place: an offset shared by every
 *   player would keep every order and still be wrong.
 */

const HOLES18 = JSON.stringify(new Array(18).fill(4)); // par 72

type TeeKey = "neutral" | "hard" | "easy";
const RATINGS: Record<TeeKey, { courseRating: number; slopeRating: number; cr10: number; position: number }> = {
  neutral: { courseRating: 72.0, slopeRating: 113, cr10: 720, position: 0 },
  hard: { courseRating: 74.5, slopeRating: 145, cr10: 745, position: 1 },
  easy: { courseRating: 69.5, slopeRating: 105, cr10: 695, position: 2 },
};
const PAR10 = 720;

const TEES: TeeWithCard[] = (Object.keys(RATINGS) as TeeKey[]).map((k) => ({
  id: k,
  courseId: "zz-course",
  name: `zz-${k}`,
  courseRating: RATINGS[k].courseRating,
  slopeRating: RATINGS[k].slopeRating,
  par: 72,
  position: RATINGS[k].position,
  gender: null,
  pars: "",
  course: { pars: HOLES18, strokeIndex: "" },
}));

/** Eight decimal indexes, in tenths; seeds deliberately out of index order. Even ones are moved. */
const FIELD = [
  { id: "zz-p1", i10: 20, seed: 5, moved: false },
  { id: "zz-p2", i10: 53, seed: 2, moved: true },
  { id: "zz-p3", i10: 87, seed: 8, moved: false },
  { id: "zz-p4", i10: 104, seed: 1, moved: true },
  { id: "zz-p5", i10: 120, seed: 7, moved: false },
  { id: "zz-p6", i10: 146, seed: 3, moved: true },
  { id: "zz-p7", i10: 181, seed: 6, moved: false },
  { id: "zz-p8", i10: 215, seed: 4, moved: true },
];
type Entrant = (typeof FIELD)[number];

/** Rule 6.1b's half index, in tenths, by cases: even halves exactly, odd goes to the larger. */
const halfTenths = (i10: number) => (i10 % 2 === 0 ? i10 / 2 : (i10 + 1) / 2);

/** The Rule's figure, as an integer, and what it is a count of. */
function ruleFigure(i10: number, tee: TeeKey, holes: 9 | 18): { n: number; per: number } {
  const t = RATINGS[tee];
  const ratingTerm = (t.cr10 - PAR10) * 113;
  if (holes === 18) return { n: i10 * t.slopeRating + ratingTerm, per: 1130 };
  return { n: 2 * halfTenths(i10) * t.slopeRating + ratingTerm, per: 2260 };
}

type Level = "event" | "flight" | "player";
const LEVELS: Level[] = ["event", "flight", "player"];
const SETS: TeeKey[] = ["hard", "easy", "neutral"];
const LENGTHS: (9 | 18)[] = [18, 9];
const RULES: FormationRule[] = ["divisions", "handicap", "balanced"];
const FLIGHTS = 3;

/** Which set the cell puts each player on: the whole field at the tournament's level, else the moved half. */
const teeOf = (p: Entrant, set: TeeKey, level: Level): TeeKey => (level === "event" || p.moved ? set : "neutral");

/** The serpentine, written out: pass k goes 0..n-1, then n-1..0. */
function serpentine(ids: readonly string[], n: number): string[][] {
  const out: string[][] = Array.from({ length: n }, () => []);
  ids.forEach((id, k) => {
    const pass = Math.floor(k / n);
    const pos = k % n;
    out[pass % 2 === 0 ? pos : n - 1 - pos].push(id);
  });
  return out;
}

/** Bands of the Rule's order: earlier bands take the remainder. */
function bands(ids: readonly string[], n: number): string[][] {
  const base = Math.floor(ids.length / n);
  const rem = ids.length % n;
  const out: string[][] = [];
  let k = 0;
  for (let i = 0; i < n; i += 1) {
    const size = base + (i < rem ? 1 : 0);
    out.push(ids.slice(k, k + size));
    k += size;
  }
  return out;
}

const asSets = (flights: string[][]) => flights.map((f) => [...f].sort());

interface Cell {
  set: TeeKey;
  level: Level;
  holes: 9 | 18;
  rule: FormationRule;
}
const CELLS: Cell[] = SETS.flatMap((set) =>
  LEVELS.flatMap((level) => LENGTHS.flatMap((holes) => RULES.map((rule) => ({ set, level, holes, rule })))),
);

/** The figures for a cell, through the code's chain, for the first playing round. */
function figuresFor(c: Cell) {
  const other = c.holes === 18 ? 9 : 18;
  // Out of order, and the second round is the other length: only the FIRST may decide.
  const rounds = [
    { id: "zz-r2", type: "Stroke Play Round", position: 2, holes: other, teeId: null, courseId: null },
    { id: "zz-r1", type: "Stroke Play Round", position: 1, holes: c.holes, teeId: null, courseId: null },
  ];
  const players = FIELD.map((p) => ({
    id: p.id,
    handicap: p.i10 / 10,
    handicapType: "18",
    teeId: c.level === "player" && p.moved ? c.set : null,
    gender: null,
  }));
  return roundCourseHandicaps({
    tees: TEES,
    players,
    field: players,
    flightTeeOf: new Map(FIELD.map((p) => [p.id, c.level === "flight" && p.moved ? c.set : null])),
    stage: firstPlayingRound(rounds),
    event: { defaultTeeId: c.level === "event" ? c.set : "neutral", courseId: "zz-course", customPars: "", customStrokeIndex: "", teePolicy: "own" },
  });
}

function draw(c: Cell, order: readonly Entrant[]): string[][] {
  const figures = figuresFor(c);
  const players: Player[] = order.map((p) => ({ id: p.id, name: p.id, seed: p.seed, handicap: divisionFigure(figures, { id: p.id, handicap: p.i10 / 10 }) }));
  return formGroups(players, c.rule, { mode: "count", value: FLIGHTS }).map((g) => g.playerIds);
}

let levelButApart = 0;

describe("divisions take one figure: the sweep", () => {
  it("has 54 cells", () => {
    expect(CELLS.length).toBe(54);
  });

  describe.each(CELLS)("$set set at the $level level, first round of $holes, $rule", (c) => {
    const rule = FIELD.map((p) => ({ p, ...ruleFigure(p.i10, teeOf(p, c.set, c.level), c.holes) }));
    const ruleOrder = [...rule].sort((a, b) => a.n - b.n || a.p.seed - b.p.seed).map((r) => r.p.id);
    const indexOrder = [...FIELD].sort((a, b) => a.i10 - b.i10).map((p) => p.id);
    const oneSet = c.level === "event" || c.set === "neutral";

    it("each figure is the Rule's value", () => {
      const figures = figuresFor(c);
      for (const r of rule) {
        expect(divisionFigure(figures, { id: r.p.id, handicap: r.p.i10 / 10 }), r.p.id).toBeCloseTo(r.n / r.per, 9);
      }
      // No two players share a figure, so the snake and (iv) cannot pass on a tie-break.
      expect(new Set(rule.map((r) => r.n)).size).toBe(FIELD.length);
    });

    it("(i) the flights are the Rule's order", () => {
      const got = draw(c, FIELD);
      if (c.rule === "divisions") expect(got).toEqual(bands(ruleOrder, FLIGHTS));
      if (c.rule === "handicap") expect(got).toEqual(serpentine(ruleOrder, FLIGHTS));
      if (c.rule === "balanced") {
        const onRule: Player[] = rule.map((r) => ({ id: r.p.id, name: r.p.id, seed: r.p.seed, handicap: r.n }));
        expect(got).toEqual(formGroups(onRule, "balanced", { mode: "count", value: FLIGHTS }).map((g) => g.playerIds));
      }
    });

    it(oneSet ? "(ii) on one set the order is the Index order" : "(ii) on mixed sets it is NOT the Index order", () => {
      if (oneSet) expect(ruleOrder).toEqual(indexOrder);
      else expect(ruleOrder).not.toEqual(indexOrder);
    });

    it("(iii) level on the whole figure, apart on the exact: the lower exact figure is ahead", () => {
      const at = new Map(ruleOrder.map((id, k) => [id, k]));
      for (const a of rule) {
        for (const b of rule) {
          if (a.n >= b.n || wholeStrokes(a.n / a.per) !== wholeStrokes(b.n / b.per)) continue;
          levelButApart += 1;
          expect(at.get(a.p.id)!, `${a.p.id} before ${b.p.id}`).toBeLessThan(at.get(b.p.id)!);
          if (c.rule === "divisions") {
            const flat = draw(c, FIELD).flat();
            expect(flat.indexOf(a.p.id)).toBeLessThan(flat.indexOf(b.p.id));
          }
        }
      }
    });

    it("(iv) any entry order draws the same flights", () => {
      const first = asSets(draw(c, FIELD));
      expect(asSets(draw(c, [...FIELD].reverse()))).toEqual(first);
      expect(asSets(draw(c, [...FIELD.slice(3), ...FIELD.slice(0, 3)]))).toEqual(first);
      const bySeed = [...FIELD].sort((a, b) => a.seed - b.seed);
      expect(asSets(draw(c, bySeed))).toEqual(first);
    });
  });

  it("(iii) was not vacuous: the sweep held pairs level on the whole figure and apart on the exact", () => {
    expect(levelButApart).toBeGreaterThan(0);
  });
});
