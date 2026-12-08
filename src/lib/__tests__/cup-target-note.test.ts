import { describe, it, expect } from "vitest";
import { cupTargetFor, cupTargetNote } from "../domain/cup";

/**
 * THE NOTE UNDER THE CUP'S SETTINGS: said exactly when `cupTargetFor` does not stand the stored figure, never otherwise.
 * Worked by hand: 1 point in play, every lineup out: more than half of 1 is 1; 2½ is above it. 28 points: 14 is at half
 * (not above), 14½ is more than half.
 */
describe("cupTargetNote", () => {
  it("says why 2½ does not stand on a one-point cup, in words", () => {
    expect(cupTargetNote(2.5, 1, true)).toBe("2½ no longer stands: with 1 in play, more than half is 1, so 1 is what decides the cup. Save 1, or empty the box.");
  });

  it("is silent when nothing is stored, when the figure stands, or when nothing is in play", () => {
    expect(cupTargetNote(0, 28, true)).toBeNull();
    expect(cupTargetNote(14.5, 28, true)).toBeNull();
    expect(cupTargetNote(1, 1, true)).toBeNull();
    expect(cupTargetNote(14.5, 0, false)).toBeNull();
  });

  it("is said exactly when cupTargetFor drops a stored figure, over every figure and total", () => {
    for (let t = 1; t <= 60; t += 1) {
      for (let p = 1; p <= 40; p += 1) {
        for (const known of [false, true]) {
          expect(cupTargetNote(t / 2, p, known) !== null, `${t / 2} of ${p}, known ${known}`).toBe(cupTargetFor(t / 2, p, known) === 0);
        }
      }
    }
  });
});
