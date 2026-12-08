/**
 * A TEE THAT HOLDS NINE-HOLE FIGURES, PLAYED OVER NINE (the Golf Pro's flag beside S5, 8 Dec 2026).
 *
 * The app halves a tee's figures for a nine (`nineHoleTee`). Nothing marks a tee as holding nine-hole
 * figures, yet both tee validators accept a nine-hole pair (VenuePrompt's `teeProblems` always took a
 * rating over 25; S5's difference rule accepts 35.6 at par 36 by design). So a nine-hole club that typed
 * its published nine-hole rating had it halved a second time. These cells were written as `it.fails`
 * to REPRODUCE that; the fix lets the RATING say which holes it is for (`ratingIsForNine`), halves only
 * an eighteen-hole rating, and always takes the nine's par, so the marks are off.
 *
 * Worked by hand from Rule 6.1b; the matrix cell (`matrix-nine-hole-tees.test.ts`) works more sets and
 * indexes in whole numbers, through both builders of a round's rating. Invented figures; no real course.
 */
import { describe, expect, it } from "vitest";
import { courseHandicapExact, indexForHoles, nineHoleTee, ratingIsForNine, wholeStrokes } from "../handicap";
import { scoredCardPar, teeCard } from "../tee-par";
import { importedTee } from "../../../../scripts/imported-tee";

/** A nine-hole course's published figures for one set of tees (Rule 6.1b's "nine-hole Course Rating and par"). */
const NINE = { courseRating: 36.3, slopeRating: 113, par: 36 };
/** An eighteen-hole Handicap Index of 20.6. */
const INDEX = 20.6;

describe("nineHoleTee on a tee already holding nine-hole figures", () => {
  it("the halving itself is right for a tee holding eighteen-hole figures (control)", () => {
    // Rule 6.1b by hand, eighteen-hole set 72.6 / 113 / 72: half the index is 10.3, the nine's
    // rating and par are 36.3 and 36, so 10.3 x 113/113 + 0.3 = 10.6 -> 11.
    const nine = indexForHoles(INDEX, "18", 9);
    expect(nine).toBe(10.3);
    const exact = courseHandicapExact(nine, nineHoleTee({ courseRating: 72.6, slopeRating: 113, par: 72 }));
    expect(exact).toBeCloseTo(10.6, 9);
    expect(wholeStrokes(exact)).toBe(11);
  });

  it("nine-hole figures typed as the tee's are used as they are, never halved again (11, Rule 6.1b)", () => {
    // Rule 6.1b by hand: 10.3 x 113/113 + (36.3 - 36) = 10.6 -> 11.
    // Before the fix nineHoleTee gave 18.15 / 18, so 10.3 + 0.15 = 10.45 -> 10. A whole stroke short.
    expect(nineHoleTee(NINE)).toEqual(NINE);
    const exact = courseHandicapExact(indexForHoles(INDEX, "18", 9), nineHoleTee(NINE));
    expect(exact).toBeCloseTo(10.6, 9);
    expect(wholeStrokes(exact)).toBe(11);
  });

  const nineHoleCard = [4, 4, 3, 5, 4, 4, 3, 5, 4]; // par 36

  it("a nine-hole card counts twice for the par a tee is priced from (the fact the next cell rests on)", () => {
    // `cardParOf` (services/handicaps.ts) works the par from the card, and `scoredCardPar` doubles a
    // nine-hole card: the par of an eighteen, which a nine then halves back.
    expect(scoredCardPar(teeCard(null, nineHoleCard), { par: NINE.par })).toBe(72);
  });

  it("with the course's nine-hole card the par comes back to the nine's 36 beside the nine's 36.3 (11, Rule 6.1b)", () => {
    // The tee arrives as 36.3 / 113 / 72. Before the fix a nine halved both, to 18.15 / 36:
    // 10.3 + (18.15 - 36) = -7.55 -> -8, nineteen strokes from the Rule's 11.
    const par = scoredCardPar(teeCard(null, nineHoleCard), { par: NINE.par });
    expect(nineHoleTee({ ...NINE, par })).toEqual(NINE);
    const exact = courseHandicapExact(indexForHoles(INDEX, "18", 9), nineHoleTee({ ...NINE, par }));
    expect(wholeStrokes(exact)).toBe(11);
  });

  it("which holes a rating is for: a quarter of the eighteen's par under it is the line", () => {
    // Par 72 (or a nine's 36): the line is 54. Par 54, a par-3 eighteen (or a par-27 nine): 40.5.
    expect(ratingIsForNine(36.3, 36)).toBe(true);
    expect(ratingIsForNine(36.3, 72)).toBe(true);
    expect(ratingIsForNine(72.6, 72)).toBe(false);
    expect(ratingIsForNine(72.6, 36)).toBe(false);
    expect(ratingIsForNine(53.9, 72)).toBe(true);
    expect(ratingIsForNine(54.0, 72)).toBe(false);
    expect(ratingIsForNine(26.1, 27)).toBe(true);
    expect(ratingIsForNine(50.2, 54)).toBe(false);
  });

  it("the directory import judges a nine-hole card's rating on the same basis (one answer, `parOfRatingsHoles`)", () => {
    // A nine-hole course's own 36.3 / 113 / 36 on its par-36 card: judged against 36, fits, saved as published.
    // Before: judged against the doubled 72, refused as nine-against-eighteen and saved 0/0.
    expect(importedTee({ name: "zz-Nine", ...NINE }, { pars: nineHoleCard })).toEqual({
      kind: "fits",
      save: NINE,
      judgedPar: 36,
      flag: null,
      reasons: [],
    });
    // The same nine stored doubled (72.6 / par 72): judged against 72, fits.
    expect(importedTee({ name: "zz-Nine", courseRating: 72.6, slopeRating: 113, par: 72 }, { pars: nineHoleCard })).toMatchObject({
      kind: "fits",
      judgedPar: 72,
    });
    // A par-3 nine's 26.1 on its par-27 card: against 27, fits.
    expect(importedTee({ name: "zz-Short", courseRating: 26.1, slopeRating: 88, par: 27 }, { pars: new Array(9).fill(3) })).toMatchObject({
      kind: "fits",
      judgedPar: 27,
    });
    // An EIGHTEEN-hole card still refuses a nine's rating against its par 72 (S5's nine-against-eighteen).
    const card72 = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
    expect(importedTee({ name: "zz-Red", courseRating: 36.3, slopeRating: 113, par: 72 }, { pars: card72 })).toMatchObject({
      kind: "refused",
      judgedPar: 72,
      reasons: ["nine-against-eighteen"],
    });
  });

  it("an eighteen-hole rating beside a nine's par is halved, and the par stays the nine's (rating and par on one basis)", () => {
    // 72.6 typed beside par 36 (S5 refuses that pair at entry; old rows may hold it): the nine is 36.3 / 36.
    expect(nineHoleTee({ courseRating: 72.6, slopeRating: 113, par: 36 })).toEqual(NINE);
    // And a nine-hole rating beside an eighteen's typed par: the par comes to the nine's.
    expect(nineHoleTee({ courseRating: 36.3, slopeRating: 113, par: 72 })).toEqual(NINE);
  });
});
