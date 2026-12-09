import { describe, it, expect } from "vitest";
import { readVerbatim } from "./source";
import { jobsOf } from "./workflow-jobs";
// Plain JavaScript on purpose: these run on a bare runner.
import { loweredFloorLines, loweredFloors } from "../../../scripts/qa/lowered-floors.mjs";
import { MUTATED_MODULES } from "../../../stryker.config.mjs";

/**
 * F-1691-1 and F-1691-2 (QA gate on #1691, 9 Dec 2026).
 *
 * 1. No machine checked 27 mutation floors: the nightly ratchets the 8 arithmetic modules only. The weekly
 *    now runs the same script, same flags, `--scope=all --ratchet`, so a floor that drops turns it red.
 * 2. A LOWERED floor in mutation-baseline.json is the one edit QA must read, so `npm run qa:changed` names it.
 *    (Naming the file in TIER_RULES as tests is in scripts/qa/layers.mjs, held by open PRs: owed after they merge.)
 */
describe("the weekly ratchets every floor, not only the arithmetic core", () => {
  const weekly = readVerbatim(".github/workflows/weekly.yml").replace(/\r\n/g, "\n");
  const job = jobsOf(weekly)["mutation-all"] ?? "";

  it("has the job, and it runs the nightly's script and flags with --scope=all (control: the job was found)", () => {
    expect(job.length).toBeGreaterThan(200);
    expect(job).toContain("run: node scripts/mutation.mjs --scope=all --ratchet --quiet --concurrency 4");
    // The nightly's own line, so the two cannot drift to different flags.
    const nightly = readVerbatim("scripts/qa/layers.mjs");
    expect(nightly).toContain('command: "node scripts/mutation.mjs --scope=arithmetic --ratchet --quiet --concurrency 4"');
  });

  it("is a failing step, not a reporting one: the ratchet step cannot continue-on-error", () => {
    const step = job.slice(job.indexOf("- name: Mutation ratchet (all)"), job.indexOf("- name: Keep this week's mutation results"));
    expect(step).toContain("node scripts/mutation.mjs");
    expect(step).not.toContain("continue-on-error");
    expect(step).not.toContain("|| true");
  });

  it("runs Node 22 (StrykerJS 10), keeps its own incremental cache, and has a time limit above a cold run", () => {
    expect(job).toContain('node-version: "22"');
    expect(job).toContain("stryker-incremental-all-");
    const jobMin = Number(/^ {4}timeout-minutes:\s*(\d+)/m.exec(job)?.[1]);
    const stepMin = Number(/- name: Mutation ratchet \(all\)\n\s+timeout-minutes:\s*(\d+)/.exec(job)?.[1]);
    // 5,144 mutants x 2.2 s at concurrency 4 + 5 min dry run = ~195 min cold; the step must outlast it,
    // and the job must outlast the step by the always-run evidence steps.
    expect(stepMin).toBeGreaterThanOrEqual(200);
    expect(jobMin).toBeGreaterThanOrEqual(stepMin + 10);
    expect(jobMin).toBeLessThanOrEqual(360); // GitHub's own ceiling
  });

  it("the scope it names is every mutated module, and each has a floor (control: the list is not empty)", () => {
    const baseline = JSON.parse(readVerbatim("mutation-baseline.json")) as { modules: Record<string, number> };
    expect(MUTATED_MODULES.length).toBeGreaterThanOrEqual(27);
    expect(MUTATED_MODULES.filter((m: string) => !(m in baseline.modules))).toEqual([]);
  });
});

describe("qa:changed names a lowered mutation floor", () => {
  const before = { modules: { "a.ts": 90, "b.ts": 80, "c.ts": 70 } };

  it("names a module whose floor fell, and one that left the file", () => {
    const after = { modules: { "a.ts": 88.5, "b.ts": 80 } };
    expect(loweredFloors(before, after)).toEqual([
      { module: "a.ts", from: 90, to: 88.5 },
      { module: "c.ts", from: 70, to: null },
    ]);
    const text = loweredFloorLines(loweredFloors(before, after)).join("\n");
    expect(text).toContain("A MUTATION FLOOR IS LOWERED");
    expect(text).toContain("a.ts: 90 -> 88.5");
    expect(text).toContain("c.ts: 70 -> no floor");
  });

  it("says nothing for a raised, equal or new floor (controls)", () => {
    expect(loweredFloors(before, { modules: { "a.ts": 95, "b.ts": 80, "c.ts": 70, "d.ts": 10 } })).toEqual([]);
    expect(loweredFloorLines([])).toEqual([]);
  });

  it("is wired into qa:changed", () => {
    const script = readVerbatim("scripts/qa/what-changed.mjs");
    expect(script).toContain("loweredFloorLines(loweredFloors(was, now))");
  });
});
