import { describe, it, expect } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { CI_DATABASE_URL, demoVideoRefusal } from "../../../e2e/demo-video-guard";
import { specFiles } from "../../../scripts/qa/time-shard.mjs";
import { readSource, readVerbatim } from "./source";

/**
 * THE SET-UP DEMO VIDEO IS A RECORDER ON CI'S THROWAWAY DATABASE, AND IN NO ROUND (Ajay, 8 Dec 2026; Hard rule 1).
 * It signs a club up and makes a tournament under names that look real; those rows must never reach the shared
 * development database, and the recorder must never slow or flake a round.
 */

const CI = { CI: "true", DATABASE_URL: CI_DATABASE_URL, PRISMA_DATABASE_URL: CI_DATABASE_URL };

describe("the demo video runs only on CI's own database (fails closed)", () => {
  it("lets CI's service database through", () => {
    expect(demoVideoRefusal(CI)).toBeNull();
  });

  it("refuses every other environment, in a sentence", () => {
    const dev = "postgresql://postgres:postgres@localhost:5432/tourneyhq_dev";
    const cases: [string, Record<string, string | undefined>][] = [
      ["no CI variable", { ...CI, CI: undefined }],
      ["CI that is not true", { ...CI, CI: "1" }],
      ["no database url", { CI: "true" }],
      ["the development database", { CI: "true", DATABASE_URL: dev, PRISMA_DATABASE_URL: dev }],
      ["the development database behind CI's direct url", { ...CI, PRISMA_DATABASE_URL: dev }],
      ["the pooled url unset", { ...CI, PRISMA_DATABASE_URL: undefined }],
      ["a lookalike host", { CI: "true", DATABASE_URL: `${CI_DATABASE_URL}x`, PRISMA_DATABASE_URL: CI_DATABASE_URL }],
    ];
    for (const [label, env] of cases) expect(demoVideoRefusal(env)?.length ?? 0, label).toBeGreaterThan(20);
  });
});

describe("the recorder is in no round", () => {
  it("the standing suite's shards leave it out, and the file exists", () => {
    expect(existsSync("e2e/demo-setup-video.spec.ts")).toBe(true);
    // CONTROL: the filter still lists an ordinary spec, so an empty list is not what passes this.
    expect(specFiles()).toContain("e2e/a11y.spec.ts");
    expect(specFiles()).not.toContain("e2e/demo-setup-video.spec.ts");
  });

  it("the config ignores it unless E2E_DEMO_VIDEO=1, matches only it then, and refuses a database that is not CI's", () => {
    const config = readSource("playwright.config.ts");
    expect(config).toContain('"**/demo-setup-video.spec.ts"');
    expect(config).toMatch(/DEMO_VIDEO \? \[\] : \["\*\*\/demo-setup-video\.spec\.ts"\]/);
    expect(config).toMatch(/DEMO_VIDEO \? \{ testMatch: \["\*\*\/demo-setup-video\.spec\.ts"\] \}/);
    expect(config).toContain("demoVideoRefusal(process.env)");
    const spec = readSource("e2e/demo-setup-video.spec.ts");
    expect(spec, "the spec does not skip itself without the switch").toContain('process.env.E2E_DEMO_VIDEO !== "1"');
    expect(spec, "the spec does not ask the guard itself").toContain("demoVideoRefusal(process.env)");
  });

  it("only the demo-video workflow starts it, and that workflow runs on a button and on nothing else", () => {
    const workflow = readVerbatim(".github/workflows/demo-video.yml");
    const on = /^on:\s*\n((?: {2}.*\n|\s*\n|\s*#.*\n)+)/m.exec(workflow)?.[1] ?? "";
    expect(on.trim(), "the workflow has a trigger other than workflow_dispatch").toBe("workflow_dispatch:");
    expect(workflow).not.toMatch(/^\s*(push|pull_request|pull_request_target|schedule|workflow_run):/m);
    expect(workflow).not.toMatch(/\$\{\{\s*secrets\./);
    expect(workflow).toContain('E2E_DEMO_VIDEO: "1"');
    for (const f of readdirWorkflows().filter((f) => f !== "demo-video.yml")) {
      expect(readVerbatim(".github/workflows", f), `${f} sets the recorder's switch`).not.toContain("E2E_DEMO_VIDEO");
    }
  });

  it("the spec's names are the invented demo club's, on @example.invalid, and never a real address", () => {
    const spec = readSource("e2e/demo-setup-video.spec.ts");
    expect(spec).toContain("../src/lib/domain/demo-club");
    expect(spec).toContain("@example.invalid");
    expect(spec).not.toMatch(/@(gmail|yahoo|outlook|hotmail|icloud)\./i);
  });
});

function readdirWorkflows(): string[] {
  return readdirSync(".github/workflows").filter((f) => f.endsWith(".yml"));
}
