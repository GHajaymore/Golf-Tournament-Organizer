import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * ONE RULE, ONE PLACE: what a hole's score is called and how it is marked is
 * `scoreKind` in `domain/score-payload.ts`. `scoreMark`, the report's
 * `scoreShape` and the pad's words are projections of it. A file that names a
 * mark (a mark class, "Birdie", "Eagle") AND compares against -1/-2/-3 is
 * deciding it for itself.
 */
const NAMES_A_MARK = /["'`](Birdie|Eagle|Albatross)["'`]|fr-s-(eagle|birdie|bogey)|is-(eagle|under|over)\b/;
const DECIDES_IT = /(===?|<=|>=|<|>)\s*-\s*[123]\b|case\s+-\s*[123]\s*:/;

function decidesAMarkItself(src: string): boolean {
  return NAMES_A_MARK.test(src) && DECIDES_IT.test(src);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      walk(p, out);
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("the mark rule is written once", () => {
  it("the control: a copy of the rule is caught", () => {
    expect(decidesAMarkItself(`if (toPar === -1) return "fr-s-birdie";`)).toBe(true);
    expect(decidesAMarkItself(`switch (rel) { case -1: return "Birdie"; }`)).toBe(true);
    expect(decidesAMarkItself(`const cls = scoreKind(s, par) === "birdie" ? "fr-s-birdie" : "";`)).toBe(false);
  });

  it("no file but score-payload.ts works a mark out from a difference", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = walk(join(process.cwd(), "src")).map((f) => f.slice(process.cwd().length + 1).split(sep).join("/"));
    expect(files.length).toBeGreaterThan(500);
    const offenders = files
      .filter((f) => f !== "src/lib/domain/score-payload.ts")
      .filter((f) => decidesAMarkItself(readSource(f)));
    expect(offenders, "these decide what a score is called or how it is marked — call scoreKind / scoreWord / scoreMark").toEqual([]);
  });
});
