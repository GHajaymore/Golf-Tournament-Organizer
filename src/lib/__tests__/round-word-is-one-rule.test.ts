import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * "Week n" and "Session n" are `round-label.ts`'s alone (GPL ruling 1, 9 Dec 2026): a league closes a Week, a cup a
 * Session, everything else a Round, on every surface that names the close job. A second hand-built template is how
 * the same job came to be called "Close Round 1" on one screen and "Week 1" on another.
 *
 * KNOWN: files that still build one by hand because another open PR holds them. Each is slice B of the ruling and
 * comes OFF this list when it is made to call `roundOrWeekLabel` / `roundWordFor`. The list may only shrink: a file on
 * it that no longer has a template fails too, so it cannot go stale.
 */
const KNOWN = [
  // slice B: `sessionName`'s fallback (`Session ${index + 1}`), held by other open PRs.
  "lib/services/cup.ts",
  // slice B: the final report's four session labels, held by other open PRs.
  "lib/services/final-report.ts",
];

// Three forms of one second copy: the template (`Week ${n}`), the ternary (`${x ? "Week" : "Round"} ${n}`) and a label
// variable (`const label = x ? "Week" : "Day"`). The last two are caught as a bare "Week" / "Session" string literal.
const TEMPLATE = /\b(?:Week|Session) \$\{|(["'`])(?:Week|Session)\1/;
// NAMED EXCEPTIONS, each with its reason (not slice B): a literal that is not the close job's name.
const EXCEPTIONS = [
  // Writes a stored round DESCRIPTION ("Week 1 of 10") that the club may edit afterwards, not what the close job is called.
  "lib/domain/setup-questions.ts",
];
const HOME = "lib/domain/round-label.ts";
const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/** The files, relative to src, whose code (comments out) builds a Week or Session name by hand. */
export function handBuilt(files: { file: string; src: string }[]): string[] {
  return files.filter(({ file, src }) => file !== HOME && !EXCEPTIONS.includes(file) && TEMPLATE.test(stripComments(src))).map(({ file }) => file);
}

describe("the close job's word is one rule", () => {
  it("no file but round-label.ts builds a Week or Session name, beyond the KNOWN slice-B files", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = sourceFiles(SRC).map((f) => ({ file: relative(SRC, f).split(sep).join("/"), src: readFileSync(f, "utf8") }));
    const found = handBuilt(files);
    expect(found.filter((f) => !KNOWN.includes(f)), "a new hand-built Week/Session template").toEqual([]);
    expect(KNOWN.filter((f) => !found.includes(f)), "a KNOWN file that is clean now: take it off the list").toEqual([]);
  });

  it("CONTROL: the sweep sees a hand-built template, and not the rule's own file or a comment", () => {
    expect(handBuilt([{ file: "lib/services/fake.ts", src: "const a = `Session ${i + 1}`;" }])).toEqual(["lib/services/fake.ts"]);
    expect(handBuilt([{ file: "lib/services/fake.ts", src: "const a = `Week ${n}`;" }])).toEqual(["lib/services/fake.ts"]);
    // the ternary form, the label-variable form, and the named exception
    expect(handBuilt([{ file: "lib/services/fake.ts", src: 'const t = `${league ? "Week" : "Round"} ${n}`;' }])).toEqual(["lib/services/fake.ts"]);
    expect(handBuilt([{ file: "lib/services/fake.ts", src: "const label = cup ? 'Session' : 'Day'; return `${label} ${i}`;" }])).toEqual(["lib/services/fake.ts"]);
    expect(handBuilt([{ file: "lib/domain/setup-questions.ts", src: 'const label = a ? "Week" : "Day";' }])).toEqual([]);
    expect(handBuilt([{ file: HOME, src: "const a = `Week ${n}`;" }])).toEqual([]);
    expect(handBuilt([{ file: "lib/services/fake.ts", src: "// `Week ${n}` is the old way\nconst a = 1;" }])).toEqual([]);
  });
});
