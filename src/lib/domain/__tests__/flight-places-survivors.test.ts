import { describe, it, expect } from "vitest";
import { placeLabel, placesByValue, placeTexts } from "../flight-places";

/**
 * The survivors of `flight-places.ts` under Stryker (row 3 of the 8 Dec 18:00Z list).
 *
 * `placeLabel` had no test at all (every mutant in it was NoCoverage): it is worked here from English,
 * by a rule the code does not use.
 *
 * Named EQUIVALENT, not tested, in `placeTexts`:
 *  - `p !== null` made true in `placeTexts`'s count: it would add a count for the key null, which no
 *    non-null place ever looks up.
 *
 * (Until FD5, 8 Dec 2026, `placesByValue` also carried a `previousPlaced` flag that was set with
 * `previous` on every path, so its mutants were equivalent too. FD5 removed both the flag and the
 * reset on an unplaced row: the condition is now `value !== previous` alone. Re-measured in the FD5
 * pull request.)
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
    // Values 5, (none), 5, (none), (none), 4, worked from the Golf Pro's FD5 ruling (8 Dec 2026): a place is
    // one more than the number of placed rows that did better. Nobody beat either 5, so both are T1, and the
    // unplaced row between them cannot split the tie; two placed rows beat the 4, so it is 3rd.
    const rows = [5, -1, 5, -1, -1, 4];
    const places = placesByValue(rows, (v) => v, (v) => v >= 0);
    expect(places).toEqual([1, null, 1, null, null, 3]);
    expect(placeTexts(places)).toEqual(["T1", null, "T1", null, null, "3"]);
  });
});
