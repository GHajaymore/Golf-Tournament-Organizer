import { describe, expect, it } from "vitest";
import { cardGrossTotal } from "../card-gross";
import { saidPickedUp } from "../card-points";

/**
 * Worked by hand from the Rules (golf ruling 6, 12 Dec 2026), not from the code.
 *
 * A stroke play score needs a ball holed out on every hole (Rule 3.3c). In Stableford a player may pick up (Rule 21.1b):
 * the hole scores no points, and the card has no stroke play score. One nine, par 36, with the 5th a par 4.
 *   holed out everywhere, 5 4 3 5 7 4 3 5 4 ...... 40
 *   the same figures, the 7 on the 5th a pick-up ... none. Not 40, and not 33 with the hole left out.
 */
const n = null;
const NINE = [5, 4, 3, 5, 7, 4, 3, 5, 4];
const none = NINE.map(() => false);
const on = (...holes: number[]) => NINE.map((_, i) => holes.includes(i + 1));

describe("a card's gross total, or none", () => {
  it("holed out on every hole: the strokes, and how many holes", () => {
    expect(cardGrossTotal({ strokes: NINE, pickedUp: none, holes: 9 })).toEqual({ total: 40, holed: 9 });
  });

  it("the very same figures with the 7 a pick-up: none", () => {
    expect(cardGrossTotal({ strokes: NINE, pickedUp: on(5), holes: 9 })).toBeNull();
  });

  it("a side's card, where a ball picked up has no figure at all: none too", () => {
    expect(cardGrossTotal({ strokes: NINE.map((s, i) => (i === 4 ? n : s)), pickedUp: on(5), holes: 9 })).toBeNull();
  });

  /**
   * The 7 on the 5th, a par 4 with one stroke received, is net double bogey: the figure a pick-up is recorded as. A card
   * from before the mark cannot say which it was. Hiding a 40 somebody holed is the greater harm, so it stands; a hole
   * somebody SAID was picked up takes the gross away, beside holes nothing was said about too.
   */
  it("the 7 with nothing said is a score, said holed is a score, said picked up is none", () => {
    const gross = (mark: boolean | null, table: "standard" | "modified" | null = "standard") =>
      cardGrossTotal({ strokes: NINE, pickedUp: saidPickedUp(NINE, NINE.map((_, i) => (i === 4 ? mark : n)), table), holes: 9 })?.total ?? null;
    expect([gross(n), gross(false), gross(true)]).toEqual([40, 40, null]);
    expect([gross(n, "modified"), gross(true, "modified")]).toEqual([40, null]);
    expect(gross(true, null), "a round not won on points has no pick-up").toBe(40);
  });

  it("the first hole and the last hole count like any other", () => {
    expect(cardGrossTotal({ strokes: NINE, pickedUp: on(1), holes: 9 })).toBeNull();
    expect(cardGrossTotal({ strokes: NINE, pickedUp: on(9), holes: 9 })).toBeNull();
  });

  it("a card still out: what it has so far, and that it is only four holes", () => {
    // 5 + 4 + 3 + 5 = 17.
    expect(cardGrossTotal({ strokes: [5, 4, 3, 5, n, n, n, n, n], pickedUp: none, holes: 9 })).toEqual({ total: 17, holed: 4 });
  });

  it("nothing holed is no total, never 0", () => {
    expect(cardGrossTotal({ strokes: [], pickedUp: [], holes: 9 })).toBeNull();
    expect(cardGrossTotal({ strokes: [0, 0], pickedUp: [], holes: 9 })).toBeNull();
  });

  it("nothing past the round's last hole is on the card", () => {
    // A row that still holds eighteen on a round of nine: 40, and the pick-up on the 12th is not in this round.
    expect(cardGrossTotal({ strokes: [...NINE, 9, 9, 9], pickedUp: [...none, false, false, true], holes: 9 })).toEqual({ total: 40, holed: 9 });
  });
});
