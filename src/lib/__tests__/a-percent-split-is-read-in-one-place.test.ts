import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A PERCENT SPLIT IS READ IN ONE PLACE (QA finding F5, 2026-12-07).
 *
 * The shared-costs form read each typed percentage itself — `Math.round` of a
 * `readDecimal` — and worked out "is it 100?" itself, on the rounded figures, so
 * 50.4 / 49.6 was recorded as 50 / 50. The server then rounded and clamped the
 * weights again on its own (`Math.min(99, Math.round(...))`). Two readers of one
 * typed figure, both rounding, and neither saying so.
 *
 * The rule now lives in `domain/percent-split.ts`: `basisPointsFrom` reads a box,
 * `percentSplitRefusal` says whether a line makes 100% (the same words on the form
 * and from the action), `percentText` writes it back, `isPercentLine` knows one
 * when it is reopened. The cents are `splitExactly`'s, through `shareOf`.
 *
 * This sweep, with controls that prove it can see a second copy:
 *  1. every file that names a percent split imports the rule;
 *  2. none of them reads a percentage, or works out the remainder to 100, by hand;
 *  3. the rule's functions are written once, and the form and the action both ask
 *     the one refusal.
 */

function sources(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue;
      sources(rel, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

const RULE = "src/lib/domain/percent-split.ts";
const IMPORTS_RULE = /from\s+["']@\/lib\/domain\/percent-split["']/;

/** A file that offers, sends or reads a split by percentages. */
const NAMES_A_PERCENT_SPLIT = /split\w*\??\s*(?:===|!==|:)\s*["']percent["']/;

/** A percentage read or totalled by hand, or a weight rounded or clamped to a whole-percent world. */
const BY_HAND = [
  /Math\.round\([^;\n]*(?:readDecimal\(|parseFloat\(|Number\(typed)/, // a typed figure rounded
  /\b100\s*-\s*\w*[Tt]otal\b/, // what is left to 100, worked out here
  /[Pp](?:ercent|ct)\w*\s*[*/]\s*100\b|\b100\s*[*/]\s*\w*[Pp](?:ercent|ct)/, // a percentage scaled by hand
  /\b10_?000\b/, // basis points by hand
  /Math\.min\(\s*99\b/, // a weight clamped instead of refused
];
const byHand = (src: string) => BY_HAND.some((re) => re.test(src));

const RULE_WRITTEN = /function\s+(?:basisPointsFrom|percentSplitRefusal|percentText|isPercentLine)\s*\(/;

describe("a percent split is read in one place", () => {
  const files = sources("src");
  const splitters = files.filter((f) => NAMES_A_PERCENT_SPLIT.test(readSource(f)));

  it("CONTROL: recognises the lines this replaced, and not the ones that replaced them", () => {
    // The old form and the old action, verbatim.
    expect(byHand('return { playerId, weight: Math.max(0, Math.round(figureOr(readDecimal(typed[playerId] ?? ""), 0))) };')).toBe(true);
    expect(byHand("weight: Math.max(0, Math.round(Number(typed[playerId] ?? \"\") || 0))")).toBe(true);
    expect(byHand('const percentOff = splitMode === "percent" ? 100 - percentTotal : 0;')).toBe(true);
    expect(byHand("const weight = Number.isFinite(s.weight) ? Math.max(0, Math.min(99, Math.round(s.weight))) : 0;")).toBe(true);
    expect(byHand("const cents = Math.round(amountCents * percent / 100);")).toBe(true);
    expect(byHand("const bp = Math.round(value * 10000);")).toBe(true);
    // The new ones.
    expect(byHand('const read = basisPointsFrom(typed[playerId] ?? "");')).toBe(false);
    expect(byHand("const percentOff = splitMode === \"percent\" ? percentSplitRefusal(shares.map((s) => s.weight)) : null;")).toBe(false);
    expect(byHand("Math.max(0, Math.min(MOST_SHARES, Math.round(sent)))")).toBe(false);
    expect(byHand("const MAX_EXPENSE_CENTS = 100_000_000;")).toBe(false);
    // And it knows a percent split when it sees one.
    expect(NAMES_A_PERCENT_SPLIT.test('if (splitMode === "percent") {')).toBe(true);
    expect(NAMES_A_PERCENT_SPLIT.test('splitBy?: "percent";')).toBe(true);
    expect(NAMES_A_PERCENT_SPLIT.test('cutMode: "percent",')).toBe(false);
  });

  it("finds the form and the action", () => {
    expect(files.length).toBeGreaterThan(200);
    expect(splitters).toEqual(expect.arrayContaining(["src/app/actions/expenses.ts", "src/components/MoneyClient.tsx"]));
  });

  it("every file that names a percent split asks the one rule", () => {
    const strays = splitters.filter((f) => f !== RULE && !IMPORTS_RULE.test(readSource(f)));
    expect(strays, "import basisPointsFrom / percentSplitRefusal from @/lib/domain/percent-split").toEqual([]);
  });

  it("none of them reads a percentage or works out the rest of 100 by hand", () => {
    const strays = splitters.filter((f) => f !== RULE && byHand(readSource(f)));
    expect(strays, "a percentage is basisPointsFrom's to read and percentSplitRefusal's to total").toEqual([]);
  });

  it("the rule is written once", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(files.filter((f) => RULE_WRITTEN.test(readSource(f)))).toEqual([RULE]);
  });

  it("the form and the action say the same sentence about a line that is not 100%", () => {
    for (const f of ["src/app/actions/expenses.ts", "src/components/MoneyClient.tsx"]) {
      expect(readSource(f), f).toMatch(/percentSplitRefusal\(/);
    }
    expect(readSource("src/components/MoneyClient.tsx")).toMatch(/basisPointsFrom\(/);
    expect(readSource("src/components/MoneyClient.tsx")).toMatch(/isPercentLine\(/);
  });
});
