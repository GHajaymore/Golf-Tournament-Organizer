import { describe, it, expect } from "vitest";
import { sideFiguresWords, sideGrossCell } from "../side-figures-words";
import { pairTotals, type PairRoundRow } from "../pair-totals";
import { rankedFigureKnown } from "../week-basis";

/**
 * THE READERS THAT PRINT A SIDE'S FIGURES ASK WHAT THE CARD COULD WORK (P44-B1b, re-gate R1-R3).
 * Whole figures are distinctive (net 777, points 55) so a printed number cannot pass for a dash.
 */
const side = { gross: 90, net: 777, points: 55 };

describe("R1: the player's Today line", () => {
  it("CONTROL: a whole card prints every figure", () => {
    expect(sideFiguresWords(side, false)).toBe("90 gross, 777 net");
    expect(sideFiguresWords(side, true)).toBe("55 points");
  });
  it("a net the card could not work is a dash, never 0 or a partial sum (a gross four-ball on a pars-only card)", () => {
    expect(sideFiguresWords({ ...side, netKnown: false }, false)).toBe("90 gross, — net");
  });
  it("points and gross the card could not work are dashes too", () => {
    expect(sideFiguresWords({ ...side, pointsKnown: false }, true)).toBe("— points");
    expect(sideFiguresWords({ ...side, grossKnown: false }, false)).toBe("— gross, 777 net");
  });
});

describe("R3: the week sheet's gross cell", () => {
  it("prints the gross when it is known and a dash when it is not", () => {
    expect(sideGrossCell(side)).toBe(90);
    expect(sideGrossCell({ ...side, grossKnown: false })).toBe("—");
  });
  it("the ranked figure asks the one rule: points on Stableford, to-par otherwise", () => {
    expect(rankedFigureKnown("net", { parKnown: false })).toBe(false);
    expect(rankedFigureKnown("net", { pointsKnown: false })).toBe(true);
    expect(rankedFigureKnown("stableford", { pointsKnown: false })).toBe(false);
    expect(rankedFigureKnown("gross", {})).toBe(true);
  });
});

describe("R2: a pair's total is never placed on a partial figure", () => {
  const row = (id: string, name: string, net: number, toPar: number, over: Partial<PairRoundRow> = {}): PairRoundRow => ({
    teamId: id, name, members: [name], memberIds: [id], playingHandicap: 0, gross: net, net, points: 0, played: 18, toPar, holes: [], ...over,
  });
  const over = (...rounds: PairRoundRow[][]) =>
    pairTotals(rounds.map((rows, i) => ({ rows, holes: 18, number: i + 1, returned: false })), "net", { modified: false, everyRoundCounts: false, rules: "corrected" });
  // Round two leaves Ants' hole 16 out of the net: their total is 60 + 44 over 36 holes, a figure that LOOKS best.
  const r1 = [row("a", "Ants", 70, -2), row("b", "Bees", 72, 0)];
  const r2 = [row("a", "Ants", 60, -12, { parKnown: false }), row("b", "Bees", 72, 0)];

  it("CONTROL: with every figure known the lower total is first", () => {
    const rows = over(r1, [row("a", "Ants", 60, -12), row("b", "Bees", 72, 0)]);
    expect(rows.map((r) => r.name)).toEqual(["Ants", "Bees"]);
    expect(rows.map((r) => r.place)).toEqual([1, 2]);
  });

  it("a pair with a round it could not work follows the known pair and holds no place", () => {
    const rows = over(r1, r2);
    expect(rows.map((r) => [r.name, r.ranked])).toEqual([["Bees", true], ["Ants", false]]);
    expect(rows.map((r) => r.place)).toEqual([1, null]);
    expect(rows[1].rounds[1]).toBeNull();
  });
});
