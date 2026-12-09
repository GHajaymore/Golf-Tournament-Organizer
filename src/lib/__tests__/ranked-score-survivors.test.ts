import { describe, it, expect } from "vitest";
import {
  holdsNoOverallTotal,
  rankedScore,
  toParCell,
  toParOnBasis,
  unitIsNet,
  withStrokeBasis,
  type RankedRow,
} from "@/lib/domain/ranked-score";

/**
 * J49-b: what a board prints for a ranked row. Figures are worked by hand from the definitions: to par is
 * strokes minus par, net to par is net minus the same par (= gross to par minus the strokes received), and
 * level par is "E".
 */
const base: RankedRow = { pts: "", points: 0, toPar: 0, thru: 0, holesOwed: 18, started: true };
const row = (o: Partial<RankedRow>): RankedRow => ({ ...base, ...o });

describe("unitIsNet", () => {
  it("reads the word net, in any case, as a word", () => {
    expect(unitIsNet("net strokes")).toBe(true);
    expect(unitIsNet("Ranked by NET")).toBe(true);
    expect(unitIsNet("gross strokes")).toBe(false);
    expect(unitIsNet("Stableford points")).toBe(false);
    expect(unitIsNet("magnet")).toBe(false);
    expect(unitIsNet("network")).toBe(false);
    expect(unitIsNet(undefined)).toBe(false);
    expect(unitIsNet("")).toBe(false);
  });
});

describe("withStrokeBasis", () => {
  const score = { text: "+2", label: "Thru 11" };
  it("adds which to-par it is", () => {
    expect(withStrokeBasis(score, true, "net strokes")).toBe("Thru 11 · net");
    expect(withStrokeBasis(score, true, "gross strokes")).toBe("Thru 11 · gross");
  });
  it("leaves the label alone off a stroke round or beside a dash", () => {
    expect(withStrokeBasis(score, false, "net strokes")).toBe("Thru 11");
    expect(withStrokeBasis({ text: "–", label: "Thru 11" }, true, "net strokes")).toBe("Thru 11");
  });
});

describe("toParOnBasis", () => {
  it("net to par = to par - (gross - net): 81 gross, 53 net, +10 gross to par -> -18", () => {
    expect(toParOnBasis({ toPar: 10, gross: 81, net: 53 }, true)).toBe(-18);
    expect(toParOnBasis({ toPar: 10, gross: 81, net: 53, parKnown: true }, true)).toBe(-18);
  });
  it("is the gross figure on a gross board", () => {
    expect(toParOnBasis({ toPar: 10, gross: 81, net: 53 }, false)).toBe(10);
  });
  it("leaves a round with no par alone", () => {
    expect(toParOnBasis({ toPar: 81, gross: 81, net: 53, parKnown: false }, true)).toBe(81);
  });
  it("leaves the figure alone when gross or net is missing, and uses a net of 0", () => {
    expect(toParOnBasis({ toPar: 5, gross: 80 }, true)).toBe(5);
    expect(toParOnBasis({ toPar: 5, net: 70 }, true)).toBe(5);
    expect(toParOnBasis({ toPar: 5 }, true)).toBe(5);
    expect(toParOnBasis({ toPar: 5, gross: 0, net: 0 }, true)).toBe(5);
    expect(toParOnBasis({ toPar: 5, gross: 4, net: 0 }, true)).toBe(1);
  });
});

describe("toParCell", () => {
  it("prints level par as E, over as +n and under as -n", () => {
    expect(toParCell({ toPar: 0 })).toBe("E");
    expect(toParCell({ toPar: 3, parKnown: true })).toBe("+3");
    expect(toParCell({ toPar: -2 })).toBe("-2");
  });
  it("prints the placeholder (default an em dash) only when par is unknown", () => {
    expect(toParCell({ toPar: 71, parKnown: false })).toBe("—");
    expect(toParCell({ toPar: 71, parKnown: false }, "n/a")).toBe("n/a");
  });
});

describe("rankedScore", () => {
  const stroke = { isStroke: true };
  it("a player with no result yet is Not started", () => {
    expect(rankedScore(row({ started: false, pts: "3" }), stroke)).toEqual({ text: "–", label: "Not started" });
    expect(rankedScore(row({ started: false }), { isStroke: false })).toEqual({ text: "–", label: "Not started" });
  });
  it("a match round shows match points, a dash when there are none", () => {
    expect(rankedScore(row({ pts: "10.5", toPar: 4 }), { isStroke: false })).toEqual({ text: "10.5", label: "Match points" });
    expect(rankedScore(row({ pts: "" }), { isStroke: false })).toEqual({ text: "–", label: "Match points" });
  });
  it("is Final exactly when the holes played reach the holes owed", () => {
    expect(rankedScore(row({ thru: 18, holesOwed: 18, toPar: 2 }), stroke)).toEqual({ text: "+2", label: "Final" });
    expect(rankedScore(row({ thru: 17, holesOwed: 18, toPar: 2 }), stroke).label).toBe("Thru 17");
    expect(rankedScore(row({ thru: 19, holesOwed: 18 }), stroke).label).toBe("Final");
    expect(rankedScore(row({ thru: 18, holesOwed: 54 }), stroke).label).toBe("Thru 18");
  });
  it("is never Final when no holes are owed", () => {
    expect(rankedScore(row({ thru: 0, holesOwed: 0 }), stroke).label).toBe("Thru 0");
  });
  it("level par is E, not a dash; a round with no par is a dash with its label", () => {
    expect(rankedScore(row({ thru: 9, toPar: 0 }), stroke)).toEqual({ text: "E", label: "Thru 9" });
    expect(rankedScore(row({ thru: 9, toPar: 71, parKnown: false }), stroke)).toEqual({ text: "–", label: "Thru 9" });
    expect(rankedScore(row({ thru: 9, toPar: 3, parKnown: true }), stroke).text).toBe("+3");
  });
  it("Stableford shows points (0 is a real answer) and needs no par", () => {
    const sf = { isStroke: true, isStableford: true };
    expect(rankedScore(row({ thru: 18, points: 36, parKnown: false }), sf)).toEqual({ text: "36", label: "Final" });
    expect(rankedScore(row({ thru: 3, points: 0 }), sf)).toEqual({ text: "0", label: "Thru 3" });
  });
  it("Stableford shows a dash for a row that holds no overall total", () => {
    const sf = { isStroke: true, isStableford: true };
    expect(rankedScore(row({ points: 30, ranked: false, missedRound: "Round 1" }), sf).text).toBe("–");
    expect(rankedScore(row({ points: 30, ranked: true, missedRound: "Round 1" }), sf).text).toBe("30");
  });
  it("net is not subtracted here: the engine already did it", () => {
    expect(rankedScore(row({ thru: 18, toPar: -18, gross: 81, net: 53 }), { isStroke: true, isNet: true }).text).toBe("-18");
  });
});

describe("holdsNoOverallTotal", () => {
  const missed = { ranked: false, missedRound: "Round 2" };
  it("is true for an unranked row that missed a closed round and nothing else", () => {
    expect(holdsNoOverallTotal(missed)).toBe(true);
  });
  it("is false for a row that did not say it was unranked, or is ranked", () => {
    expect(holdsNoOverallTotal({ missedRound: "Round 2" })).toBe(false);
    expect(holdsNoOverallTotal({ ranked: true, missedRound: "Round 2" })).toBe(false);
  });
  it("is false with no missed round", () => {
    expect(holdsNoOverallTotal({ ranked: false })).toBe(false);
    expect(holdsNoOverallTotal({ ranked: false, missedRound: "" })).toBe(false);
  });
  it("is false when the row was cut, withdrew, was disqualified or did not start", () => {
    expect(holdsNoOverallTotal({ ...missed, missedCut: "Cut" })).toBe(false);
    expect(holdsNoOverallTotal({ ...missed, withdrew: true })).toBe(false);
    expect(holdsNoOverallTotal({ ...missed, disqualified: true })).toBe(false);
    expect(holdsNoOverallTotal({ ...missed, didNotStart: true })).toBe(false);
  });
});

/**
 * EQUIVALENT MUTANT (named, not killable):
 *
 * - `unitIsNet`'s `unit ?? ""` replaced by `unit ?? "Stryker was here!"`: the fallback only has to be a string with
 *   no word "net" in it, and either is, so an undefined unit reads as gross under both.
 */
