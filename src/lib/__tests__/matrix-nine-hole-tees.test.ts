import { describe, it, expect } from "vitest";
import {
  courseHandicapExact,
  courseHandicapMap,
  indexForHoles,
  roundPlayingHandicap,
  NO_PAR_STROKES,
  wholeStrokes,
} from "@/lib/domain/handicap";
import { teeRatingFor, teeRatingsOf, type TeeWithCard } from "@/lib/services/handicaps";

/**
 * A NINE-HOLE ROUND OFF EVERY KIND OF TEE FIGURE, THROUGH BOTH BUILDERS OF A ROUND'S RATING (8 Dec 2026).
 *
 * Rules of Handicapping 6.1b (2024): for a nine-hole round the Course Handicap is
 *
 *     (Index / 2, to the nearest tenth, .05 up) x (Slope / 113) + (nine-hole Course Rating - nine-hole par)
 *
 * where a nine-hole rating is used where one exists, and half the eighteen-hole rating and par only
 * where none does. A set of tees in this app holds whichever figures somebody typed: an eighteen's,
 * or a nine-hole course's own published nine. Until 8 Dec 2026 `nineHoleTee` halved them all, so a
 * nine-hole rating was halved twice (a stroke short at 20.6 off 36.3 / 113 / 36) and, on a nine-hole
 * card whose par `scoredCardPar` doubles, set beside a doubled par (-8 where the Rule gives 11).
 *
 * THE INDEPENDENT ROUTE: every set's NINE-hole rating and par is written out below by hand, in
 * hundredths, from the figures on the row (no call to the code), and every half index is a literal.
 * The Course Handicap is then a count of 1/11300ths of a stroke:
 *
 *     11300 x CH9 = (half index in tenths) x 10 x Slope + 113 x (CR9 in hundredths - par9 in hundredths)
 *
 * rounded half up in whole numbers, and an allowance of a% is (a x that) over 1,130,000. Nothing here
 * shares a formula or a floating-point step with `courseHandicapExact`.
 *
 * Both builders are pressed: `teeRatingsOf` + `courseHandicapMap` (the board, score entry, print, the
 * pots) and `teeRatingFor` (`handicapsForRound`, the handicap record's differentials).
 *
 * Invented figures; no real course.
 */

const CARD_72 = new Array(18).fill(4);
const CARD_71 = [4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 4, 4, 4];
const CARD_54 = new Array(18).fill(3);
const NINE_36 = [4, 4, 3, 5, 4, 4, 3, 5, 4];
const NINE_27 = new Array(9).fill(3);

interface NineSet {
  id: string;
  what: string;
  courseRating: number;
  slope: number;
  typedPar: number;
  card: number[] | null;
  /** BY HAND: the nine-hole Course Rating and par in hundredths, from Rule 6.1b. */
  cr9: number;
  par9: number;
}

const SETS: NineSet[] = [
  // Eighteen-hole sets: halved, the Rule's approximation where no nine-hole rating exists.
  { id: "e72", what: "an eighteen-hole set, par-72 card", courseRating: 71.3, slope: 127, typedPar: 72, card: CARD_72, cr9: 3565, par9: 3600 },
  { id: "e71", what: "an eighteen-hole set typed 72 on a par-71 card", courseRating: 69.8, slope: 121, typedPar: 72, card: CARD_71, cr9: 3490, par9: 3550 },
  { id: "e54", what: "a par-3 eighteen", courseRating: 50.2, slope: 79, typedPar: 54, card: CARD_54, cr9: 2510, par9: 2700 },
  // Nine-hole sets: used as they are, never halved again, beside the nine's par.
  { id: "n36", what: "a nine-hole set on its nine-hole card", courseRating: 35.8, slope: 118, typedPar: 36, card: NINE_36, cr9: 3580, par9: 3600 },
  { id: "n36x2", what: "the same nine stored doubled, the old way", courseRating: 71.6, slope: 118, typedPar: 72, card: NINE_36, cr9: 3580, par9: 3600 },
  { id: "n35", what: "a nine-hole set with no card", courseRating: 34.1, slope: 109, typedPar: 35, card: null, cr9: 3410, par9: 3500 },
  { id: "n27", what: "a par-3 nine on its card", courseRating: 26.4, slope: 88, typedPar: 27, card: NINE_27, cr9: 2640, par9: 2700 },
  { id: "n36t72", what: "a nine-hole rating beside the pre-filled 72, no card", courseRating: 36.3, slope: 113, typedPar: 72, card: null, cr9: 3630, par9: 3600 },
];

/** Index (tenths), its type, and BY HAND the half index for a nine in tenths (Rule 6.1b, .05 up). */
const INDEXES: Array<{ i10: number; type: "18" | "9"; half10: number }> = [
  { i10: -14, type: "18", half10: -7 }, // plus 1.4 -> plus 0.7
  { i10: 42, type: "18", half10: 21 },
  { i10: 125, type: "18", half10: 63 }, // 6.25 -> 6.3
  { i10: 206, type: "18", half10: 103 },
  { i10: 339, type: "18", half10: 170 }, // 16.95 -> 17.0
  { i10: 83, type: "9", half10: 83 }, // a nine-hole index is already the nine's
];

const ALLOWANCES = [100, 95, 85];

/** Whole numbers, half up (toward plus infinity, as the Rules round a plus handicap of 2.5 to plus 2). */
const halfUp = (num: number, den: number) => Math.floor((2 * num + den) / (2 * den));
const numer = (s: NineSet, half10: number) => half10 * 10 * s.slope + 113 * (s.cr9 - s.par9);

/** The rows as the database gives them (`Tee.pars` a JSON string): what both builders take. */
const rows = SETS.map((s, i) => ({
  id: s.id,
  courseId: "zz-nine-course",
  name: `zz-${s.id}`,
  courseRating: s.courseRating,
  slopeRating: s.slope,
  par: s.typedPar,
  position: i,
  pars: "",
  course: { pars: s.card ? JSON.stringify(s.card) : "" },
}));
const tees: TeeWithCard[] = rows;

const players = SETS.flatMap((s) =>
  INDEXES.map((x) => ({
    id: `${s.id}:${x.i10}:${x.type}`,
    handicap: x.i10 / 10,
    handicapType: x.type,
    teeId: s.id,
    flightTeeId: null,
    set: s,
    x,
  })),
);

describe("matrix: a nine-hole round off eighteen-hole sets, nine-hole sets and nine-hole cards (Rule 6.1b)", () => {
  for (const allowance of ALLOWANCES) {
    it(`the board's builder (teeRatingsOf + courseHandicapMap), ${allowance}%`, () => {
      const map = courseHandicapMap(players, teeRatingsOf(tees), "e72", 9, "own", players);
      for (const p of players) {
        const n = numer(p.set, p.x.half10);
        const label = `${p.set.what}, index ${p.x.i10 / 10} (${p.x.type})`;
        expect(map.get(p.id), label).toBe(halfUp(n, 11300));
        // No strokes for the pars over nine (deferred-register); the allowance is of the exact figure, once.
        expect(map.parStrokes(p.id), label).toBe(0);
        expect(roundPlayingHandicap(map.exact(p.id)!, allowance, map.parStrokes(p.id)), label).toBe(halfUp(allowance * n, 1130000));
      }
    });

    it(`handicapsForRound's builder (teeRatingFor), ${allowance}%`, () => {
      for (const p of players) {
        const n = numer(p.set, p.x.half10);
        const label = `${p.set.what}, index ${p.x.i10 / 10} (${p.x.type})`;
        const rating = teeRatingFor(rows.find((t) => t.id === p.set.id)!, 9);
        const exact = courseHandicapExact(indexForHoles(p.handicap, p.handicapType, 9), rating);
        expect(wholeStrokes(exact), label).toBe(halfUp(n, 11300));
        expect(roundPlayingHandicap(exact, allowance, NO_PAR_STROKES), label).toBe(halfUp(allowance * n, 1130000));
      }
    });
  }

  it("one nine stored two ways (its own 35.8 / 36, or doubled 71.6 / 72) prices every player alike", () => {
    const map = courseHandicapMap(players, teeRatingsOf(tees), "e72", 9, "own", players);
    for (const x of INDEXES) {
      expect(map.exact(`n36:${x.i10}:${x.type}`)).toBeCloseTo(map.exact(`n36x2:${x.i10}:${x.type}`)!, 9);
    }
  });

  it("the fixture can tell the defect: a nine-hole set halved again would be strokes away from the Rule", () => {
    // 20.6 off n36 by hand: 10.3 x 118/113 + (35.8 - 36) = 10.556 -> 11; halved again (17.9 / 18) it is
    // 10.656 -> 11 too. So one row cannot tell, and the cell asks that some row of the fixture can.
    const halvedAgain = (s: NineSet, half10: number) => half10 * 10 * s.slope + 113 * (s.cr9 / 2 - s.par9 / 2);
    const nineSets = SETS.filter((s) => s.id.startsWith("n") && s.id !== "n36x2");
    const differs = nineSets.flatMap((s) => INDEXES.filter((x) => halfUp(numer(s, x.half10), 11300) !== halfUp(halvedAgain(s, x.half10), 11300)));
    expect(differs.length).toBeGreaterThan(0);
  });
});

describe("matrix: an EIGHTEEN-hole round off a nine-hole set (seen 8 Dec 2026, not fixed here)", () => {
  /**
   * Rule 6.1b's other half: a nine-hole course played twice is an eighteen of twice the nine's rating
   * and par, at the nine's slope. 20.6 off n36 (35.8 / 118 on a par-36 card): 20.6 x 118/113 +
   * (71.6 - 72) = 21.11 -> 21. The app sets 35.8 beside the card's doubled 72: -14.69 -> -15.
   * The fix is one line in each builder (`teeRatingFor` in services/handicaps.ts, held by an open PR,
   * and the eighteen-hole branch of `courseHandicapMap`), so this reproduces it and goes red when it lands.
   */
  it.fails("FINDING: 20.6 off a nine-hole set on its nine-hole card, over eighteen, plays off 21 (the app gives -15)", () => {
    const map = courseHandicapMap(players, teeRatingsOf(tees), "e72", 18, "own", players);
    expect(map.get("n36:206:18")).toBe(21);
  });
});
