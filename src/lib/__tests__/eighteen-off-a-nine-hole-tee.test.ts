import { describe, it, expect } from "vitest";
import {
  courseHandicapExact,
  courseHandicapMap,
  indexForHoles,
  roundPlayingHandicap,
  NO_PAR_STROKES,
  wholeStrokes,
  type TeeRating,
} from "@/lib/domain/handicap";
import { eighteenHoleTee, teeRatingFor, teeRatingsOf, type TeeWithCard } from "@/lib/services/handicaps";

/**
 * AN EIGHTEEN-HOLE ROUND OFF A NINE-HOLE SET OF TEES (8 Dec 2026).
 *
 * Rules of Handicapping 6.1: Course Handicap = Index x (Slope / 113) + (Course Rating - Par), every figure
 * an EIGHTEEN's. A nine-hole course played twice is an eighteen whose Course Rating is the two nines'
 * ratings added, whose par is the two nines' pars added, and whose Slope Rating is the two slopes averaged
 * (a whole number, a half going up). The same nine twice: rating and par doubled, the slope as it is.
 *
 * Until 8 Dec 2026 both builders of a round's rating (`teeRatingsOf`, for the board's chain, score entry,
 * print and the pots; `teeRatingFor`, for `handicapsForRound` and the handicap record) set a nine-hole
 * rating (35.8) beside its nine-hole card's DOUBLED par (72), and 20.6 played off -15 where the Rule
 * gives 21. A nine-hole set with no card and a typed nine's par (35) also gave Rule 6.2b the nine's par,
 * so the strokes for tees of a higher par were half what they are over eighteen.
 *
 * THE INDEPENDENT ROUTE: every set's EIGHTEEN-hole rating and par is written out below by hand in
 * hundredths, and every eighteen-hole index in tenths (a nine-hole index of 8.3 is 16.6 over eighteen).
 * The Course Handicap is then a count of 1/11300ths of a stroke:
 *
 *     11300 x CH = (index in tenths) x 10 x Slope + 113 x (CR18 in hundredths - par18 in hundredths)
 *
 * rounded half up in whole numbers, and an allowance of a% is (a x that) over 1,130,000, rounded once.
 * Nothing here shares a formula or a floating-point step with `courseHandicapExact`.
 *
 * Invented figures; no real course.
 */

const NINE_36 = [4, 4, 3, 5, 4, 4, 3, 5, 4];
const NINE_27 = new Array(9).fill(3);
const CARD_72 = new Array(18).fill(4);
const CARD_71 = [4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4];
const CARD_54 = new Array(18).fill(3);

interface Set18 {
  id: string;
  what: string;
  courseRating: number;
  slope: number;
  typedPar: number;
  card: number[] | null;
  /** BY HAND: the EIGHTEEN-hole Course Rating and par, in hundredths. */
  cr18: number;
  par18: number;
}

const NINE_SETS: Set18[] = [
  // The same nine played twice: the nine's rating and par doubled, at the nine's slope.
  { id: "n36", what: "a nine-hole set on its nine-hole card", courseRating: 35.8, slope: 118, typedPar: 36, card: NINE_36, cr18: 7160, par18: 7200 },
  { id: "n35", what: "a nine-hole set with no card, its nine's par typed", courseRating: 34.1, slope: 109, typedPar: 35, card: null, cr18: 6820, par18: 7000 },
  { id: "n36t72", what: "a nine-hole rating beside the pre-filled 72, no card", courseRating: 36.3, slope: 113, typedPar: 72, card: null, cr18: 7260, par18: 7200 },
  { id: "n27", what: "a par-3 nine on its card", courseRating: 26.4, slope: 88, typedPar: 27, card: NINE_27, cr18: 5280, par18: 5400 },
  { id: "n36x2", what: "the same nine stored doubled, the old way", courseRating: 71.6, slope: 118, typedPar: 72, card: NINE_36, cr18: 7160, par18: 7200 },
];

const CONTROL_SETS: Set18[] = [
  // Eighteen-hole sets: their own figures, as they always were.
  { id: "e72", what: "an eighteen-hole set, par-72 card", courseRating: 71.3, slope: 127, typedPar: 72, card: CARD_72, cr18: 7130, par18: 7200 },
  { id: "e71", what: "an eighteen-hole set typed 72 on a par-71 card", courseRating: 69.8, slope: 121, typedPar: 72, card: CARD_71, cr18: 6980, par18: 7100 },
  { id: "e54", what: "a par-3 eighteen", courseRating: 50.2, slope: 79, typedPar: 54, card: CARD_54, cr18: 5020, par18: 5400 },
];

const SETS = [...NINE_SETS, ...CONTROL_SETS];

/** Index, its type, and BY HAND the eighteen-hole index in tenths. */
const INDEXES: Array<{ index: number; type: "18" | "9"; full10: number }> = [
  { index: -1.4, type: "18", full10: -14 },
  { index: 4.2, type: "18", full10: 42 },
  { index: 12.5, type: "18", full10: 125 },
  { index: 20.6, type: "18", full10: 206 },
  { index: 33.9, type: "18", full10: 339 },
  { index: 8.3, type: "9", full10: 166 }, // a nine-hole index doubled for eighteen
];

const ALLOWANCES = [100, 95, 85];

/** Whole numbers, half up (toward plus infinity, as the Rules round a plus handicap of 2.5 to plus 2). */
const halfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));
const numer = (slope: number, cr18: number, par18: number, full10: number) => full10 * 10 * slope + 113 * (cr18 - par18);

const rowOf = (s: Set18, i: number) => ({
  id: s.id,
  courseId: "zz-eighteen-course",
  name: `zz-${s.id}`,
  courseRating: s.courseRating,
  slopeRating: s.slope,
  par: s.typedPar,
  position: i,
  pars: "",
  course: { pars: s.card ? JSON.stringify(s.card) : "" },
});
const rows = SETS.map(rowOf);
const tees: TeeWithCard[] = rows;

const players = SETS.flatMap((s) =>
  INDEXES.map((x) => ({ id: `${s.id}:${x.index}:${x.type}`, handicap: x.index, handicapType: x.type, teeId: s.id, flightTeeId: null, set: s, x })),
);

function checkBothBuilders(sets: Set18[]) {
  for (const allowance of ALLOWANCES) {
    it(`the board's builder (teeRatingsOf + courseHandicapMap), ${allowance}%`, () => {
      const map = courseHandicapMap(players, teeRatingsOf(tees), "e72", 18, "own", players);
      for (const p of players.filter((q) => sets.includes(q.set))) {
        const n = numer(p.set.slope, p.set.cr18, p.set.par18, p.x.full10);
        const label = `${p.set.what}, index ${p.x.index} (${p.x.type})`;
        expect(map.get(p.id), label).toBe(halfUp(n, 11300));
        expect(roundPlayingHandicap(map.exact(p.id)!, allowance, NO_PAR_STROKES), label).toBe(halfUp(allowance * n, 1130000));
      }
    });

    it(`handicapsForRound's builder (teeRatingFor), ${allowance}%`, () => {
      for (const p of players.filter((q) => sets.includes(q.set))) {
        const n = numer(p.set.slope, p.set.cr18, p.set.par18, p.x.full10);
        const label = `${p.set.what}, index ${p.x.index} (${p.x.type})`;
        const rating = teeRatingFor(rows.find((t) => t.id === p.set.id)!, 18);
        const exact = courseHandicapExact(indexForHoles(p.handicap, p.handicapType, 18), rating);
        expect(wholeStrokes(exact), label).toBe(halfUp(n, 11300));
        expect(roundPlayingHandicap(exact, allowance, NO_PAR_STROKES), label).toBe(halfUp(allowance * n, 1130000));
      }
    });
  }
}

describe("an eighteen off a nine-hole set: the same nine played twice (Rule 6.1)", () => {
  checkBothBuilders(NINE_SETS);

  it("the rating each builder hands over is the nine doubled at the nine's slope, by hand", () => {
    const map = teeRatingsOf(tees);
    for (const s of NINE_SETS) {
      const r = teeRatingFor(rows.find((t) => t.id === s.id)!, 18)!;
      expect(r.courseRating * 100, s.what).toBeCloseTo(s.cr18, 6);
      expect(r.par * 100, s.what).toBe(s.par18);
      expect(r.slopeRating, s.what).toBe(s.slope);
      expect(map.get(s.id)!.courseRating * 100, s.what).toBeCloseTo(s.cr18, 6);
      expect(map.get(s.id)!.par * 100, s.what).toBe(s.par18);
    }
  });

  it("the fixture can tell the defect: the nine's rating beside the eighteen's par is strokes from the Rule", () => {
    // 20.6 off n36 by hand: 238,560 / 11,300 = 21.11 -> 21. The old pairing (35.8 beside 72) is
    // 206 x 10 x 118 + 113 x (3580 - 7200) = -165,980 -> -14.69 -> -15.
    expect(halfUp(numer(118, 7160, 7200, 206), 11300)).toBe(21);
    expect(halfUp(numer(118, 3580, 7200, 206), 11300)).toBe(-15);
  });
});

describe("an eighteen off two DIFFERENT nines, front plus back (eighteenHoleTee)", () => {
  /** BY HAND: CR and par summed in hundredths; the slope averaged, a half going up, as a literal. */
  const PAIRS: Array<{ what: string; front: TeeRating; back: TeeRating; cr18: number; slope18: number; par18: number }> = [
    { what: "35.8/118/36 then 36.4/123/36", front: { courseRating: 35.8, slopeRating: 118, par: 36 }, back: { courseRating: 36.4, slopeRating: 123, par: 36 }, cr18: 7220, slope18: 121, par18: 7200 },
    { what: "34.9/117/35 then 36.2/121/37", front: { courseRating: 34.9, slopeRating: 117, par: 35 }, back: { courseRating: 36.2, slopeRating: 121, par: 37 }, cr18: 7110, slope18: 119, par18: 7200 },
    { what: "33.7/104/35 then 34.6/111/36", front: { courseRating: 33.7, slopeRating: 104, par: 35 }, back: { courseRating: 34.6, slopeRating: 111, par: 36 }, cr18: 6830, slope18: 108, par18: 7100 },
    { what: "the same nine twice, 35.8/118/36", front: { courseRating: 35.8, slopeRating: 118, par: 36 }, back: { courseRating: 35.8, slopeRating: 118, par: 36 }, cr18: 7160, slope18: 118, par18: 7200 },
  ];

  for (const pair of PAIRS) {
    it(`${pair.what}: CR ${pair.cr18 / 100}, slope ${pair.slope18}, par ${pair.par18 / 100}, and every index priced off them`, () => {
      const eighteen = eighteenHoleTee(pair.front, pair.back);
      expect(eighteen.courseRating * 100).toBeCloseTo(pair.cr18, 6);
      expect(eighteen.slopeRating).toBe(pair.slope18);
      expect(eighteen.par * 100).toBe(pair.par18);
      for (const x of INDEXES) {
        const n = numer(pair.slope18, pair.cr18, pair.par18, x.full10);
        const exact = courseHandicapExact(indexForHoles(x.index, x.type, 18), eighteen);
        expect(wholeStrokes(exact), `index ${x.index} (${x.type})`).toBe(halfUp(n, 11300));
        for (const a of ALLOWANCES) {
          expect(roundPlayingHandicap(exact, a, NO_PAR_STROKES), `index ${x.index} (${x.type}) at ${a}%`).toBe(halfUp(a * n, 1130000));
        }
      }
    });
  }

  it("the order of the nines does not matter", () => {
    for (const pair of PAIRS) expect(eighteenHoleTee(pair.back, pair.front)).toEqual(eighteenHoleTee(pair.front, pair.back));
  });
});

describe("the control: an eighteen-hole set over eighteen is its own figures, unchanged", () => {
  checkBothBuilders(CONTROL_SETS);

  it("both builders hand over the row's rating and slope exactly, and the card's par", () => {
    const map = teeRatingsOf(tees);
    for (const s of CONTROL_SETS) {
      const row = rows.find((t) => t.id === s.id)!;
      const want = { courseRating: s.courseRating, slopeRating: s.slope, par: s.par18 / 100 };
      expect(teeRatingFor(row, 18), s.what).toEqual(want);
      const { courseRating, slopeRating, par } = map.get(s.id)!;
      expect({ courseRating, slopeRating, par }, s.what).toEqual(want);
    }
  });
});

describe("Rule 6.2b over eighteen at a nine-hole course: the higher par's strokes are the eighteen's", () => {
  // A nine-hole course with no card: the men's set holds the nine's 34.1 / 109 / par 35, the ladies'
  // 35.9 / 116 / par 36. Over eighteen they are par 70 and par 72, so a lady receives 2 strokes after
  // the allowance (Rule 6.2b), not the 1 that the nines' pars would give.
  const men = { id: "m35", courseId: "zz-nine-only", name: "zz-m35", courseRating: 34.1, slopeRating: 109, par: 35, position: 0, pars: "", course: { pars: "" } };
  const ladies = { id: "l36", courseId: "zz-nine-only", name: "zz-l36", courseRating: 35.9, slopeRating: 116, par: 36, position: 1, pars: "", course: { pars: "" } };
  const field = [
    { id: "him", handicap: 14.7, handicapType: "18", teeId: "m35", flightTeeId: null },
    { id: "her", handicap: 22.4, handicapType: "18", teeId: "l36", flightTeeId: null },
  ];

  for (const allowance of ALLOWANCES) {
    it(`${allowance}%: he plays off the allowance of his Course Handicap, she off hers plus 2`, () => {
      const map = courseHandicapMap(field, teeRatingsOf([men, ladies]), "m35", 18, "own", field);
      const nHim = numer(109, 6820, 7000, 147);
      const nHer = numer(116, 7180, 7200, 224);
      expect(map.parStrokes("him")).toBe(0);
      expect(map.parStrokes("her")).toBe(2);
      expect(map.get("him")).toBe(halfUp(nHim, 11300));
      expect(map.get("her")).toBe(halfUp(nHer, 11300));
      expect(roundPlayingHandicap(map.exact("him")!, allowance, map.parStrokes("him"))).toBe(halfUp(allowance * nHim, 1130000));
      expect(roundPlayingHandicap(map.exact("her")!, allowance, map.parStrokes("her"))).toBe(halfUp(allowance * nHer, 1130000) + 2);
    });
  }
});
