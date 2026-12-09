import { describe, expect, it } from "vitest";
import { courseHandicapMap, type CourseHandicaps, type TeeRating } from "../handicap";
import { formGroups } from "../grouping";
import type { Player } from "../types";
import { divisionFigure, divisionFigureLabel, firstPlayingRound } from "../division-figure";

/**
 * DIVISIONS TAKE ONE FIGURE: the exact Course Handicap for the tees each player plays in the first
 * playing round (the Golf Pro's ruling 3, 8 Dec 2026). Row 5a: the rule and its cases; nothing calls
 * it yet.
 *
 * EVERY EXPECTATION IS WORKED IN WHOLE NUMBERS, so it shares neither formula nor floating point with
 * the code. A Course Handicap is Index x Slope / 113 + (CR - Par) (Rules of Handicapping 6.1).
 * Multiplied by 1130 every term is an integer:
 *
 *     F = (Index x 10) x Slope + (CR x 10 - Par x 10) x 113
 *
 * The indexes are written in TENTHS below (104 is 10.4), so even reading a decimal is not shared.
 *
 *     hard     74.5 / 145 / par 72    F = i10 x 145 + 2,825
 *     easy     69.5 / 105 / par 72    F = i10 x 105 - 2,825
 *     neutral  72.0 / 113 / par 72    F = i10 x 113
 *     unrated  no slope               F = i10 x 113 (the index itself, Rule-less fallback kept as today)
 */

type TeeKey = "hard" | "easy" | "neutral" | "unrated";
const TEES: Record<TeeKey, TeeRating & { cr10: number }> = {
  hard: { courseRating: 74.5, slopeRating: 145, par: 72, cr10: 745 },
  easy: { courseRating: 69.5, slopeRating: 105, par: 72, cr10: 695 },
  neutral: { courseRating: 72.0, slopeRating: 113, par: 72, cr10: 720 },
  // A set nobody has rated: no slope, so nothing is converted.
  unrated: { courseRating: 0, slopeRating: 0, par: 72, cr10: 0 },
};

/** The Rule in 1/1130ths of a stroke, from tenths and the tee's whole-number ratings. */
function f1130(i10: number, tee: TeeKey): number {
  const t = TEES[tee];
  if (t.slopeRating === 0) return i10 * 113;
  return i10 * t.slopeRating + (t.cr10 - t.par * 10) * 113;
}

interface Entrant {
  id: string;
  i10: number;
  tee: TeeKey;
  seed: number;
}

/** The figures through the code's own chain: `courseHandicapMap`, each player on their own set. */
function figuresFor(field: readonly Entrant[]): CourseHandicaps {
  const ratings = new Map<string, TeeRating>(Object.entries(TEES).map(([k, t]) => [k, t]));
  return courseHandicapMap(
    field.map((p) => ({ id: p.id, handicap: p.i10 / 10, teeId: p.tee, flightTeeId: null })),
    ratings,
    "neutral",
    18,
    "own",
  );
}

/** The field as the draw's sink takes it, ordered on the division figure. */
function domainPlayers(field: readonly Entrant[], figure: (p: Entrant) => number): Player[] {
  return field.map((p) => ({ id: p.id, name: p.id, handicap: figure(p), seed: p.seed }));
}

function divisions(field: readonly Entrant[], count: number, figures = figuresFor(field)): string[][] {
  const players = domainPlayers(field, (p) => divisionFigure(figures, { id: p.id, handicap: p.i10 / 10 }));
  return formGroups(players, "divisions", { mode: "count", value: count }).map((g) => g.playerIds);
}

/** The Rule's order: F, then the seed for players truly level. */
function ruleOrder(field: readonly Entrant[]): string[] {
  return [...field].sort((a, b) => f1130(a.i10, a.tee) - f1130(b.i10, b.tee) || a.seed - b.seed).map((p) => p.id);
}

function permutations<T>(xs: readonly T[]): T[][] {
  if (xs.length <= 1) return [[...xs]];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]));
}

// The ruling's four players.
const A: Entrant = { id: "A", i10: 104, tee: "hard", seed: 1 };
const B: Entrant = { id: "B", i10: 120, tee: "easy", seed: 2 };
const C: Entrant = { id: "C", i10: 200, tee: "neutral", seed: 3 };
const D: Entrant = { id: "D", i10: 20, tee: "neutral", seed: 4 };

describe("the figure is the exact Course Handicap, worked from the Rule in whole numbers", () => {
  it("A 17,905, B 9,775, C 22,600, D 2,260 (x 1130), and the code agrees to the ninth place", () => {
    expect([A, B, C, D].map((p) => f1130(p.i10, p.tee))).toEqual([17_905, 9_775, 22_600, 2_260]);
    const figures = figuresFor([A, B, C, D]);
    for (const p of [A, B, C, D]) {
      expect(divisionFigure(figures, { id: p.id, handicap: p.i10 / 10 }), p.id).toBeCloseTo(f1130(p.i10, p.tee) / 1130, 9);
    }
  });

  it("is not the whole number: B is 8.650, which a player is told as 9", () => {
    const figures = figuresFor([B]);
    expect(figures.get("B")).toBe(9);
    expect(divisionFigure(figures, { id: "B", handicap: 12 })).not.toBe(9);
  });

  it("is the Index for a player the map does not hold", () => {
    expect(divisionFigure(figuresFor([A]), { id: "nobody", handicap: 13.7 })).toBe(13.7);
  });
});

describe("case 1: two divisions at the draw, on mixed tees", () => {
  it("are {D, B} and {A, C}", () => {
    expect(ruleOrder([A, B, C, D])).toEqual(["D", "B", "A", "C"]);
    expect(divisions([A, B, C, D], 2)).toEqual([
      ["D", "B"],
      ["A", "C"],
    ]);
  });

  it("and not the Index's {D, A} and {B, C}, which the same field can be drawn into", () => {
    const byIndex = formGroups(domainPlayers([A, B, C, D], (p) => p.i10 / 10), "divisions", { mode: "count", value: 2 }).map((g) => g.playerIds);
    expect(byIndex).toEqual([
      ["D", "A"],
      ["B", "C"],
    ]);
    expect(divisions([A, B, C, D], 2)).not.toEqual(byIndex);
  });
});

describe("case 3: rounding never decides a band edge", () => {
  // X is B's figures (F 9,775, exact 8.650); Y is 9.4 off the neutral set (F 10,622, exact 9.400).
  const X = (seed: number): Entrant => ({ id: "X", i10: 120, tee: "easy", seed });
  const Y = (seed: number): Entrant => ({ id: "Y", i10: 94, tee: "neutral", seed });
  const low = (seed: number): Entrant => ({ id: "low", i10: 20, tee: "neutral", seed });
  const high = (seed: number): Entrant => ({ id: "high", i10: 200, tee: "neutral", seed });

  it("both are 9 whole, and 8.650 is below 9.400 by the Rule", () => {
    expect(f1130(120, "easy")).toBe(9_775);
    expect(f1130(94, "neutral")).toBe(10_622);
    const figures = figuresFor([X(5), Y(2)]);
    expect(figures.get("X")).toBe(9);
    expect(figures.get("Y")).toBe(9);
  });

  it("X (seed 5) is in the lower division and Y (seed 2) in the higher", () => {
    const field = [X(5), Y(2), low(1), high(3)];
    expect(divisions(field, 2)).toEqual([
      ["low", "X"],
      ["Y", "high"],
    ]);
  });

  it("whatever the seed: all 24 ways of seeding the four", () => {
    for (const seeds of permutations([1, 2, 3, 4])) {
      const field = [X(seeds[0]), Y(seeds[1]), low(seeds[2]), high(seeds[3])];
      const [first, second] = divisions(field, 2);
      expect(first, `seeds ${seeds}`).toContain("X");
      expect(second, `seeds ${seeds}`).toContain("Y");
    }
  });

  it("the wrong answer is reachable: on the whole figure Y goes ahead on seed", () => {
    const field = [X(5), Y(2), low(1), high(3)];
    const figures = figuresFor(field);
    const whole = formGroups(domainPlayers(field, (p) => figures.get(p.id)!), "divisions", { mode: "count", value: 2 }).map((g) => g.playerIds);
    expect(whole).toEqual([
      ["low", "Y"],
      ["X", "high"],
    ]);
  });
});

describe("case 4 (CONTROL): on one set of tees the order is the Index order", () => {
  const tenths = [273, 4, 138, 55, 199, 81, 362, 117, 26, 150];
  const seeds = [7, 2, 9, 4, 1, 10, 3, 8, 6, 5];
  for (const tee of ["hard", "easy", "neutral"] as const) {
    it(`ten decimal indexes, all off the ${tee} set`, () => {
      const field = tenths.map((i10, k) => ({ id: `p${k}`, i10, tee, seed: seeds[k] }));
      const byIndex = [...field].sort((a, b) => a.i10 - b.i10).map((p) => p.id);
      // F is a rising line in the index on one set: the Rule's order is the Index order.
      expect(ruleOrder(field)).toEqual(byIndex);
      expect(divisions(field, 3).flat()).toEqual(byIndex);
      const byIndexBands = formGroups(domainPlayers(field, (p) => p.i10 / 10), "divisions", { mode: "count", value: 3 }).map((g) => g.playerIds);
      expect(divisions(field, 3)).toEqual(byIndexBands);
    });
  }
});

describe("case 5: truly level figures keep seed order", () => {
  const L3: Entrant = { id: "L3", i10: 120, tee: "easy", seed: 3 };
  const L7: Entrant = { id: "L7", i10: 120, tee: "easy", seed: 7 };
  const lo: Entrant = { id: "lo", i10: 20, tee: "neutral", seed: 9 };
  const hi: Entrant = { id: "hi", i10: 200, tee: "neutral", seed: 1 };

  it("12.0 off the easy set twice is F 9,775 twice: seed 3 first, in all 24 entry orders", () => {
    expect(f1130(L3.i10, L3.tee)).toBe(f1130(L7.i10, L7.tee));
    for (const order of permutations([L3, L7, lo, hi])) {
      expect(divisions(order, 2), order.map((p) => p.id).join(",")).toEqual([
        ["lo", "L3"],
        ["L7", "hi"],
      ]);
    }
  });

  it("and on a redraw of the bands it drew", () => {
    const first = divisions([L7, hi, L3, lo], 2);
    const byId = new Map([L3, L7, lo, hi].map((p) => [p.id, p]));
    const redraw = divisions(first.flat().map((id) => byId.get(id)!), 2);
    expect(redraw).toEqual(first);
  });
});

describe("case 6: a plus handicap is ahead of scratch", () => {
  const P: Entrant = { id: "P", i10: -24, tee: "neutral", seed: 4 };
  const S: Entrant = { id: "S", i10: 0, tee: "neutral", seed: 1 };

  it("+2.4 (F -2,712) before 0.0 (F 0), though the plus man's seed is last", () => {
    expect(f1130(P.i10, P.tee)).toBe(-2_712);
    expect(divisions([S, D, C, P], 2)).toEqual([
      ["P", "S"],
      ["D", "C"],
    ]);
  });

  it("and off the hard set too: -24 x 145 + 2,825 = -655 (exact -0.580, whole -1)", () => {
    const Ph: Entrant = { ...P, tee: "hard" };
    expect(f1130(Ph.i10, Ph.tee)).toBe(-655);
    const figures = figuresFor([Ph, S]);
    expect(figures.get("P")).toBe(-1);
    expect(divisionFigure(figures, { id: "P", handicap: -2.4 })).toBeCloseTo(-655 / 1130, 9);
    expect(divisions([S, D, C, Ph], 2)[0]).toEqual(["P", "S"]);
  });
});

describe("case 7: a player on no rated set is ordered on their Index", () => {
  it("11.0 unrated (F 12,430) sits between B (9,775) and A (17,905)", () => {
    const U: Entrant = { id: "U", i10: 110, tee: "unrated", seed: 5 };
    expect(f1130(U.i10, U.tee)).toBe(12_430);
    const figures = figuresFor([A, B, C, D, U]);
    expect(divisionFigure(figures, { id: "U", handicap: 11 })).toBe(11);
    const players = domainPlayers([A, B, C, D, U], (p) => divisionFigure(figures, { id: p.id, handicap: p.i10 / 10 }));
    expect([...players].sort((a, b) => a.handicap - b.handicap).map((p) => p.id)).toEqual(["D", "B", "U", "A", "C"]);
    expect(ruleOrder([A, B, C, D, U])).toEqual(["D", "B", "U", "A", "C"]);
  });
});

describe("the label beside the name (case 11's words; shown from 5d)", () => {
  it.each([
    [2_260, "2.0 (2)"],
    [9_775, "8.7 (9)"],
    [17_905, "15.8 (16)"],
    [22_600, "20.0 (20)"],
    // Case 10's A after an index change to 1.0 off the hard set: 10 x 145 + 2,825.
    [4_275, "3.8 (4)"],
    [-2_712, "+2.4 (+2)"],
    [-655, "+0.6 (+1)"],
    [0, "0.0 (0)"],
  ])("F %i reads %s", (f, label) => {
    expect(divisionFigureLabel(f / 1130)).toBe(label);
  });

  it("rounds a half up once, through the machine's 25.499999999999996 (33.9 off an 85 slope is 25.5)", () => {
    // In the order `courseHandicapExact` works it: index x (slope / 113).
    const exact = 33.9 * (85 / 113);
    expect(exact).toBeLessThan(25.5);
    expect(divisionFigureLabel(exact)).toBe("25.5 (26)");
  });

  it("never prints minus nought", () => {
    expect(divisionFigureLabel(-0.04)).toBe("0.0 (0)");
  });
});

describe("the first playing round", () => {
  it("is the lowest position, whatever order the rounds arrive in", () => {
    const rounds = [
      { id: "r3", type: "Stroke Play Round", position: 3 },
      { id: "r1", type: "Stroke Play Round", position: 1 },
      { id: "r2", type: "Round Robin", position: 2 },
    ];
    expect(firstPlayingRound(rounds)?.id).toBe("r1");
    // Not reordered in place.
    expect(rounds.map((r) => r.id)).toEqual(["r3", "r1", "r2"]);
  });

  it("steps past a stage that is not a playing round", () => {
    const rounds = [
      { id: "old", type: "Qualification Stage", position: 0 },
      { id: "r1", type: "Stroke Play Round", position: 1 },
    ];
    expect(firstPlayingRound(rounds)?.id).toBe("r1");
  });

  it("is null with none", () => {
    expect(firstPlayingRound([])).toBeNull();
    expect(firstPlayingRound([{ type: "Qualification Stage", position: 0 }])).toBeNull();
  });
});
