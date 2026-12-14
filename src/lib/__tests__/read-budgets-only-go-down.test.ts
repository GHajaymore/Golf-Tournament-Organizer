import { describe, expect, it } from "vitest";
import { READ_BUDGETS, SLACK, readBreaches, readsIn, readsLine, tableDifference, tablesOf, type ReadBudget } from "../../../e2e/read-budgets";

/**
 * HOW OFTEN A SCREEN MAY READ THE DATABASE ONLY GOES DOWN (`e2e/read-budgets.ts`, counted by `e2e/reads-per-draw.spec.ts`).
 *
 * A casual round's screen read it 323 times before the rows of a draw were shared (counted from the code, 14 Dec 2026).
 * The hard tops here are what that work promised. Raising one is a ruling, written beside it with who and when; lowering
 * one is a better app and needs nobody.
 */
const PROMISED: Record<string, number | null> = {
  "casual-entry": 150,
  "casual-dashboard": 80,
  "casual-skins-entry": null,
  "organizer-dashboard": null,
};

describe("the ceilings on reads a draw", () => {
  it("names every screen that was promised, and lets none go higher", () => {
    expect(Object.keys(READ_BUDGETS).sort()).toEqual(Object.keys(PROMISED).sort());
    for (const [screen, budget] of Object.entries(READ_BUDGETS) as Array<[string, ReadBudget]>) {
      const promised = PROMISED[screen];
      if (promised !== null) {
        expect(budget.hardTop, `${screen} has lost its hard top`).not.toBeNull();
        expect(budget.hardTop!, `${screen} may read more than it was promised to`).toBeLessThanOrEqual(promised);
      }
      if (budget.ceiling && budget.hardTop !== null) expect(readsIn(budget.ceiling), `${screen}: its ceiling is over its hard top`).toBeLessThanOrEqual(budget.hardTop);
    }
  });

  it("holds a screen from both sides of its ceiling, and says which tables moved", () => {
    const budget: ReadBudget = { what: "a screen", ceiling: { Player: 6, Event: 4 }, hardTop: 20 };
    expect(readBreaches(budget, { Player: 6, Event: 4 })).toEqual([]);
    // A little under is not asked about; more than that is "lower it".
    expect(readBreaches(budget, { Player: 6, Event: 4 - SLACK })).toEqual([]);
    expect(readBreaches(budget, { Player: 6 - SLACK - 1, Event: 4 })).toEqual([expect.stringContaining("Lower it in this pull request")]);
    const over = readBreaches(budget, { Player: 7, Event: 4, Stage: 1 });
    expect(over).toEqual([expect.stringContaining("Player 7 (was 6), Stage 1 (was 0)")]);
  });

  it("holds the hard top before a ceiling has ever been counted", () => {
    const budget: ReadBudget = { what: "a screen", ceiling: null, hardTop: 5 };
    expect(readBreaches(budget, { Player: 5 })).toEqual([]);
    expect(readBreaches(budget, { Player: 6 })).toEqual([expect.stringContaining("must never pass 5")]);
    expect(readBreaches({ ...budget, hardTop: null }, { Player: 600 })).toEqual([]);
  });

  it("adds up what the server wrote, and prints a line to paste", () => {
    const tables = tablesOf("Event\nPlayer\nPlayer\nEvent\nPlayer\n");
    expect(tables).toEqual({ Player: 3, Event: 2 });
    expect(readsIn(tables)).toBe(5);
    expect(readsLine("casual-entry", tables)).toBe('READS PER DRAW casual-entry: 5 reads. ceiling: {"Player":3,"Event":2}');
    expect(tableDifference({ Player: 3 }, { Player: 3 })).toBe("");
  });
});
