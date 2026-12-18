import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./source";

/**
 * EVERY EXPORTED FUNCTION IN `src/lib/*.ts` IS CALLED BY SOMETHING THAT IS NOT A TEST.
 *
 * `domain-is-reachable.test.ts` applies this rule to `src/lib/domain`, `src/lib/services` and `src/components`.
 * The top-level modules of `src/lib` (the help search's matching rule, for one) sat outside it, so a function
 * written, tested and called by nothing could live there unseen. This is the same rule for the files that sit
 * directly in `src/lib` (never its subfolders, which the other guard already covers).
 *
 * The matcher is a copy of that guard's, not an import: its helpers are not exported and that file is held by
 * other open pull requests. Comments are stripped first (`stripComments`, the reader `source-guard.test.ts`
 * insists on), and an import is not a use, so a barrel or an unused import cannot keep a dead function alive.
 */

const SRC = join(process.cwd(), "src");
const LIB = join(SRC, "lib");

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(p, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(p);
  }
  return out;
}

const isTest = (p: string) => p.includes("__tests__") || /\.(test|spec)\.tsx?$/.test(p);

const APP_FILES = filesUnder(SRC)
  .filter((p) => !isTest(p))
  .map((p) => ({ path: p, src: stripComments(readFileSync(p, "utf8")) }));

/** Files directly in src/lib, never a subfolder. */
const TOP_LEVEL = readdirSync(LIB, { withFileTypes: true })
  .filter((e) => e.isFile() && /\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name))
  .map((e) => join(LIB, e.name))
  .filter((p) => !isTest(p));

function exportedFunctions(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/g)) out.push(m[1]);
  for (const m of src.matchAll(/export\s+const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?(?:\(|function)/g)) out.push(m[1]);
  return out;
}

/** Calls, renders and by-name passes of `name` in `source`, imports removed. */
function uses(source: string, name: string): number {
  const src = source.replace(/^\s*import[\s\S]*?from\s+["'][^"']+["'];?/gm, "");
  let n = 0;
  for (const _ of src.matchAll(new RegExp(`(?<![A-Za-z0-9_$.])${name}\\s*[(<]`, "g"))) n += 1;
  for (const _ of src.matchAll(new RegExp(`\\.\\.\\.${name}\\s*[(<]`, "g"))) n += 1;
  for (const _ of src.matchAll(new RegExp(`<${name}[\\s/>]`, "g"))) n += 1;
  for (const _ of src.matchAll(new RegExp(`[{(,=]\\s*${name}\\s*[,})\\]]`, "g"))) n += 1;
  return n;
}

/** Definitions, so a definition is not its own caller. */
function definitions(src: string, name: string): number {
  let n = 0;
  for (const _ of src.matchAll(new RegExp(`(?:function|const)\\s+${name}\\s*[=(]`, "g"))) n += 1;
  return n;
}

/**
 * WHAT WAS ALREADY DEAD WHEN THIS SWEEP WAS WRITTEN (9 Dec 2026). Debt, not permission: the list may only
 * shrink. Each line is `file:name` relative to `src`, and says why it is here.
 */
const KNOWN_DEAD: string[] = [
  // read by its own unit tests only; no screen asks it
  "lib/bracket-visibility.ts:feederFraction",
  // read by its unit test only; the import screen does not call it
  "lib/csv.ts:duplicateColumns",
  // read by its unit test only; nothing offers dictation yet
  "lib/dictation.ts:canDictate",
  // read by its unit test only; callers check the format table directly
  "lib/formats.ts:isKnownFormat",
  // no caller and no test; the guest code is never forgotten on a press
  "lib/guest-code-memory.ts:dropGuestCode",
  // no caller and no test; a contrast helper nothing runs
  "lib/landing-palette.ts:landingWorstBackground",
  // read by a unit test only; the nav is built from the tiers, not this list
  "lib/nav-lifecycle.ts:everyEntry",
  // read by e2e/touch.spec.ts and nothing-is-covered.spec.ts (outside src) and unit tests; no screen asks it
  "lib/nav.ts:routesForTier",
  // read by its unit test only; the price screens do not call it
  "lib/plans.ts:discountedPrice",
  // read by its unit test only; offers are not on sale
  "lib/plans.ts:offerPrice",
  // read by its unit test only; prices are quoted in USD
  "lib/plans.ts:planCurrency",
  // named only in comments; offers are not on sale (offers-are-not-on-sale.test.ts), so no surface calls it
  "lib/plans.ts:publicOffers",
  // read by its unit test only; Help renders the lines directly
  "lib/player-help.ts:helpLineLabels",
  // read by its unit test only; the action validates the style another way
  "lib/side-style.ts:cleanSideStyle",
  // no caller and no test; superseded by wantsTeams
  "lib/side-style.ts:isTeamFormat",
  // named only in comments; nav.ts dropped it
  "lib/side-style.ts:wantsTeams",
  // no caller and no test
  "lib/stage-types.ts:isWeeklyRound",
  // read by unit tests only; the card takes its colours from the tokens
  "lib/themes.ts:cardCss",
  // read by its unit test only; a contrast measurement
  "lib/themes.ts:darkGroundMargin",
  // read by its unit test only; a contrast measurement
  "lib/themes.ts:resolvedThemeVars",
  // read by its unit test only; a contrast measurement
  "lib/themes.ts:sunlightCheckFor",
  // read by its unit test only; the layout builds the variables another way
  "lib/themes.ts:themeVars",
  // read by unit tests only; no screen asks it
  "lib/tournament-settings.ts:canApproveScores",
  // read by unit tests only; no screen asks it
  "lib/tournament-settings.ts:usesEmailSignIn",
  // read by unit tests only; no screen asks it
  "lib/tournament-shape.ts:shapeOption",
  // named only in a comment in CreateFirstTournament.tsx; the groups are built another way
  "lib/tournament-templates.ts:templateGroup",
];

function sweep(files: string[]): { checked: number; dead: string[] } {
  const dead: string[] = [];
  let checked = 0;
  for (const file of files) {
    const src = stripComments(readFileSync(file, "utf8"));
    for (const name of exportedFunctions(src)) {
      checked += 1;
      const ownCalls = uses(src, name) - definitions(src, name);
      const called = ownCalls > 0 || APP_FILES.some((f) => f.path !== file && uses(f.src, name) > 0);
      if (!called) dead.push(`${file.slice(SRC.length + 1).split("\\").join("/")}:${name}`);
    }
  }
  return { checked, dead: dead.sort() };
}

const result = sweep(TOP_LEVEL);

describe("src/lib top-level modules are reachable", () => {
  it("found top-level files and functions, so an empty sweep cannot pass vacuously", () => {
    expect(TOP_LEVEL.length, "no top-level src/lib files found").toBeGreaterThan(30);
    expect(TOP_LEVEL.every((p) => !p.slice(LIB.length + 1).match(/[\\/]/))).toBe(true);
    expect(result.checked, "no exported functions found — the sweep is broken").toBeGreaterThan(50);
  });

  it("CONTROL: an exported function nothing calls is reported, one that is called is not", () => {
    // The matcher against a made-up module, so it is proved to see both directions without touching the tree.
    const src = "export function zzNobodyCallsThis() {}\nexport function zzSomebodyCallsThis() {}\n";
    const names = exportedFunctions(src);
    expect(names).toEqual(["zzNobodyCallsThis", "zzSomebodyCallsThis"]);
    const caller = "import { zzSomebodyCallsThis } from './x';\nzzSomebodyCallsThis();\n";
    expect(uses(caller, "zzSomebodyCallsThis")).toBe(1);
    expect(uses(caller, "zzNobodyCallsThis")).toBe(0);
    expect(APP_FILES.some((f) => f.src.includes("zzNobodyCallsThis"))).toBe(false);
  });

  it("an import is not a use, and a call through a spread is", () => {
    expect(uses("import { foo } from './x';\nconst a = 1;", "foo")).toBe(0);
    expect(uses("save(...argsFor(row));", "argsFor")).toBe(1);
    expect(uses("const sent = helper.argsFor(row);", "argsFor")).toBe(0);
  });

  it("reads a REAL top-level function as called (the instrument against the tree)", () => {
    // `stripComments` is exported by source.ts, which is a test helper; pick a lib file with a known caller.
    const callers = APP_FILES.filter((f) => uses(f.src, "clubToday") > 0);
    expect(callers.length, "the sweep cannot see a call site it is looking straight at").toBeGreaterThan(0);
  });

  it("adds nothing new that no screen or action calls", () => {
    const unexpected = result.dead.filter((f) => !KNOWN_DEAD.includes(f));
    expect(unexpected, "written and reachable from nothing — finish it, call it, or delete it").toEqual([]);
  });

  it("shrinks: the list does not name anything that is now alive", () => {
    const stale = KNOWN_DEAD.filter((k) => !result.dead.includes(k));
    expect(stale, "no longer dead — remove it from KNOWN_DEAD").toEqual([]);
  });
});
