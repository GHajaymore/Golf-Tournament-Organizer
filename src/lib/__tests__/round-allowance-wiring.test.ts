import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * Split out of `handicap-wiring.test.ts` (2026-12-10): these assertions READ the TEXT of
 * `round-allowance.ts` for exact statements, and that module is under mutation, so Stryker's
 * sandbox holds an instrumented copy in which the `if` is a `stryMutAct_…(…)` conditional and
 * the text no longer matches. The nightly's dry run (run 48481518288) aborted on it, so this file
 * sits in `CANNOT_RUN_IN_THE_SANDBOX`. The behaviour tests of `handicap-wiring.test.ts` stay in the
 * sandbox and keep killing mutants; `verify` still runs this file in the default config.
 */
const read = (p: string) => readSource(p);

// Moved here from `round-allowance.test.ts` (2026-12-10): line 176 of round-allowance.ts, `counting === 1 ? 75 : …`,
// instruments into more than 80 characters between the figures, so the TABLE pattern no longer matches in the sandbox.
describe("Best Ball's table lives in one place", () => {
  const TABLE = /\b75\b[^\n]{0,80}\b85\b[^\n]{0,80}\b100\b/;
  const ASKS_THE_TABLE = /\bbestBallAllowance\(/;

  it("CONTROL: the rule's own file holds the table and asks it", () => {
    const rule = readSource("src/lib/round-allowance.ts");
    expect(TABLE.test(rule)).toBe(true);
    expect(ASKS_THE_TABLE.test(rule)).toBe(true);
  });
});

describe("individual standings play off the Playing Handicap", () => {
  it("applies the stage's allowance to each scorecard", () => {
    // The allowance is the ROUND's (`round-allowance.ts`), taken there by `playingHandicapInRound`
    // (or its parts, `playingHandicapPartsInRound`), which the tournament resolver hands the stage.
    // Through `allowanceForBall` since S7: the committee's figure, else a Best Ball side's own, else the round's.
    const allowance = read("src/lib/round-allowance.ts");
    expect(allowance).toMatch(/const allowance = round \? allowanceForBall\(round, row\) : 100;/);
    expect(allowance).toMatch(/if \(round\.handicapAllowance > 0\) return round\.handicapAllowance;/);
    expect(allowance).toMatch(/return recommendedAllowance\(round\.format, round\.type\);/);
    // And it is the UNROUNDED figure the allowance is taken of (95% of a rounded course handicap,
    // rounded again, was the defect).
    expect(read("src/lib/round-allowance.ts")).toMatch(/roundPlayingHandicap\(resolved\.exact, allowance, parStrokes\)/);
  });
});
