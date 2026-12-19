import { describe, expect, it } from "vitest";
import { grossTotalOf, hasAStrokeTotal, type StrokeCardForTotal } from "../stroke-total";

/**
 * "BEST GROSS" IN A STABLEFORD EVENT (ruling 6, 12 Dec 2026). By hand, over nine holes of par 4: Ann holes out in 38. Bea
 * picks up at the last two, is written down for a net double bogey of 6 at each, and her figures add to 37. Bea has her
 * points (Rule 21.1b) and no gross: she did not hole out at every hole (Rule 3.3c), so best gross is Ann's on 38.
 */
const card = (strokes: (number | null)[], over: boolean, picks: number[] = []): StrokeCardForTotal => ({
  strokes, over, holes: 9, pickedUp: strokes.map((_, i) => picks.includes(i + 1)),
});
const ann = [4, 4, 5, 4, 4, 5, 4, 4, 4];
const bea = [3, 3, 4, 4, 4, 4, 3, 6, 6];

describe("a Stableford card has a gross only when every hole was holed out", () => {
  it("Ann's 38 stands, and Bea's 37 with two pick-ups does not, whether or not the round is over", () => {
    expect(grossTotalOf(card(ann, true))).toEqual({ total: 38, holed: 9 });
    for (const over of [false, true]) {
      expect(hasAStrokeTotal([card(ann, over)], "corrected")).toBe(true);
      expect(hasAStrokeTotal([card(bea, over, [8, 9])], "corrected")).toBe(false);
    }
    expect(hasAStrokeTotal([card(bea, true)], "corrected"), "control: the same figures holed out").toBe(true);
  });

  it("a hole left blank costs the gross once the round is over, and not while it is being played", () => {
    const short = [...ann.slice(0, 8), null];
    expect([hasAStrokeTotal([card(short, false)], "corrected"), hasAStrokeTotal([card(short, true)], "corrected")]).toEqual([true, false]);
  });

  it("over two rounds one pick-up costs the total, and a card with nothing on it says nothing", () => {
    expect(hasAStrokeTotal([card(ann, true), card(bea, true, [8])], "corrected")).toBe(false);
    expect(hasAStrokeTotal([card(ann, true), card(new Array(9).fill(null), true)], "corrected")).toBe(true);
  });

  it("an event completed before the line keeps the figures as typed", () => {
    expect(hasAStrokeTotal([card(bea, true, [8, 9])], "as-published")).toBe(true);
  });
});
