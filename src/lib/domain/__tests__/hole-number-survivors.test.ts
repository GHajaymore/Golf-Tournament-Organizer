import { describe, it, expect } from "vitest";
import { firstHoleForRound, rankNine } from "../hole-number";

/**
 * The survivors of `hole-number.ts` under Stryker (row 3, 8 Dec 2026), each worked by hand.
 *
 * Named EQUIVALENT, not tested:
 *  - `new Array<number>(n)` -> `new Array()` in `rankNine`. Every index 0..n-1 is assigned before the
 *    array is returned, so a plain array grown by those writes is the same array.
 *  - the tie-break `a.hole - b.hole` -> `a.hole + b.hole`. The tie-break is only ever asked as
 *    (later hole, earlier hole), where `-` is positive and so is `+`; V8's sort never asks it the other
 *    way round (measured on 200 equal indexes, which is merged rather than insertion-sorted, and still
 *    the same answer). The tie tests below pin the RESULT (ties in hole order), not that line.
 */

describe("firstHoleForRound: a round with no stage, or no nine, starts at the 1st", () => {
  it("is 1 for a missing stage (a tee time or a push notice with no round behind it)", () => {
    expect(firstHoleForRound(null)).toBe(1);
    expect(firstHoleForRound(undefined)).toBe(1);
  });

  it("is 10 only for a nine-hole round set to the back nine", () => {
    expect(firstHoleForRound({ holes: 9, nine: "back" })).toBe(10);
    expect(firstHoleForRound({ holes: 9, nine: "front" })).toBe(1);
    expect(firstHoleForRound({ holes: 18, nine: "back" })).toBe(1);
    expect(firstHoleForRound({ nine: "back" })).toBe(1);
  });
});

describe("rankNine: equal stroke indexes keep the card's own hole order", () => {
  // Worked by hand. Sorted by difficulty, ties broken by the lower hole first; then each hole is
  // handed its place in that line, 1 for the hardest.
  it("three holes all marked 5 are ranked 1, 2, 3 in hole order", () => {
    expect(rankNine([5, 5, 5])).toEqual([1, 2, 3]);
  });

  it("[2, 2, 1, 1]: the two 1s take places 1 and 2 (holes 3 then 4), the two 2s take 3 and 4 (holes 1 then 2)", () => {
    expect(rankNine([2, 2, 1, 1])).toEqual([3, 4, 1, 2]);
  });

  it("a back nine's even indexes 2..18 rank 1..9 without a tie", () => {
    expect(rankNine([2, 4, 6, 8, 10, 12, 14, 16, 18])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
