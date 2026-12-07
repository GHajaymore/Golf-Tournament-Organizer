import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TeeEditor } from "@/components/TeeEditor";

/**
 * F1 (QA gate, 7 Dec 2026): the course library's "14.0 plays" column is worked from the par of the
 * CARD, as the board is (GP-1a, `scoredCardPar`), not from the par typed for the set.
 *
 * Worked by hand, by Rule 6.1 (Course Handicap = Index x Slope / 113 + (CR - Par)), index 14.0,
 * slope 129, CR 71.3:
 *   14 x 129 / 113 = 1806 / 113 = 15.9823
 *   card par 70:  15.9823 + (71.3 - 70) = 17.2823  -> 17
 *   typed par 72: 15.9823 + (71.3 - 72) = 15.2823  -> 15   (what the column used to say)
 */
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
// Par 70: sixteen 4s and two 3s. Summed, never taken from the words (7 Dec lesson).
const CARD_70 = [...new Array(16).fill(4), 3, 3];

const tee = (id: string, name: string, par: number) => ({
  id, name, gender: "men", courseRating: 71.3, slopeRating: 129, par, rated: true,
});

const hand = (par: number) => Math.floor((14 * 129) / 113 + (71.3 - par) + 0.5);

describe("the 14.0 plays column asks the card, not the par box", () => {
  it("the card is par 70 (sum asserted) and the hand working is 17 on it, 15 on a typed 72", () => {
    expect(sum(CARD_70)).toBe(70);
    expect(CARD_70).toHaveLength(18);
    expect(hand(70)).toBe(17);
    expect(hand(72)).toBe(15);
  });

  it("shows the card's figure where the typed par disagrees, and says so", () => {
    const html = renderToStaticMarkup(
      <TeeEditor courseId="c1" cardPars={CARD_70} canEdit={false} tees={[tee("t1", "Blue", 72)]} />,
    );
    expect(html).toMatch(/font-weight:600">17<\/td>/);
    expect(html).not.toMatch(/font-weight:600">15<\/td>/);
    expect(html).toContain("Blue: card adds to 70; the par box says 72.");
  });

  it("says nothing where the par box agrees with the card", () => {
    const html = renderToStaticMarkup(
      <TeeEditor courseId="c1" cardPars={CARD_70} canEdit={false} tees={[tee("t1", "Blue", 70)]} />,
    );
    expect(html).toMatch(/font-weight:600">17<\/td>/);
    expect(html).not.toContain("card adds to");
  });

  it("uses the typed par where the course has no card", () => {
    const html = renderToStaticMarkup(
      <TeeEditor courseId="c1" cardPars={null} canEdit={false} tees={[tee("t1", "Blue", 72)]} />,
    );
    expect(html).toMatch(/font-weight:600">15<\/td>/);
    expect(html).not.toContain("card adds to");
  });
});
