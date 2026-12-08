import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import {
  paletteOf,
  paletteCss,
  paletteCardCss,
  semanticVars,
  SEMANTIC_TOKENS,
  DEFAULT_CLUB_THEME,
  DARK_GROUND,
  LIGHT_GROUND,
  type ClubTheme,
  type ContrastBar,
} from "../themes";

/**
 * MEANING IS NOT A CLUB COLOUR (S0c, 8 Dec 2026; QA conditions C3 and C4).
 *
 * Ajay, 8 Dec: "Score, error, warning and Live/Final colours are fixed on every club." Until S0c the
 * club's SECOND colour was also the app's "good" colour: it rang birdies, coloured Saved, marked Live
 * and money owed to you, so a club that picked a red second colour rang its birdies in red. Now what
 * a colour means comes from `semanticVars(ground)`, whose signature takes no palette. Three guards:
 *
 *  1. BEHAVIOUR, at the sink: for 500 seeded palettes x both grounds x both bars, every name in
 *     `SEMANTIC_TOKENS` in the emitted stylesheets has exactly the value it has for the default club.
 *  2. ONE SOURCE: no file but `themes.ts` assigns a meaning token (`--color-good:` in CSS,
 *     `"--color-good":` as a style key), bar the static defaults below, each with its reason; inside
 *     `themes.ts` only `semanticVars` assigns one; and no `color-mix` mixes a meaning token with a club
 *     colour.
 *  3. THE RATCHET: today's uses of the second colour, counted per file in all three forms it takes
 *     (the token, the `tag-accent-2` class, the `"accent-2"` tone), may only SHRINK. The C slices move
 *     each screen onto the meaning tokens and lower its count in the same PR. A new use cannot be added.
 */

/* ── 1. Behaviour ─────────────────────────────────────────────────────────── */

const SEED = 0x0c0c;
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The declarations of each block of a stylesheet, in order. */
function blocks(css: string): Array<Record<string, string>> {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => {
    const out: Record<string, string> = {};
    for (const d of m[2].split(";")) {
      const k = d.indexOf(":");
      if (k > 0) out[d.slice(0, k).trim()] = d.slice(k + 1).trim();
    }
    return out;
  });
}

/** Every meaning token both sinks emit for a theme on a bar, per block (dark, then light). */
function meaningOf(theme: ClubTheme, bar: ContrastBar): Array<Record<string, string>> {
  const palette = paletteOf(theme, bar);
  const theirs = blocks(paletteCss(palette, "#x"));
  const card = blocks(paletteCardCss(palette, "#x"));
  return card.map((c, i) => {
    const out: Record<string, string> = {};
    for (const t of SEMANTIC_TOKENS) {
      if (t in c) out[`card ${t}`] = c[t];
      if (t in theirs[i]) out[`theme ${t}`] = theirs[i][t];
    }
    return out;
  });
}

const hexOf = (next: () => number) => `#${Math.floor(next() * 0x1000000).toString(16).padStart(6, "0")}`;

describe("1. no club input reaches a meaning token", () => {
  const reference = meaningOf({ ...DEFAULT_CLUB_THEME, appearance: "auto" }, "stored");

  it("the reference carries every meaning token, on both grounds (control)", () => {
    expect(reference).toHaveLength(2);
    for (const block of reference) for (const t of SEMANTIC_TOKENS) expect(block[`card ${t}`], t).toBeDefined();
    expect(reference[0]["card --color-good"]).toBe(semanticVars(DARK_GROUND)["--color-good"]);
    expect(reference[1]["card --color-good"]).toBe(semanticVars(LIGHT_GROUND)["--color-good"]);
  });

  it("500 seeded palettes x both grounds x both bars draw the default club's meaning", () => {
    const next = rng(SEED);
    const presetKeys = ["verdigris", "sunset", "claret", "chakra", "optic", "fairway", "signal", "azalea"];
    const odd: string[] = [];
    for (let i = 0; i < 500; i += 1) {
      const custom = next() < 0.7;
      const theme: ClubTheme = {
        accentKey: custom ? "custom" : presetKeys[Math.floor(next() * presetKeys.length)],
        accentHex: hexOf(next),
        secondaryKey: next() < 0.7 ? "custom" : presetKeys[Math.floor(next() * presetKeys.length)],
        secondaryHex: hexOf(next),
        appearance: "auto",
      };
      for (const bar of ["stored", "sunlight"] as const) {
        const got = meaningOf(theme, bar);
        got.forEach((block, g) => {
          for (const [k, v] of Object.entries(reference[g])) {
            if (block[k] !== v) odd.push(`seed ${SEED} #${i} ${bar} ${g === 0 ? "dark" : "light"} ${JSON.stringify(theme)}: ${k} = ${block[k]}, default ${v}`);
          }
        });
      }
    }
    expect(odd, odd.slice(0, 6).join("\n")).toEqual([]);
  });
});

/* ── 2. One source ────────────────────────────────────────────────────────── */

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "__tests__") sourceFiles(rel, out);
    } else if (/\.(tsx?|css)$/.test(e.name)) out.push(rel);
  }
  return out;
}

const FILES = sourceFiles("src");
const THEMES = "src/lib/themes.ts";

/**
 * Static declarations of a meaning token outside `themes.ts`, each looked at. They are FALLBACKS at
 * `:root` for pages with no club theme; `every-colour-token-exists.test.ts` already requires the
 * themed value to come from `themes.ts`, so none of these can follow a club colour either.
 */
const STATIC_DEFAULTS: Record<string, { tokens: string[]; why: string }> = {
  "src/app/globals.css": {
    tokens: ["--color-danger", "--color-danger-bg", "--color-warning"],
    why: "the dark ground's values as :root defaults, for pages outside the club theme",
  },
  "src/app/design-system.css": { tokens: ["--color-warning"], why: "the dark ground's amber as the design system's :root default" },
  "src/lib/landing/styles.ts": {
    tokens: ["--color-danger", "--color-danger-bg"],
    why: "the landing page's own palette: no club exists there, so no club colour can reach it",
  },
};

/** Every meaning-token assignment in a file's text: `--color-x:` (CSS) or `"--color-x":` / `'--color-x':` (a style key). */
function assignments(text: string): string[] {
  const found: string[] = [];
  for (const t of SEMANTIC_TOKENS) {
    for (const form of [`${t}:`, `"${t}":`, `'${t}':`]) {
      let at = text.indexOf(form);
      while (at !== -1) {
        // `--color-hi:` must not be found inside `--color-on-hi:`, nor `--color-good:` inside `--color-good-bg`.
        const before = text[at - 1] ?? "";
        const prefixed = form.startsWith("-") && /[a-z0-9-]/i.test(before);
        if (!prefixed) found.push(t);
        at = text.indexOf(form, at + 1);
      }
    }
  }
  return found;
}

/** A `color-mix` whose two operands are a meaning token and a club colour, either way round. */
function mixesMeaningWithClub(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/color-mix\(in srgb,\s*var\((--color-[a-z0-9-]+)\)[^,]*,\s*var\((--color-[a-z0-9-]+)\)/g)) {
    const [a, b] = [m[1], m[2]];
    const club = (t: string) => t.startsWith("--color-accent") || t === "--color-band" || t === "--color-link";
    const meaning = (t: string) => SEMANTIC_TOKENS.includes(t);
    if ((meaning(a) && club(b)) || (meaning(b) && club(a))) out.push(m[0]);
  }
  return out;
}

/** The text of `semanticVars` in `themes.ts`: from its signature to the closing brace at column 0. */
function semanticVarsBody(text: string): { start: number; end: number } {
  const start = text.indexOf("export function semanticVars(");
  const end = text.indexOf("\n}", start);
  return { start, end };
}

describe("2. one source for meaning", () => {
  it("(control) the walk sees the tree, and the checks see a planted assignment of each form", () => {
    expect(FILES.length).toBeGreaterThan(300);
    expect(assignments("a{--color-good: var(--color-accent-2)}")).toEqual(["--color-good"]);
    expect(assignments('const s = { "--color-live": x }')).toEqual(["--color-live"]);
    expect(assignments("a{--color-on-hi: x; --color-good-bg: y}")).toEqual(["--color-good-bg", "--color-on-hi"]);
    expect(mixesMeaningWithClub("color-mix(in srgb, var(--color-good) 40%, var(--color-accent-2))")).toHaveLength(1);
    expect(mixesMeaningWithClub("color-mix(in srgb, var(--color-accent) 40%, var(--color-danger))")).toHaveLength(1);
    expect(mixesMeaningWithClub("color-mix(in srgb, var(--color-danger) 40%, transparent)")).toEqual([]);
    // themes.ts really does assign them, so the span check below is not passing on nothing.
    expect(assignments(readSource(THEMES)).length).toBeGreaterThanOrEqual(SEMANTIC_TOKENS.length);
  });

  it("no file but themes.ts assigns a meaning token, bar the static defaults", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const bad: string[] = [];
    for (const f of FILES) {
      if (f === THEMES) continue;
      const allowed = new Set(STATIC_DEFAULTS[f]?.tokens ?? []);
      for (const t of assignments(readSource(f))) if (!allowed.has(t)) bad.push(`${f} assigns ${t}`);
    }
    expect(bad, "meaning comes from semanticVars(ground) in themes.ts only").toEqual([]);
  });

  it("inside themes.ts only semanticVars assigns a meaning token", () => {
    const text = readSource(THEMES);
    const { start, end } = semanticVarsBody(text);
    expect(start, "semanticVars is gone").toBeGreaterThan(0);
    const outside = text.slice(0, start) + text.slice(end);
    expect(assignments(outside), "a meaning token assigned outside semanticVars can read a club colour").toEqual([]);
    expect(assignments(text.slice(start, end)).sort()).toEqual([...SEMANTIC_TOKENS].sort());
  });

  it("no color-mix mixes a meaning token with a club colour", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const bad = FILES.flatMap((f) => mixesMeaningWithClub(readSource(f)).map((m) => `${f}: ${m}`));
    expect(bad).toEqual([]);
  });

  it("the static defaults are files that exist and still declare what they are allowed", () => {
    for (const [f, { tokens }] of Object.entries(STATIC_DEFAULTS)) {
      expect(FILES, f).toContain(f);
      const found = new Set(assignments(readSource(f)));
      for (const t of tokens) expect(found.has(t), `${f} no longer declares ${t}: take it off STATIC_DEFAULTS`).toBe(true);
    }
  });
});

/* ── 3. The ratchet ───────────────────────────────────────────────────────── */

/**
 * How many times a file uses the club's SECOND colour, in the three forms it takes:
 *   - the token `--color-accent-2` and its steps (`--color-accent-2-300`), NOT `--color-accent-200`,
 *     which is the MAIN colour's step 200;
 *   - the class `tag-accent-2` (Confirmed, Final);
 *   - the tone `"accent-2"` (the "No course" chips and their colour map).
 * Comments are stripped (`readSource`).
 */
function secondColourUses(text: string): number {
  const token = text.match(/--color-accent-2(?![0-9])/g)?.length ?? 0;
  const tag = text.match(/tag-accent-2(?![0-9])/g)?.length ?? 0;
  const tone = text.match(/["'`]accent-2["'`]/g)?.length ?? 0;
  return token + tag + tone;
}

/**
 * THE WORKLIST: every file that used the second colour on S0c's base (#1492's head, f0372f42c), with
 * its count. Generated from the tree, not typed. Entries may only SHRINK: a C slice that moves a
 * screen onto the meaning tokens lowers (or removes) its line in the same PR; a count that grows, or a
 * file not listed, fails. Entries marked DECORATION are uses the PE judged decoration (side B in a
 * match, the page-corner glow, the round palette, a tip's rule); they stay unless redrawn.
 *
 * The count is NOT QA's 312 (K7): that figure matched the substring `--color-accent-2`, which also
 * matches the main colour's `--color-accent-200`. Measured on this base: 327 substring matches in 130
 * files. The three forms of the second colour, comments stripped: 151 uses in 66 files.
 */
const LEGACY_MEANING_ON_THE_SECOND_COLOUR: Record<string, number> = {
  "src/app/(app)/guide/steps/page.tsx": 1,
  "src/app/(app)/stages/rounds-timeline.css": 7,
  "src/app/(player)/me/page.tsx": 2,
  "src/app/choose/page.tsx": 3,
  "src/app/design-system.css": 18,
  "src/app/globals.css": 10,
  "src/app/match/new/page.tsx": 1,
  "src/app/reset-password/page.tsx": 1,
  "src/app/styleguide/page.tsx": 2,
  "src/components/AttendanceReport.tsx": 1,
  "src/components/AvailabilityCalendar.tsx": 4,
  "src/components/CardImport.tsx": 4,
  "src/components/ClearScores.tsx": 1,
  "src/components/ClubEventsList.tsx": 2,
  "src/components/ClubHandicapPanel.tsx": 1,
  "src/components/CourseLibrary.tsx": 1,
  "src/components/CourseSearch.tsx": 1,
  "src/components/CourseSetupPrompt.tsx": 1,
  "src/components/CurrencyPicker.tsx": 1,
  "src/components/DescribeTournament.tsx": 1,
  "src/components/FlightBoard.tsx": 3,
  "src/components/FloatClient.tsx": 1,
  "src/components/HandicapSetup.tsx": 1,
  "src/components/HoleResultCard.tsx": 1,
  "src/components/LiveRefresh.tsx": 1,
  "src/components/LoginPanel.tsx": 2,
  "src/components/MoneyClient.tsx": 4,
  "src/components/MyCup.tsx": 1,
  "src/components/OrgSetupChecklist.tsx": 1,
  "src/components/OrganizerLedger.tsx": 1,
  "src/components/OwnerLimits.tsx": 1,
  "src/components/OwnerOffers.tsx": 1,
  "src/components/OwnerPricing.tsx": 1,
  "src/components/PaceOfPlay.tsx": 1,
  "src/components/PersonChip.tsx": 1,
  "src/components/PlanBilling.tsx": 2,
  "src/components/PlayerCard.tsx": 3,
  "src/components/PlayerLeaderboard.tsx": 3,
  "src/components/RegisterClient.tsx": 1,
  "src/components/RegistrationClient.tsx": 2,
  "src/components/RosterClient.tsx": 2,
  "src/components/RosterPicker.tsx": 1,
  "src/components/RoundApproval.tsx": 1,
  "src/components/RoundAvailability.tsx": 1,
  "src/components/RoundMoney.tsx": 1,
  "src/components/SaveState.tsx": 1,
  "src/components/ScoreEntryClient.tsx": 9,
  "src/components/ScoreImport.tsx": 3,
  "src/components/SendResetLink.tsx": 1,
  "src/components/SetupChecklist.tsx": 2,
  "src/components/SetupFlowRail.tsx": 3,
  "src/components/SkinsPotClient.tsx": 1,
  "src/components/SkinsSeason.tsx": 1,
  "src/components/StagesClient.tsx": 1,
  "src/components/StrokePlayEntry.tsx": 1,
  "src/components/ThemePicker.tsx": 3,
  "src/components/TournamentJourney.tsx": 3,
  "src/components/VenuePrompt.tsx": 1,
  "src/components/WeekClient.tsx": 1,
  "src/components/rounds/shared.tsx": 4,
  "src/components/setup/RoundColumn.tsx": 3,
  "src/components/teetimes/TeeTimesScreen.tsx": 1,
  "src/lib/domain/timeline-step.ts": 6,
  "src/lib/domain/tournament-status.ts": 1,
  "src/lib/format.ts": 1,
  "src/lib/landing/styles.ts": 3,
};

const DECORATION: Record<string, string> = {
  "src/app/choose/page.tsx": "the page-corner glow",
  "src/app/match/new/page.tsx": "the page-corner glow",
  "src/app/reset-password/page.tsx": "the page-corner glow",
  "src/components/rounds/shared.tsx": "the round palette",
  "src/app/(app)/guide/steps/page.tsx": "a tip's left rule",
  "src/components/ScoreEntryClient.tsx":
    "MIXED: side B in a match is decoration (QA's C9, the GPL-rule PR, makes it distinguishable); Confirmed / final tags and the key's dot are meaning",
};

describe("3. the second colour's uses only shrink", () => {
  const counts = new Map<string, number>();
  for (const f of FILES) {
    if (f === THEMES) continue;
    const n = secondColourUses(readSource(f));
    if (n > 0) counts.set(f, n);
  }

  it("(control) the counter sees each form, and not the main colour's step 200", () => {
    expect(secondColourUses("var(--color-accent-2) var(--color-accent-2-300) var(--color-accent-200)")).toBe(2);
    expect(secondColourUses('className="tag tag-accent-2"')).toBe(1);
    expect(secondColourUses('{ chip: "No course", tone: "accent-2" }')).toBe(1);
    expect(counts.size, "the sweep found no use at all").toBeGreaterThan(30);
  });

  it("no file uses the second colour more than its listed count, and no unlisted file uses it", () => {
    const grown = [...counts].filter(([f, n]) => n > (LEGACY_MEANING_ON_THE_SECOND_COLOUR[f] ?? 0)).map(([f, n]) => `${f}: ${n} (listed ${LEGACY_MEANING_ON_THE_SECOND_COLOUR[f] ?? 0})`);
    expect(grown, `use the meaning tokens (semanticVars) for meaning; current counts:\n${JSON.stringify(Object.fromEntries([...counts].sort()), null, 2)}`).toEqual([]);
  });

  it("every listed count is exact: lower the line when a screen moves, remove it at zero", () => {
    const stale = Object.entries(LEGACY_MEANING_ON_THE_SECOND_COLOUR)
      .filter(([f, n]) => (counts.get(f) ?? 0) !== n)
      .map(([f, n]) => `${f}: listed ${n}, now ${counts.get(f) ?? 0}`);
    expect(stale).toEqual([]);
  });

  it("every decoration note names a listed file", () => {
    for (const f of Object.keys(DECORATION)) expect(LEGACY_MEANING_ON_THE_SECOND_COLOUR, f).toHaveProperty([f]);
  });
});
