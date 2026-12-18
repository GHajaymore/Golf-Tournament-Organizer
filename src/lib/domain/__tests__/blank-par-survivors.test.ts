import { describe, it, expect } from "vitest";
import { blankParHoles, storedParsAreBlank } from "../blank-par";

/**
 * The survivors of `blank-par.ts` under Stryker (row 3, 8 Dec 2026): what a STORED par row is judged
 * to be. A blank par is never stored and never made a 4 (foundation fix S2).
 *
 * Named EQUIVALENT, not tested:
 *  - `catch {}` emptied in `storedParsAreBlank`: `parsed` then stays undefined and the next line,
 *    `!Array.isArray(parsed)`, returns false exactly as the catch did.
 *  - `typeof p !== "number"` made false in `blankParHoles`: `Number.isFinite` is already false for
 *    every value that is not a number (null, undefined, "4"), so the hole is still named.
 */

describe("storedParsAreBlank: only a par row can be blank", () => {
  it("a row of positive pars is not blank (control)", () => {
    expect(storedParsAreBlank("[4,5,3]")).toBe(false);
  });

  it("an empty or whitespace-only value is a blank row", () => {
    expect(storedParsAreBlank("")).toBe(true);
    expect(storedParsAreBlank("   ")).toBe(true);
    expect(storedParsAreBlank("[]")).toBe(true);
  });

  it("a hole that is zero or missing makes the row blank", () => {
    expect(storedParsAreBlank("[4,0,3]")).toBe(true);
    expect(storedParsAreBlank("[4,null,3]")).toBe(true);
  });

  it("something that is not a list is another fault, not a blank par", () => {
    // A string "abc" has a length of 3 and no numbers in it: read as a list it would name three blank
    // holes. It is not a list, so it is not counted here.
    expect(storedParsAreBlank('"abc"')).toBe(false);
    expect(storedParsAreBlank('{"a":1}')).toBe(false);
    expect(storedParsAreBlank("5")).toBe(false);
    expect(storedParsAreBlank("null")).toBe(false);
    expect(storedParsAreBlank("not json")).toBe(false);
  });
});

describe("blankParHoles: counts holes from 1 and only as far as the card goes", () => {
  it("names holes 2 and 4 of a four-hole row, 1-based", () => {
    expect(blankParHoles([4, 0, 3, Number.NaN], 4)).toEqual([2, 4]);
  });

  it("a hole past the end of the row is blank", () => {
    expect(blankParHoles([4, 5], 3)).toEqual([3]);
  });

  it("a hole past the card's length is not looked at", () => {
    expect(blankParHoles([4, 0, 0], 1)).toEqual([]);
  });
});
