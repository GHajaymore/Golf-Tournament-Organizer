import { describe, it, expect } from "vitest";
import { figureOnLeave, figureRefusal, figureWanted, type FigureRule } from "@/lib/figure-on-leave";

/**
 * WHAT A SELF-SAVING NUMBER BOX DOES WITH ITS TEXT WHEN IT IS LEFT (#1544, F2).
 *
 * The rule under test: nothing typed is ever replaced by a fallback. A figure the box takes is sent; the
 * figure it already had sends nothing; an empty box, or anything it does not take, goes back and says why.
 */

const CUT: FigureRule = { whole: true, min: 1 };
const PERCENT: FigureRule = { whole: true, min: 1, max: 100 };
const POINTS: FigureRule = { whole: false };

describe("figureOnLeave", () => {
  it("THE DEFECT: a cleared cut box retyped as 6 is 6, never the fallback beside it", () => {
    expect(figureOnLeave("6", 16, CUT)).toEqual({ kind: "save", value: 6 });
    expect(figureOnLeave("6", 1, CUT)).toEqual({ kind: "save", value: 6 });
  });

  it("an empty box saves nothing, whatever the box (it was the fallback: 1, or 0)", () => {
    expect(figureOnLeave("", 16, CUT)).toEqual({ kind: "refuse", why: "blank" });
    expect(figureOnLeave("   ", 3, POINTS)).toEqual({ kind: "refuse", why: "blank" });
  });

  it('"0" is 0 where the box takes it, and refused where it is below the least', () => {
    expect(figureOnLeave("0", 3, POINTS)).toEqual({ kind: "save", value: 0 });
    expect(figureOnLeave("0", 16, CUT)).toEqual({ kind: "refuse", why: "below" });
  });

  it('"06" is 6', () => {
    expect(figureOnLeave("06", 16, CUT)).toEqual({ kind: "save", value: 6 });
    expect(figureOnLeave("06", 1, POINTS)).toEqual({ kind: "save", value: 6 });
  });

  it('"6.5" is refused where whole numbers are required, and kept where a decimal is', () => {
    expect(figureOnLeave("6.5", 16, CUT)).toEqual({ kind: "refuse", why: "unreadable" });
    expect(figureOnLeave("6.0", 16, CUT), "4.0 is not a count").toEqual({ kind: "refuse", why: "unreadable" });
    expect(figureOnLeave("6.5", 1, POINTS)).toEqual({ kind: "save", value: 6.5 });
    expect(figureOnLeave("0,5", 1, POINTS), "a decimal comma").toEqual({ kind: "save", value: 0.5 });
  });

  it("a negative is refused below the least; with no least it goes to the server, which has the rule", () => {
    expect(figureOnLeave("-3", 16, CUT)).toEqual({ kind: "refuse", why: "below" });
    expect(figureOnLeave("-1", 0, POINTS)).toEqual({ kind: "save", value: -1 });
  });

  it("above the most is refused", () => {
    expect(figureOnLeave("101", 50, PERCENT)).toEqual({ kind: "refuse", why: "above" });
    expect(figureOnLeave("100", 50, PERCENT)).toEqual({ kind: "save", value: 100 });
  });

  it("very long input is refused, never a rounded giant", () => {
    expect(figureOnLeave("99999999999999999999999", 16, CUT)).toEqual({ kind: "refuse", why: "unreadable" });
    expect(figureOnLeave("1".repeat(400), 50, PERCENT)).toEqual({ kind: "refuse", why: "unreadable" });
    expect(figureOnLeave("9".repeat(30), 3, { whole: false, max: 1000 })).toEqual({ kind: "refuse", why: "above" });
  });

  it("text that is not a figure is refused — and so is the browser's badInput, which hands back an empty string", () => {
    for (const t of ["abc", "1e3", "0x10", "6a", "1,2,3"]) expect(figureOnLeave(t, 16, CUT), t).toEqual({ kind: "refuse", why: "unreadable" });
    expect(figureOnLeave("", 16, CUT, true)).toEqual({ kind: "refuse", why: "unreadable" });
  });

  it("the figure it already had sends nothing", () => {
    expect(figureOnLeave("16", 16, CUT)).toEqual({ kind: "keep" });
    expect(figureOnLeave("016", 16, CUT)).toEqual({ kind: "keep" });
    expect(figureOnLeave("0.50", 0.5, POINTS)).toEqual({ kind: "keep" });
  });

  it("full-width digits and a plus are the same figure", () => {
    expect(figureOnLeave("６", 16, CUT)).toEqual({ kind: "save", value: 6 });
    expect(figureOnLeave("+6", 16, CUT)).toEqual({ kind: "save", value: 6 });
  });
});

describe("the words", () => {
  it("say what the box went back to and what it takes", () => {
    expect(figureRefusal("The cut", 16, CUT, "blank")).toBe("The cut was left at 16: an empty box is not a number. Type a whole number, 1 or more.");
    expect(figureRefusal("The cut", 50, PERCENT, "above")).toBe("The cut was left at 50: type a whole number from 1 to 100.");
    expect(figureRefusal("Win", 3, POINTS, "unreadable")).toBe("Win was left at 3: type a number, like 1 or 0.5.");
    expect(figureWanted({ whole: true })).toBe("a whole number");
    expect(figureWanted({ whole: false, max: 9 })).toBe("a number, 9 or less");
  });
});
