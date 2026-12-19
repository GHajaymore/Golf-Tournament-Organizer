import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TeeEditor } from "@/components/TeeEditor";

/**
 * F1 (QA gate, 7 Dec 2026): the course library's "14.0 plays" column is worked from the par of the
 * card the BOARD uses (`cardParOf`: the set's own card, else the course's, else the typed par).
 *
 * Worked by hand, by Rule 6.1 (Course Handicap = Index x Slope / 113 + (CR - Par)), index 14.0:
 *  Blue, slope 129, CR 71.3: 14 x 129 / 113 = 1806 / 113 = 15.9823
 *    card par 70:  15.9823 + 1.3 = 17.2823 -> 17
 *    typed par 72: 15.9823 - 0.7 = 15.2823 -> 15   (what the column used to say)
 *  Red, slope 127, CR 72.9: 14 x 127 / 113 = 1778 / 113 = 15.7345
 *    its OWN card par 72: 15.7345 + 0.9 = 16.6345 -> 17
 *    the course's card, par 71: 15.7345 + 1.9 = 17.6345 -> 18   (wrong: the board never uses it for Red)
 */
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
// Par 70: sixteen 4s and two 3s. Summed, never taken from the words (7 Dec lesson).
const CARD_70 = [...new Array(16).fill(4), 3, 3];
// Par 71: fifteen 4s, one 5, two 3s. Par 72: sixteen 4s, one 5, one 3.
const CARD_71 = [...new Array(15).fill(4), 5, 3, 3];
const CARD_72 = [...new Array(16).fill(4), 5, 3];

const tee = (id: string, name: string, par: number, pars: number[] | null = null, cr = 71.3, slope = 129) => ({
  id, name, gender: "men", courseRating: cr, slopeRating: slope, par, pars, rated: true,
});
const hand = (par: number) => Math.floor((14 * 129) / 113 + (71.3 - par) + 0.5);
const cell = (html: string, n: number) => new RegExp(`font-weight:600">${n}</td>`).test(html);

/** The Par column: the plain cell before "14.0 plays" (which is the bold one). */
const parCell = (html: string, n: number) => new RegExp(`tabular-nums">${n}</td>`).test(html);

describe("the Par and 14.0 plays columns ask the board's card, not a typed par", () => {
  it("the cards are the pars they say (sums asserted) and the hand working is as written above", () => {
    expect(sum(CARD_70)).toBe(70);
    expect(sum(CARD_71)).toBe(71);
    expect(sum(CARD_72)).toBe(72);
    for (const c of [CARD_70, CARD_71, CARD_72]) expect(c).toHaveLength(18);
    expect(hand(70)).toBe(17);
    expect(hand(72)).toBe(15);
    expect(Math.floor((14 * 127) / 113 + (72.9 - 72) + 0.5)).toBe(17);
    expect(Math.floor((14 * 127) / 113 + (72.9 - 71) + 0.5)).toBe(18);
  });

  it("shows the course card's par and figure where the stored par disagrees", () => {
    const html = renderToStaticMarkup(
      <TeeEditor courseId="c1" cardPars={CARD_70} canEdit={false} tees={[tee("t1", "Blue", 72)]} />,
    );
    expect(cell(html, 17)).toBe(true);
    expect(cell(html, 15)).toBe(false);
    // F3: the par shown is the one the round uses. There is no box on a course with a card to disagree with.
    expect(parCell(html, 70)).toBe(true);
    expect(parCell(html, 72)).toBe(false);
  });

  it("a set with its OWN card is worked from it, not the course's: Red is 17, not 18, at par 72", () => {
    const html = renderToStaticMarkup(
      <TeeEditor
        courseId="c1"
        cardPars={CARD_71}
        canEdit={false}
        tees={[tee("t2", "Red", 72, CARD_72, 72.9, 127)]}
      />,
    );
    expect(cell(html, 17)).toBe(true);
    expect(cell(html, 18)).toBe(false);
    expect(parCell(html, 72)).toBe(true);
  });

  it("shows the set's own card's par when the stored one disagrees with it", () => {
    const html = renderToStaticMarkup(
      <TeeEditor courseId="c1" cardPars={CARD_71} canEdit={false} tees={[tee("t2", "Red", 70, CARD_72, 72.9, 127)]} />,
    );
    expect(parCell(html, 72)).toBe(true);
    expect(parCell(html, 70)).toBe(false);
    expect(cell(html, 17)).toBe(true);
  });

  it("says it of a set already stored with a rating far from the card's par (S5), and changes nothing", () => {
    // 79.0 on the par-70 card: +9.0, past 70 / 9 = 7.8. The row's own 72 would have let it by at +7.0.
    const html = renderToStaticMarkup(
      <TeeEditor courseId="c1" cardPars={CARD_70} canEdit={false} tees={[tee("t1", "Blue", 72, null, 79.0), tee("t2", "White", 72)]} />,
    );
    expect(html).toContain("A Course Rating of 79.0 is 9.0 strokes over par 70.");
    expect(html.match(/data-tee-note/g)).toHaveLength(1);
  });

  it("uses the stored par where there is no card at all", () => {
    const html = renderToStaticMarkup(
      <TeeEditor courseId="c1" cardPars={null} canEdit={false} tees={[tee("t1", "Blue", 72)]} />,
    );
    expect(cell(html, 15)).toBe(true);
    expect(parCell(html, 72)).toBe(true);
  });
});
