import { describe, it, expect } from "vitest";
import { firstHoleForRound, rankNine } from "../hole-number";

/**
 * The survivors of `hole-number.ts` under Stryker (row 3, 8 Dec 2026), each worked by hand.
 *
 * Named EQUIVALENT, not tested:
 *  - `new Array<number>(n)` -> `new Array()` in `rankNine`. Every index 0..n-1 is assigned before the
 *    array is returned, so a plain array grown by those writes is the same array.
 *  - the tie-break `a.hole - b.hole` -> `a.hole + b.hole`. WHY it cannot change a result: the
 *    tie-break is reached only for two EQUAL indexes, and the answer wanted is "the earlier hole
 *    first". V8's sort is a stable TimSort that hands the comparator the LATER element of the original
 *    array as `a` (binary insertion: pivot against a placed element; merge and gallop: the right-run
 *    element against the left-run one), so `a.hole - b.hole` is positive on every call that reaches it,
 *    and `a.hole + b.hole` is positive too (holes are 0 or more and the two differ). The same sign gives
 *    the same order, and stability supplies the rest. Checked, not only argued: 4,800 random index lists
 *    of 9 to 2,000 holes with 1 to 6 distinct values (many ties, runs forcing merges and galloping)
 *    gave the same ranks both ways. It rests on V8's argument order, so a different engine could differ.
 *    The tie tests below pin the RESULT (ties in hole order), not that line.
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
    // @ts-expect-error the round's length is a required key: a round read without it named a true back nine from 1 (24 Dec 2026)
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
