/**
 * A TEE THAT HOLDS NINE-HOLE FIGURES, PLAYED OVER NINE (the Golf Pro's flag beside S5, 8 Dec 2026).
 *
 * The app stores a tee's figures as EIGHTEEN-hole figures and halves them for a nine (`nineHoleTee`).
 * Nothing marks a tee as holding nine-hole figures, yet both tee validators accept a nine-hole pair
 * (VenuePrompt's `teeProblems` always took a rating over 25; S5's difference rule accepts 35.6 at par
 * 36 by design). So a nine-hole club that types its published nine-hole rating has it halved a
 * second time. These cells are worked by hand from Rule 6.1b and are marked `it.fails`: they
 * REPRODUCE the defect and go red the day it is fixed, which is when the marks come off. The fix is
 * a storage decision (store the nine doubled and say so in the editor, or mark a nine-hole tee) and
 * belongs to the Principal Engineer, not to S5.
 *
 * Invented figures; no real course.
 */
import { describe, expect, it } from "vitest";
import { courseHandicapExact, indexForHoles, nineHoleTee, wholeStrokes } from "../handicap";
import { scoredCardPar, teeCard } from "../tee-par";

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

  it.fails("FINDING: nine-hole figures typed as the tee's are halved again (10, Rule 6.1b says 11)", () => {
    // Rule 6.1b by hand: 10.3 x 113/113 + (36.3 - 36) = 10.6 -> 11.
    // The app: nineHoleTee gives 18.15 / 18, so 10.3 + 0.15 = 10.45 -> 10. A whole stroke short.
    const exact = courseHandicapExact(indexForHoles(INDEX, "18", 9), nineHoleTee(NINE));
    expect(wholeStrokes(exact)).toBe(11);
  });

  const nineHoleCard = [4, 4, 3, 5, 4, 4, 3, 5, 4]; // par 36

  it("a nine-hole card counts twice for the par a tee is priced from (the fact the next cell rests on)", () => {
    // `cardParOf` (services/handicaps.ts) works the par from the card, and `scoredCardPar` doubles a
    // nine-hole card: the app's convention that tee figures are eighteen-hole ones.
    expect(scoredCardPar(teeCard(null, nineHoleCard), { par: NINE.par })).toBe(72);
  });

  it.fails("FINDING: with the course's nine-hole card the par is doubled and the rating is not (-8, Rule 6.1b says 11)", () => {
    // The tee becomes 36.3 / 113 / 72, and a nine halves it to 18.15 / 36:
    // 10.3 + (18.15 - 36) = -7.55 -> -8, nineteen strokes from the Rule's 11.
    const par = scoredCardPar(teeCard(null, nineHoleCard), { par: NINE.par });
    const exact = courseHandicapExact(indexForHoles(INDEX, "18", 9), nineHoleTee({ ...NINE, par }));
    expect(wholeStrokes(exact)).toBe(11);
  });
});
