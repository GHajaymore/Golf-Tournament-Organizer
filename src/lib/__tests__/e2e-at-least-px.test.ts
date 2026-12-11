import { describe, it, expect } from "vitest";
import { reachesPx, expectAtLeastPx, TOLERANCE_PX } from "../../../e2e/at-least-px";

describe("e2e at-least-px helper", () => {
  it("passes Firefox's fractional layout of a 44 and a 48 floor", () => {
    expect(reachesPx(43.99997, 44)).toBe(true);
    expect(reachesPx(47.99998, 48)).toBe(true);
    expect(reachesPx(44, 44)).toBe(true);
    expect(reachesPx(52, 44)).toBe(true);
  });

  it("fails a real shortfall", () => {
    expect(reachesPx(43.9, 44)).toBe(false);
    expect(reachesPx(43.5, 44)).toBe(false);
    expect(reachesPx(47.5, 48)).toBe(false);
    expect(reachesPx(Number.NaN, 44)).toBe(false);
    expect(reachesPx(0, 44)).toBe(false);
  });

  it("keeps the allowance at 0.01 px", () => {
    expect(TOLERANCE_PX).toBe(0.01);
  });

  it("throws with the label and the measure", () => {
    expect(() => expectAtLeastPx(43.9, 44, "Try again")).toThrow(/Try again: 43\.9px/);
    expect(() => expectAtLeastPx(43.99997, 44, "Try again")).not.toThrow();
  });
});
