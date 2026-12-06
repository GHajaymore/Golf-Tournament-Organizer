import { describe, it, expect } from "vitest";
import { validateCard, parseCard } from "../scorecard-parse";
import { blankParHoles, storedParsAreBlank } from "../blank-par";

/**
 * Foundation fix S2, the par half. Par is printed on every card, so a hole
 * with no par is a card nobody finished typing: it is refused, naming the
 * hole, and never stored as 0 or as a default 4. A par of 4 invented for the
 * 7th hole moves every Stableford point and every par-difference stroke on it.
 */
const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const SI = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];

describe("a blank par is refused, naming the hole", () => {
  it("control: the whole card passes", () => {
    expect(validateCard(PARS, [], SI).ok).toBe(true);
  });

  for (const [label, blank] of [
    ["zero", 0],
    ["NaN", Number.NaN],
    ["null", null],
    ["undefined", undefined],
  ] as const) {
    it(`a ${label} par on the 7th names hole 7 and does not save`, () => {
      const pars = PARS.map((p, i) => (i === 6 ? (blank as unknown as number) : p));
      const card = validateCard(pars, [], SI);
      expect(card.ok).toBe(false);
      const problem = card.problems.find((p) => p.row === "pars" && p.holes.includes(7));
      expect(problem?.holes).toEqual([7]);
      expect(problem?.message).toMatch(/hole 7 has no par/i);
    });
  }

  it("names every blank hole, not only the first", () => {
    const pars = PARS.map((p, i) => (i === 2 || i === 11 ? 0 : p));
    const problems = validateCard(pars, [], SI).problems.filter((p) => p.row === "pars");
    expect(problems.flatMap((p) => p.holes).sort((a, b) => a - b)).toEqual([3, 12]);
  });

  it("an empty par row is refused, not defaulted", () => {
    const card = validateCard([], [], SI);
    expect(card.ok).toBe(false);
    expect(card.problems.some((p) => p.row === "pars" && /par row is empty/i.test(p.message))).toBe(true);
    expect(card.pars).not.toContain(4);
  });

  it("a par row pasted as nothing is refused", () => {
    const card = parseCard({ pars: "  ", strokeIndex: SI.join(" ") });
    expect(card.ok).toBe(false);
    expect(card.problems.some((p) => p.row === "pars")).toBe(true);
  });

  it("the card handed back keeps the blank as it was typed, never a 4", () => {
    const pars = PARS.map((p, i) => (i === 6 ? 0 : p));
    expect(validateCard(pars, [], SI).pars[6]).toBe(0);
  });
});

describe("blankParHoles, the one answer to which holes have no par", () => {
  it("lists the 1-based holes that are not a positive number", () => {
    expect(blankParHoles([4, 0, 4, null, 4, Number.NaN], 6)).toEqual([2, 4, 6]);
  });
  it("counts a position past the end of a short row as blank", () => {
    expect(blankParHoles([4, 4], 4)).toEqual([3, 4]);
  });
  it("says nothing of a full row", () => {
    expect(blankParHoles(PARS, 18)).toEqual([]);
  });
});

describe("storedParsAreBlank, how the read-only count judges a stored card", () => {
  it("an empty string, an empty array and a zero in the row are blank", () => {
    expect(storedParsAreBlank("")).toBe(true);
    expect(storedParsAreBlank("[]")).toBe(true);
    expect(storedParsAreBlank(JSON.stringify(PARS.map((p, i) => (i === 3 ? 0 : p))))).toBe(true);
  });
  it("a full row, and a row that is not JSON at all, are not counted as blank-par", () => {
    expect(storedParsAreBlank(JSON.stringify(PARS))).toBe(false);
    expect(storedParsAreBlank("not json")).toBe(false);
  });
});
