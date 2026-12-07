import { describe, it, expect } from "vitest";
import {
  courseHandicapMap,
  indexForHoles,
  playingHandicapFrom,
  wholeStrokes,
  type TeeRating,
} from "../domain/handicap";

/**
 * A NINE-HOLE ROUND HALVES THE INDEX AND ROUNDS IT TO A TENTH (Rule 6.1b), AND A PLUS FIGURE
 * ROUNDS TOWARDS THE LARGER NUMBER (Rule 5.1c, Appendix C).
 *
 * Rules of Handicapping (2024), Rule 6.1b: for a nine-hole round the Course Handicap is
 * (Handicap Index / 2, ROUNDED TO THE NEAREST TENTH) x (Slope / 113) + (9-hole Course Rating -
 * 9-hole par), and rounding to a whole number is the final step. Until 6 Dec 2026 `indexForHoles`
 * kept the half index unrounded "on purpose" (a comment defended it), so a player with an
 * odd-tenth index was a stroke out in about one nine-hole round in eighteen. The Golf Pro's
 * ruling of 6 Dec 2026 (C2) is the source of every worked figure below.
 *
 * Every expectation here is worked from the Rule in WHOLE NUMBERS, by a route the code does not
 * take: an index is a whole number of tenths, its half is that number halved by its parity (an
 * odd count of tenths goes up to the next tenth, towards the larger number), and a nine-hole
 * course handicap is an exact count of 2,260ths of a stroke.
 */

/** Half an index of `t` tenths, rounded to the nearest tenth, .05 towards the larger number. */
function halfTenthsByTheRule(t: number): number {
  return t % 2 === 0 ? t / 2 : (t + 1) / 2;
}

/**
 * Rule 6.1b then 6.2a, over nine holes of an eighteen-hole set (rating and par halved), at an
 * allowance, rounded once at the end, a half upwards: floor((2n + d) / 2d) in whole numbers.
 *
 * (h / 10) x slope / 113 + (rating10 / 20 - par / 2), times 2,260, is
 * 2 x h x slope + (rating10 - 10 x par) x 113.
 */
function nineByTheRule(halfTenths: number, tee: TeeRating, allowancePct: number): number {
  const rating10 = Math.round(tee.courseRating * 10);
  const n = (2 * halfTenths * tee.slopeRating + (rating10 - 10 * tee.par) * 113) * allowancePct;
  const d = 226_000;
  return Math.floor((2 * n + d) / (2 * d));
}

/** What the app did until 6 Dec 2026: the half index in twentieths, never rounded. */
function nineUnrounded(t: number, tee: TeeRating, allowancePct: number): number {
  const rating10 = Math.round(tee.courseRating * 10);
  // t tenths halved is t twentieths; twice that over 2,260 is t x slope.
  const n = (t * tee.slopeRating + (rating10 - 10 * tee.par) * 113) * allowancePct;
  const d = 226_000;
  return Math.floor((2 * n + d) / (2 * d));
}

/** The app's nine-hole playing handicap for one index, through the field's own map. */
function appNine(index: number, tee: TeeRating, allowancePct: number): number {
  const tees = new Map([["t", { ...tee, courseId: "c" }]]);
  const map = courseHandicapMap([{ id: "p", handicap: index, flightTeeId: null }], tees, "t", 9, "one");
  return playingHandicapFrom(map.exact("p")!, allowancePct);
}

const RULING_4: TeeRating = { courseRating: 69.4, slopeRating: 124, par: 72 };
const RULING_5: TeeRating = { courseRating: 71.0, slopeRating: 113, par: 72 };

describe("Rule 6.1b: the half index is rounded to the nearest tenth", () => {
  it("halves the ruling's indexes to a tenth, .05 upwards", () => {
    expect(indexForHoles(10.5, "18", 9)).toBe(5.3); // 5.25
    expect(indexForHoles(9.9, "18", 9)).toBe(5.0); // 4.95
    expect(indexForHoles(18.3, "18", 9)).toBe(9.2); // 9.15
    expect(indexForHoles(13, "18", 9)).toBe(6.5); // an even count of tenths is exact already
    expect(indexForHoles(0.1, "18", 9)).toBe(0.1); // 0.05 goes up
    expect(indexForHoles(10.5, undefined, 9)).toBe(5.3); // no type is an eighteen-hole index
  });

  it("moves a plus half index towards nought, as Rule 5.1c rounds a plus figure", () => {
    expect(indexForHoles(-2.1, "18", 9)).toBe(-1.0); // -1.05
    expect(indexForHoles(-2.3, "18", 9)).toBe(-1.1); // -1.15
    // Plus 0.1 halves to -0.05, which is nought: and nought, never "-0".
    expect(Object.is(indexForHoles(-0.1, "18", 9), 0)).toBe(true);
    expect(Object.is(indexForHoles(-0, "18", 9), 0)).toBe(true);
  });

  it("leaves an eighteen-hole round and a nine-hole index as they were", () => {
    expect(indexForHoles(10.5, "18", 18)).toBe(10.5);
    expect(indexForHoles(-2.1, "18", 18)).toBe(-2.1);
    expect(indexForHoles(7.3, "9", 9)).toBe(7.3);
    expect(indexForHoles(7.3, "9", 18)).toBe(14.6);
  });

  it("agrees with the Rule for every tenth from plus 5.0 to 54.0", () => {
    const wrong: string[] = [];
    for (let t = -50; t <= 540; t += 1) {
      const got = indexForHoles(t / 10, "18", 9);
      const want = halfTenthsByTheRule(t) / 10;
      if (!Object.is(got, want === 0 ? 0 : want)) wrong.push(`${t / 10}: ${got}, Rule ${want}`);
    }
    expect(wrong.slice(0, 10)).toEqual([]);
  });

  it("CONTROL: a plain half differs from the Rule for every odd tenth and no even one", () => {
    let odd = 0;
    for (let t = -50; t <= 540; t += 1) {
      const differs = t / 20 !== halfTenthsByTheRule(t) / 10;
      expect(differs, `${t / 10}`).toBe(t % 2 !== 0);
      if (differs) odd += 1;
    }
    expect(odd).toBe(295);
  });
});

describe("nine-hole playing handicaps, worked from the ruling", () => {
  it("10.5 on 69.4 / 124 / par 72 over nine plays 5 (4 before)", () => {
    // 5.3 x 124 / 113 = 5.815929; + (34.7 - 36) = 4.515929, so 5.
    expect(nineByTheRule(53, RULING_4, 100)).toBe(5);
    expect(nineUnrounded(105, RULING_4, 100)).toBe(4);
    expect(appNine(10.5, RULING_4, 100)).toBe(5);
  });

  it("9.9 on 71.0 / 113 / par 72 over nine plays 5 (4 before)", () => {
    // 5.0 + (35.5 - 36) = 4.5, so 5.
    expect(nineByTheRule(50, RULING_5, 100)).toBe(5);
    expect(nineUnrounded(99, RULING_5, 100)).toBe(4);
    expect(appNine(9.9, RULING_5, 100)).toBe(5);
  });

  it("12.5 on the same tees at 95% plays 6 (5 before)", () => {
    // 6.3 - 0.5 = 5.8; x 0.95 = 5.51, so 6.
    expect(nineByTheRule(63, RULING_5, 95)).toBe(6);
    expect(nineUnrounded(125, RULING_5, 95)).toBe(5);
    expect(appNine(12.5, RULING_5, 95)).toBe(6);
  });

  it("plus 2.1 on the same tees plays plus 1 (plus 2 before)", () => {
    // -1.0 - 0.5 = -1.5, so -1: plus 1.
    expect(nineByTheRule(-10, RULING_5, 100)).toBe(-1);
    expect(nineUnrounded(-21, RULING_5, 100)).toBe(-2);
    expect(appNine(-2.1, RULING_5, 100)).toBe(-1);
  });

  it("18.3 on 69.4 / 124 / par 72 at 95% stays 8 (the audit's case 4: right result, now by the Rule's route)", () => {
    // 9.2 x 124 / 113 = 10.095575; - 1.3 = 8.795575; x 0.95 = 8.355796, so 8.
    expect(nineByTheRule(92, RULING_4, 95)).toBe(8);
    expect(appNine(18.3, RULING_4, 95)).toBe(8);
  });
});

describe("every index a golfer can hold, over nine holes, on every set of tees", () => {
  const TEES: TeeRating[] = [
    RULING_4,
    RULING_5,
    { courseRating: 71.0, slopeRating: 125, par: 71 },
    { courseRating: 74.9, slopeRating: 148, par: 72 },
    { courseRating: 67.3, slopeRating: 104, par: 70 },
  ];
  const ALLOWANCES = [100, 95, 90, 85];

  it("agrees with the Rule worked in whole numbers, through the field's own map", () => {
    const wrong: string[] = [];
    let checked = 0;
    let changed = 0;
    for (const tee of TEES) {
      const tees = new Map([["t", { ...tee, courseId: "c" }]]);
      const field = [];
      for (let t = -50; t <= 540; t += 1) field.push({ id: String(t), handicap: t / 10, flightTeeId: null });
      const map = courseHandicapMap(field, tees, "t", 9, "one");
      for (const allowance of ALLOWANCES) {
        for (let t = -50; t <= 540; t += 1) {
          const got = playingHandicapFrom(map.exact(String(t))!, allowance);
          const want = nineByTheRule(halfTenthsByTheRule(t), tee, allowance);
          checked += 1;
          if (got !== want) wrong.push(`${t / 10} off ${tee.courseRating}/${tee.slopeRating} at ${allowance}%: ${got}, Rule ${want}`);
          if (nineUnrounded(t, tee, allowance) !== want) {
            changed += 1;
            // Only an odd-tenth index can be moved by rounding its half.
            expect(t % 2, `${t / 10} changed though its half is exact`).not.toBe(0);
          }
        }
      }
    }
    expect(checked).toBe(TEES.length * ALLOWANCES.length * 591);
    expect(wrong.slice(0, 10)).toEqual([]);
    // CONTROL: the unrounded half really is a different answer for some players, or this walk
    // could not fail. The ruling measured about one odd-tenth player in eighteen.
    expect(changed).toBeGreaterThan(0);
  });
});

describe("a plus figure rounds towards the larger number (Rule 5.1c, Appendix C)", () => {
  it("wholeStrokes: a half goes up, so plus 2.5 is plus 2", () => {
    expect(wholeStrokes(-2.5)).toBe(-2);
    expect(wholeStrokes(-1.5)).toBe(-1);
    expect(wholeStrokes(-3.4)).toBe(-3);
    expect(wholeStrokes(-3.6)).toBe(-4);
    expect(wholeStrokes(2.5)).toBe(3);
    expect(Object.is(wholeStrokes(-0.5), 0)).toBe(true);
  });

  it("an allowance moves a plus player up towards nought, including the rounding", () => {
    expect(playingHandicapFrom(-4, 85)).toBe(-3); // -3.4
    expect(playingHandicapFrom(-5, 90)).toBe(-4); // -4.5
    // Plus 2.5 off slope 113, rating = par, at 100%: -2.5, so plus 2.
    expect(playingHandicapFrom(-2.5, 100)).toBe(-2);
  });

  it("plus 2.3 on 71.0 / 125, par 71: plus 3 at 100%, plus 2 at 95% and 85%", () => {
    const tees = new Map([["t", { courseRating: 71.0, slopeRating: 125, par: 71, courseId: "c" }]]);
    const map = courseHandicapMap([{ id: "p", handicap: -2.3, flightTeeId: null }], tees, "t", 18, "one");
    // -2.3 x 125 / 113 = -2.544248.
    expect(playingHandicapFrom(map.exact("p")!, 100)).toBe(-3);
    expect(playingHandicapFrom(map.exact("p")!, 95)).toBe(-2); // -2.417035
    expect(playingHandicapFrom(map.exact("p")!, 85)).toBe(-2); // -2.162611
  });

  it("Appendix C/3: course handicaps +4, 16, 7 and 26 at 85% and 90%, and off the lowest at 90%", () => {
    const field = [-4, 16, 7, 26];
    expect(field.map((c) => playingHandicapFrom(c, 85))).toEqual([-3, 14, 6, 22]); // -3.4, 13.6, 5.95, 22.1
    const at90 = field.map((c) => playingHandicapFrom(c, 90)); // -3.6, 14.4, 6.3, 23.4
    expect(at90).toEqual([-4, 14, 6, 23]);
    const low = Math.min(...at90);
    expect(at90.map((p) => p - low)).toEqual([0, 18, 10, 27]);
  });
});
