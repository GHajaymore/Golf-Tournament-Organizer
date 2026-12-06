import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./source";
import {
  themeCss,
  themeVarsFor,
  varsForPresets,
  DEFAULT_CLUB_THEME,
  DARK_GROUND,
  LIGHT_GROUND,
  THEME_PRESETS,
  FAIRWAY,
} from "../themes";

/**
 * THE CARD'S LOOK IS DRAWN ONLY WHERE IT IS SWITCHED ON (6 Dec 2026, design C).
 *
 * `card.css` is imported once for the whole console (C1), so it sits in every
 * console route's CSS in production. It is harmless only because EVERY selector
 * starts with `[data-card]`, an attribute nothing sets until C1 puts it on
 * `#club-theme` under the home key. One bare `.c-card { ... }` and production
 * changes shape. This file holds that line, and the colour rules the card's
 * roles need: a hi-lit cell's words are `--color-on-hi` and nothing else.
 *
 * Parts (c) and (d) of the plan (`data-card` is set in one file, and no card
 * component imports `scoreboard-face`) land with C1, which is what sets the
 * attribute.
 */

const CARD_CSS = stripComments(readFileSync(join(process.cwd(), "src/components/card/card.css"), "utf8"));

interface Rule {
  selectors: string[];
  body: string;
}

/**
 * Every style rule in a stylesheet, at any depth of `@media` / `@container` /
 * `@supports`. `@keyframes` blocks are skipped whole (their "selectors" are
 * percentages). Written as a scan over braces, not a regex over the file, so a
 * rule inside an at-rule is not missed.
 */
function rulesOf(css: string): Rule[] {
  const out: Rule[] = [];
  let i = 0;
  const walk = (end: number) => {
    while (i < end) {
      const open = css.indexOf("{", i);
      if (open === -1 || open >= end) {
        i = end;
        return;
      }
      const prelude = css.slice(i, open).trim();
      // Find the matching close.
      let depth = 1;
      let j = open + 1;
      while (j < css.length && depth > 0) {
        if (css[j] === "{") depth += 1;
        else if (css[j] === "}") depth -= 1;
        j += 1;
      }
      const inner = css.slice(open + 1, j - 1);
      if (prelude.startsWith("@")) {
        if (!/^@(-\w+-)?keyframes/.test(prelude)) {
          const save = i;
          i = open + 1;
          // Recurse over the at-rule's own body.
          const sub = rulesOf(inner);
          out.push(...sub);
          i = save;
        }
      } else {
        out.push({ selectors: prelude.split(",").map((s) => s.trim()).filter(Boolean), body: inner });
      }
      i = j;
    }
  };
  walk(css.length);
  return out;
}

const RULES = rulesOf(CARD_CSS);

/** Selectors that do not start with the scope, whatever depth they sit at. */
function unscoped(rules: Rule[]): string[] {
  return rules.flatMap((r) => r.selectors).filter((s) => !s.startsWith("[data-card]"));
}

/** The declarations of a rule as [property, value] pairs. */
function declsOf(r: Rule): Array<[string, string]> {
  return r.body
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const k = d.indexOf(":");
      return [d.slice(0, k).trim(), d.slice(k + 1).trim()] as [string, string];
    });
}

/** Rules whose background is the lit cell's. */
function hiRules(rules: Rule[]): Rule[] {
  return rules.filter((r) => declsOf(r).some(([k, v]) => (k === "background" || k === "background-color") && v.includes("var(--color-hi)")));
}

/** Everything under a lit selector's descendants, plus the lit rule itself. */
function insideHi(rules: Rule[]): Rule[] {
  const lit = hiRules(rules).flatMap((r) => r.selectors);
  return rules.filter((r) => r.selectors.some((s) => lit.some((l) => s === l || s.startsWith(`${l} `) || s.startsWith(`${l}.`) || s.startsWith(`${l}:`))));
}

describe("the card's stylesheet is scoped", () => {
  it("reads the stylesheet at all (control: the walk finds rules and the known one)", () => {
    expect(RULES.length, "the rule walk found almost nothing").toBeGreaterThan(30);
    expect(RULES.flatMap((r) => r.selectors)).toContain("[data-card] .c-card");
  });

  it("(a) starts every selector with [data-card]", () => {
    expect(unscoped(RULES), "an unscoped rule would restyle production").toEqual([]);
  });

  it("(a, control) the walk does flag a bare rule, including one inside @media", () => {
    const bare = rulesOf(".c-card{color:red}");
    expect(unscoped(bare)).toEqual([".c-card"]);
    const nested = rulesOf("@media (min-width:1px){.c-card{color:red}[data-card] .x{color:blue}}");
    expect(unscoped(nested)).toEqual([".c-card"]);
    expect(unscoped(rulesOf("[data-card] .c-card, .c-band{color:red}"))).toEqual([".c-band"]);
  });

  it("holds no hex colour anywhere: every colour is a token", () => {
    const hex = CARD_CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hex).toEqual([]);
    expect("a { color: #1a2b3c }".match(/#[0-9a-fA-F]{3,8}\b/g)).not.toBeNull();
  });

  it("(b) themeCss and the club's theme vars never carry a card role", () => {
    const roles = ["--color-band", "--color-on-band", "--color-link", "--color-ring", "--color-hi", "--color-on-hi", "--color-band-line"];
    for (const appearance of ["dark", "light", "auto"] as const) {
      const css = themeCss({ ...DEFAULT_CLUB_THEME, appearance });
      for (const role of roles) expect(css, `${role} leaked into themeCss (${appearance})`).not.toContain(role);
    }
    for (const g of [DARK_GROUND, LIGHT_GROUND]) {
      const keys = [...Object.keys(themeVarsFor(DEFAULT_CLUB_THEME, g)), ...Object.keys(varsForPresets(THEME_PRESETS[0], FAIRWAY, g))];
      for (const role of roles) expect(keys, `${role} in varsForPresets`).not.toContain(role);
    }
  });
});

describe("a lit cell is read in its own colour", () => {
  it("(e) every rule that paints --color-hi sets color: var(--color-on-hi)", () => {
    const lit = hiRules(RULES);
    expect(lit.length, "no rule paints the Now cell").toBeGreaterThanOrEqual(1);
    const bad = lit.filter((r) => !declsOf(r).some(([k, v]) => k === "color" && v === "var(--color-on-hi)")).map((r) => r.selectors.join(", "));
    expect(bad).toEqual([]);
  });

  it("(e) nothing inside a lit cell is drawn in muted text, the link colour or the ring", () => {
    const inside = insideHi(RULES);
    expect(inside.length).toBeGreaterThan(1);
    const bad: string[] = [];
    for (const r of inside) {
      for (const [k, v] of declsOf(r)) {
        if (/var\(--color-(text-muted|link|ring)\)/.test(v)) bad.push(`${r.selectors.join(", ")} { ${k}: ${v} }`);
      }
    }
    // FC2/FC3: on dark, --color-text on the lit cell measured 1.04:1, and the ring could vanish.
    expect(bad).toEqual([]);
  });

  it("(e, control) the check does flag a lit rule without on-hi and a muted word inside one", () => {
    const rules = rulesOf("[data-card] .x{background:var(--color-hi)}[data-card] .x .y{color:var(--color-text-muted)}");
    expect(hiRules(rules).filter((r) => !declsOf(r).some(([k, v]) => k === "color" && v === "var(--color-on-hi)"))).toHaveLength(1);
    expect(insideHi(rules)).toHaveLength(2);
  });
});
