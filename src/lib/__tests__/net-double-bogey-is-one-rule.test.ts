import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * ONE RULE, ONE PLACE: NET DOUBLE BOGEY (Rule 3.1b) IS WORKED OUT ONCE (second read of #1665,
 * SHOULD 2, 9 Dec 2026).
 *
 * `netDoubleBogey(par, strokesReceived)` in `domain/handicap-record.ts` is the cap on a played hole,
 * the figure a blank Stableford hole counts for handicap, and the pick-up a card records
 * (`stablefordPickUp` returns it). Until S9 it floored a plus player's strokes at nought; the fix was
 * made in one place because there was one place. `stableford-pick-up.test.ts` compares VALUES, so a
 * second `par + 2 + strokes` written correctly today would pass it, and would be the copy that is not
 * mended the next time the Rule's figure moves. This refuses the arithmetic's shape anywhere in `src`
 * but that one file.
 *
 * The shape: a par (`par`, `pars[h]`, `hole.par`, `holePar`) with 2 added and then something more, in
 * either order (`par + 2 + s`, `2 + par + s`, `par + s + 2`). Read through `readSource`, so a comment
 * explaining the Rule (several do) is not an offender.
 */
const PAR = String.raw`\b\w*[pP]ar\w*(?:\[[^\]]*\]|\.\w+)*`;
const SHAPES = [
  new RegExp(String.raw`${PAR}\s*\+\s*2\s*\+`),
  new RegExp(String.raw`\b2\s*\+\s*${PAR}\s*\+`),
  new RegExp(String.raw`${PAR}\s*\+\s*[\w.()[\]]+\s*\+\s*2\b`),
];

function worksTheCapOut(src: string): boolean {
  return SHAPES.some((re) => re.test(src));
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

const THE_ONE_PLACE = "src/lib/domain/handicap-record.ts";

describe("net double bogey is worked out once", () => {
  it("the control: a copy of the cap is caught, in each spelling, and the Stableford points rule is not", () => {
    expect(worksTheCapOut(`return par + 2 + Math.round(strokesReceived);`)).toBe(true);
    expect(worksTheCapOut(`const cap = pars[h] + 2 + Math.max(0, shots);`)).toBe(true);
    expect(worksTheCapOut(`const cap = hole.par + 2 + received;`)).toBe(true);
    expect(worksTheCapOut(`const cap = 2 + holePar + shots;`)).toBe(true);
    expect(worksTheCapOut(`const cap = par + shots + 2;`)).toBe(true);
    // Not a cap: the points per hole, and a par total.
    expect(worksTheCapOut(`return Math.max(0, 2 - (net - par));`)).toBe(false);
    expect(worksTheCapOut(`const out = parOut + parIn;`)).toBe(false);
  });

  it("the control: the one place itself holds the shape, so the sweep can see it where it is", () => {
    expect(worksTheCapOut(readSource(THE_ONE_PLACE)), THE_ONE_PLACE).toBe(true);
  });

  it(`no file in src but ${THE_ONE_PLACE} works the cap out for itself`, { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = walk(join(process.cwd(), "src")).map((f) => f.slice(process.cwd().length + 1).split(sep).join("/"));
    expect(files.length).toBeGreaterThan(500);
    expect(files).toContain(THE_ONE_PLACE);
    const offenders = files.filter((f) => f !== THE_ONE_PLACE).filter((f) => worksTheCapOut(readSource(f)));
    expect(offenders, "these work out net double bogey themselves — call netDoubleBogey(par, strokesReceived)").toEqual([]);
  });
});
