import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { statusWhenSettled } from "@/components/SaveState";
import { readSource } from "./source";

/**
 * B137: "Saved" never shows beside a refusal. The rule lives in the shared hook (`useSaveStatus(pending, failed)`);
 * each screen hands it every refusal it can hold. The hook's falling edge asks `statusWhenSettled`.
 */
describe("the save badge after a press", () => {
  it("a refused or errored press is not Saved", () => {
    expect(statusWhenSettled(true)).toBe("idle");
  });
  it("a later press that succeeds is Saved", () => {
    expect(statusWhenSettled(false)).toBe("saved");
  });
  it("the hook reads the failure at the falling edge", () => {
    expect(readSource("src/components", "SaveState.tsx")).toMatch(/statusWhenSettled\(failedNow\.current\)/);
  });
});

const DIR = join(process.cwd(), "src", "components");
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? tsxFiles(p) : f.endsWith(".tsx") ? [p] : [];
  });
}

/** Screens that hold a refusal and still call the hook with one argument: B137-b empties this list. */
const KNOWN_GAPS = [
  "AnnouncementsClient.tsx",
  "CutControl.tsx",
  "PrizesClient.tsx",
  "RegistrationClient.tsx",
  "rounds/use-round-ctx.tsx",
];

const callers = tsxFiles(DIR)
  .map((p) => {
    const rel = relative(DIR, p).replace(/\\/g, "/");
    return { name: rel, src: readSource("src/components", rel) };
  })
  .filter((f) => /\buseSaveStatus\(/.test(f.src) && f.name !== "SaveState.tsx");

const holdsRefusal = (src: string) => /\bsetError\b|\bset\w*(Said|Refus\w*)\(|\buseAction\(|const \[error\b/.test(src);
const oneArgument = (src: string) => /useSaveStatus\(\s*[\w.]+\s*\)/.test(src);

describe("every screen that holds a refusal hands it to the save hook", () => {
  it("finds the callers at all (control: a sweep that finds nothing proves nothing)", () => {
    const names = callers.map((c) => c.name);
    for (const known of ["CupTeams.tsx", "TeamsClient.tsx", "ContestsClient.tsx", "CasualRoundPanel.tsx", "PrizesClient.tsx"]) {
      expect(names, known).toContain(known);
    }
  });
  it("the four fixed screens pass a second argument", () => {
    for (const name of ["CupTeams.tsx", "TeamsClient.tsx", "ContestsClient.tsx", "CasualRoundPanel.tsx"]) {
      const c = callers.find((x) => x.name === name)!;
      expect(oneArgument(c.src), name).toBe(false);
    }
  });
  it("no other screen with a refusal calls it with one argument, except the named gaps", () => {
    const loose = callers.filter((c) => holdsRefusal(c.src) && oneArgument(c.src)).map((c) => c.name).sort();
    expect(loose).toEqual([...KNOWN_GAPS].sort());
  });
  it("no screen keeps its own copy of the suppression", () => {
    for (const c of callers) expect(c.src, c.name).not.toMatch(/<SaveState status=\{[^}]*\?\s*"idle"/);
  });
});
