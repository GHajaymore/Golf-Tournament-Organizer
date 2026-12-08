/**
 * S5: A COURSE RATING IS JUDGED AGAINST THE PAR OF THE SAME TEES (the Golf Pro's ruling, 8 Dec 2026).
 *
 * Every expectation here is worked by hand from the ruling's tables, not from `teeCheck`'s route.
 * The question line is par / 9 OVER par and par / 7.2 UNDER par (the count review, 8 Dec: men's
 * forward tees at 62-64 on a par 72 are real); the refusal line is par / 4.5 either side. Worked out
 * per par below; the boundary pairs sit one tenth either side of each line.
 *
 *   par 27: fits 23.25 .. 30.0 (23.3 is 3.7 under, 23.2 is 3.8; 30.1 is 3.1 over),
 *           refuse past 6.0 (21.0 .. 33.0 not refused)
 *   par 36: fits 31.0 .. 40.0 (5.0 under, 4.0 over),   refuse past 8.0  (28.0 .. 44.0)
 *   par 54: fits 46.5 .. 60.0 (7.5 under, 6.0 over),   refuse past 12.0 (42.0 .. 66.0)
 *   par 70: fits 60.28 .. 77.78 (60.3 is 9.7 under, 60.2 is 9.8; 77.7 / 77.8 are 7.7 / 7.8 over),
 *           refuse past 15.56 (54.5 / 85.5 are 15.5 off, 54.4 / 85.6 are 15.6)
 *   par 72: fits 62.0 .. 80.0 (10.0 under, 8.0 over),  refuse past 16.0 (56.0 .. 88.0)
 *   par 74: fits 63.72 .. 82.22 (63.8 is 10.2 under, 63.7 is 10.3; 82.2 / 82.3 are 8.2 / 8.3 over),
 *           refuse past 16.44 (57.6 is 16.4 off, 57.5 is 16.5) — and 90.0, only 16.0 over, is
 *           refused by the outer bound: no tee is rated 90.
 *
 * Exactly on a line is the milder answer (8.0 over and 10.0 under at par 72 are not questioned; 16.0
 * is questioned, not refused). Invented figures only; no real course is named.
 */
import { describe, expect, it } from "vitest";
import { teeCheck, teeProblems, type TeeReason } from "../venue";
// The import's answer lives beside its count until courses.ts calls it (scripts/imported-tee.ts says why).
import { importedTee } from "../../../../scripts/imported-tee";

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
    [27, 23.9, "fits"], // questioned under par / 9; fits under par / 7.2
    [27, 23.25, "fits"], // exactly 3.75 under: on the line
    [27, 23.3, "fits"],
    [27, 23.2, "question"],
    [27, 33.0, "question"],
    [27, 33.1, "rating-impossible"],
    [27, 21.0, "question"],
    [27, 20.9, "rating-impossible"],
    // par 36, a nine
    [36, 35.6, "fits"],
    [36, 40.0, "fits"],
    [36, 40.1, "question"],
    [36, 31.9, "fits"],
    [36, 31.0, "fits"],
    [36, 30.9, "question"],
    [36, 44.0, "question"],
    [36, 44.1, "rating-impossible"],
    [36, 28.0, "question"],
    [36, 27.9, "rating-impossible"],
    // par 54, an eighteen-hole par-3 course (rated about 50-57; the old 55 floor refused most)
    [54, 52.0, "fits"],
    [54, 47.9, "fits"],
    [54, 46.5, "fits"],
    [54, 46.4, "question"],
    [54, 60.0, "fits"],
    [54, 60.1, "question"],
    [54, 66.0, "question"],
    [54, 66.1, "rating-impossible"],
    [54, 42.0, "question"],
    [54, 41.9, "rating-impossible"],
    // par 70
    [70, 77.7, "fits"],
    [70, 77.8, "question"],
    [70, 62.2, "fits"],
    [70, 60.3, "fits"],
    [70, 60.2, "question"],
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
    [72, 63.9, "fits"], // men's forward tees at 62-64 are real (the count review)
    [72, 62.0, "fits"],
    [72, 61.9, "question"],
    [72, 61.3, "question"], // 71.3 typed 61.3, still caught
    [72, 59.0, "question"], // 69.0 typed 59.0
    [72, 56.0, "question"],
    [72, 55.9, "rating-impossible"],
    // par 74
    [74, 82.2, "fits"],
    [74, 82.3, "question"],
    [74, 65.7, "fits"],
    [74, 63.8, "fits"],
    [74, 63.7, "question"],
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

  it("says 'under' below par, and 'within' is the line on the side that fired, to a whole stroke", () => {
    // Over: par / 9 (4 at 36, 8 at 70). Under: par / 7.2 (10 at 72, 5 at 36, 7.5 -> 8 at 54).
    expect(teeCheck(tee(61.5, 72)).questions[0]).toContain("A Course Rating of 61.5 is 10.5 strokes under par 72. Most tees are within 10.");
    expect(teeCheck(tee(40.5, 36)).questions[0]).toContain("4.5 strokes over par 36. Most tees are within 4.");
    expect(teeCheck(tee(30.5, 36)).questions[0]).toContain("5.5 strokes under par 36. Most tees are within 5.");
    expect(teeCheck(tee(46.0, 54)).questions[0]).toContain("8.0 strokes under par 54. Most tees are within 8.");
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

  it("the count script's SECOND control (61.9 / 120 / 72) is questioned, 10.1 under", () => {
    const c = teeCheck({ name: "zz-control-2", courseRating: 61.9, slopeRating: 120, par: 72 });
    expect(c.refusals).toEqual([]);
    expect(c.questions[0]).toContain("A Course Rating of 61.9 is 10.1 strokes under par 72. Most tees are within 10.");
  });
});

describe("S5: what the directory import does with a tee (ruling 2 and the count review)", () => {
  const card72 = { pars: [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4] }; // par 72
  const card70 = { pars: [4, 4, 3, 5, 4, 4, 3, 4, 4, 4, 4, 3, 5, 4, 4, 3, 4, 4] }; // par 70

  it("judges against the par the round is scored from: the card's, not the tee's own", () => {
    // 79.0 on a tee that says par 72 fits (+7.0); the card is par 70, and +9.0 over 70 is questioned.
    const t = { name: "zz-Blue", courseRating: 79.0, slopeRating: 135, par: 72 };
    expect(importedTee(t, null)).toMatchObject({ kind: "fits", judgedPar: 72, flag: null });
    expect(importedTee(t, card70)).toMatchObject({
      kind: "questioned",
      judgedPar: 70,
      save: { courseRating: 79.0, slopeRating: 135, par: 72 },
      flag: "Check the rating: 79.0 against par 70 is unusual.",
    });
  });

  it("saves a refused tee unrated (0/0), keeping its par, with the refused figures in the flag", () => {
    expect(importedTee({ name: "zz-Red", courseRating: 35.2, slopeRating: 128, par: 72 }, card72)).toEqual({
      kind: "refused",
      save: { courseRating: 0, slopeRating: 0, par: 72 },
      judgedPar: 72,
      flag: "Rating not used: 35.2 and slope 128 don't fit par 72. Type them from the scorecard.",
      reasons: ["nine-against-eighteen"],
    });
    expect(importedTee({ name: "zz-Red", courseRating: 71.3, slopeRating: 0, par: 72 }, card72)).toMatchObject({
      kind: "refused",
      save: { courseRating: 0, slopeRating: 0 },
      reasons: ["rating-without-slope"],
    });
  });

  it("does NOT judge a tee with no par anywhere: keeps its figures and says why", () => {
    expect(importedTee({ name: "zz-Gold", courseRating: 71.3, slopeRating: 128, par: 0 }, null)).toEqual({
      kind: "not-judged",
      save: { courseRating: 71.3, slopeRating: 128, par: 0 },
      judgedPar: 0,
      flag: "No par for these tees yet. Add the scorecard and the rating will be checked against it.",
      reasons: [],
    });
    // A card supplies the par, and then it is judged.
    expect(importedTee({ name: "zz-Gold", courseRating: 71.3, slopeRating: 128, par: 0 }, card72).kind).toBe("fits");
  });

  it("still refuses an unusable slope when there is no par to judge the rating by", () => {
    expect(importedTee({ name: "zz-Gold", courseRating: 71.3, slopeRating: 170, par: 0 }, null)).toMatchObject({
      kind: "refused",
      save: { courseRating: 0, slopeRating: 0, par: 0 },
      reasons: ["slope-range"],
    });
  });

  it("a person TYPING a tee with no par is still refused (teeCheck), unlike the import", () => {
    expect(teeCheck({ name: "zz-Gold", courseRating: 71.3, slopeRating: 128, par: 0 }).reasons).toEqual(["par"]);
  });
});
