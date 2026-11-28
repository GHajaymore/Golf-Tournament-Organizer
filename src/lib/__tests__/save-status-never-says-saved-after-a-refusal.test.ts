import { describe, it, expect } from "vitest";
import { statusWhenSettled } from "@/components/SaveState";
import { readSource } from "./source";

/**
 * B137: "Saved" never shows beside a refusal. The rule lives in the shared hook (`useSaveStatus(pending, failed)`),
 * not in each screen. The hook's falling edge asks `statusWhenSettled`.
 */
describe("the save badge after a press", () => {
  it("a refused or errored press is not Saved", () => {
    expect(statusWhenSettled(true)).toBe("idle");
  });
  it("a later press that succeeds is Saved", () => {
    expect(statusWhenSettled(false)).toBe("saved");
  });
  it("the hook reads the failure at the falling edge, and no screen keeps its own copy", () => {
    const hook = readSource("src/components", "SaveState.tsx");
    expect(hook).toMatch(/statusWhenSettled\(failedNow\.current\)/);
    expect(readSource("src/components", "CupTeams.tsx")).not.toMatch(/error \? "idle"/);
    expect(readSource("src/components", "CupTeams.tsx")).toMatch(/useSaveStatus\(acting, error\)/);
  });
});
