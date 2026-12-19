import { describe, it, expect } from "vitest";
import {
  CourseHandicaps,
  NO_PAR_STROKES,
  clampSlope,
  courseHandicap,
  courseHandicapExact,
  courseHandicapMap,
  explainHandicap,
  holesPlayed,
  indexForHoles,
  isRated,
  isRatedSet,
  isWoman,
  ladiesTeeFor,
  ladiesTeeOn,
  nineHoleTee,
  playingHandicapFrom,
  roundPlayingHandicap,
  teeIdFor,
  teeIsForWomen,
  wholeStrokes,
  type IndexHolder,
  type TeeRating,
} from "../handicap";

/**
 * Mutants of `domain/handicap.ts` that the rest of the suite left standing (J49-c).
 *
 * Every figure is worked by hand from the Rules of Handicapping (Rule 6.1 the Course
 * Handicap, 6.1b nine holes, 6.2a the allowance taken of the UNROUNDED figure and
 * rounded once, .5 upwards, 6.2b strokes for tees of a higher par), with decimal
 * indexes and plus indexes (a plus index is held here as a negative number, as the
 * roster holds it). The figures are written out as sums beside each case so that
 * nothing here is read back from the code under test.
 */

const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 9);

describe("the Course Handicap before it is rounded (Rule 6.1)", () => {
  it("is index x slope/113 + (rating - par): 10.0 off 72.4 / 113 / par 72 is 10.4", () => {
    // 10.0 x 113/113 = 10.0; + (72.4 - 72) = +0.4
    close(courseHandicapExact(10, { courseRating: 72.4, slopeRating: 113, par: 72 }), 10.4);
  });

  it("scales a decimal index by the slope: 8.6 off 71.0 / 125 / par 71 is 1075 / 113 = 9.5133", () => {
    // 8.6 x 125 = 1075; 1075 / 113 = 9.51327...; rating - par = 0
    close(courseHandicapExact(8.6, { courseRating: 71, slopeRating: 125, par: 71 }), 1075 / 113);
    expect(courseHandicap(8.6, { courseRating: 71, slopeRating: 125, par: 71 })).toBe(10);
  });

  it("takes a rating BELOW par off a plus index: +2.3 off 70.1 / 130 / par 72", () => {
    // -2.3 x 130/113 = -2.6460...; 70.1 - 72 = -1.9; total -4.5460...
    close(courseHandicapExact(-2.3, { courseRating: 70.1, slopeRating: 130, par: 72 }), (-2.3 * 130) / 113 - 1.9);
  });

  it("adds the rating term only when a rating AND a par are both given", () => {
    // A rating with no par is not "rating - 0": 72.4 would swamp the index.
    close(courseHandicapExact(10, { courseRating: 72.4, slopeRating: 113 }), 10);
    // A par with no rating is not "0 - par".
    close(courseHandicapExact(10, { par: 72, slopeRating: 113 }), 10);
    // A zero rating or a zero par is no rating.
    close(courseHandicapExact(10, { courseRating: 0, slopeRating: 113, par: 72 }), 10);
    close(courseHandicapExact(10, { courseRating: 72.4, slopeRating: 113, par: 0 }), 10);
    // Neither a rating nor a par that is not a number is read.
    close(courseHandicapExact(10, { courseRating: Number.NaN, slopeRating: 113, par: 72 }), 10);
    close(courseHandicapExact(10, { courseRating: 72.4, slopeRating: 113, par: Number.NaN }), 10);
  });

  it("returns the index unchanged, unrounded, where the tees carry no slope", () => {
    expect(courseHandicapExact(12.4, null)).toBe(12.4);
    expect(courseHandicapExact(12.4, undefined)).toBe(12.4);
    expect(courseHandicapExact(12.4, {})).toBe(12.4);
    expect(courseHandicapExact(12.4, { slopeRating: 0, courseRating: 72, par: 70 })).toBe(12.4);
    expect(courseHandicapExact(12.4, { slopeRating: Number.NaN, courseRating: 72, par: 70 })).toBe(12.4);
    // The rating term does not ride along without a slope.
    expect(courseHandicapExact(12.4, { courseRating: 72, par: 70 })).toBe(12.4);
    expect(courseHandicapExact(-1.5, null)).toBe(-1.5);
  });

  it("is nought for an index that is not a number", () => {
    expect(courseHandicapExact(Number.NaN, { courseRating: 72, slopeRating: 113, par: 72 })).toBe(0);
    expect(courseHandicapExact(Number.POSITIVE_INFINITY, null)).toBe(0);
    expect(courseHandicapExact(Number.NEGATIVE_INFINITY, { slopeRating: 113 })).toBe(0);
  });

  it("clamps an out-of-range slope before it scales: 10.0 at slope 200 is read at 155", () => {
    close(courseHandicapExact(10, { slopeRating: 200 }), (10 * 155) / 113);
    close(courseHandicapExact(10, { slopeRating: 20 }), (10 * 55) / 113);
    close(courseHandicapExact(10, { slopeRating: -5 }), (10 * 55) / 113);
  });

  it("courseHandicap is that figure rounded once, .5 up", () => {
    // 11.3 x 125/113 = 12.5 exactly in arithmetic; the machine may hold 12.499999999999998.
    expect(courseHandicap(11.3, { slopeRating: 125 })).toBe(13);
    // A plus handicap of 2.5 is plus 2 (Rule 6.1: .5 to the larger number).
    expect(courseHandicap(-2.5, null)).toBe(-2);
    expect(courseHandicap(-2.6, null)).toBe(-3);
  });
});

describe("rounding to a whole stroke (Rule 6.1, .5 towards the larger number)", () => {
  it.each([
    [12.5, 13],
    [12.4, 12],
    [12.6, 13],
    [0.5, 1],
    [0.49, 0],
    [-0.4, 0],
    [-0.5, 0],
    [-0.51, -1],
    [-2.5, -2],
    [-2.51, -3],
    [-3.5, -3],
    [36, 36],
  ])("%s is %s", (given, expected) => {
    expect(wholeStrokes(given)).toBe(expected);
  });

  it("holds a half that arithmetic makes and the machine misses", () => {
    expect(wholeStrokes(12.499999999999998)).toBe(13);
    expect(wholeStrokes(-2.5000000000000004)).toBe(-2);
  });

  it("never answers -0, and answers nought for a figure that is not a number", () => {
    expect(Object.is(wholeStrokes(-0.4), 0)).toBe(true);
    expect(Object.is(wholeStrokes(-0), 0)).toBe(true);
    expect(Object.is(wholeStrokes(0), 0)).toBe(true);
    expect(wholeStrokes(Number.NaN)).toBe(0);
    expect(wholeStrokes(Number.POSITIVE_INFINITY)).toBe(0);
    expect(wholeStrokes(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("the published slope range", () => {
  it.each([
    [54, 55],
    [55, 55],
    [56, 56],
    [113, 113],
    [154, 154],
    [155, 155],
    [156, 155],
    [Number.NaN, 113],
    [Number.POSITIVE_INFINITY, 113],
    [Number.NEGATIVE_INFINITY, 113],
  ])("a slope of %s is read as %s", (given, expected) => {
    expect(clampSlope(given)).toBe(expected);
  });
});

describe("the allowance is taken of the exact figure and rounded once (Rule 6.2a)", () => {
  it("USGA's example: 8.6 and 10.3 off 71.0 / 125, par 71, at 85% play off 8 and 10", () => {
    // 8.6 x 125/113 = 9.5133 x 0.85 = 8.086 -> 8;  10.3 x 125/113 = 11.3938 x 0.85 = 9.684 -> 10.
    // Taking 85% of the ROUNDED 10 and 11 gives 8.5 -> 9 and 9.35 -> 9: both the same.
    const tee = { courseRating: 71, slopeRating: 125, par: 71 };
    expect(playingHandicapFrom(courseHandicapExact(8.6, tee), 85)).toBe(8);
    expect(playingHandicapFrom(courseHandicapExact(10.3, tee), 85)).toBe(10);
  });

  it.each([
    [10, 95, 10], // 9.5 -> 10 (.5 up)
    [-10, 95, -9], // -9.5 -> -9 (.5 towards the larger number)
    [15.4, 95, 15], // 14.63 -> 15
    [15.4, 100, 15],
    [20, 50, 10],
    [-2, 95, -2], // -1.9 -> -2
    [-2.6, 95, -2], // -2.47 -> -2
    [0, 95, 0],
  ])("a course handicap of %s at %s%% plays off %s", (exact, pct, expected) => {
    expect(playingHandicapFrom(exact, pct)).toBe(expected);
  });

  it("adds the strokes for tees of a higher par AFTER the allowance, never before (Rule 6.2b)", () => {
    // 10.0 at 95% = 9.5 -> 10, + 1 for a par one higher = 11. (Allowance of 11.0 would be 10.45 -> 10.)
    expect(roundPlayingHandicap(10, 95, 1)).toBe(11);
    expect(roundPlayingHandicap(10, 95, NO_PAR_STROKES)).toBe(10);
    expect(roundPlayingHandicap(-10, 95, 2)).toBe(-7);
    expect(NO_PAR_STROKES).toBe(0);
  });
});

describe("a nine-hole set of tees and which tees are rated", () => {
  it("halves rating and par, and keeps the slope", () => {
    expect(nineHoleTee({ courseRating: 71.4, slopeRating: 125, par: 72 })).toEqual({
      courseRating: 35.7,
      slopeRating: 125,
      par: 36,
    });
  });

  it.each([
    [{ slopeRating: 113 }, true],
    [{ slopeRating: 1 }, true],
    [{ slopeRating: 0 }, false],
    [{ slopeRating: -1 }, false],
    [{ slopeRating: Number.NaN }, false],
    [{ courseRating: 72, par: 72 }, false],
    [{}, false],
    [null, false],
    [undefined, false],
  ])("%j is rated: %s", (tee, expected) => {
    expect(isRated(tee as Partial<TeeRating> | null | undefined)).toBe(expected);
  });
});

describe("the arithmetic in words", () => {
  const usga = { courseRating: 71, slopeRating: 125, par: 71 };

  it("shows the unrounded figure, the course handicap and the allowance", () => {
    // 8.6 x 125/113 = 9.51 (to two places), a course handicap of 10; 85% of 9.51327 = 8.09 -> 8
    expect(explainHandicap(8.6, usga, 85)).toEqual({
      index: 8.6,
      courseHandicap: 10,
      playingHandicap: 8,
      rated: true,
      detail: "Index 8.6 × (125 ÷ 113) + (71 − 71) = 9.51, a course handicap of 10; 85% of 9.51 = 8 playing handicap",
    });
  });

  it("at 100% says only the course handicap", () => {
    const e = explainHandicap(8.6, usga, 100);
    expect(e.detail).toBe("Index 8.6 × (125 ÷ 113) + (71 − 71) = 10 course handicap");
    expect(e.playingHandicap).toBe(10);
  });

  it("names the slope it used when the one given was out of range", () => {
    // 10 x 155/113 = 13.72 -> 14
    const e = explainHandicap(10, { courseRating: 70, slopeRating: 200, par: 72 }, 100);
    expect(e.detail).toBe("Index 10 × (155 ÷ 113) + (70 − 72) = 12 course handicap");
    expect(e.courseHandicap).toBe(12);
  });

  it("leaves the rating clause out when the tees give no rating or no par", () => {
    expect(explainHandicap(10, { slopeRating: 113 }, 100).detail).toBe("Index 10 × (113 ÷ 113) = 10 course handicap");
    expect(explainHandicap(10, { slopeRating: 113, courseRating: 72 }, 100).detail).toBe(
      "Index 10 × (113 ÷ 113) = 10 course handicap",
    );
    expect(explainHandicap(10, { slopeRating: 113, par: 72 }, 100).detail).toBe(
      "Index 10 × (113 ÷ 113) = 10 course handicap",
    );
  });

  it("says plainly that tees with no rating use the index as it is", () => {
    // 12.4 at 90% = 11.16 -> 11; the index itself rounds to 12
    expect(explainHandicap(12.4, null, 100)).toEqual({
      index: 12.4,
      courseHandicap: 12,
      playingHandicap: 12,
      rated: false,
      detail: "No course rating for these tees, so the index of 12.4 is used as-is",
    });
    const at90 = explainHandicap(12.4, { slopeRating: 0 }, 90);
    expect(at90.detail).toBe("No course rating for these tees, so the index of 12.4 is used as-is, at 90% = 11");
    expect(at90.playingHandicap).toBe(11);
    expect(at90.rated).toBe(false);
  });
});

describe("the index for the holes being played (Rule 6.1b)", () => {
  it("leaves an eighteen-hole index alone for eighteen holes, and doubles a nine-hole one", () => {
    expect(indexForHoles(10.4, undefined, 18)).toBe(10.4);
    expect(indexForHoles(10.4, "18", 18)).toBe(10.4);
    close(indexForHoles(9.4, "9", 18), 18.8);
    expect(indexForHoles(-2.1, "9", 18)).toBeCloseTo(-4.2, 9);
  });

  it("leaves a nine-hole index alone for nine holes", () => {
    expect(indexForHoles(5.3, "9", 9)).toBe(5.3);
    expect(indexForHoles(-1.2, "9", 9)).toBe(-1.2);
  });

  it("is nought for an index that is not a number, whichever the length", () => {
    expect(indexForHoles(Number.NaN, undefined, 18)).toBe(0);
    expect(indexForHoles(Number.NaN, undefined, 9)).toBe(0);
    expect(indexForHoles(Number.POSITIVE_INFINITY, "9", 18)).toBe(0);
  });

  it.each([
    // [18-hole index, expected 9-hole index]: half, to the nearest tenth, .05 to the LARGER number.
    [10.4, 5.2], // 5.20
    [10.5, 5.3], // 5.25 -> 5.3
    [10.6, 5.3], // 5.30
    [10.7, 5.4], // 5.35 -> 5.4
    [0.1, 0.1], // 0.05 -> 0.1
    [0.2, 0.1],
    [0, 0],
    [36, 18],
    [-0.1, 0], // -0.05 -> nought, towards the larger number
    [-0.2, -0.1],
    [-2.1, -1], // plus 2.1 -> plus 1.0, not plus 1.1 (Rule 5.1c)
    [-2.3, -1.1], // -1.15 -> -1.1
    [-2.4, -1.2],
  ])("a nine-hole round for an 18-hole index of %s uses %s", (given, expected) => {
    expect(indexForHoles(given, undefined, 9)).toBeCloseTo(expected, 9);
  });

  it("never answers -0", () => {
    expect(Object.is(indexForHoles(-0.1, undefined, 9), 0)).toBe(true);
    expect(Object.is(indexForHoles(0, undefined, 9), 0)).toBe(true);
  });

  it("a nine is only ever 9 or 18 holes", () => {
    expect(holesPlayed(9)).toBe(9);
    expect(holesPlayed(18)).toBe(18);
    expect(holesPlayed(12)).toBe(18);
    expect(holesPlayed(0)).toBe(18);
    expect(holesPlayed(null)).toBe(18);
    expect(holesPlayed(undefined)).toBe(18);
  });
});

describe("which tees a player is scored off", () => {
  const everywhere = () => true;
  const nowhere = () => false;

  it("one set for the whole field: the round's set, whatever anybody's record says", () => {
    expect(teeIdFor("one", "mine", "flight", "round", everywhere, "ladies")).toBe("round");
    expect(teeIdFor("one", null, null, null, everywhere, null)).toBe("");
  });

  it("by division: the flight's set, then the ladies', then the round's; a player's own is not read", () => {
    expect(teeIdFor("flight", "mine", "flight", "round", everywhere, "ladies")).toBe("flight");
    expect(teeIdFor("flight", "mine", null, "round", everywhere, "ladies")).toBe("ladies");
    expect(teeIdFor("flight", "mine", undefined, "round", everywhere, "ladies")).toBe("ladies");
    expect(teeIdFor("flight", "mine", null, "round", everywhere, null)).toBe("round");
    expect(teeIdFor("flight", "mine", null, null, everywhere, null)).toBe("");
    expect(teeIdFor("flight", null, "", "round", everywhere, null)).toBe("round");
  });

  it("anything else (own): the player's, then the flight's, then the ladies', then the round's", () => {
    expect(teeIdFor("own", "mine", "flight", "round", everywhere, "ladies")).toBe("mine");
    expect(teeIdFor("own", null, "flight", "round", everywhere, "ladies")).toBe("flight");
    expect(teeIdFor("own", undefined, "flight", "round", everywhere, "ladies")).toBe("flight");
    expect(teeIdFor("own", null, null, "round", everywhere, "ladies")).toBe("ladies");
    expect(teeIdFor("own", "", "", "round", everywhere, null)).toBe("round");
    expect(teeIdFor("own", null, null, null, everywhere, null)).toBe("");
    expect(teeIdFor("something else", "mine", "flight", "round", everywhere, "ladies")).toBe("mine");
  });

  it("steps past a rung that is not on this course, but never filters the round's own set", () => {
    const only = (...ids: string[]) => (id: string) => ids.includes(id);
    expect(teeIdFor("own", "mine", "flight", "round", only("flight"), "ladies")).toBe("flight");
    expect(teeIdFor("own", "mine", "flight", "round", only("ladies"), "ladies")).toBe("ladies");
    expect(teeIdFor("own", "mine", "flight", "round", nowhere, "ladies")).toBe("round");
    expect(teeIdFor("flight", "mine", "flight", "round", only("mine"), "ladies")).toBe("round");
    expect(teeIdFor("flight", "mine", "flight", "round", only("ladies"), "ladies")).toBe("ladies");
  });
});

describe("who is a woman, and which set is the ladies'", () => {
  it.each(["f", "F", "w", "W", "female", "Female", "FEMALE", "woman", "women", "lady", "Ladies", "girl", "Girls", " f ", "\tLadies\n"])(
    "%j is a woman",
    (g) => {
      expect(isWoman(g)).toBe(true);
      expect(teeIsForWomen(g)).toBe(true);
    },
  );

  it.each(["m", "male", "man", "men", "", " ", "fem", "xf", "fx", "ff", "femalee", "mixed", "x", "other", "f m"])(
    "%j is not known to be",
    (g) => {
      expect(isWoman(g)).toBe(false);
    },
  );

  it("a blank or missing gender is not a woman", () => {
    expect(isWoman(null)).toBe(false);
    expect(isWoman(undefined)).toBe(false);
    expect(teeIsForWomen(null)).toBe(false);
  });

  it("the ladies' set is the one with the lowest rating at THIS course; a tie goes to the later", () => {
    const tees = new Map<string, { courseId?: string; gender?: string | null; courseRating: number; slopeRating: number }>([
      ["red", { courseId: "c1", gender: "F", courseRating: 68.5, slopeRating: 120 }],
      ["gold", { courseId: "c1", gender: "women", courseRating: 70.1, slopeRating: 120 }],
      ["blue", { courseId: "c1", gender: "M", courseRating: 66, slopeRating: 120 }],
      ["elsewhere", { courseId: "c2", gender: "F", courseRating: 60, slopeRating: 120 }],
      ["no-gender", { courseId: "c1", gender: null, courseRating: 50, slopeRating: 120 }],
      ["no-course", { gender: "F", courseRating: 40, slopeRating: 120 }],
    ]);
    expect(ladiesTeeOn(tees, "c1")).toBe("red");
    expect(ladiesTeeOn(tees, "c2")).toBe("elsewhere");
    expect(ladiesTeeOn(tees, "c3")).toBeNull();
    expect(ladiesTeeOn(tees, null)).toBeNull();
    expect(ladiesTeeOn(tees, undefined)).toBeNull();
    expect(ladiesTeeOn(tees, "")).toBeNull();
    expect(ladiesTeeOn(new Map(), "c1")).toBeNull();

    const tied = new Map([
      ["first", { courseId: "c1", gender: "F", courseRating: 68.5, slopeRating: 120 }],
      ["second", { courseId: "c1", gender: "F", courseRating: 68.5, slopeRating: 120 }],
    ]);
    expect(ladiesTeeOn(tied, "c1")).toBe("second");
    // A higher rating met after a lower one does not take over.
    const lowFirst = new Map([
      ["low", { courseId: "c1", gender: "F", courseRating: 67, slopeRating: 120 }],
      ["high", { courseId: "c1", gender: "F", courseRating: 69, slopeRating: 120 }],
    ]);
    expect(ladiesTeeOn(lowFirst, "c1")).toBe("low");
  });

  /**
   * A RATED SET BEATS AN UNRATED ONE, whatever the lower number says (14 Dec 2026): "not rated yet" is stored as 0,
   * which is the lowest rating there is. Three shapes of it, each met before and after the rated sets.
   */
  it.each([
    ["no figures at all", 0, 0],
    ["a slope and no rating", 0, 113],
    ["a rating and no slope", 69.0, 0],
  ])("a women's set with %s never beats a rated one, wherever it sits on the card", (_what, courseRating, slopeRating) => {
    const red = ["red", { courseId: "c1", gender: "F", courseRating: 70.4, slopeRating: 119 }] as const;
    const gold = ["gold", { courseId: "c1", gender: "F", courseRating: 72.0, slopeRating: 125 }] as const;
    const unrated = ["unrated", { courseId: "c1", gender: "F", courseRating, slopeRating }] as const;
    for (const card of [[unrated, red, gold], [red, unrated, gold], [gold, red, unrated], [gold, unrated, red]]) {
      expect(ladiesTeeOn(card, "c1"), card.map(([id]) => id).join(", ")).toBe("red");
    }
    // Alone, or the only women's set beside a rated MEN's one, she stays on it: never moved to the men's rating.
    const white = ["white", { courseId: "c1", gender: "M", courseRating: 71.4, slopeRating: 128 }] as const;
    expect(ladiesTeeOn([white, unrated], "c1")).toBe("unrated");
    expect(isRatedSet(unrated[1])).toBe(false);
    expect(isRatedSet(red[1])).toBe(true);
  });

  it("among women's sets nobody has rated, today's rule: the lowest rating, and a tie to the later", () => {
    const unrated = (id: string, courseRating: number) => [id, { courseId: "c1", gender: "F", courseRating, slopeRating: 0 }] as const;
    expect(ladiesTeeOn([unrated("first", 0), unrated("second", 0)], "c1")).toBe("second");
    expect(ladiesTeeOn([unrated("low", 68), unrated("high", 70)], "c1")).toBe("low");
    expect(ladiesTeeOn([unrated("high", 70), unrated("low", 68)], "c1")).toBe("low");
  });

  it("the ladies' set is for a woman only", () => {
    expect(ladiesTeeFor("F", "red")).toBe("red");
    expect(ladiesTeeFor("M", "red")).toBeNull();
    expect(ladiesTeeFor(null, "red")).toBeNull();
    expect(ladiesTeeFor("F", null)).toBeNull();
  });
});

describe("a field's Course Handicaps keep the exact figure beside the whole one", () => {
  it("answers the exact figure while it still rounds to the whole one, and the whole one once overwritten", () => {
    const m = new CourseHandicaps();
    m.setExact("a", 9.5133);
    expect(m.get("a")).toBe(10);
    expect(m.exact("a")).toBe(9.5133);
    m.set("a", 12);
    expect(m.exact("a")).toBe(12);
    expect(m.exact("nobody")).toBeUndefined();
    // A player with a whole number and no exact figure answers the whole number.
    m.set("b", 7);
    expect(m.exact("b")).toBe(7);
    // Plus handicap: -2.5 is plus 2.
    m.setExact("c", -2.5);
    expect(m.get("c")).toBe(-2);
    expect(m.exact("c")).toBe(-2.5);
  });

  it("keeps the card par a player's handicap was worked from, ignoring a par that is not one", () => {
    const m = new CourseHandicaps();
    expect(m.cardPar("a")).toBeNull();
    m.setCardPar("a", 72);
    expect(m.cardPar("a")).toBe(72);
    m.setCardPar("b", 0);
    m.setCardPar("c", -1);
    m.setCardPar("d", Number.NaN);
    expect(m.cardPar("b")).toBeNull();
    expect(m.cardPar("c")).toBeNull();
    expect(m.cardPar("d")).toBeNull();
    expect(m.setCardPar("e", 71)).toBe(m);
  });

  it("gives strokes for tees of a higher par than the lowest in the map (Rule 6.2b)", () => {
    const m = new CourseHandicaps();
    m.setPar("a", 71).setPar("b", 72).setPar("c", 74);
    expect(m.parStrokes("a")).toBe(0);
    expect(m.parStrokes("b")).toBe(1);
    expect(m.parStrokes("c")).toBe(3);
    expect(m.parStrokes("unknown")).toBe(0);
  });

  it("works out the lowest again when a lower par arrives later", () => {
    const m = new CourseHandicaps();
    m.setPar("a", 72);
    expect(m.parStrokes("a")).toBe(0);
    m.setPar("b", 70);
    expect(m.parStrokes("a")).toBe(2);
    expect(m.parStrokes("b")).toBe(0);
  });

  it("ignores a par that is not one", () => {
    const m = new CourseHandicaps();
    m.setPar("a", 72).setPar("b", 0).setPar("c", -5).setPar("d", Number.NaN);
    expect(m.parStrokes("b")).toBe(0);
    expect(m.parStrokes("c")).toBe(0);
    expect(m.parStrokes("d")).toBe(0);
    expect(m.parStrokes("a")).toBe(0);
    // And a par that was refused did not clear what the map had worked out.
    m.setPar("e", 73);
    expect(m.parStrokes("e")).toBe(1);
    m.setPar("f", 0);
    expect(m.parStrokes("e")).toBe(1);
  });

  it("the whole field's lowest par beats the map's own lowest", () => {
    const m = new CourseHandicaps();
    m.setPar("a", 72).setPar("b", 73);
    expect(m.parStrokes("a")).toBe(0);
    m.setFieldPars([70, 72, 73]);
    expect(m.parStrokes("a")).toBe(2);
    expect(m.parStrokes("b")).toBe(3);
  });

  it("a field with no real par leaves the map's own lowest in charge", () => {
    const m = new CourseHandicaps();
    m.setPar("a", 72).setPar("b", 73);
    m.setFieldPars([]);
    expect(m.parStrokes("b")).toBe(1);
    m.setFieldPars([0, -1, Number.NaN]);
    expect(m.parStrokes("b")).toBe(1);
    m.setFieldPars([0, 71]);
    expect(m.parStrokes("b")).toBe(2);
    expect(m.setFieldPars([72])).toBe(m);
  });

  it("gives a stroke only for a whole difference of pars", () => {
    const m = new CourseHandicaps();
    m.setPar("a", 71).setPar("b", 71.5);
    expect(m.parStrokes("b")).toBe(0);
    expect(m.parStrokes("a")).toBe(0);
  });
});

describe("a field's Course Handicaps, worked for a mixed field (courseHandicapMap)", () => {
  // Two sets at one course. Men's: 71.0 / 125, par 71. Ladies': 72.3 / 120, par 72.
  const teesById = new Map<string, TeeRating & { courseId?: string; gender?: string | null }>([
    ["men", { courseId: "c1", gender: "M", courseRating: 71, slopeRating: 125, par: 71 }],
    ["ladies", { courseId: "c1", gender: "F", courseRating: 72.3, slopeRating: 120, par: 72 }],
    ["far", { courseId: "c2", gender: "M", courseRating: 60, slopeRating: 100, par: 70 }],
  ]);
  const holder = (id: string, handicap: number, extra: Partial<IndexHolder> = {}): IndexHolder => ({
    id,
    handicap,
    flightTeeId: null,
    ...extra,
  });

  it("converts each player off their own tees: 10.0 men's, 10.0 ladies'", () => {
    // men's: 10.0 x 125/113 + (71 - 71) = 11.0619 -> 11
    // ladies': 10.0 x 120/113 + (72.3 - 72) = 10.6195 + 0.3 = 10.9195 -> 11
    const m = courseHandicapMap(
      [holder("m", 10), holder("w", 10, { gender: "F" })],
      teesById,
      "men",
      18,
      "own",
    );
    close(m.exact("m")!, 1250 / 113);
    close(m.exact("w")!, 1200 / 113 + 0.3);
    expect(m.get("m")).toBe(11);
    expect(m.get("w")).toBe(11);
    // Rule 6.2b: the ladies' set is par 72, the men's par 71, so she is given one stroke.
    expect(m.parStrokes("m")).toBe(0);
    expect(m.parStrokes("w")).toBe(1);
    expect(m.cardPar("m")).toBe(71);
    expect(m.cardPar("w")).toBe(72);
  });

  it("one set for everyone puts the woman on the round's set and gives nobody a par stroke", () => {
    const m = courseHandicapMap([holder("m", 10), holder("w", 10, { gender: "F" })], teesById, "men", 18, "one");
    close(m.exact("w")!, 1250 / 113);
    expect(m.parStrokes("w")).toBe(0);
  });

  it("a player's own tees on another course are not honoured; the round's set is", () => {
    const m = courseHandicapMap([holder("a", 10, { teeId: "far" })], teesById, "men", 18, "own");
    close(m.exact("a")!, 1250 / 113);
    // A tee this map has never heard of falls through too.
    const n = courseHandicapMap([holder("a", 10, { teeId: "ghost" })], teesById, "men", 18, "own");
    close(n.exact("a")!, 1250 / 113);
    // A player's own tee on this course wins under "own".
    const o = courseHandicapMap([holder("a", 10, { teeId: "ladies" })], teesById, "men", 18, "own");
    close(o.exact("a")!, 1200 / 113 + 0.3);
  });

  it("a tee with no course is taken on trust, and with no round's tee nothing is refused", () => {
    const loose = new Map<string, TeeRating>([
      ["a", { courseRating: 71, slopeRating: 125, par: 71 }],
      ["b", { courseRating: 72, slopeRating: 113, par: 72 }],
    ]);
    const m = courseHandicapMap([holder("p", 10, { teeId: "b" })], loose, "a", 18, "own");
    close(m.exact("p")!, 10);
    // Nothing to be on the wrong side of: the player's tee at another course is honoured.
    const n = courseHandicapMap([holder("p", 10, { teeId: "far" })], teesById, null, 18, "own");
    // 10.0 x 100/113 + (60 - 70) = 8.8496 - 10
    close(n.exact("p")!, 1000 / 113 - 10);
  });

  it("nine holes: half the index to a tenth, half the rating and par, no par strokes", () => {
    // 10.5 -> 5.3 (Rule 6.1b); men's halved: 35.5 / 125 / par 35.5, so no rating term.
    // 5.3 x 125/113 = 5.8628... -> 6.  The card par recorded is the eighteen's.
    const m = courseHandicapMap([holder("m", 10.5), holder("w", 10.5, { gender: "F" })], teesById, "men", 9, "own");
    close(m.exact("m")!, (5.3 * 125) / 113);
    // ladies' halved: 36.15 / 120 / par 36 -> 5.3 x 120/113 + 0.15
    close(m.exact("w")!, (5.3 * 120) / 113 + 0.15);
    expect(m.get("m")).toBe(6);
    expect(m.cardPar("m")).toBe(71);
    expect(m.cardPar("w")).toBe(72);
    expect(m.parStrokes("w")).toBe(0);
    expect(m.parStrokes("m")).toBe(0);
  });

  it("a nine-hole index over nine holes is used as it is", () => {
    const m = courseHandicapMap([holder("a", 5.3, { handicapType: "9" })], teesById, "men", 9, "own");
    close(m.exact("a")!, (5.3 * 125) / 113);
  });

  it("a player on no rated tees plays off the index", () => {
    const m = courseHandicapMap([holder("a", 12.4)], new Map(), null, 18, "own");
    expect(m.exact("a")).toBe(12.4);
    expect(m.get("a")).toBe(12);
    expect(m.cardPar("a")).toBeNull();
    expect(m.parStrokes("a")).toBe(0);
  });

  it("the whole field sets the lowest par, not the part this map was built for", () => {
    const women = [holder("w1", 10, { gender: "F" }), holder("w2", 20, { gender: "F" })];
    const everyone = [holder("m", 10), ...women];
    // Built for the women alone, all par 72: no difference among them.
    expect(courseHandicapMap(women, teesById, "men", 18, "own").parStrokes("w1")).toBe(0);
    // Told the field, the lowest par is the men's 71, and each woman is given the stroke.
    const m = courseHandicapMap(women, teesById, "men", 18, "own", everyone);
    expect(m.parStrokes("w1")).toBe(1);
    expect(m.parStrokes("w2")).toBe(1);
  });

  it("an empty field is an empty map", () => {
    expect(courseHandicapMap([], teesById, "men", 18, "own").size).toBe(0);
  });
});
