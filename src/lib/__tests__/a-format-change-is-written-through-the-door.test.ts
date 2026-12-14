import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * THE DOOR HALF of `a-format-change-keeps-only-what-still-means-the-same.test.ts`, moved out on 2026-12-14: it reads the
 * TEXT of `round-allowance.ts`, a module under mutation, so it is held out of Stryker's sandbox
 * (`CANNOT_RUN_IN_THE_SANDBOX`). The half that RUNS the allowance rules stays in its own file and keeps killing mutants.
 */
describe("the door", () => {
  it("setStageFormat and saveRound write the format through roundAsFormat, which asks overridesAfterFormatChange", () => {
    const src = readSource("src/app/actions/tournament.ts");
    const body = src.slice(src.indexOf("export async function setStageFormat("), src.indexOf("export async function setStageHoles("));
    expect(body).toMatch(/roundAsFormat\(before, value\)/);
    expect(readSource("src/app/actions/rounds.ts")).toMatch(/roundAsFormat\(stage, format\)/);
    expect(readSource("src/lib/round-allowance.ts")).toMatch(/export function roundAsFormat\([\s\S]{0,500}\.\.\.overridesAfterFormatChange\(before, to\),/);
    expect(body).toMatch(/select: \{[^}]*handicapAllowance: true[^}]*allowanceWeights: true/);
  });
});
