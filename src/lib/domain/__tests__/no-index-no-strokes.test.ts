import { describe, expect, it } from "vitest";
import { holeStrokesReceived } from "../stroke";

/**
 * NO STROKE INDEX, NO STROKES. Every expectation is worked by hand from the Rules of Handicapping 6.2 (a playing
 * handicap is allocated one stroke per full lap of the holes, then one more on the hardest holes by stroke index),
 * never read off the code.
 */
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

describe("stroke allocation by stroke index", () => {
  it("PH 10 on SI 1..18: one stroke on each of SI 1-10, none on 11-18", () => {
    const got = SI.map((si) => holeStrokesReceived(10, si, 18));
    expect(got).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(got.reduce((a, b) => a + b, 0)).toBe(10);
  });

  it("PH 20 on 18 holes: one lap plus a second stroke on SI 1 and 2 (20 in all)", () => {
    const got = SI.map((si) => holeStrokesReceived(20, si, 18));
    expect(got[0]).toBe(2);
    expect(got[1]).toBe(2);
    expect(got[2]).toBe(1);
    expect(got.reduce((a, b) => a + b, 0)).toBe(20);
  });

  it("a scratch player gets nothing on any hole", () => {
    expect(SI.map((si) => holeStrokesReceived(0, si, 18)).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("a missing stroke index (0) receives nothing", () => {
  it("a scratch player is not given 18 strokes", () => {
    expect(Array.from({ length: 18 }, () => holeStrokesReceived(0, 0, 18)).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("PH 10 on an all-zero card is not given 18", () => {
    expect(Array.from({ length: 18 }, () => holeStrokesReceived(10, 0, 18)).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("an index that is not on the card is refused, never guessed", () => {
  it.each([[-1], [19], [2.5], [Number.NaN]])("18 holes, index %s", (si) => {
    expect(() => holeStrokesReceived(10, si, 18)).toThrow(/Stroke index/);
  });

  it("nine holes: 9 is the last index, 10 is not on the card", () => {
    expect(holeStrokesReceived(10, 9, 9)).toBe(1);
    expect(() => holeStrokesReceived(10, 10, 9)).toThrow(/1 to 9/);
  });
});
