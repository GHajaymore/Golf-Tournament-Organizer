import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readVerbatim, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { MUTATED_MODULES } from "../../../stryker.config.mjs";
import { CANNOT_RUN_IN_THE_SANDBOX } from "../../../vitest.mutation.config";

/**
 * A TEST THAT READS THE TEXT OF A MODULE UNDER MUTATION MUST BE HELD OUT OF THE SANDBOX (2026-12-10).
 *
 * Stryker's sandbox holds an INSTRUMENTED copy of every module in `MUTATED_MODULES`: a preamble
 * (`function stryNS_…`) at the top, and each `if`, `?:` and `&&` wrapped in a `stryMutAct_…(…)` call.
 * A test that reads such a module's source and matches an exact statement then fails in Stryker's
 * DRY RUN, and one failing test aborts the whole mutation part ("There were failed tests in the
 * initial test run"): the nightly's mutation signal, and the deploy gate for core commits with it.
 * That happened on 8, 9 and 10 Dec (run 48481518288: `handicap-wiring.test.ts` reading
 * `round-allowance.ts`), each time found by the nightly and fixed by hand.
 *
 * So a test file that reads a mutated module's source is one of:
 *   - in `CANNOT_RUN_IN_THE_SANDBOX` (vitest.mutation.config.ts), the default; or
 *   - in `READS_AND_SURVIVES` below, with the reason it is safe: its match is on a thing the
 *     instrumenter leaves alone (a call, an export, an import, a name), PROVED on an instrumented copy
 *     (instrument the ARITHMETIC_CORE files, run the mutation config with `--bail 0`). "The dry run
 *     passed" proves nothing: Stryker's dry run stops at the first failure (bail 1), and only the core
 *     files are instrumented, so a listed file's read of any other module has never been instrumented. A test that does BOTH (reads text and runs behaviour) should be split, as
 *     `handicap-wiring.test.ts` and `round-allowance-wiring.test.ts` were, rather than listed here.
 *
 * What counts as a READ: a call to `readSource`, `readVerbatim`, `read` or `readFileSync` whose
 * arguments name the module (as one path, or as `"src", "lib", "domain", "x.ts"` segments), or
 * name a constant holding the module's path. A sweep that walks every file in the tree names none
 * and is not seen here; it passes on instrumented copies because it asks a question the
 * instrumenter does not change (`mutation-ratchet.test.ts`, `vitest.mutation.config.ts` header).
 */
const READS_AND_SURVIVES: Record<string, string> = {
  "src/lib/__tests__/round-allowance.test.ts": "after the Best Ball TABLE read moved to round-allowance-wiring.test.ts, what it still matches in round-allowance.ts (OFF_THE_FORMAT, the freeze call, BEST_BALL_KEPT) is a call or a name; proved on an instrumented copy, 0 failures at --bail 0",
  "src/lib/__tests__/match-play-is-tapped-not-dictated.test.tsx": "asks whether stroke.ts and match.ts EXPORT a reader: an export line survives",
  "src/lib/__tests__/an-unranked-stableford-row-prints-no-total.test.tsx": "matches a name in stroke-agg.ts",
  "src/lib/__tests__/matrix-match-from-the-tenth.test.ts": "a matrix test: its read of match.ts is a call match, and the rest of the file RUNS the engine and must keep killing mutants",
  "src/lib/__tests__/a-net-board-shows-a-net-figure.test.ts": "an absence match (not.toMatch) on ranked-score.ts",
  "src/lib/__tests__/round-changes-ask-the-rounds-rule.test.ts": "matches the cutsMadeAfter call shape in cut-ready.ts",
  "src/lib/domain/__tests__/a-seeded-final-waits-for-the-cards.test.ts": "its read of cut-ready.ts is for a name; the file also RUNS the engine",
  "src/lib/__tests__/rule-citations.test.ts": "reads the cite in a COMMENT of cut.ts, which the instrumenter keeps",
};

const TESTS_DIRS = ["src", "e2e", "scripts"];
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".next" || name.startsWith(".next-")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.test\.tsx?$/.test(name) ? [path] : [];
  });

const READER = /\b(readSource|readVerbatim|read|readFileSync)\s*\(/g;

/** The text between the parenthesis opened at `open` and its match. */
function argumentsFrom(code: string, open: number): string {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")" && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}

const STRING = /(["'`])((?:\\.|(?!\1).)*)\1/g;
const literalsOf = (text: string): string[] => [...text.matchAll(STRING)].map((m) => m[2].split("\\").join("/"));

/** The mutated modules a test's code reads: `code` is its source with comments out. */
export function mutatedModulesRead(code: string, modules: readonly string[]): string[] {
  // `const HOME = "src/lib/domain/handicap.ts"` then `readSource(HOME)`.
  const held = new Map<string, string>();
  for (const m of code.matchAll(/\b(\w+)\s*(?::\s*[\w<>[\]]+\s*)?=\s*(["'`])([^"'`\n]+)\2/g)) held.set(m[1], m[3]);
  const found = new Set<string>();
  for (const call of code.matchAll(READER)) {
    const args = argumentsFrom(code, call.index! + call[0].length - 1);
    const lits = literalsOf(args);
    const named = [lits.join("/"), ...lits];
    for (const id of args.match(/\b[A-Za-z_]\w*\b/g) ?? []) if (held.has(id)) named.push(held.get(id)!);
    for (const mod of modules) if (named.some((n) => n === mod || n.endsWith(`/${mod}`))) found.add(mod);
  }
  return [...found];
}

describe("a test that reads a mutated module's text cannot run in Stryker's sandbox", () => {
  const SELF = "src/lib/__tests__/a-test-that-reads-a-mutated-module-is-held-out-of-the-sandbox.test.ts";
  const files = TESTS_DIRS.flatMap((d) => walk(join(process.cwd(), d)))
    .map((p) => relative(process.cwd(), p).split("\\").join("/"))
    .filter((f) => f !== SELF);
  const readers = (): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const f of files) {
      const hit = mutatedModulesRead(stripComments(readVerbatim(f)), MUTATED_MODULES);
      if (hit.length) out[f] = hit;
    }
    return out;
  };

  it("the reader is found when it is there, and not when it is not (a control)", () => {
    const modules = ["src/lib/round-allowance.ts", "src/lib/domain/cut-ready.ts", "src/lib/domain/handicap.ts"];
    expect(mutatedModulesRead(`const a = readSource("src/lib/round-allowance.ts");`, modules)).toEqual(["src/lib/round-allowance.ts"]);
    expect(mutatedModulesRead(`readSource("src", "lib", "domain", "cut-ready.ts")`, modules)).toEqual(["src/lib/domain/cut-ready.ts"]);
    expect(mutatedModulesRead(`const HOME = "src/lib/domain/handicap.ts"; readFileSync(join(process.cwd(), HOME), "utf8")`, modules)).toEqual([
      "src/lib/domain/handicap.ts",
    ]);
    expect(mutatedModulesRead(`readSource("src/lib/services/tournament.ts"); const x = "src/lib/round-allowance.ts";`, modules)).toEqual([]);
  });

  it(
    "every test that reads one is held out of the sandbox, or says why it survives it",
    { timeout: WHOLE_TREE_SWEEP_TIMEOUT },
    () => {
      const found = readers();
      // CONTROL: the sweep does see readers (this test is not passing on an empty list).
      expect(Object.keys(found).length, "the sweep found no test that reads a mutated module: it is not reading").toBeGreaterThan(0);
      expect(found["src/lib/__tests__/round-allowance-wiring.test.ts"], "the file this guard was written for").toContain("src/lib/round-allowance.ts");
      const loose = Object.keys(found).filter((f) => !CANNOT_RUN_IN_THE_SANDBOX.includes(f) && !(f in READS_AND_SURVIVES));
      expect(
        loose,
        "these tests read the text of a module under mutation (Stryker instruments it, so an exact-statement match fails the dry run and aborts the nightly's mutation part): move the reading half to its own file and add it to CANNOT_RUN_IN_THE_SANDBOX in vitest.mutation.config.ts",
      ).toEqual([]);
    },
  );

  /**
   * EVERY FILE, not only the mutated ones: the sandbox puts `// @ts-nocheck` above each of them. A test that asked a screen's
   * FIRST line for "use client" off the verbatim text stopped the whole mutation run (nightly 49000180385, 12 Dec 2026).
   * `readSource` strips comments, so it reads the same in and out of the sandbox.
   */
  it("no test asks for the first line of a source file off its verbatim text", () => {
    const firstLine = (src: string) => src.split("\n").filter((l) => /readVerbatim\(\s*["'`]src\//.test(l) && /\/\^|startsWith\(/.test(l));
    expect(firstLine(`expect(readVerbatim("src/a.tsx").trimStart()).toMatch(/^"use client"/);`), "CONTROL: the shape is not seen").toHaveLength(1);
    expect(files.flatMap((f) => firstLine(readVerbatim(f)).map((l) => `${f}: ${l.trim()}`)), "read it with readSource").toEqual([]);
  });

  it("the survive list holds only readers, and none that is also excluded", () => {
    const found = readers();
    expect(Object.keys(READS_AND_SURVIVES).filter((f) => !(f in found))).toEqual([]);
    expect(Object.keys(READS_AND_SURVIVES).filter((f) => CANNOT_RUN_IN_THE_SANDBOX.includes(f))).toEqual([]);
    expect(CANNOT_RUN_IN_THE_SANDBOX.filter((f) => !files.includes(f) && !statSync(join(process.cwd(), f), { throwIfNoEntry: false })?.isFile())).toEqual([]);
  });
});
