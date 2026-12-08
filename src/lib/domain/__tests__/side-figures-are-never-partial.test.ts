import { describe, it, expect } from "vitest";
import { sideFiguresWords, sideGrossCell } from "../side-figures-words";
import { pairTotals, pairTotalPlaces, type PairRoundRow, type PairRoundStatus } from "../pair-totals";
import { rankedFigureKnown } from "../week-basis";

// What each round owes a pair's total (REQUIRED since FA3b): an eighteen-hole round, closed or still open.
const CLOSED: PairRoundStatus = { closed: true, holes: 18 };
const OPEN: PairRoundStatus = { closed: false, holes: 18 };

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
    teamId: id, name, members: [name], memberIds: [id], playingHandicap: 0, gross: net, net, points: 0, played: 18, toPar, levelPoints: 0, ...over,
  });
  // Round two leaves Ants' hole 16 out of the net: their total is 60 + 44 over 36 holes, a figure that LOOKS best.
  const r1 = [row("a", "Ants", 70, -2), row("b", "Bees", 72, 0)];
  const r2 = [row("a", "Ants", 60, -12, { parKnown: false }), row("b", "Bees", 72, 0)];

  it("CONTROL: with every figure known the lower total is first", () => {
    const rows = pairTotals([r1, [row("a", "Ants", 60, -12), row("b", "Bees", 72, 0)]], "net", [CLOSED, CLOSED]);
    expect(rows.map((r) => r.name)).toEqual(["Ants", "Bees"]);
    expect(pairTotalPlaces(rows, "net")).toEqual([1, 2]);
  });

  it("a pair with a round it could not work follows the known pair and holds no place", () => {
    const rows = pairTotals([r1, r2], "net", [CLOSED, CLOSED]);
    expect(rows.map((r) => [r.name, r.ranked])).toEqual([["Bees", true], ["Ants", false]]);
    expect(pairTotalPlaces(rows, "net")).toEqual([1, null]);
    expect(rows[1].rounds[1]).toBeNull();
  });
});

describe("both rules meet: holes played order the sides that can be worked, a card that cannot be worked is unplaced", () => {
  // One net round, par 72, worked by hand (strokes taken from the Rules, not from the code):
  //   Cats  thru 18, net 71  -> 1 under
  //   Dogs  thru  6, net 20  -> 4 under (par 24 for six holes of a 72)
  //   Ants  thru  9, net 28  -> would be 8 under, but a returned hole has no stroke index, so the net is not worked
  // Raw net order is Dogs 20, Ants 28, Cats 71; relative to par it is Dogs, Cats, with Ants unplaced at the foot.
  const mk = (id: string, net: number, played: number, toPar: number, over: Partial<PairRoundRow> = {}): PairRoundRow => ({
    teamId: id, name: id, members: [id], memberIds: [id], playingHandicap: 0, gross: net, net, points: 0, played, toPar, levelPoints: 0, ...over,
  });
  const round = [mk("Cats", 71, 18, -1), mk("Dogs", 20, 6, -4), mk("Ants", 28, 9, -8, { parKnown: false }), mk("Fox", 0, 0, 0)];

  it("the worked sides go by par for the holes played; the unworkable one follows them; the empty one is last", () => {
    const before = round.map((r) => mk(r.name, 0, 0, 0)); // round one not yet played: the total is round two alone
    const rows = pairTotals([before, round], "net", [OPEN, OPEN]);
    expect(rows.map((r) => r.name)).toEqual(["Dogs", "Cats", "Ants", "Fox"]);
    expect(pairTotalPlaces(rows, "net")).toEqual([1, 2, null, null]);
  });
});
