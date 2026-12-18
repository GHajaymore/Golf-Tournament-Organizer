import { describe, it, expect } from "vitest";
import { countbackDetail } from "../match-tiebreak";
import type { HoleResult } from "../types";

/**
 * `countbackDetail` (the words a player reads under a level match) under Stryker, TRAIN-32 (9 Dec 2026).
 * Each expectation is counted by hand from the countback the Rules recommend: who won MORE of the holes in
 * the step. Invented cards only.
 *
 * Named EQUIVALENT, not tested:
 *  - `.replace(/\.$/, "")` made `/\./`: the label of every step ("Last 9 holes", "Toughest hole (stroke
 *    index 1)", ...) holds no full stop, so the first full stop IS the last character.
 *  - `.replace(/^./, ...)` made `/./`: without the anchor a non-global replace still takes the FIRST character.
 */
const card = (aWins: number[], bWins: number[]): HoleResult[] =>
  Array.from({ length: 18 }, (_, i) => (aWins.includes(i + 1) ? "A" : bWins.includes(i + 1) ? "B" : "H"));

const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];

describe("countbackDetail", () => {
  it("is the step's words with the full stop dropped and the first letter lower-cased", () => {
    // Last nine = holes 10..18: A wins 10 and 11, B wins 12. A 2, B 1.
    expect(countbackDetail(card([10, 11], [12]), SI, ["last-9"])).toBe("last 9 holes: 2–1");
  });

  it("is empty when no step separates them (every step level)", () => {
    expect(countbackDetail(card([1], [2]), SI, ["last-9", "last-3"])).toBe("");
    expect(countbackDetail(card([1], [2]), SI, [])).toBe("");
  });

  it("is empty for a sudden-death play-off: there is a deciding step but nobody has won yet", () => {
    expect(countbackDetail(card([], []), SI, ["sudden-death"])).toBe("");
  });

  it("is empty when the organizer leaves it halved", () => {
    expect(countbackDetail(card([18], []), SI, ["halved", "last-1"])).toBe("");
  });
});
