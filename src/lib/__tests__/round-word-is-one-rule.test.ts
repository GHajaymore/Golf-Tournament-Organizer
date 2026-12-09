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

const TEMPLATE = /\b(?:Week|Session) \$\{/;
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
  return files.filter(({ file, src }) => file !== HOME && TEMPLATE.test(stripComments(src))).map(({ file }) => file);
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
    expect(handBuilt([{ file: HOME, src: "const a = `Week ${n}`;" }])).toEqual([]);
    expect(handBuilt([{ file: "lib/services/fake.ts", src: "// `Week ${n}` is the old way\nconst a = 1;" }])).toEqual([]);
  });
});
