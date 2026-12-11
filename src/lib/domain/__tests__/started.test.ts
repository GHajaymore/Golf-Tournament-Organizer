import { describe, it, expect } from "vitest";
import { startedTheRound, holesEntered, withoutMark } from "../started";

/**
 * "STARTED THE ROUND" = a hole entered OR marked NR (the Golf Pro's ruling
 * "started-mark", 8 Dec 2026). Worked from the ruling's words, as a truth table.
 */

const BLANK = JSON.stringify(new Array(18).fill(null));
const NINE = JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < 9 ? 4 : null)));
const FULL = JSON.stringify(new Array(18).fill(4));
const MARK = new Date("2026-12-08T14:20:00Z");

describe("startedTheRound", () => {
  it("no card at all: did not start", () => {
    expect(startedTheRound(undefined)).toBe(false);
    expect(startedTheRound(null)).toBe(false);
  });
  it("a blank card with no mark: did not start", () => {
    expect(startedTheRound({ strokes: BLANK, noReturnAt: null })).toBe(false);
    expect(startedTheRound({ strokes: "[]", noReturnAt: null })).toBe(false);
  });
  it("a blank card marked NR: started (the only starter the holes cannot show)", () => {
    expect(startedTheRound({ strokes: BLANK, noReturnAt: MARK })).toBe(true);
    // As a cached board hands it back: a string.
    expect(startedTheRound({ strokes: BLANK, noReturnAt: MARK.toISOString() })).toBe(true);
  });
  it("one hole entered: started, mark or not", () => {
    const one = JSON.stringify([5, ...new Array(17).fill(null)]);
    expect(startedTheRound({ strokes: one, noReturnAt: null })).toBe(true);
    expect(startedTheRound({ strokes: one, noReturnAt: MARK })).toBe(true);
  });
  it("an unreadable card with no mark: did not start", () => {
    expect(startedTheRound({ strokes: "not json", noReturnAt: null })).toBe(false);
  });
  it("a match's stroke card cannot carry the mark: its holes alone", () => {
    expect(startedTheRound(withoutMark({ strokes: BLANK }))).toBe(false);
    expect(startedTheRound(withoutMark({ strokes: NINE }))).toBe(true);
  });
});

describe("holes entered", () => {
  it("holesEntered counts what is there", () => {
    expect(holesEntered(FULL)).toBe(18);
    expect(holesEntered(NINE)).toBe(9);
    expect(holesEntered(BLANK)).toBe(0);
  });
});
