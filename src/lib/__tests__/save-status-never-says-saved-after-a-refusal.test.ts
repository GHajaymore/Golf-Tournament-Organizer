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
const KNOWN_GAPS: string[] = [];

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

/**
 * B137-b: the five screens that were gaps. Each hands the hook what it holds as a refusal, and the three that start
 * many presses through one wrapper clear every refusal they read when a press starts, so a stale one from another
 * control can never hide a true "Saved". A refusal helper named `...Said` / `...Refused` that is read but never
 * cleared would fall through to the wrong badge.
 */
const SCREENS: Record<string, { file: string; arg: RegExp }> = {
  prizes: { file: "PrizesClient.tsx", arg: /useSaveStatus\(pending, refusalHeld\)/ },
  cut: { file: "CutControl.tsx", arg: /useSaveStatus\(saving, refused\)/ },
  registration: { file: "RegistrationClient.tsx", arg: /useSaveStatus\(pending, refusalHeld\)/ },
  rounds: { file: "rounds/use-round-ctx.tsx", arg: /useSaveStatus\(pending, refusalHeld\)/ },
  announcements: { file: "AnnouncementsClient.tsx", arg: /useSaveStatus\(pending, refusal\)/ },
};
const sourceOf = (file: string) => callers.find((c) => c.name === file)!.src;

describe("the screens that were gaps now map a refusal to the badge", () => {
  for (const [name, s] of Object.entries(SCREENS)) {
    it(`${name} tells the hook about its refusals`, () => {
      expect(sourceOf(s.file)).toMatch(s.arg);
    });
  }

  // The names read in each wrapper's `refusalHeld`, and the setter that must clear each in the press wrapper.
  const WRAPPED: Record<string, { reads: string[]; wrapper: RegExp }> = {
    "PrizesClient.tsx": {
      reads: ["structureRefused", "ruleRefused", "addRefused", "rowRefused", "amountRefused"],
      wrapper: /const press = [\s\S]*?startTransition\(work\);/,
    },
    "RegistrationClient.tsx": {
      reads: ["rowError", "addError", "switchRefused", "importResult"],
      wrapper: /const startTransition = [\s\S]*?startRawTransition\(work\);/,
    },
    "rounds/use-round-ctx.tsx": {
      reads: ["refused", "formatSaid", "dueError", "optError", "dateRefused", "removeRefused", "keptByRefusal", "scoringRefusal"],
      wrapper: /const startTransition = [\s\S]*?startRawTransition\(work\);/,
    },
  };
  for (const [file, w] of Object.entries(WRAPPED)) {
    it(`${file}: every refusal the hook is told about is cleared when a press starts`, () => {
      const src = sourceOf(file);
      const held = src.match(/const refusalHeld =([\s\S]*?);/)![1];
      const wrapper = src.match(w.wrapper)![0];
      for (const n of w.reads) {
        expect(held, `${n} is not in refusalHeld`).toMatch(new RegExp(`\\b${n}\\b`));
        const setter = n === "rowError" ? "setRowError" : `set${n[0].toUpperCase()}${n.slice(1)}`;
        expect(wrapper, `${n} is read by the badge but not cleared by the press (a stale one would hide a true Saved)`).toMatch(new RegExp(`\\b${setter}\\b`));
      }
    });
  }

  it("every press on these screens goes through the wrapper, never the raw transition", () => {
    expect(sourceOf("PrizesClient.tsx")).not.toMatch(/\bstartTransition\(async/);
    expect(sourceOf("RegistrationClient.tsx")).not.toMatch(/startRawTransition\(async/);
    expect(sourceOf("rounds/use-round-ctx.tsx")).not.toMatch(/startRawTransition\(async/);
  });

  it("CutControl's ties and scope say a refusal instead of dropping it", () => {
    const src = sourceOf("CutControl.tsx");
    expect(src).toMatch(/const res = caughtUp\(await setStageCutTies/);
    expect(src).toMatch(/const res = caughtUp\(await setStageCutScope/);
  });
});
