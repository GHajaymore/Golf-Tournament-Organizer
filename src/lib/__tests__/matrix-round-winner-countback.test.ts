import { describe, it, expect } from "vitest";
import { countbackCardOn, countbackCompare, type RankingBasis } from "../domain/stroke-countback";
import { firstOnCountback } from "../domain/round-competition";

/**
 * A ROUND'S WINNER AMONG LEVEL CARDS, SWEPT (FC1, the Golf Pro's rulings 1 and 3 of 8 Dec 2026).
 *
 * The round line names everybody nobody beats on the board's countback (`firstOnCountback` over
 * `countbackCardOn` and `countbackCompare`, the board's own). Worked here by ANOTHER route, the Rules' own
 * words: Committee Procedures 5A(6) "matching the cards", the last 9, then 6, then 3, then the last hole (a
 * nine starts at the last 6), on the round's basis; on a net round by fractions of the playing handicap
 * (one-half, one-third, one-sixth, one-eighteenth); and a tie that survives every step is shared. That is a
 * lexicographic comparison of each card's step totals, computed below in decimals from the raw holes, never
 * through the code under test.
 *
 * Invariants, every cell:
 *   1. the winners are exactly the cards whose step totals are best (lowest strokes, most points);
 *   2. there is always at least one, and every card on the same step totals as a winner is one (shared);
 *   3. the answer is the same whatever order the cards are listed in (never entry or list order).
 *
 * Level fields are made by shuffling ONE multiset of hole scores per player, so every card has the same
 * total and only the order of the holes, which is what a countback reads, differs.
 */

/** A small deterministic generator, so a failing cell can be replayed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
function shuffled<T>(xs: readonly T[], next: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const steps = (holes: number) => (holes >= 18 ? [9, 6, 3, 1] : [6, 3, 1]);
const tail = (xs: number[], n: number) => xs.slice(xs.length - n).reduce((a, b) => a + b, 0);

/** The Rules' route: each step's total, the fraction of the handicap taken off on a net round. */
function stepTotals(holes: number[], basis: RankingBasis, handicap: number): number[] {
  return steps(holes.length).map((n) => tail(holes, n) - (basis === "net" ? (handicap * n) / holes.length : 0));
}
function compareTuples(a: number[], b: number[], higherWins: boolean): number {
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i] - b[i]) > 1e-9) return higherWins ? b[i] - a[i] : a[i] - b[i];
  }
  return 0;
}

type Entry = { id: string; gross: number[]; handicap: number; points: number[] };

/** The per-hole card the board hands `countbackCardOn`: gross, net (strokes spread one a hole) and points. */
function boardCard(e: Entry) {
  const net = e.gross.map((g, i) => g - (i < e.handicap ? 1 : 0) - (i + e.gross.length < e.handicap ? 1 : 0));
  return { gross: e.gross, net, points: e.points };
}

function cell(holes: 9 | 18, basis: RankingBasis, field: number, seed: number) {
  const next = rng(seed);
  // One multiset per cell for strokes; points from a 0..4 table on the same holes.
  const base = Array.from({ length: holes }, () => 3 + Math.floor(next() * 3));
  // On a net round each player has their own handicap and that many strokes more on random holes, so every
  // card is level on NET and the fractions taken off differ, which is what a net countback turns on.
  const entries: Entry[] = Array.from({ length: field }, (_, k) => {
    const handicap = basis === "net" ? Math.floor(next() * 19) : 0;
    const gross = shuffled(base, next);
    for (let s = 0; s < handicap; s += 1) gross[Math.floor(next() * holes)] += 1;
    return { id: `p${k}`, gross, handicap, points: gross.map((g) => Math.max(0, 6 - g)) };
  });
  const higherWins = basis === "stableford";
  const figures = (e: Entry) => (basis === "stableford" ? e.points : e.gross);

  // The Rules' route.
  const tuples = new Map(entries.map((e) => [e.id, stepTotals(figures(e), basis, e.handicap)]));
  const best = entries.reduce((b, e) => (compareTuples(tuples.get(e.id)!, tuples.get(b.id)!, higherWins) < 0 ? e : b));
  const expected = entries
    .filter((e) => compareTuples(tuples.get(e.id)!, tuples.get(best.id)!, higherWins) === 0)
    .map((e) => e.id)
    .sort();

  // The code's route: the board's card and comparison, through the round line's chooser.
  const card = (e: Entry) => countbackCardOn(e.id, boardCard(e), basis, "fractions");
  const chosen = (list: Entry[]) =>
    firstOnCountback(list, (a, b) => countbackCompare(card(a), card(b), holes, higherWins ? "points, cards open" : "strokes"))
      .map((e) => e.id)
      .sort();
  return { entries, expected, chosen, next };
}

describe("matrix: a round's winner among level cards is the countback's, shared where it cannot split them", () => {
  for (const holes of [18, 9] as const) {
    for (const basis of ["gross", "net", "stableford"] as const) {
      for (const field of [2, 3, 5]) {
        it(`${holes} holes, ${basis}, ${field} level cards: the Rules' winners, in any order`, () => {
          let separated = 0;
          for (let seed = 1; seed <= 60; seed += 1) {
            const { entries, expected, chosen, next } = cell(holes, basis, field, seed * 7919 + holes + field);
            expect(expected.length).toBeGreaterThan(0);
            const answer = chosen(entries);
            expect(answer, `seed ${seed}`).toEqual(expected);
            for (let k = 0; k < 3; k += 1) expect(chosen(shuffled(entries, next)), `seed ${seed}, order ${k}`).toEqual(expected);
            if (expected.length < field) separated += 1;
          }
          // A CONTROL: a sweep in which the countback never separated anybody would pass on "name them all".
          expect(separated, "no field in the sweep was separated by the countback").toBeGreaterThan(0);
        });
      }
    }
  }

  it("CONTROL: identical cards are all winners; one card a stroke better on the last hole is the only one", () => {
    const g = Array.from({ length: 18 }, () => 4);
    const better = [...g.slice(0, 16), 5, 3];
    const mk = (id: string, gross: number[]) => ({ id, gross, handicap: 0, points: gross.map((x) => Math.max(0, 6 - x)) });
    const field = [mk("a", g), mk("b", g), mk("c", better)];
    const chooser = (list: Entry[]) =>
      firstOnCountback(list, (x, y) =>
        countbackCompare(countbackCardOn(x.id, boardCard(x), "gross", "fractions"), countbackCardOn(y.id, boardCard(y), "gross", "fractions"), 18, "strokes"),
      ).map((e) => e.id);
    expect(chooser(field)).toEqual(["c"]);
    expect(chooser(field.slice(0, 2))).toEqual(["a", "b"]);
  });
});
