import { describe, it, expect } from "vitest";
import { placeLabel, placesByValue, placeTexts } from "../flight-places";

/**
 * The survivors of `flight-places.ts` under Stryker (row 3 of the 8 Dec 18:00Z list).
 *
 * `placeLabel` had no test at all (every mutant in it was NoCoverage): it is worked here from English,
 * by a rule the code does not use.
 *
 * Named EQUIVALENT, not tested, all in `placesByValue` and `placeTexts`:
 *  - `previousPlaced` starting `true`, being set `true` on an unplaced row, and the three changes to
 *    `!previousPlaced || previous === null || value !== previous`: `previous` is null exactly when
 *    `previousPlaced` is false (both are set together on every path), so each half of the condition
 *    says what the other says, and a run that cannot tell them apart cannot tell the mutants apart.
 *  - `p !== null` made true in `placeTexts`'s count: it would add a count for the key null, which no
 *    non-null place ever looks up.
 */

describe("placeLabel: a place the way it is read", () => {
  it("1st 2nd 3rd 4th, the teens all 'th', and the twenties repeat", () => {
    // Worked from English: a number ending in 11, 12 or 13 takes th; otherwise last digit 1/2/3 takes
    // st/nd/rd; everything else th.
    const oracle = (n: number) => {
      const lastTwo = n % 100;
      if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
      const suffix = ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
      return `${n}${suffix}`;
    };
    for (let n = 1; n <= 215; n += 1) expect(placeLabel(n), `place ${n}`).toBe(oracle(n));
  });

  it("absolute rows", () => {
    expect([1, 2, 3, 4, 10, 11, 12, 13, 14, 21, 22, 23, 100, 101, 111, 112, 113].map(placeLabel)).toEqual([
      "1st", "2nd", "3rd", "4th", "10th", "11th", "12th", "13th", "14th", "21st", "22nd", "23rd", "100th", "101st", "111th", "112th", "113th",
    ]);
  });
});

describe("placesByValue and placeTexts, as a results sheet prints them", () => {
  it("scores 9, 9, 7, 7, 7, 3 take places 1, 1, 3, 3, 3, 6 and print T1 T1 T3 T3 T3 6", () => {
    const places = placesByValue([9, 9, 7, 7, 7, 3], (v) => v, () => true);
    expect(places).toEqual([1, 1, 3, 3, 3, 6]);
    expect(placeTexts(places)).toEqual(["T1", "T1", "T3", "T3", "T3", "6"]);
  });

  it("a row with no position takes none, does not push the next row down, and two of them never share", () => {
    // Values 5, (none), 5, (none), (none), 4: the two 5s are separated by an unplaced row, which ends the run,
    // so the second 5 is a new place number: 2nd placed row. Placed rows are counted 1, 2, 3.
    const rows = [5, -1, 5, -1, -1, 4];
    const places = placesByValue(rows, (v) => v, (v) => v >= 0);
    expect(places).toEqual([1, null, 2, null, null, 3]);
    expect(placeTexts(places)).toEqual(["1", null, "2", null, null, "3"]);
  });
});
