import { describe, it, expect } from "vitest";
import { readVerbatim } from "./source";

/**
 * The round's "install the browser" step tries three times, each held to four minutes. Two nits (B73):
 * a hung attempt that ignores the polite stop must still be killed (`timeout -k`), and the pause between
 * attempts is skipped after the last one (nothing follows it but the error). The warning and the final
 * error keep their words: the verdict reads them.
 */
const STEP_NAME = "- name: Install the browser this part drives";

function installStep(workflow: string): string {
  const start = workflow.indexOf(STEP_NAME);
  expect(start).toBeGreaterThan(-1);
  const rest = workflow.slice(start + STEP_NAME.length);
  const next = rest.indexOf("\n      - name:");
  return next === -1 ? rest : rest.slice(0, next);
}

function problems(step: string): string[] {
  const out: string[] = [];
  if (!step.includes("timeout -k ")) out.push("no kill grace");
  const sleepLine = step.split("\n").find((l) => l.includes("sleep 15")) ?? "";
  if (!(sleepLine.includes('"$attempt"') && sleepLine.includes("-lt 3"))) out.push("sleep not guarded by the attempt count");
  if (!step.includes("::error::The browser this part drives could not be installed in three attempts.")) out.push("final error missing");
  if (!step.includes("::warning::Installing the browser did not finish (attempt $attempt of 3); trying again.")) out.push("warning missing");
  return out;
}

const OLD_STEP = [
  "- name: Install the browser this part drives",
  "  run: |",
  "    for attempt in 1 2 3; do",
  "      if timeout 240 npx playwright install --with-deps chromium; then exit 0; fi",
  '      echo "::warning::Installing the browser did not finish (attempt $attempt of 3); trying again."',
  "      sleep 15",
  "    done",
  '    echo "::error::The browser this part drives could not be installed in three attempts."',
  "    exit 1",
].join("\n");

describe("the round's browser install retry", () => {
  it("kills a hung attempt after a grace period", () => {
    expect(installStep(readVerbatim(".github/workflows/round.yml"))).toContain("timeout -k 10 240");
  });

  it("does not sleep after the last attempt", () => {
    const step = installStep(readVerbatim(".github/workflows/round.yml"));
    const sleepLine = step.split("\n").find((l) => l.includes("sleep 15")) ?? "";
    expect(sleepLine).toContain('"$attempt"');
    expect(sleepLine).toContain("-lt 3");
  });

  it("still says the same words when all three attempts fail", () => {
    expect(problems(installStep(readVerbatim(".github/workflows/round.yml")))).toEqual([]);
  });

  it("control: the old step text fails these checks", () => {
    expect(problems(OLD_STEP)).toEqual(["no kill grace", "sleep not guarded by the attempt count"]);
  });
});
