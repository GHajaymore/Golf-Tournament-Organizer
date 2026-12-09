import { describe, it, expect } from "vitest";
import { carriedInto } from "@/lib/domain/carry";

/**
 * J49-b: carry-forward, worked by hand. A stage may start each player with a percentage of the points they
 * finished the previous stage on (the README "Stage" entity), rounded to two decimals; off, or at nought or
 * less, everybody starts on nothing.
 */
describe("carriedInto", () => {
  it("is empty when carry-forward is off, whatever the percentage", () => {
    expect(carriedInto({ a: 10 }, false, 50)).toEqual({});
  });

  it("is empty at 0 percent and at a negative percentage, but not at 1", () => {
    expect(carriedInto({ a: 100 }, true, 0)).toEqual({});
    expect(carriedInto({ a: 100 }, true, -10)).toEqual({});
    expect(carriedInto({ a: 100 }, true, 1)).toEqual({ a: 1 });
  });

  it("takes the percentage of each player's total: 50% of 10 is 5, 25% of 6 is 1.5", () => {
    expect(carriedInto({ a: 10 }, true, 50)).toEqual({ a: 5 });
    expect(carriedInto({ a: 6, b: 10 }, true, 25)).toEqual({ a: 1.5, b: 2.5 });
  });

  it("rounds to two decimals, half upward: 7 x 33% = 2.31 and 1 x 12.5% = 0.125 -> 0.13", () => {
    expect(carriedInto({ a: 7 }, true, 33)).toEqual({ a: 2.31 });
    expect(carriedInto({ a: 1 }, true, 12.5)).toEqual({ a: 0.13 });
  });

  it("allows more than 100 percent: 150% of 10 is 15", () => {
    expect(carriedInto({ a: 10 }, true, 150)).toEqual({ a: 15 });
  });

  it("keeps a player on nothing in the map, and an empty stage gives an empty map", () => {
    expect(carriedInto({ a: 0 }, true, 50)).toEqual({ a: 0 });
    expect(carriedInto({}, true, 50)).toEqual({});
  });
});
