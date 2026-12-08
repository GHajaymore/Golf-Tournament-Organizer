import { describe, it, expect } from "vitest";
import { startedTheRound, isNoReturn, noReturnRefusal, holesEntered, withoutMark } from "../started";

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

describe("isNoReturn: what the sheet will print as NR", () => {
  it("marked and blank, or marked and incomplete: NR", () => {
    expect(isNoReturn({ strokes: BLANK, noReturnAt: MARK }, 18)).toBe(true);
    expect(isNoReturn({ strokes: NINE, noReturnAt: MARK }, 18)).toBe(true);
  });
  it("marked but every hole entered: a returned card, not NR", () => {
    expect(isNoReturn({ strokes: FULL, noReturnAt: MARK }, 18)).toBe(false);
  });
  it("nine holes entered on a nine-hole round is complete", () => {
    expect(isNoReturn({ strokes: JSON.stringify(new Array(9).fill(4)), noReturnAt: MARK }, 9)).toBe(false);
  });
  it("no mark is never NR", () => {
    expect(isNoReturn({ strokes: NINE, noReturnAt: null }, 18)).toBe(false);
  });
});

describe("noReturnRefusal: which cards may be marked", () => {
  it("no card, a blank card, an incomplete card not approved: allowed", () => {
    expect(noReturnRefusal(null, 18)).toBeNull();
    expect(noReturnRefusal({ status: "entered", strokes: BLANK }, 18)).toBeNull();
    expect(noReturnRefusal({ status: "certified", strokes: NINE }, 18)).toBeNull();
  });
  it("an approved card is refused, in words", () => {
    expect(noReturnRefusal({ status: "approved", strokes: NINE }, 18)).toMatch(/approved/);
  });
  it("a complete card is refused: it was returned", () => {
    expect(noReturnRefusal({ status: "entered", strokes: FULL }, 18)).toMatch(/Every hole/);
  });
  it("holesEntered counts what is there", () => {
    expect(holesEntered(NINE)).toBe(9);
    expect(holesEntered(BLANK)).toBe(0);
  });
});
