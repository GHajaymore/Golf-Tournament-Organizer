/**
 * S5: A COURSE RATING IS JUDGED AGAINST THE PAR OF THE SAME TEES (the Golf Pro's ruling, 8 Dec 2026).
 *
 * Every expectation here is worked by hand from the ruling's table, not from `teeCheck`'s route:
 * the question line is par / 9 and the refusal line par / 4.5, worked out per par below, and the
 * boundary pairs sit one tenth either side of each line.
 *
 *   par 27: question past 3.0 (24.0 .. 30.0 fit),  refuse past 6.0  (21.0 .. 33.0 not refused)
 *   par 36: question past 4.0 (32.0 .. 40.0),      refuse past 8.0  (28.0 .. 44.0)
 *   par 54: question past 6.0 (48.0 .. 60.0),      refuse past 12.0 (42.0 .. 66.0)
 *   par 70: question past 7.78 (62.3 .. 77.7 fit, 62.2 / 77.8 are 7.8 off), refuse past 15.56
 *           (54.5 / 85.5 are 15.5 off, 54.4 / 85.6 are 15.6)
 *   par 72: question past 8.0 (64.0 .. 80.0),      refuse past 16.0 (56.0 .. 88.0)
 *   par 74: question past 8.22 (65.8 .. 82.2 fit, 65.7 / 82.3 are 8.3 off), refuse past 16.44
 *           (57.6 is 16.4 off, 57.5 is 16.5) — and 90.0, only 16.0 over, is refused by the outer
 *           bound: no tee is rated 90.
 *
 * Exactly on a line is the milder answer (8.0 at par 72 is not questioned; 16.0 is questioned, not
 * refused). Invented figures only; no real course is named.
 */
import { describe, expect, it } from "vitest";
import { teeCheck, teeProblems, type TeeReason } from "../venue";

const tee = (courseRating: number, par: number, slopeRating = 128) => ({ name: "zz-White", courseRating, slopeRating, par });

/** What the rating against the par comes to: "fits", "question", or the refusal's reason. */
function verdict(courseRating: number, par: number): "fits" | "question" | TeeReason {
  const c = teeCheck(tee(courseRating, par));
  if (c.refusals.length) return c.reasons[0];
  return c.questions.length ? "question" : "fits";
}

describe("S5: the question and refusal lines scale with the par (worked by hand at six pars)", () => {
  const cells: Array<[par: number, rating: number, expected: ReturnType<typeof verdict>]> = [
    // par 27, a nine-hole par-3 course (rated about 26)
    [27, 26.0, "fits"],
    [27, 30.0, "fits"],
    [27, 30.1, "question"],
    [27, 24.0, "fits"],
    [27, 23.9, "question"],
    [27, 33.0, "question"],
    [27, 33.1, "rating-impossible"],
    [27, 21.0, "question"],
    [27, 20.9, "rating-impossible"],
    // par 36, a nine
    [36, 35.6, "fits"],
    [36, 40.0, "fits"],
    [36, 40.1, "question"],
    [36, 32.0, "fits"],
    [36, 31.9, "question"],
    [36, 44.0, "question"],
    [36, 44.1, "rating-impossible"],
    [36, 28.0, "question"],
    [36, 27.9, "rating-impossible"],
    // par 54, an eighteen-hole par-3 course (rated about 50-57; the old 55 floor refused most)
    [54, 52.0, "fits"],
    [54, 48.0, "fits"],
    [54, 47.9, "question"],
    [54, 60.0, "fits"],
    [54, 60.1, "question"],
    [54, 66.0, "question"],
    [54, 66.1, "rating-impossible"],
    [54, 42.0, "question"],
    [54, 41.9, "rating-impossible"],
    // par 70
    [70, 77.7, "fits"],
    [70, 77.8, "question"],
    [70, 62.3, "fits"],
    [70, 62.2, "question"],
    [70, 85.5, "question"],
    [70, 85.6, "rating-impossible"],
    [70, 54.5, "question"],
    [70, 54.4, "rating-impossible"],
    // par 72 (the ruling's own list)
    [72, 72.4, "fits"],
    [72, 77.0, "fits"], // men's championship tees, +5
    [72, 66.0, "fits"], // women's forward tees, -6
    [72, 80.0, "fits"],
    [72, 80.1, "question"],
    [72, 88.0, "question"],
    [72, 88.1, "rating-impossible"],
    [72, 64.0, "fits"],
    [72, 63.9, "question"],
    [72, 56.0, "question"],
    [72, 55.9, "rating-impossible"],
    // par 74
    [74, 82.2, "fits"],
    [74, 82.3, "question"],
    [74, 65.8, "fits"],
    [74, 65.7, "question"],
    [74, 89.9, "question"],
    [74, 90.0, "rating-impossible"], // the outer bound, not the difference (16.0 < 16.44)
    [74, 57.6, "question"],
    [74, 57.5, "rating-impossible"],
  ];
  it.each(cells)("par %s, Course Rating %s: %s", (par, rating, expected) => {
    expect(verdict(rating, par)).toBe(expected);
  });
});

describe("S5: the ruling's words", () => {
  it("questions a rating 9.4 over par 72, and says most tees are within 8", () => {
    const c = teeCheck(tee(81.4, 72));
    expect(c.refusals).toEqual([]);
    expect(c.questions).toEqual([
      "Check these two figures. A Course Rating of 81.4 is 9.4 strokes over par 72. Most tees are within 8. Look at the scorecard for these tees.",
    ]);
  });

  it("says 'under' below par, and 'within' is par / 9 to a whole stroke (4 at 36, 6 at 54, 8 at 70)", () => {
    expect(teeCheck(tee(62.8, 72)).questions[0]).toContain("A Course Rating of 62.8 is 9.2 strokes under par 72.");
    expect(teeCheck(tee(40.5, 36)).questions[0]).toContain("4.5 strokes over par 36. Most tees are within 4.");
    expect(teeCheck(tee(47.0, 54)).questions[0]).toContain("7.0 strokes under par 54. Most tees are within 6.");
    expect(teeCheck(tee(78.4, 70)).questions[0]).toContain("8.4 strokes over par 70. Most tees are within 8.");
  });

  it("refuses a nine-hole rating against an eighteen-hole par in its own words", () => {
    expect(teeCheck(tee(35.2, 72)).refusals).toEqual([
      "A Course Rating of 35.2 looks like a nine-hole rating, and par 72 is for eighteen holes. Type both for the same holes.",
    ]);
  });

  it("refuses an eighteen-hole rating against a nine-hole par in its own words", () => {
    expect(teeCheck(tee(70.4, 36)).refusals).toEqual([
      "A Course Rating of 70.4 looks like an eighteen-hole rating, and par 36 is for nine holes. Type both for the same holes.",
    ]);
  });

  it("refuses anything else past the line as two figures that can't both be right", () => {
    expect(teeCheck(tee(88.5, 72)).refusals).toEqual([
      "A Course Rating of 88.5 and par 72 can't both be right for one set of tees. Check both on the scorecard.",
    ]);
  });
});

describe("S5: slope, and a tee not rated yet", () => {
  it("accepts 0 and 0 as 'not rated yet', with nothing to ask", () => {
    expect(teeCheck(tee(0, 72, 0))).toEqual({ refusals: [], questions: [], reasons: [] });
    expect(teeProblems(tee(0, 36, 0))).toEqual([]);
  });

  it("refuses one of the pair without the other", () => {
    expect(teeCheck(tee(71.3, 72, 0)).reasons).toEqual(["rating-without-slope"]);
    expect(teeCheck(tee(0, 72, 128)).reasons).toEqual(["slope-without-rating"]);
  });

  it("keeps slope at 55 to 155, in the existing words", () => {
    expect(teeProblems(tee(71.3, 72, 55))).toEqual([]);
    expect(teeProblems(tee(71.3, 72, 155))).toEqual([]);
    expect(teeProblems(tee(71.3, 72, 54))).toEqual([
      "Slope Rating is between 55 and 155 (113 is standard). Leave it at 0 if you don't have it yet.",
    ]);
    expect(teeCheck(tee(71.3, 72, 156)).reasons).toEqual(["slope-range"]);
  });

  it("drops the absolute floors: a nine's 35.6 and a par-3 course's 52.0 are not refused", () => {
    expect(teeProblems(tee(35.6, 36))).toEqual([]);
    expect(teeProblems(tee(52.0, 54))).toEqual([]);
  });
});

describe("S5: teeProblems is teeCheck's refusals, never its questions", () => {
  it("lets a questioned tee through teeProblems (the caller asks the question), and stops a refused one", () => {
    expect(teeCheck(tee(81.4, 72)).questions).toHaveLength(1);
    expect(teeProblems(tee(81.4, 72))).toEqual([]);
    expect(teeProblems(tee(88.5, 72))).toHaveLength(1);
  });

  it("the count script's CONTROL row (35.2 / 128 / 72) lands in the refuse bucket", () => {
    // `scripts/count-tee-ratings-against-par.ts` asserts the same row before it reports a count.
    expect(teeCheck({ name: "zz-control", courseRating: 35.2, slopeRating: 128, par: 72 }).reasons).toEqual([
      "nine-against-eighteen",
    ]);
  });
});
