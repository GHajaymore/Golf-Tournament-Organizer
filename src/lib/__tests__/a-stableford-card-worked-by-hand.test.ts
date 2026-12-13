import { describe, expect, it } from "vitest";
import { cardWorking } from "@/lib/domain/figure-working";

/**
 * A STABLEFORD CARD, WORKED BY HAND (13 Dec 2026): 13 shots on a par 72, one hole picked up, one left blank, at each
 * point a golfer looks at his total. Points by the Rules: 2 for a net par, one more or less for each stroke, none below 0.
 */
const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4];
const INDEX = [7, 3, 15, 11, 1, 9, 17, 5, 13, 8, 12, 18, 2, 6, 16, 10, 4, 14];
const SHOTS = INDEX.map((s) => (s <= 13 ? 1 : 0));

const points = (strokes: (number | null)[], pickedUpOn: number[] = []) => {
  const card = Array.from({ length: 18 }, (_, i) => strokes[i] ?? null);
  const working = cardWorking({
    holes: 18, pars: PAR, strokeIndex: INDEX, strokes: card, shotsPerHole: SHOTS, playingHandicap: 13, handicapParts: null,
    pointsTable: "stableford", pickedUp: card.map((_, i) => pickedUpOn.includes(i + 1)), roundOver: false, locale: "en-US",
  } as never) as unknown as { points: number };
  return working.points;
};

describe("a Stableford card, hole by hole", () => {
  it("four holes: 2 + 3 + 2 + 2 is 9", () => expect(points([5, 4, 3, 6])).toBe(9));
  it("the 4th corrected from 6 to 7: one fewer, 8", () => expect(points([5, 4, 3, 7])).toBe(8));
  const nine = [5, 4, 3, 7, 10, 5, 5, 5, 4];
  it("nine holes, the 7th picked up and a 10 on the 5th: both 0, so 15", () => expect(points(nine, [7])).toBe(15));
  it("eighteen, the 12th left blank: 32", () => expect(points([...nine, 4, 6, null, 5, 4, 4, 5, 5, 5], [7])).toBe(32));
});
