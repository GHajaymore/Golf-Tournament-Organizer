import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { readSource, stripComments } from "./source";
import { HOME_CSS } from "@/components/home/home-sheet";
import { BOX_CSS } from "@/components/launch/box-sheet";
import {
  cardCss,
  themeCss,
  themeVarsFor,
  varsForPresets,
  semanticVars,
  SEMANTIC_TOKENS,
  SEMANTIC_TOKENS_IN_THEME_CSS,
  DEFAULT_CLUB_THEME,
  DARK_GROUND,
  LIGHT_GROUND,
  THEME_PRESETS,
  FAIRWAY,
} from "../themes";

/** The card's scope. Not `[data-card]`: the print kit sets `data-card` on every printed card (QA F-1492-3). */
const SCOPE = '[data-look="card"]';

/**
 * THE CARD'S LOOK IS DRAWN ONLY WHERE IT IS SWITCHED ON (6 Dec 2026, design C).
 *
 * A room wears the look by its own wrapper (RD-03, 14 Dec), and so does Home's card (27 Dec): each draws
 * `CardLook`, the one component that sets `data-look="card"`, and what draws a room for a page brings
 * `card.css` and `room.css`. Home's own rules are a text its card sends (`home-sheet.ts`), read here beside
 * the two sheets. A screen in the new look can then stand beside one in the old. That is safe only because
 * EVERY selector of all three starts with `[data-look="card"]`: Next keeps a
 * sheet on the page as a person moves between rooms, so one bare `.c-card { ... }`
 * would restyle the next screen. This file holds that line, and the colour rules
 * the card's roles need: a hi-lit cell's words are `--color-on-hi` and nothing else.
 *
 * Part (c) holds that exactly ONE file in `src` sets `data-look`, once, and that the room and Home's card
 * both wear it by that file: the look is scoped, and written once. The wrapper is no part of the kit
 * (`src/components/CardLook.tsx`, outside `card/` and `room/`): it draws nothing, and a box the frame
 * opens when pressed may wear the look without the frame reaching a room. Part (d) holds
 * that the console's frame draws nothing of the card: the layouts reach neither the
 * components nor the sheets, so a page that mounts no room is sent none of it.
 *
 * The scope was `[data-card]` until S0c (8 Dec 2026). The print kit already sets
 * `data-card` on every printed card (`PrintPages.tsx`), under the layout C1
 * imports card.css into, so every card rule would have reached inside print.
 */

const CARD_CSS = [...["src/components/card/card.css", "src/components/room/room.css", "src/components/entry/check-cards.css", "src/components/boards/board.css"].map((f) => stripComments(readFileSync(join(process.cwd(), f), "utf8"))), HOME_CSS, BOX_CSS].join("\n");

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
        // A comma inside `:is(.a, .b)` does not end a selector.
        out.push({ selectors: prelude.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean), body: inner });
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
  return rules.flatMap((r) => r.selectors).filter((s) => !s.startsWith(SCOPE));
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
    expect(RULES.flatMap((r) => r.selectors)).toContain(`${SCOPE} .c-card`);
    expect(RULES.flatMap((r) => r.selectors), "room.css was not read").toContain(`${SCOPE} .r-row`);
    expect(RULES.flatMap((r) => r.selectors), "Check cards & close's sheet was not read").toContain(`${SCOPE} .cc-line`);
    expect(RULES.flatMap((r) => r.selectors), "board.css was not read").toContain(`${SCOPE} .b-under`);
    expect(RULES.flatMap((r) => r.selectors), "Home's sheet was not read").toContain(`${SCOPE} .h-foot`);
    expect(RULES.flatMap((r) => r.selectors), "the boxes' sheet was not read").toContain(`${SCOPE} .bx-box`);
  });

  it("(a) starts every selector with the scope, [data-look=card]", () => {
    expect(unscoped(RULES), "an unscoped rule would restyle production").toEqual([]);
  });

  it("(a, control) the walk does flag a bare rule, including one inside @media", () => {
    const bare = rulesOf(".c-card{color:red}");
    expect(unscoped(bare)).toEqual([".c-card"]);
    const nested = rulesOf(`@media (min-width:1px){.c-card{color:red}${SCOPE} .x{color:blue}}`);
    expect(unscoped(nested)).toEqual([".c-card"]);
    expect(unscoped(rulesOf(`${SCOPE} .c-card, .c-band{color:red}`))).toEqual([".c-band"]);
  });

  it("holds no hex colour anywhere: every colour is a token", () => {
    const hex = CARD_CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hex).toEqual([]);
    expect("a { color: #1a2b3c }".match(/#[0-9a-fA-F]{3,8}\b/g)).not.toBeNull();
  });

  /**
   * Every card role AND every meaning token (S0c, QA C5), except the three production already carries
   * at unchanged values (danger, its tint, warning), stays out of the theme's sheet: the card's own sends them.
   * Matched as `name:` so `--color-hi` is not found inside `--color-hi-x` and vice versa.
   */
  it("(b) themeCss and the club's theme vars never carry a card role or a new meaning token", () => {
    const already = new Set<string>(SEMANTIC_TOKENS_IN_THEME_CSS);
    const roles = [
      ...new Set([
        "--color-band",
        "--color-on-band",
        "--color-on-band-muted",
        "--color-link",
        "--color-band-line",
        "--color-band-rule",
        "--color-tint",
        ...SEMANTIC_TOKENS.filter((t) => !already.has(t)),
      ]),
    ];
    expect(roles).toContain("--color-ring");
    expect(roles).toContain("--color-hi");
    expect(roles).toContain("--color-on-hi");
    expect(roles).toContain("--color-score-under");
    for (const appearance of ["dark", "light", "auto"] as const) {
      const css = themeCss({ ...DEFAULT_CLUB_THEME, appearance });
      for (const role of roles) expect(css, `${role} leaked into themeCss (${appearance})`).not.toContain(`${role}:`);
    }
    for (const g of [DARK_GROUND, LIGHT_GROUND]) {
      const keys = [...Object.keys(themeVarsFor(DEFAULT_CLUB_THEME, g)), ...Object.keys(varsForPresets(THEME_PRESETS[0], FAIRWAY, g))];
      for (const role of roles) expect(keys, `${role} in varsForPresets`).not.toContain(role);
      // The three it does carry are the fixed meaning values, not a club's.
      const vars = themeVarsFor(DEFAULT_CLUB_THEME, g);
      for (const k of already) expect(vars[k], k).toBe(semanticVars(g)[k]);
    }
  });
});

/** Every source file under `src`, tests excluded. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "__tests__") sourceFiles(rel, out);
    } else if (/\.(tsx?|css)$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** Files that SET the card's scope attribute (JSX, a DOM call or a dataset write). A selector, `[data-look=...]`, only reads it. */
function scopeSetters(files: Array<[string, string]>): string[] {
  return files
    .filter(([, src]) => /(^|[^[])data-look=/.test(src) || src.includes('"data-look"') || src.includes("dataset.look"))
    .map(([f]) => f);
}

describe("(c) the scope attribute is the card's own", () => {
  const FILES = sourceFiles("src").map((f) => [f, stripComments(readFileSync(join(process.cwd(), f), "utf8"))] as [string, string]);

  it("is set by exactly one file, the look's own wrapper, once, with no exemption", () => {
    expect(FILES.length, "the file walk found almost nothing").toBeGreaterThan(300);
    expect(scopeSetters(FILES)).toEqual(["src/components/CardLook.tsx"]);
    const look = FILES.find(([f]) => f === "src/components/CardLook.tsx")?.[1] ?? "";
    expect(look.split("data-look=").length - 1, "the wrapper writes the attribute more than once, or not at all").toBe(1);
    expect(look).toContain('data-look="card"');
  });

  it("a room and Home's card each wear the look by drawing that wrapper", () => {
    for (const wearer of ["src/components/room/RoomCard.tsx", "src/components/home/HomeCard.tsx"]) {
      const src = FILES.find(([f]) => f === wearer)?.[1] ?? "";
      expect(src, `${wearer} was not read`).not.toBe("");
      expect(src, `${wearer} is drawn without the look`).toContain("<CardLook ");
      expect(src, `${wearer} brings the wrapper from somewhere else`).toMatch(/import \{ CardLook \} from "(?:\.\.|@\/components)\/CardLook";/);
    }
  });

  it("(control) the sweep sees a setter, and the print kit really does own data-card", () => {
    expect(scopeSetters([["src/x.tsx", '<div data-look="card">']])).toEqual(["src/x.tsx"]);
    expect(scopeSetters([["src/x.tsx", 'el.dataset.look = "card"']])).toEqual(["src/x.tsx"]);
    expect(scopeSetters([["src/x.tsx", `cardCss(theme, '#x [data-look="card"]')`]]), "a selector reads it").toEqual([]);
    // Why the scope moved: print sets data-card, so a [data-card] rule would reach every printed card.
    const print = FILES.find(([f]) => f === "src/components/print/PrintPages.tsx");
    expect(print?.[1]).toContain("data-card=");
    expect(CARD_CSS).not.toContain("[data-card]");
  });
});

/** Every file a source file reaches through its own imports, styles and lazy ones included. */
function reachedFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (file.endsWith(".css")) return;
    const src = stripComments(readFileSync(join(process.cwd(), file), "utf8"));
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const at = m[1].startsWith("@/") ? `src/${m[1].slice(2)}` : m[1].startsWith(".") ? posix.join(posix.dirname(file), m[1]) : null;
      if (!at) continue;
      const found = [at, `${at}.tsx`, `${at}.ts`, `${at}/index.ts`, `${at}/index.tsx`].find((p) => /\.(tsx?|css)$/.test(p) && existsSync(join(process.cwd(), p)));
      if (found) walk(found);
    }
  };
  walk(entry);
  return seen;
}

const ofTheKit = (files: Set<string>) => [...files].filter((f) => f.startsWith("src/components/room/") || f.startsWith("src/components/card/"));

describe("(d) a page that mounts no room is sent nothing of the card but its colours", () => {
  const FRAMES = ["src/app/layout.tsx", "src/app/(app)/layout.tsx", "src/app/(player)/layout.tsx"];

  it("no layout reaches a card component, a room component or their stylesheets", () => {
    for (const frame of FRAMES) expect(ofTheKit(reachedFrom(frame)), `${frame} sends the card to every page`).toEqual([]);
  });

  it("(control) the walk follows imports: the console's frame reaches its sidebar, and the styleguide reaches the room and both sheets", () => {
    expect(reachedFrom("src/app/(app)/layout.tsx")).toContain("src/components/Sidebar.tsx");
    const kit = ofTheKit(reachedFrom("src/app/styleguide/page.tsx"));
    for (const f of ["room/RoomCard.tsx", "room/SetupRow.tsx", "room/Dock.tsx", "room/RoomState.tsx", "room/Choice.tsx", "room/Customise.tsx", "room/room.css", "card/card.css"]) expect(kit).toContain(`src/components/${f}`);
  });

  it("the console sends the card's colours once, and only a room under the club's theme can read them", () => {
    const layout = readSource("src", "app", "(app)", "layout.tsx");
    expect(layout).toContain(`themeCss(theme, "#club-theme") + cardCss(theme, '#club-theme [data-look="card"]')`);
    // The desktop frame (RD-15) is the one other reader: its own scope, and only for a request that may draw it.
    expect(layout).toContain(`(frame ? cardCss(theme, "#club-theme .sh-frame") : "")`);
    // ...and only once a room is shown and never on a casual round: the guarantee, not the expression that holds it.
    expect(layout).toMatch(/const frame = merges\.size > 0 && !casualShell\b/);
    expect(layout.split("cardCss(").length - 1).toBe(2);
    for (const appearance of ["dark", "light", "auto"] as const) {
      const rules = rulesOf(cardCss({ ...DEFAULT_CLUB_THEME, appearance }, '#club-theme [data-look="card"]'));
      expect(rules.length).toBe(appearance === "auto" ? 2 : 1);
      for (const r of rules) {
        expect(r.selectors).toEqual(['#club-theme [data-look="card"]']);
        for (const [k] of declsOf(r)) expect(k, "the card's sheet sets colours and nothing else").toMatch(/^--color-/);
      }
    }
  });
});

/** Rules that paint `token` as their background, and every rule under one of them. */
function paintedOn(rules: Rule[], token: string): Rule[] {
  const painted = rules
    .filter((r) => declsOf(r).some(([k, v]) => (k === "background" || k === "background-color") && v.includes(`var(${token})`)))
    .flatMap((r) => r.selectors);
  return rules.filter((r) => r.selectors.some((s) => painted.some((l) => s === l || s.startsWith(`${l} `) || s.startsWith(`${l}.`) || s.startsWith(`${l}:`) || s.startsWith(`${l} >`))));
}

/** Meaning tokens used in rules on the band. */
function meaningOnBand(rules: Rule[]): string[] {
  const bad: string[] = [];
  for (const r of paintedOn(rules, "--color-band")) {
    for (const [k, v] of declsOf(r)) {
      for (const t of SEMANTIC_TOKENS) if (v.includes(`var(${t})`)) bad.push(`${r.selectors.join(", ")} { ${k}: ${v} }`);
    }
  }
  return bad;
}

describe("no meaning colour is drawn on the club's band (UI/UX, 8 Dec)", () => {
  it("every status on the band is --color-on-band and its word", () => {
    expect(paintedOn(RULES, "--color-band").length, "no rule paints the band").toBeGreaterThanOrEqual(1);
    // The fixed green measures 2.18:1 on Chakra's navy band and 1.16:1 on the dark-ground band.
    expect(meaningOnBand(RULES)).toEqual([]);
  });

  it("(control) the check does flag a Live dot in the good green on the band", () => {
    const planted = rulesOf(`${SCOPE} .c-band{background:var(--color-band)}${SCOPE} .c-band .live{color:var(--color-live)}`);
    expect(meaningOnBand(planted)).toHaveLength(1);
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
    const rules = rulesOf(`${SCOPE} .x{background:var(--color-hi)}${SCOPE} .x .y{color:var(--color-text-muted)}`);
    expect(hiRules(rules).filter((r) => !declsOf(r).some(([k, v]) => k === "color" && v === "var(--color-on-hi)"))).toHaveLength(1);
    expect(insideHi(rules)).toHaveLength(2);
  });
});
