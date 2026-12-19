import { describe, expect, it } from "vitest";
import { marginToHoles } from "../match";
import { NO_NINES } from "../result-only";
import { isResultWrittenOut, RESULT_CELLS, resultCells, resultFromCells, sameMatch, typedResultOf, type TypedResult } from "../typed-result";
import type { HoleResult } from "../types";

/**
 * A FINAL RESULT THAT MAY HAVE TO BE SENT AGAIN (19 Dec 2026). It is stored written out as holes, and it must come back as the
 * winner and the margin it was typed as: sent again as its holes it lost the mark that nobody played them.
 */
const n = null;
/** Over four holes, by hand: two up with one to play is over on the 3rd; one up is the last hole won. */
const TWO_AND_ONE: HoleResult[] = ["H", "A", "A", n];
const ONE_UP_TO_B: HoleResult[] = ["H", "H", "H", "B"];

describe("a Final result read back from the club", () => {
  it("is the winner and margin it was typed as, with its nines", () => {
    expect(typedResultOf(TWO_AND_ONE, NO_NINES)).toEqual({ winner: "A", margin: "2&1", nines: NO_NINES });
    expect(typedResultOf(ONE_UP_TO_B, { front: "H", back: "B" })).toEqual({ winner: "B", margin: "1 UP", nines: { front: "H", back: "B" } });
    expect(typedResultOf(["H", "H", "H", "H"], NO_NINES)).toEqual({ winner: "H", margin: "", nines: NO_NINES });
  });

  it("CONTROL: the same holes without the mark were played, so they are not one", () => {
    expect(typedResultOf(TWO_AND_ONE, null)).toBeNull();
    expect(typedResultOf(TWO_AND_ONE, undefined)).toBeNull();
    expect(typedResultOf([n, n, n, n], NO_NINES)).toBeNull();
  });
});

describe("a card that is a Final result written out", () => {
  it("is one hole for hole: every lead and margin, halved, and over eighteen", () => {
    for (const card of [TWO_AND_ONE, ONE_UP_TO_B, ["H", "H", "H", "H"] as HoleResult[], marginToHoles("B", "3&2", 18), marginToHoles("A", "10&8", 18), marginToHoles("A", "2 UP", 18)]) {
      expect(isResultWrittenOut(card), JSON.stringify(card)).toBe(true);
    }
  });

  it("CONTROL: the same result won in another order, a match not over, and a blank card are not", () => {
    for (const card of [["A", "H", "A", n], ["H", "H", "A", n], [n, n, n, n], ["H", "A", "A", "B"]] as HoleResult[][]) {
      expect(isResultWrittenOut(card), JSON.stringify(card)).toBe(false);
    }
  });
});

describe("two cards that say one match", () => {
  const result: TypedResult = { winner: "A", margin: "2&1", nines: NO_NINES };
  it("the same holes, and the same of whether anybody played them", () => {
    expect(sameMatch({ card: TWO_AND_ONE, result }, { card: TWO_AND_ONE, result: { ...result, nines: null } })).toBe(true);
    expect(sameMatch({ card: TWO_AND_ONE, result }, { card: TWO_AND_ONE, result: null }), "a card that was played is not a result").toBe(false);
    expect(sameMatch({ card: TWO_AND_ONE, result }, { card: ONE_UP_TO_B, result })).toBe(false);
    expect(sameMatch({ card: TWO_AND_ONE, result }, { card: TWO_AND_ONE, result: { ...result, nines: { front: "A", back: n } } }), "the nines a Nassau is paid on").toBe(false);
  });
});

describe("a Final result kept on the device", () => {
  it("comes back as it was typed: won, won on the last, halved, and over eighteen with its nines", () => {
    const typed: [TypedResult, number][] = [
      [{ winner: "A", margin: "2&1", nines: NO_NINES }, 4],
      [{ winner: "B", margin: "1 UP", nines: NO_NINES }, 4],
      [{ winner: "H", margin: "", nines: NO_NINES }, 4],
      [{ winner: "B", margin: "3&2", nines: { front: "A", back: "B" } }, 18],
    ];
    for (const [result, holes] of typed) {
      const card = marginToHoles(result.winner, result.margin, holes);
      const cells = resultCells(result, card);
      expect(cells).toHaveLength(RESULT_CELLS);
      expect(resultFromCells(JSON.parse(JSON.stringify(cells)) as unknown[], holes)).toEqual({ result, card });
    }
  });

  it("anything else a device holds is not one", () => {
    for (const cells of [[], [n, 2, 1, n, n], ["A", n, n, n, n], ["A", 9, 1, n, n], ["A", "x", 1, n, n], ["zz", 2, 1, n, n]]) {
      expect(resultFromCells(cells, 4), JSON.stringify(cells)).toBeNull();
    }
  });
});
