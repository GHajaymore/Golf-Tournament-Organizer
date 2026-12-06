import { describe, it, expect } from "vitest";
import { scoreKind, scoreWord, scoreMark } from "../score-payload";

/**
 * WHAT A HOLE'S SCORE IS CALLED, worked by hand from strokes minus par — never
 * through the code's own subtraction. Each row: strokes, par, the difference
 * a golfer reads off the card, then the answer.
 */
const TABLE: Array<[strokes: number, par: number, diff: number, kind: string, word: string, mark: string]> = [
  // par 3
  [1, 3, -2, "eagle", "Ace", " is-eagle"],
  [2, 3, -1, "birdie", "Birdie", " is-under"],
  [3, 3, 0, "par", "Par", ""],
  [4, 3, 1, "bogey", "Bogey", " is-over"],
  [5, 3, 2, "double", "Double bogey", " is-double"],
  [6, 3, 3, "worse", "+3", " is-double"],
  // par 4
  [1, 4, -3, "albatross", "Ace", " is-eagle"],
  [2, 4, -2, "eagle", "Eagle", " is-eagle"],
  [3, 4, -1, "birdie", "Birdie", " is-under"],
  [4, 4, 0, "par", "Par", ""],
  [5, 4, 1, "bogey", "Bogey", " is-over"],
  [6, 4, 2, "double", "Double bogey", " is-double"],
  [7, 4, 3, "worse", "+3", " is-double"],
  [10, 4, 6, "worse", "+6", " is-double"],
  // par 5
  [1, 5, -4, "albatross", "Ace", " is-eagle"],
  [2, 5, -3, "albatross", "Albatross", " is-eagle"],
  [3, 5, -2, "eagle", "Eagle", " is-eagle"],
  [4, 5, -1, "birdie", "Birdie", " is-under"],
  [5, 5, 0, "par", "Par", ""],
  [6, 5, 1, "bogey", "Bogey", " is-over"],
  [7, 5, 2, "double", "Double bogey", " is-double"],
  [8, 5, 3, "worse", "+3", " is-double"],
];

describe("scoreKind, scoreWord and scoreMark are one rule", () => {
  for (const [strokes, par, diff, kind, word, mark] of TABLE) {
    it(`${strokes} on a par ${par} is ${diff >= 0 ? "+" : ""}${diff}: ${word}`, () => {
      expect(scoreKind(strokes, par)).toBe(kind);
      expect(scoreWord(strokes, par)).toBe(word);
      expect(scoreMark(strokes, par)).toBe(mark);
    });
  }

  it("says nothing without a score or without a par", () => {
    expect(scoreKind(null, 4)).toBeNull();
    expect(scoreKind(undefined, 4)).toBeNull();
    expect(scoreKind(4, null)).toBeNull();
    expect(scoreKind(4, 0)).toBeNull();
    expect(scoreWord(null, 4)).toBe("");
    expect(scoreWord(4, undefined)).toBe("");
    expect(scoreMark(null, 4)).toBe("");
    expect(scoreMark(4, 0)).toBe("");
  });

  it("a pick-up carries no strokes, so it is not a score", () => {
    // Match play's "X" is a flag beside a null value, never a number.
    expect(scoreKind(null, 4)).toBeNull();
    expect(scoreWord(null, 4)).toBe("");
  });
});
