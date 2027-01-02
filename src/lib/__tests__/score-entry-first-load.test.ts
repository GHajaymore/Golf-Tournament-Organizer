import { describe, expect, it, vi } from "vitest";
import { readSource, readVerbatim } from "./source";
import { orNeedsSignal } from "../../components/LazyPanel";

/**
 * The first load of score entry (/entry) and the rounds screen (/stages).
 *
 * Score entry is used on a phone on the course, often on poor signal, so what
 * its first load carries is paid for there. Baseline 2026-11-13: /entry 217 kB,
 * /stages 199 kB, against 105 kB shared. A panel that sits behind a press and
 * writes to the server (a spreadsheet import, clearing a round, a round's
 * handicap overrides, a tie rule's control) is loaded when it is opened, with
 * `next/dynamic` through `LazyPanel`, so it is not part of that first load.
 *
 * One static `import { X } from "./X"` puts the panel back in the first load
 * and nothing else would notice, which is the fault this sweep refuses.
 *
 * Score entry itself (ScoreEntryClient, StrokePlayEntry, HoleByHoleCard and
 * the saved-card code) is deliberately NOT lazy: with no signal a chunk that
 * was never fetched cannot be fetched, and entry has to open and keep scoring.
 */

const LAZY: Array<{ client: string; panels: string[] }> = [
  { client: "src/components/EntryModes.tsx", panels: ["ScoreImport", "ClearScores"] },
  { client: "src/components/TeamScoreImport.tsx", panels: ["ScoreImport"] },
  { client: "src/components/TeamClearScores.tsx", panels: ["ClearScores"] },
  { client: "src/components/rounds/shared.tsx", panels: ["MatchTiebreakControl", "RoundHandicaps"] },
  { client: "src/components/CourseLibrary.tsx", panels: ["CardImport", "CourseSearch"] },
];

describe("the rounds screen loads the cut's tie panel when a tie is drawn", () => {
  it("the Rounds screen makes CutTiePanel with next/dynamic and never imports it statically", () => {
    const src = readSource("src/components/rounds/shared.tsx");
    const staticImport = [...src.matchAll(/import\s+([^;]*?)\s+from\s*["']([^"']+)["']/g)].some(
      ([, names]) => !/^type\s/.test(names) && /\bCutTiePanel\b/.test(names),
    );
    expect(staticImport).toBe(false);
    expect(/const\s+CutTiePanel\s*=\s*dynamic\(/.test(src)).toBe(true);
  });
});

/** The static value imports of `panel` in `src`, and whether it is made with next/dynamic. */
function howPanelIsLoaded(src: string, panel: string): { statically: boolean; dynamically: boolean } {
  // Every import statement is read for what it brings in and from where; it
  // counts if its specifier ends in the panel's file name, whatever the spelling
  // (./X, @/components/X, ../components/X).
  const statements = [...src.matchAll(/import\s+([^;]*?)\s+from\s*["']([^"']+)["']/g)];
  const statically = statements.some(([, names, spec]) => {
    const file = spec.split("/").pop();
    return file === panel && !/^type\s/.test(names) && new RegExp(String.raw`\b${panel}\b`).test(names);
  });
  const dynamically = new RegExp(String.raw`const\s+${panel}\s*=\s*dynamic\(`).test(src);
  return { statically, dynamically };
}

describe("score entry and the rounds screen load their rare panels when opened", () => {
  for (const { client, panels } of LAZY) {
    for (const panel of panels) {
      it(`${client} loads ${panel} with next/dynamic and never imports it statically`, () => {
        const src = readSource(client);
        const how = howPanelIsLoaded(src, panel);
        expect(how.statically).toBe(false);
        expect(how.dynamically).toBe(true);
      });
    }
  }

  it("a failed chunk load is retried, then shows a notice rather than throwing", async () => {
    const never = vi.fn(() => Promise.reject(new Error("chunk gone")));
    const shown = await orNeedsSignal(never as never, 2);
    expect(never).toHaveBeenCalledTimes(2);
    expect(typeof shown).toBe("function");
    let tries = 0;
    const Real = () => null;
    const flaky = async () => {
      if (tries++ === 0) throw new Error("blip");
      return Real;
    };
    expect(await orNeedsSignal(flaky as never, 3)).toBe(Real);
  });

  it("the sweep can see the fault: a static import is reported", () => {
    const bad = `import { ScoreImport } from "./ScoreImport";\nexport const x = 1;`;
    expect(howPanelIsLoaded(bad, "ScoreImport")).toEqual({ statically: true, dynamically: false });
    const aliased = `import { ScoreImport } from "@/components/ScoreImport";`;
    expect(howPanelIsLoaded(aliased, "ScoreImport").statically).toBe(true);
    const good = `const ScoreImport = dynamic(() => import("./ScoreImport"), { ssr: false });`;
    expect(howPanelIsLoaded(good, "ScoreImport")).toEqual({ statically: false, dynamically: true });
  });
});

/**
 * WEIGHT SLICE S4 (11 Dec 2026): the score-entry PAGE's rare paths are files of their own. `entry/page.tsx` is a server component,
 * so one static value import of a client component there puts it in the route's first load for every round, drawn or not. They come
 * in through `components/entry/lazy.tsx`, `next/dynamic` with the server render ON and `untilItComes` (never `orNeedsSignal`, never
 * `ssr: false`): a part the server draws stays drawn, and a signal lost after the page loaded loses nothing.
 */
const RARE = ["TeamEntryClient", "TeamScoreImport", "TeamClearScores", "CasualRoundPanel", "MatchKeeper", "ConfirmMatchResult", "ReopenMatchResult", "CheckCards", "CourseSetupPrompt"];
const RARE_FILES: Record<string, string> = {
  TeamEntryClient: "TeamEntryClient",
  TeamScoreImport: "TeamScoreImport",
  TeamClearScores: "TeamClearScores",
  CasualRoundPanel: "CasualRoundPanel",
  MatchKeeper: "MatchKeeper",
  ConfirmMatchResult: "ConfirmMatchResult",
  ReopenMatchResult: "ConfirmMatchResult",
  // Staff's, and one round's: a player's card never waits for it (S8, 1 Jan 2027).
  CheckCards: "entry/CheckCards",
  CourseSetupPrompt: "CourseSetupPrompt",
};

/** Which of `names` the source imports as a VALUE from anywhere but `entry/lazy`. */
function importedOutright(src: string, names: string[]): string[] {
  const hit = new Set<string>();
  for (const [, bound, spec] of src.matchAll(/import\s+([^;]*?)\s+from\s*["']([^"']+)["']/g)) {
    if (/^type\s/.test(bound) || /entry\/lazy$/.test(spec)) continue;
    for (const n of names) {
      // A type-only specifier inside braces (`{ type X }`) is erased.
      if (new RegExp(String.raw`(?<!type\s)\b${n}\b`).test(bound)) hit.add(n);
    }
  }
  return [...hit];
}

describe("the score-entry page's rare paths come in through entry/lazy, drawn by the server, asking until the file comes", () => {
  for (const file of ["src/app/(app)/entry/page.tsx", "src/components/CasualRoundScreen.tsx"]) {
    it(`${file} imports none of them outright`, () => {
      expect(importedOutright(readSource(file), RARE)).toEqual([]);
    });
  }

  it("the page takes its client parts from entry/lazy", () => {
    const src = readSource("src/app/(app)/entry/page.tsx");
    expect(src).toMatch(/from\s*["']@\/components\/entry\/lazy["']/);
    expect(readSource("src/components/CasualRoundScreen.tsx")).toMatch(/CasualRoundPanel\b[^;]*from\s*["']\.\/entry\/lazy["']/);
  });

  const lazy = readSource("src/components/entry/lazy.tsx");
  it("entry/lazy is a client file", () => {
    // `lazy` has its comments stripped: Stryker puts `// @ts-nocheck` above every file in its sandbox (the nightly, 12 Dec 2026).
    expect(lazy.trimStart()).toMatch(/^"use client"/);
  });
  it("entry/lazy holds these parts and no other: a new one is argued here first", () => {
    expect([...lazy.matchAll(/^export\s+(?:const|function|default|\{)\s*(\w*)/gm)].map((m) => m[1]).sort()).toEqual([...RARE].sort());
  });
  for (const name of RARE) {
    it(`${name} is dynamic with the server render on, and an import written inside the call`, () => {
      const m = lazy.match(new RegExp(String.raw`export const ${name} = dynamic\(([^\n]*)\);`));
      expect(m, `${name} is not exported from entry/lazy as a dynamic()`).not.toBeNull();
      const call = m![1];
      expect(call).toMatch(/untilItComes\(/);
      expect(call).toMatch(new RegExp(String.raw`import\(\s*"@/components/${RARE_FILES[name]}"\)`));
      // No `loading` either: it puts a Suspense edge round the part, which then can go blank, and wakes after the rest of the page.
      expect(call).not.toMatch(/\bssr\b|\bloading\b/);
      expect(call).not.toMatch(/orNeedsSignal/);
    });
  }

  it("the sign-off cards come in the match keeper's file: one first appears when the deciding hole is tapped", () => {
    const raw = readVerbatim("src/components/entry/lazy.tsx");
    for (const file of ["MatchKeeper", "ConfirmMatchResult"]) {
      const calls = raw.split("import(").filter((s) => s.includes(`"@/components/${file}")`));
      expect(calls.length, file).toBeGreaterThan(0);
      for (const c of calls) expect(c, file).toMatch(/^\/\* webpackChunkName: "entry-match" \*\//);
    }
  });

  it("CONTROL: an outright import is seen, a type import and the lazy file are not", () => {
    expect(importedOutright(`import { MatchKeeper } from "@/components/MatchKeeper";`, RARE)).toEqual(["MatchKeeper"]);
    expect(importedOutright(`import { ConfirmMatchResult, ReopenMatchResult } from "@/components/ConfirmMatchResult";`, RARE)).toEqual(["ConfirmMatchResult", "ReopenMatchResult"]);
    expect(importedOutright(`import type { TeamEntryRow, TeamEntryClient } from "@/components/TeamEntryClient";`, RARE)).toEqual([]);
    expect(importedOutright(`import { type TeamEntryRow } from "@/components/TeamEntryClient";`, RARE)).toEqual([]);
    expect(importedOutright(`import { MatchKeeper } from "@/components/entry/lazy";`, RARE)).toEqual([]);
  });
});
