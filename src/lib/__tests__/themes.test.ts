import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { resolve as resolveToken, over, toHex, hex as rgbaOf } from "./token-contrast";
import {
  THEME_PRESETS,
  ACCENT_PRESETS,
  THEME_PAIRS,
  MIN_HUE_SEPARATION,
  pairFor,
  DEFAULT_THEME,
  themeFor,
  isThemeKey,
  themeScale,
  hslToHex,
  contrastRatio,
  relativeLuminance,
  APP_BG,
  APP_SURFACE,
  hexToHsl,
  customPreset,
  resolveTheme,
  sunlightCheck,
  SUNLIGHT_RATIO,
  DARK_GROUND,
  LIGHT_GROUND,
  groundFor,
  isAppearance,
  APPEARANCES,
  DEFAULT_CLUB_THEME,
  FAIRWAY,
  SECONDARY_PRESETS,
  resolveSecondary,
  secondaryFor,
  themeVarsFor,
  themeCss,
  sunlightVerdict,
  type ClubTheme,
  pairVerdict,
  hueDistance,
  cardRolesFor,
  deriveTokens,
  paletteOf,
  paletteCss,
  paletteCardCss,
  withApprovedBand,
  semanticVars,
  SEMANTIC_TOKENS,
  ENFORCED_PAIRS,
  type ClubPalette,
  type Ground,
  cardCss,
  type ThemePreset,
} from "../themes";

describe("the preset list", () => {
  it("has unique keys and a default that exists", () => {
    const keys = THEME_PRESETS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain(DEFAULT_THEME);
  });

  it("falls back rather than throwing on an unknown key", () => {
    expect(themeFor("chartreuse").key).toBe(DEFAULT_THEME);
    expect(themeFor(null).key).toBe(DEFAULT_THEME);
    expect(isThemeKey("chartreuse")).toBe(false);
  });

  it("keeps the existing orange as the default, unchanged in spirit", () => {
    // Existing tournaments must not visibly re-skin themselves.
    const sunset = themeScale(themeFor("sunset"));
    expect(sunset[500].toLowerCase()).toMatch(/^#f/); // still a warm orange
    expect(contrastRatio(sunset[500], "#f2872e")).toBeLessThan(1.15); // near-identical
  });

  /**
   * THE ORANGE IS NOT OPTIONAL.
   *
   * The test above proves the orange still LOOKS the same. It does not prove
   * it is still OFFERED — delete the entry and it fails on a lookup rather
   * than on the thing that matters, and reorder the list and it says nothing
   * at all. Both were live risks the week three presets were added and the
   * landing page changed hue completely.
   *
   * The orange is the colour the product shipped with and the one every club
   * created before the default moved still has STORED on its row — the schema
   * default was a literal "sunset", so those clubs are unaffected by the
   * constant changing. It stays on the list and stays unchanged.
   *
   * What it no longer is, is the default. That rule now attaches to whatever
   * DEFAULT_THEME names, asserted through the constant rather than by naming a
   * colour, so it survives the next retune: the default is offered, and it is
   * FIRST — a default a club has to scroll to find is a default in name only.
   */
  it("keeps the orange offered and unchanged, and the default first in the list", () => {
    const sunset = THEME_PRESETS.find((p) => p.key === "sunset");
    expect(sunset, "the original orange has been removed from the picker").toBeDefined();

    expect(
      THEME_PRESETS.find((p) => p.key === DEFAULT_THEME),
      "the default is not in the picker at all",
    ).toBeDefined();
    expect(THEME_PRESETS[0].key, "the default is no longer the first choice offered").toBe(
      DEFAULT_THEME,
    );

    // And it is still the ORIGINAL orange, not merely something warm that
    // inherited the name.
    expect(sunset!.hue).toBe(27);
    expect(sunset!.saturation).toBeCloseTo(0.88, 2);
  });

  /**
   * Adding a preset must not quietly crowd an existing one. Three went in at
   * once; the whole argument for where they went was that the wheel had gaps,
   * and a fourth warm gold beside Sunset and Bunker would undo it.
   */
  it("keeps every preset visibly apart from every other", () => {
    const MIN_APART = 12;
    for (let i = 0; i < THEME_PRESETS.length; i++) {
      for (let j = i + 1; j < THEME_PRESETS.length; j++) {
        const a = THEME_PRESETS[i];
        const b = THEME_PRESETS[j];
        expect(
          hueDistance(a.hue, b.hue),
          `${a.name} (${a.hue}) and ${b.name} (${b.hue}) are too close to tell apart in a picker`,
        ).toBeGreaterThanOrEqual(MIN_APART);
      }
    }
  });
});

describe("hslToHex", () => {
  it("produces valid six-digit hex for every preset and step", () => {
    for (const p of THEME_PRESETS) {
      for (const shade of Object.values(themeScale(p))) {
        expect(shade, `${p.key}`).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it("handles the greys and the hue wrap", () => {
    expect(hslToHex(0, 0, 0)).toBe("#000000");
    expect(hslToHex(0, 0, 1)).toBe("#ffffff");
    expect(hslToHex(360, 0.5, 0.5)).toBe(hslToHex(0, 0.5, 0.5));
  });
});

describe("every preset stays readable — the reason these aren't a colour picker", () => {
  // A free hex field lets a club pick the pale yellow off its crest and make
  // accent text vanish. These thresholds are what a preset buys.

  it("gives light shades enough contrast to be text on the dark page", () => {
    // 300 and 400 are what the app uses for accent-coloured text.
    for (const p of THEME_PRESETS) {
      const s = themeScale(p);
      for (const step of [300, 400]) {
        const ratio = contrastRatio(s[step], APP_BG);
        expect(ratio, `${p.key}-${step} on page bg`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps that contrast on card surfaces too, not just the page", () => {
    for (const p of THEME_PRESETS) {
      const s = themeScale(p);
      expect(contrastRatio(s[300], APP_SURFACE), `${p.key}-300 on surface`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("makes the base accent usable as a large-text or UI colour", () => {
    // 500 carries buttons and borders; 3:1 is the threshold for UI components
    // and large text.
    for (const p of THEME_PRESETS) {
      const ratio = contrastRatio(themeScale(p)[500], APP_BG);
      expect(ratio, `${p.key}-500 on page bg`).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the darkest shades dark enough to sit behind light text", () => {
    // 900 is used as a tinted background under accent text.
    for (const p of THEME_PRESETS) {
      expect(relativeLuminance(themeScale(p)[900]), `${p.key}-900`).toBeLessThan(0.1);
    }
  });

  it("ramps monotonically from light to dark", () => {
    // A scale that doubles back would make 600 lighter than 500 and break
    // every hover state built on the assumption.
    for (const p of THEME_PRESETS) {
      const s = themeScale(p);
      const steps = [100, 200, 300, 400, 500, 600, 700, 800, 900];
      for (let i = 1; i < steps.length; i += 1) {
        expect(
          relativeLuminance(s[steps[i]]),
          `${p.key}: ${steps[i]} should be darker than ${steps[i - 1]}`,
        ).toBeLessThan(relativeLuminance(s[steps[i - 1]]));
      }
    }
  });
});

/*
 * These cells asked the one-colour twin `themeVars(key)`, deleted in S0c (no caller outside this file);
 * they ask `themeVarsFor`, the function every screen reads, and say the same thing.
 */
describe("themeVarsFor, for one main colour", () => {
  const withMain = (accentKey: string, accentHex = ""): ClubTheme => ({ ...DEFAULT_CLUB_THEME, accentKey, accentHex });
  it("emits the whole ramp plus the base token", () => {
    const vars = themeVarsFor(withMain("links"), DARK_GROUND);
    expect(vars["--color-accent"]).toBe(vars["--color-accent-500"]);
    for (const step of [100, 200, 300, 400, 500, 600, 700, 800, 900]) {
      expect(vars[`--color-accent-${step}`]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("leaves the second colour alone when the main colour changes", () => {
    // accent-2 is the second colour, and it should not shift underneath a change of main colour.
    // Matched precisely: "--color-accent-200" contains the substring
    // "accent-2", so a naive includes() check fails on the primary ramp.
    const second = (vars: Record<string, string>) => Object.entries(vars).filter(([k]) => /^--color-accent-2(-\d+)?$/.test(k));
    const claret = second(themeVarsFor(withMain("claret"), DARK_GROUND));
    expect(claret.length).toBe(10);
    expect(claret).toEqual(second(themeVarsFor(DEFAULT_CLUB_THEME, DARK_GROUND)));
  });

  it("returns the default ramp for an unknown key", () => {
    expect(themeVarsFor(withMain("nonsense"), DARK_GROUND)).toEqual(themeVarsFor(withMain(DEFAULT_THEME), DARK_GROUND));
  });
});

describe("a club's own colour", () => {
  it("parses both hex forms and rejects anything else", () => {
    expect(hexToHsl("#f2872e")).not.toBeNull();
    expect(hexToHsl("f2872e")).not.toBeNull();
    expect(hexToHsl("#abc")).not.toBeNull();
    for (const bad of ["", "#12345", "not-a-colour", "#gggggg", "rgb(1,2,3)"]) {
      expect(hexToHsl(bad), bad).toBeNull();
    }
  });

  it("round-trips a colour's hue", () => {
    const hsl = hexToHsl("#3c8361")!;
    expect(hslToHex(hsl.h, hsl.s, hsl.l).toLowerCase()).toBe("#3c8361");
  });

  it("keeps the club's hue but replaces its lightness", () => {
    // A club enters the pale yellow off its crest. The hue survives; the
    // washed-out lightness that would make it illegible does not.
    const pale = customPreset("#faf3c0")!;
    const scale = themeScale(pale);
    expect(Math.round(pale.hue)).toBeCloseTo(Math.round(hexToHsl("#faf3c0")!.h), 0);
    expect(contrastRatio(scale[300], APP_BG)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(scale[500], APP_BG)).toBeGreaterThanOrEqual(3);
  });

  it("gives a near-grey brand colour enough saturation to read as an accent", () => {
    expect(customPreset("#807f7e")!.saturation).toBeGreaterThanOrEqual(0.25);
  });

  it("EVERY hue survives the ramp — the claim that makes an open field safe", () => {
    // Contrast is driven almost entirely by lightness, so fixing the ramp
    // should keep any hue legible. Asserted rather than assumed: green is far
    // brighter than blue at the same lightness, and if some band failed this
    // the open colour field would be a trap.
    for (let h = 0; h < 360; h += 1) {
      for (const s of [0.25, 0.6, 0.95]) {
        const scale = themeScale({ key: "t", name: "t", blurb: "", hue: h, saturation: s });
        expect(contrastRatio(scale[300], APP_BG), `h${h} s${s} 300/bg`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(scale[300], APP_SURFACE), `h${h} s${s} 300/surface`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(scale[400], APP_BG), `h${h} s${s} 400/bg`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(scale[500], APP_BG), `h${h} s${s} 500/bg`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("falls back to a preset when the custom colour is unusable", () => {
    expect(resolveTheme("custom", "not-a-colour").key).toBe(DEFAULT_THEME);
    expect(resolveTheme("custom", "").key).toBe(DEFAULT_THEME);
    expect(resolveTheme("custom", "#3c8361").key).toBe("custom");
  });

  it("ignores a custom colour when a preset is selected", () => {
    const main = (accentHex: string): ClubTheme => ({ ...DEFAULT_CLUB_THEME, accentKey: "links", accentHex });
    expect(themeVarsFor(main("#ff0000"), DARK_GROUND)).toEqual(themeVarsFor(main(""), DARK_GROUND));
  });
});

describe("readable in sunlight, on the course", () => {
  it("holds outdoor colours to a higher bar than the indoor minimum", () => {
    // WCAG's 4.5:1 assumes an office. A phone in direct sun is a different
    // problem, and this app is used on the 14th tee.
    expect(SUNLIGHT_RATIO).toBeGreaterThan(4.5);
  });

  it("warns about a colour that clears indoors but not outdoors", () => {
    // Deep saturated blue: legal by WCAG, dim on a bright day.
    const check = sunlightCheck({ key: "t", name: "t", blurb: "", hue: 240, saturation: 0.9 });
    expect(check.ok).toBe(false);
    expect(check.warning).toMatch(/sunlight/i);
    expect(check.warning).toMatch(/Players entering scores/);
  });

  it("says nothing about a colour that is fine outdoors", () => {
    const check = sunlightCheck(themeFor("bunker"));
    if (check.ok) expect(check.warning).toBeNull();
    expect(check.worstRatio).toBeGreaterThan(4.5); // legible regardless
  });

  it("reports the weakest shade a player actually reads", () => {
    const check = sunlightCheck(themeFor("links"));
    expect([300, 400, 500]).toContain(check.worstStep);
  });

  it("never warns about something that fails the indoor floor instead", () => {
    // Every generated shade already clears WCAG by construction, so any
    // warning is genuinely about sunlight rather than a broken palette.
    for (const p of THEME_PRESETS) {
      const check = sunlightCheck(p);
      expect(check.worstRatio, `${p.key}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("checks a club's custom colour the same way", () => {
    expect(sunlightCheck(resolveTheme("custom", "#0000cc")).ok).toBe(false);
    expect(sunlightCheck(resolveTheme("custom", "not-a-colour")).ok).toBe(
      sunlightCheck(themeFor(DEFAULT_THEME)).ok,
    );
  });
});

/* ── Light mode ──────────────────────────────────────────────────────────── */

describe("the light ground", () => {
  it("names three appearances and rejects anything else", () => {
    expect(APPEARANCES.map((a) => a.key)).toEqual(["dark", "light", "auto"]);
    expect(isAppearance("dark")).toBe(true);
    expect(isAppearance("auto")).toBe(true);
    expect(isAppearance("sepia")).toBe(false);
    expect(isAppearance("")).toBe(false);
  });

  it("puts cards above the page on both grounds", () => {
    expect(relativeLuminance(DARK_GROUND.surface)).toBeGreaterThan(relativeLuminance(DARK_GROUND.bg));
    expect(relativeLuminance(LIGHT_GROUND.surface)).toBeGreaterThan(relativeLuminance(LIGHT_GROUND.bg));
    expect(relativeLuminance(LIGHT_GROUND.bg)).toBeGreaterThan(0.7);
    expect(relativeLuminance(DARK_GROUND.bg)).toBeLessThan(0.05);
  });

  it("makes the accent DARKER on a light ground, not lighter", () => {
    // The bug this exists to catch: a solver that always searches upward would
    // drive the colour into the background it has to stand out from, and
    // nothing else in the suite would notice.
    for (const preset of THEME_PRESETS) {
      const dark = themeScale(preset, DARK_GROUND);
      const light = themeScale(preset, LIGHT_GROUND);
      for (const step of [300, 400, 500]) {
        expect(
          relativeLuminance(light[step]),
          `${preset.key} ${step} must be darker in light mode`,
        ).toBeLessThan(relativeLuminance(dark[step]));
      }
    }
  });

  it("keeps every preset readable on BOTH grounds", () => {
    for (const ground of [DARK_GROUND, LIGHT_GROUND]) {
      for (const preset of [...THEME_PRESETS, FAIRWAY]) {
        const s = themeScale(preset, ground);
        expect(contrastRatio(s[300], ground.surface), `${preset.key} 300 on ${ground.key}`).toBeGreaterThanOrEqual(4.49);
        expect(contrastRatio(s[400], ground.bg), `${preset.key} 400 on ${ground.key}`).toBeGreaterThanOrEqual(4.49);
        expect(contrastRatio(s[500], ground.bg), `${preset.key} 500 on ${ground.key}`).toBeGreaterThanOrEqual(2.99);
      }
    }
  });

  it("survives EVERY hue on a light ground too, not just the presets", () => {
    // The dark-ground sweep found blue failing at 2.98:1. A light ground has
    // its own worst hues, so the claim that an open colour field is safe has
    // to be proved twice.
    for (let hue = 0; hue < 360; hue += 1) {
      for (const saturation of [0.25, 0.6, 0.95]) {
        const s = themeScale({ key: "x", name: "x", blurb: "", hue, saturation }, LIGHT_GROUND);
        expect(contrastRatio(s[300], LIGHT_GROUND.surface), `hue ${hue} sat ${saturation} step 300`).toBeGreaterThanOrEqual(4.49);
        expect(contrastRatio(s[400], LIGHT_GROUND.bg), `hue ${hue} sat ${saturation} step 400`).toBeGreaterThanOrEqual(4.49);
        expect(contrastRatio(s[500], LIGHT_GROUND.bg), `hue ${hue} sat ${saturation} step 500`).toBeGreaterThanOrEqual(2.99);
      }
    }
  });

  it("reverses the ramp so a token keeps its role", () => {
    // --color-accent-300 is text and --color-accent-900 is a background tint.
    // On a light ground that means 300 must be dark and 900 light — the exact
    // opposite of dark mode, with no component changing.
    const dark = themeScale(THEME_PRESETS[0], DARK_GROUND);
    const light = themeScale(THEME_PRESETS[0], LIGHT_GROUND);
    expect(relativeLuminance(dark[100])).toBeGreaterThan(relativeLuminance(dark[900]));
    expect(relativeLuminance(light[100])).toBeLessThan(relativeLuminance(light[900]));
  });

  it("gives light mode a red that can actually be read", () => {
    expect(contrastRatio(LIGHT_GROUND.danger, LIGHT_GROUND.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(DARK_GROUND.danger, DARK_GROUND.bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps body text legible on both grounds", () => {
    for (const g of [DARK_GROUND, LIGHT_GROUND]) {
      expect(contrastRatio(g.text, g.bg), `text on ${g.key}`).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(g.text, g.surface), `text on ${g.key} card`).toBeGreaterThanOrEqual(7);
    }
  });

  it("keeps the muted-label neutral usable on both grounds", () => {
    // --color-neutral-500 carries muted icons and labels in both modes; the
    // ramp reverses around it, so it has to work either way.
    for (const g of [DARK_GROUND, LIGHT_GROUND]) {
      expect(contrastRatio(g.neutrals[4], g.bg), `neutral-500 on ${g.key}`).toBeGreaterThanOrEqual(3);
    }
  });

  /**
   * SECONDARY TEXT READS CRISP ON EITHER GROUND (Ajay, 2026-09-30).
   *
   * First the light ground — "if we are using lighter cream background why are
   * we using gray text vs using black or darker font color?" — then, as a
   * standing rule: "whatever the background color is the text/font colors
   * match to look as crisper and sharp". So 7:1 on the page AND the card, for
   * muted text (read from the token that ships) and the neutral-400/500
   * labels, on both grounds — the same bar as SUNLIGHT_RATIO, and no longer
   * the 4.5 floor that let both read grey.
   */
  /**
   * AND THE ACCENT'S OWN WORDS, which "I still see inconsistency" was about:
   * kickers, links and selected options in accent-300/400 read 5.5–6.7:1 on
   * light, pale beside near-black. Accent TEXT is step 200, and a FILL that
   * carries a label (the primary button, the match picker) is step 300 —
   * measured over every accent AND secondary preset on both grounds.
   */
  for (const g of [LIGHT_GROUND, DARK_GROUND]) {
    it(`accent text and labelled fills read crisp on the ${g.key} ground, every preset`, () => {
      for (const p of [...THEME_PRESETS, ...SECONDARY_PRESETS]) {
        const s = themeScale(p, g);
        for (const bg of [g.bg, g.surface]) {
          expect(contrastRatio(s[200], bg), `${p.key} accent-200 text on ${bg}`).toBeGreaterThanOrEqual(7);
        }
        expect(contrastRatio(g.onAccent, s[300]), `${p.key} label on its accent-300 fill`).toBeGreaterThanOrEqual(7);
        // The initials chip and the bracket winner: step 100 on a 900 tint.
        expect(contrastRatio(s[100], s[900]), `${p.key} accent-100 on its 900 tint`).toBeGreaterThanOrEqual(7);
      }
    });
  }

  /**
   * AND THE WORDS THAT WARN. An error, a withdrawn player or an overdue card is
   * the text a player most needs to read, and red (4.69:1 on a dark card) and
   * amber (5.4 on its tinted badge) were the weakest words on the screen. Both
   * read 7:1 on the page, the card and the danger tint they sit on.
   */
  for (const g of [LIGHT_GROUND, DARK_GROUND]) {
    it(`red and amber words read crisp on the ${g.key} ground`, () => {
      for (const bg of [g.bg, g.surface, g.dangerBg]) {
        expect(contrastRatio(g.danger, bg), `danger on ${bg}`).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(g.warning, bg), `warning on ${bg}`).toBeGreaterThanOrEqual(7);
      }
    });
  }

  for (const g of [LIGHT_GROUND, DARK_GROUND]) {
    it(`reads crisp, not grey, for secondary text on the ${g.key} ground`, () => {
      const token = themeVarsFor(DEFAULT_CLUB_THEME, g)["--color-text-muted"];
      const weight = parseFloat(token.split(" ").find((w) => w.includes("%"))!) / 100;
      const over = (bg: string) => {
        const [a, b] = [g.text, bg].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
        return "#" + a.map((v, i) => Math.round(v * weight + b[i] * (1 - weight)).toString(16).padStart(2, "0")).join("");
      };
      for (const bg of [g.bg, g.surface]) {
        expect(contrastRatio(over(bg), bg), `muted text on ${bg}`).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(g.neutrals[3], bg), `neutral-400 on ${bg}`).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(g.neutrals[4], bg), `neutral-500 on ${bg}`).toBeGreaterThanOrEqual(7);
      }
    });
  }

  it("resolves a ground from an appearance", () => {
    expect(groundFor("light")).toBe(LIGHT_GROUND);
    expect(groundFor("dark")).toBe(DARK_GROUND);
  });
});

/* ── The second colour ───────────────────────────────────────────────────── */

describe("the second colour", () => {
  it("falls back to the default secondary, whatever that currently is", () => {
    /**
     * This pinned FAIRWAY three times over, which was true while Fairway was
     * the default and became wrong the moment it stopped being one — an
     * unknown key would have gone on rendering the 3.91:1 green the default
     * had just moved away from, and this test would have called that correct.
     *
     * Asserted through the constant instead, so the fallback and the default
     * cannot drift apart again. Fairway itself is still exported and still
     * offered; it is simply no longer what an unrecognised key resolves to.
     */
    const fallback = secondaryFor(DEFAULT_CLUB_THEME.secondaryKey);
    expect(resolveSecondary(null, "")).toBe(fallback);
    expect(resolveSecondary("nonsense", "")).toBe(fallback);
    expect(fallback.key).toBe(DEFAULT_CLUB_THEME.secondaryKey);
  });

  it("offers fairway first, then the same presets as the main colour", () => {
    expect(SECONDARY_PRESETS[0]).toBe(FAIRWAY);
    expect(SECONDARY_PRESETS.length).toBe(THEME_PRESETS.length + 1);
    expect(new Set(SECONDARY_PRESETS.map((p) => p.key)).size).toBe(SECONDARY_PRESETS.length);
  });

  it("is the leaf green of the India flag, not the deep blue-leaning one", () => {
    // It asserted 130 < hue < 175 — "the green the app has always drawn".
    // Ajay moved it on 2026-10-10: TourneyHQ's green is #138808's hue (115),
    // and the band it used to sit in is the one the product now keeps out of.
    const s = themeScale(FAIRWAY, DARK_GROUND);
    const hsl = hexToHsl(s[500]);
    expect(Math.round(hsl!.h)).toBe(Math.round(hexToHsl("#138808")!.h));
  });

  it("takes a club's own colour, same as the main one", () => {
    const p = resolveSecondary("custom", "#4b0082");
    expect(p.key).toBe("custom");
    expect(Math.round(p.hue)).toBe(275);
  });
});

/* ── The emitted stylesheet ──────────────────────────────────────────────── */

describe("themeCss", () => {
  const theme = (over: Partial<ClubTheme> = {}): ClubTheme => ({ ...DEFAULT_CLUB_THEME, ...over });

  it("emits every token the app reads", () => {
    const vars = themeVarsFor(theme(), DARK_GROUND);
    for (const name of ["--color-accent", "--color-accent-2", "--color-bg", "--color-surface",
      "--color-text", "--color-divider", "--color-danger", "--color-danger-bg"]) {
      expect(vars[name], name).toBeTruthy();
    }
    for (const step of [100, 200, 300, 400, 500, 600, 700, 800, 900]) {
      expect(vars[`--color-accent-${step}`], `accent ${step}`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(vars[`--color-accent-2-${step}`], `accent2 ${step}`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(vars[`--color-neutral-${step}`], `neutral ${step}`).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("emits one block for a fixed appearance and a media query for auto", () => {
    expect(themeCss(theme({ appearance: "dark" }))).not.toContain("@media");
    expect(themeCss(theme({ appearance: "light" }))).not.toContain("@media");

    const auto = themeCss(theme({ appearance: "auto" }));
    expect(auto).toContain("@media(prefers-color-scheme:light)");
    // Both grounds have to be present, or "follow the device" only follows it
    // in one direction.
    expect(auto).toContain(DARK_GROUND.bg);
    expect(auto).toContain(LIGHT_GROUND.bg);
  });

  it("scopes every rule to the selector it was given", () => {
    const css = themeCss(theme({ appearance: "auto" }), "#club-theme");
    expect(css.match(/#club-theme\{/g)?.length).toBe(2);
    expect(css).not.toMatch(/(^|[^-\w])(:root|html|body)\s*\{/);
  });

  it("puts the right ground in the right block", () => {
    expect(themeCss(theme({ appearance: "light" }))).toContain(LIGHT_GROUND.bg);
    expect(themeCss(theme({ appearance: "light" }))).not.toContain(DARK_GROUND.bg);
    expect(themeCss(theme({ appearance: "dark" }))).toContain(DARK_GROUND.bg);
    expect(themeCss(theme({ appearance: "dark" }))).not.toContain(LIGHT_GROUND.bg);
  });

  it("lets nothing club-typed reach the stylesheet", () => {
    // This output goes into a <style> element. The hex is validated on save,
    // but the guarantee that matters is structural: every value is regenerated
    // by hslToHex, so even a hex field carrying CSS cannot survive the ramp.
    const attacks = [
      "#fff}body{display:none}",
      "red;} * {background:url(https://evil.example/x)",
      "#ff0000</style><script>alert(1)</script>",
      "expression(alert(1))",
      "#ab\\3c script",
    ];
    for (const hex of attacks) {
      for (const appearance of ["dark", "light", "auto"] as const) {
        const css = themeCss(
          theme({ accentKey: "custom", accentHex: hex, secondaryKey: "custom", secondaryHex: hex, appearance }),
        );
        expect(css, hex).not.toContain("<");
        expect(css, hex).not.toContain("script");
        expect(css, hex).not.toContain("url(");
        expect(css, hex).not.toContain("expression");
        // Braces only where the generator put them: one per rule, plus the
        // media wrapper on auto.
        const opens = (css.match(/\{/g) ?? []).length;
        expect(opens, hex).toBe(appearance === "auto" ? 3 : 1);
      }
    }
  });

  it("falls back to a preset rather than emitting nothing for a bad colour", () => {
    const css = themeCss(theme({ accentKey: "custom", accentHex: "not-a-colour" }));
    expect(css).toContain("--color-accent:");
    expect(css.length).toBeGreaterThan(200);
  });
});

/* ── Outdoors ────────────────────────────────────────────────────────────── */

describe("sunlightVerdict", () => {
  const theme = (over: Partial<ClubTheme> = {}): ClubTheme => ({ ...DEFAULT_CLUB_THEME, ...over });

  it("judges 'auto' as dark, because that is what auto renders", () => {
    // This used to assert the opposite, and was right at the time: a separate
    // player-facing stylesheet resolved `auto` light-first, so the sun case
    // really was the light ground. That stylesheet is gone — one club, one
    // ground, everywhere — and `themeCss` resolves auto to DARK unless the
    // device asks otherwise.
    //
    // The verdict has to follow the render. Grading against a ground the app
    // no longer shows would be reassuring and wrong, which is the exact
    // failure this function exists to prevent.
    const c = theme({ accentKey: "custom", accentHex: "#0b3d91" });
    expect(sunlightVerdict({ ...c, appearance: "auto" })).toEqual(
      sunlightVerdict({ ...c, appearance: "dark" }),
    );
  });

  it("names which of the two colours is the weak one", () => {
    const v = sunlightVerdict(theme({ appearance: "dark", secondaryKey: "custom", secondaryHex: "#0b3d91" }));
    if (v.warning) expect(v.warning).toMatch(/second colour|main colour/);
  });

  it("raises light mode for the reason that is actually true", () => {
    // Not "these colours score better in light mode" — measured, they don't. A
    // light theme's accent sits at its readable minimum by construction, since
    // reaching 7:1 on paper would need a near-black. The honest claim is about
    // the bright page, and that is what has to be said.
    const v = sunlightVerdict(theme({ appearance: "dark", accentKey: "custom", accentHex: "#0000cc" }));
    expect(v.ok).toBe(false);
    expect(v.suggestion).toContain("light screen");
    expect(v.suggestion).not.toMatch(/these same colours|hold up/i);
  });

  it("never suggests switching to a mode that is already selected", () => {
    // The principle is unchanged and still worth holding: telling a club to
    // pick the thing it has already picked is noise that teaches people to
    // ignore the notice.
    //
    // What changed is which modes that covers. `auto` no longer resolves to
    // light, so light IS a real change for an auto club and is offered — only
    // an explicit `light` gets silence.
    const v = sunlightVerdict(theme({ appearance: "light", accentKey: "custom", accentHex: "#0000cc" }));
    expect(v.suggestion, "light must not be told to switch to light").toBeNull();
  });

  it("offers light to an auto club, because auto is not light", () => {
    // The counterpart to the rule above: an auto club sits on the dark ground
    // and has the dark ground's problem, so the remedy applies to it.
    const v = sunlightVerdict(theme({ appearance: "auto", accentKey: "custom", accentHex: "#0000cc" }));
    if (!v.ok) {
      expect(v.suggestion).toMatch(/Switching appearance to Light/);
      // ...and must not recommend "follow the device", which is what it is.
      expect(v.suggestion).not.toMatch(/Follow the device/i);
    }
  });

  it("says nothing at all when both colours are fine", () => {
    const v = sunlightVerdict(theme({ appearance: "light" }));
    if (v.ok) {
      expect(v.warning).toBeNull();
      expect(v.suggestion).toBeNull();
    }
  });
});

/* ── The default theme must not move ─────────────────────────────────────── */

describe("a club that has chosen nothing sees no change", () => {
  // These are the values globals.css shipped before the theme engine existed.
  // Regenerating them from the ramp moved the second accent from a deep forest
  // green to a bright mint — every advancing row, under-par score and won
  // match in the app changed colour for clubs that had picked nothing. Pinned
  // exactly, because "close enough" is what let it drift the first time.
  //
  // THE GREEN WAS MOVED ONCE, ON PURPOSE (Ajay, 2026-10-10): each shade below
  // is the old one turned to the India-flag green's hue at its own lightness.
  // What this block protects is unchanged — the second colour is the
  // hand-tuned ramp, the same in `themes.ts` and in globals.css's static
  // defaults, and never whatever the shared curve would generate.
  const SHIPPED_ACCENT: Record<number, string> = {
    100: "#fef3ea", 200: "#fde0cb", 300: "#fac6a1", 400: "#f6a566", 500: "#f2872e",
    600: "#d06f23", 700: "#a5561b", 800: "#6c3c18", 900: "#38230f",
  };
  const SHIPPED_ACCENT_2: Record<number, string> = {
    100: "#e6f8e4", 200: "#bfeebb", 300: "#8dde85", 400: "#56c74c", 500: "#35932c",
    600: "#287821", 700: "#1e5a19", 800: "#143d10", 900: "#0b2409",
  };
  const STEPS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

  it("reproduces the fairway green exactly", () => {
    const s = themeScale(FAIRWAY, DARK_GROUND);
    for (const step of STEPS) {
      expect(s[step].toLowerCase(), `accent-2 ${step}`).toBe(SHIPPED_ACCENT_2[step]);
    }
  });

  it("emits that green for a club whose row still says fairway", () => {
    /**
     * READ THE STORED PAIR, not DEFAULT_CLUB_THEME. The invariant this block
     * protects — a club that has chosen nothing sees no change — is unchanged,
     * but what protects it moved.
     *
     * `Organization.themeKey` and `themeSecondaryKey` are NOT nullable: the
     * schema writes a literal default on insert, so every club created before
     * the default moved has "sunset"/"fairway" stored on its own row and is
     * untouched by the constant. Asserting through DEFAULT_CLUB_THEME would
     * now be asserting what a NEW club gets, which is a different question and
     * would have quietly stopped covering the old ones.
     */
    const stored = { ...DEFAULT_CLUB_THEME, accentKey: "sunset", secondaryKey: "fairway" };
    const vars = themeVarsFor(stored, DARK_GROUND);
    expect(vars["--color-accent-2"].toLowerCase()).toBe(SHIPPED_ACCENT_2[500]);
    for (const step of STEPS) {
      expect(vars[`--color-accent-2-${step}`].toLowerCase(), `accent-2-${step}`).toBe(
        SHIPPED_ACCENT_2[step],
      );
    }
  });

  it("keeps the primary orange visually where it was", () => {
    // Generated rather than pinned — the primary IS a preset, and the solver
    // is allowed to adjust the dark end. What it may not do is change the
    // colour anyone actually reads.
    const s = themeScale(themeFor("sunset"), DARK_GROUND);
    for (const step of [100, 200, 300, 400, 500]) {
      expect(
        contrastRatio(s[step], SHIPPED_ACCENT[step]),
        `accent ${step} drifted from ${SHIPPED_ACCENT[step]} to ${s[step]}`,
      ).toBeLessThan(1.05);
    }
  });

  it("still generates a light-mode green rather than reusing the dark one", () => {
    // The pinned values are tuned for a dark page. Reversing them would not
    // produce a light ramp, so light mode must keep generating.
    const light = themeScale(FAIRWAY, LIGHT_GROUND);
    expect(light[500].toLowerCase()).not.toBe(SHIPPED_ACCENT_2[500]);
    expect(contrastRatio(light[500], LIGHT_GROUND.bg)).toBeGreaterThanOrEqual(4.49);
    expect(contrastRatio(light[300], LIGHT_GROUND.surface)).toBeGreaterThanOrEqual(4.49);
  });

  it("leaves every other preset generated", () => {
    // Only the fairway green is hand-tuned. A second pinned preset would mean
    // the ramp no longer describes what the app renders.
    const pinned = [...THEME_PRESETS, FAIRWAY].filter((p) => p.fixedDarkScale);
    expect(pinned.map((p) => p.key)).toEqual(["fairway"]);
  });
});

describe("the light ramp holds together too", () => {
  // The dark ground had a monotonicity test from the start. The light one did
  // not, and 400 and 500 quietly collapsed onto the same colour — both solve
  // against the same 4.5:1 floor and converged — which made every hover state
  // built on 400-vs-500 invisible.
  it("keeps every step distinct on a light ground", () => {
    for (const preset of [...THEME_PRESETS, FAIRWAY]) {
      const s = themeScale(preset, LIGHT_GROUND);
      const steps = [100, 200, 300, 400, 500, 600, 700, 800, 900];
      for (let i = 1; i < steps.length; i += 1) {
        expect(
          relativeLuminance(s[steps[i]]),
          `${preset.key}: light ${steps[i]} must be lighter than ${steps[i - 1]}`,
        ).toBeGreaterThan(relativeLuminance(s[steps[i - 1]]));
      }
    }
  });

  it("keeps 400 and 500 far enough apart to see", () => {
    // Adjacent steps that differ by less than about 8% relative luminance read
    // as the same colour, which is what a hover state must not do.
    for (const preset of [...THEME_PRESETS, FAIRWAY]) {
      for (const ground of [DARK_GROUND, LIGHT_GROUND]) {
        const s = themeScale(preset, ground);
        expect(
          s[400].toLowerCase(),
          `${preset.key} on ${ground.key}: 400 and 500 are the same colour`,
        ).not.toBe(s[500].toLowerCase());
      }
    }
  });

  it("keeps every hue's light ramp monotonic, not just the presets", () => {
    for (let hue = 0; hue < 360; hue += 5) {
      for (const saturation of [0.25, 0.6, 0.95]) {
        const s = themeScale({ key: "x", name: "x", blurb: "", hue, saturation }, LIGHT_GROUND);
        const steps = [100, 200, 300, 400, 500, 600, 700, 800, 900];
        for (let i = 1; i < steps.length; i += 1) {
          expect(
            relativeLuminance(s[steps[i]]),
            `hue ${hue} sat ${saturation}: ${steps[i]} vs ${steps[i - 1]}`,
          ).toBeGreaterThan(relativeLuminance(s[steps[i - 1]]));
        }
      }
    }
  });
});

describe("text sitting ON the accent", () => {
  // The filled primary button. Its label used to be mixed from the page
  // background, which measured 3.87:1 on a light ground — a pale off-white on
  // a mid-dark orange. This is the most-clicked control in the app.
  it("clears 4.5:1 for every preset on both grounds", () => {
    // Every colour that can LEAD — `ACCENT_PRESETS`, the list the picker
    // draws. This read `THEME_PRESETS` under a comment saying the fairway
    // green "is never a filled button", which stopped being true the day the
    // picker offered it as a main colour (2026-08-09) and left the one main
    // colour on a hand-tuned ramp as the one nobody measured. As a SECOND
    // colour it still never fills a button, and is not held to this.
    for (const ground of [DARK_GROUND, LIGHT_GROUND]) {
      for (const preset of ACCENT_PRESETS) {
        const fill = themeScale(preset, ground)[500];
        expect(
          contrastRatio(ground.onAccent, fill),
          `${preset.key} label on ${ground.key} fill ${fill}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears it for a club's own colour too, at every hue", () => {
    for (let hue = 0; hue < 360; hue += 5) {
      for (const saturation of [0.25, 0.6, 0.95]) {
        for (const ground of [DARK_GROUND, LIGHT_GROUND]) {
          const fill = themeScale({ key: "x", name: "x", blurb: "", hue, saturation }, ground)[500];
          expect(
            contrastRatio(ground.onAccent, fill),
            `hue ${hue} sat ${saturation} on ${ground.key}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("is emitted as a token so the stylesheet doesn't have to derive it", () => {
    expect(themeVarsFor(DEFAULT_CLUB_THEME, DARK_GROUND)["--color-on-accent"]).toBe(DARK_GROUND.onAccent);
    expect(themeVarsFor(DEFAULT_CLUB_THEME, LIGHT_GROUND)["--color-on-accent"]).toBe(LIGHT_GROUND.onAccent);
  });
});

describe("two colours have to read as two colours", () => {
  it("measures hue distance the short way round the wheel", () => {
    expect(hueDistance(350, 10)).toBe(20);
    expect(hueDistance(0, 180)).toBe(180);
    expect(hueDistance(27, 27)).toBe(0);
  });

  // The two cases below name their accent EXPLICITLY rather than leaning on
  // whatever the default happens to be. They used to spread DEFAULT_CLUB_THEME
  // and rely on it being Sunset at 27 degrees; when the default moved to
  // Verdigris at 182 both silently stopped testing adjacency at all — the
  // pairs became 140 degrees apart and simply passed. A fixture that depends
  // on an unrelated constant stops meaning what its name says the day that
  // constant changes.
  it("refuses a second colour indistinguishable from the accent", () => {
    // Sunset (27°) against Bunker (42°): fifteen degrees apart, one colour on
    // a phone in the sun — and "advancing" stops meaning anything.
    const v = pairVerdict({ ...DEFAULT_CLUB_THEME, accentKey: "sunset", secondaryKey: "bunker" });
    expect(v.kind).toBe("indistinct");
  });

  it("warns about an adjacent pair without refusing it", () => {
    // A custom hex 30-odd degrees from sunset: legal, flagged.
    const v = pairVerdict({
      ...DEFAULT_CLUB_THEME,
      accentKey: "sunset",
      secondaryKey: "custom",
      secondaryHex: "#f2e422",
    });
    expect(v.kind).toBe("close");
  });

  it("passes the stock pairing without comment", () => {
    // Whatever the shipped default is, it must not be a pairing the picker
    // would warn a club about — asserted through the constant rather than by
    // naming the colours, so it keeps meaning this after the next retune.
    expect(pairVerdict(DEFAULT_CLUB_THEME).kind).toBe("ok");
  });

  it("stays quiet when a hue cannot be known", () => {
    // A half-typed custom hex is the picker's everyday state — nagging about
    // a colour that doesn't exist yet would fire on every keystroke.
    const v = pairVerdict({ ...DEFAULT_CLUB_THEME, secondaryKey: "custom", secondaryHex: "#zz" });
    expect(v.kind).toBe("ok");
  });

  it("is enforced where it matters — on the save endpoint", () => {
    const src = readSource("src/app/actions/organization.ts");
    expect(src).toMatch(/pairVerdict\(/);
    expect(src).toMatch(/pair\.kind === "indistinct"/);
  });
});

describe("ready-made palette pairs", () => {
  it("offers every palette for either role", () => {
    // Fairway used to be a second colour only, so a club whose identity is
    // green could not lead with it — the wrong way round for a golf club.
    expect(ACCENT_PRESETS.map((p) => p.key).sort()).toEqual(
      SECONDARY_PRESETS.map((p) => p.key).sort(),
    );
    expect(ACCENT_PRESETS.some((p) => p.key === "fairway")).toBe(true);
  });

  it("keeps both colours of every pair far enough apart to read as two", () => {
    // The guard that lets an organizer trust these without judging colour
    // themselves: a pair that clashes fails here rather than shipping.
    for (const pair of THEME_PAIRS) {
      const accent = ACCENT_PRESETS.find((p) => p.key === pair.accentKey);
      const secondary = SECONDARY_PRESETS.find((p) => p.key === pair.secondaryKey);
      expect(accent, `${pair.key}: unknown accent ${pair.accentKey}`).toBeDefined();
      expect(secondary, `${pair.key}: unknown secondary ${pair.secondaryKey}`).toBeDefined();
      expect(
        hueDistance(accent!.hue, secondary!.hue),
        `${pair.name} (${pair.accentKey} + ${pair.secondaryKey}) reads as one colour`,
      ).toBeGreaterThanOrEqual(MIN_HUE_SEPARATION);
    }
  });

  it("never lists the same palette twice in one pair", () => {
    for (const pair of THEME_PAIRS) {
      expect(pair.accentKey, `${pair.name}`).not.toBe(pair.secondaryKey);
    }
  });

  it("gives every pair a distinct key, so one can't shadow another", () => {
    const keys = THEME_PAIRS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("recognises a club sitting on a pair, and one that has gone its own way", () => {
    expect(pairFor("sunset", "fairway")?.key).toBe("classic");
    // Two colours that match no pair are not wrong — just not a preset.
    expect(pairFor("claret", "ivy")).toBeNull();
  });
});

describe("the neutral ramps are readable on their own ground", () => {
  /**
   * The accent ramps are *solved* against `contrastFloors`, so they cannot
   * drift. The neutrals are hand-picked constants and were never measured —
   * which is how the light ground shipped `--color-neutral-500` at 4.46:1,
   * just under the bar, carrying the 10px page kicker ("Overview", "Set-up")
   * on every screen. Small muted text on a pale ground is the easiest thing
   * in an interface to get wrong by eye and the hardest to read outdoors.
   *
   * Steps 100–500 are the foreground half of the ramp on either ground; the
   * 600–900 end is background tint and carries no text, so it is not held to
   * a text ratio.
   */
  const FOREGROUND_STEPS = [100, 200, 300, 400, 500];
  const STEPS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

  for (const ground of [DARK_GROUND, LIGHT_GROUND]) {
    for (const step of FOREGROUND_STEPS) {
      const shade = ground.neutrals[STEPS.indexOf(step)];

      it(`${ground.key}: neutral-${step} is readable on the page`, () => {
        expect(
          contrastRatio(shade, ground.bg),
          `${ground.key} neutral-${step} (${shade}) on bg ${ground.bg}`,
        ).toBeGreaterThanOrEqual(4.5);
      });

      it(`${ground.key}: neutral-${step} is readable on a card`, () => {
        expect(
          contrastRatio(shade, ground.surface),
          `${ground.key} neutral-${step} (${shade}) on surface ${ground.surface}`,
        ).toBeGreaterThanOrEqual(4.5);
      });
    }

    it(`${ground.key}: the ramp still darkens step by step`, () => {
      // Fixing a contrast failure by dragging one step toward its neighbour
      // would pass the check above and quietly flatten the ramp.
      const lums = STEPS.map((s) => relativeLuminance(ground.neutrals[STEPS.indexOf(s)]));
      const rising = ground.key === "light";
      for (let i = 1; i < lums.length; i++) {
        expect(
          rising ? lums[i] > lums[i - 1] : lums[i] < lums[i - 1],
          `${ground.key} neutral-${STEPS[i]} is not distinct from neutral-${STEPS[i - 1]}`,
        ).toBe(true);
      }
    });
  }
});

/**
 * WHAT THE PICKER OFFERS, THE APP CAN KEEP AND DRAW (2026-10-10).
 *
 * The picker draws its main colours from `ACCENT_PRESETS` and its schemes from
 * `THEME_PAIRS`. The save asked `isThemeKey`, and the stylesheet asked
 * `themeFor`, and both read a shorter list — every main colour except Fairway.
 * So "Fairway" and the "Parkland" scheme sat in the picker for two months and
 * neither could be saved, and a row holding one would have been drawn teal.
 *
 * Nothing compared the two lists. It was found by photographing six schemes
 * and counting the colours that came back: five. These pin the offer to the
 * two readers, and that count.
 */
describe("what the picker offers, the app can keep and draw", () => {
  it("keeps every main colour it offers, and resolves it to itself", () => {
    for (const p of ACCENT_PRESETS) {
      expect(isThemeKey(p.key), `${p.name} is offered and would be refused on save`).toBe(true);
      expect(themeFor(p.key).key, `${p.name} would be drawn as another colour`).toBe(p.key);
    }
  });

  it("keeps every ready-made scheme it offers — Parkland leads with Fairway", () => {
    // The cell that failed, named, so a kinder list of schemes cannot pass it.
    expect(THEME_PAIRS.find((p) => p.key === "parkland")?.accentKey).toBe("fairway");
    for (const pair of THEME_PAIRS) {
      expect(isThemeKey(pair.accentKey), `${pair.name}: its main colour would be refused on save`).toBe(true);
      expect(resolveTheme(pair.accentKey, "").key, `${pair.name} would be drawn in another colour`).toBe(pair.accentKey);
    }
  });

  it("draws as many accents as there are main colours, on both grounds", () => {
    // What the capture's control counted. Two schemes may share a main colour
    // (Desert and Morning both lead with Bunker), so the count is of colours.
    for (const ground of [DARK_GROUND, LIGHT_GROUND]) {
      const leading = new Set(THEME_PAIRS.map((p) => p.accentKey));
      const drawn = new Set(
        [...leading].map(
          (accentKey) => themeVarsFor({ ...DEFAULT_CLUB_THEME, accentKey }, ground)["--color-accent"],
        ),
      );
      expect(drawn.size, `on ${ground.key}, two main colours are drawn as one`).toBe(leading.size);
    }
  });

  it("leads on a generated ramp, and stays hand-tuned as the second colour", () => {
    // Leading: solved like every other main colour, so not the 3.9:1 shade.
    // The same green — a fallback to the default would also "not be the
    // hand-tuned shade", so the hue is asserted before the shade is.
    expect(themeFor("fairway").hue).toBe(FAIRWAY.hue);
    const leading = themeScale(themeFor("fairway"), DARK_GROUND);
    expect(leading[500].toLowerCase()).not.toBe(FAIRWAY.fixedDarkScale![500].toLowerCase());
    expect(contrastRatio(leading[400], DARK_GROUND.bg)).toBeGreaterThanOrEqual(4.49);
    // Second: exactly the green the app has always drawn.
    const second = themeScale(resolveSecondary("fairway", ""), DARK_GROUND);
    expect(second[500].toLowerCase()).toBe(FAIRWAY.fixedDarkScale![500].toLowerCase());
  });

  it("CONTROL: a colour nobody offers is still refused, and still falls back", () => {
    expect(ACCENT_PRESETS.some((p) => p.key === "chartreuse")).toBe(false);
    expect(isThemeKey("chartreuse")).toBe(false);
    expect(themeFor("chartreuse").key).toBe(DEFAULT_THEME);
  });
});

/**
 * "BACK TO DEFAULT" PUTS A CLUB BACK WHERE A NEW CLUB STARTS (sweep 1, d12,
 * 2026-10-10).
 *
 * The button restored the colours a new club has and set the appearance to
 * Dark. A new club is not on Dark: its column defaults to "Follow the
 * device", which is light on a phone carried into daylight. So the one
 * control named after the default gave a club a look no new club has.
 *
 * Pinned to the schema, which is where a new club actually gets it from.
 */
describe("what 'Back to default' restores", () => {
  it("is the appearance a new club is created with", async () => {
    const { NEW_CLUB_APPEARANCE } = await import("../themes");
    const { readFileSync } = await import("node:fs");
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const column = schema.split("\n").find((line) => line.trim().startsWith("themeAppearance "));
    expect(column, "the club's appearance column was not found in the schema").toBeDefined();
    expect(column).toContain(`@default("${NEW_CLUB_APPEARANCE}")`);
  });

  it("and the picker's button uses it", () => {
    const src = readSource("src/components/ThemePicker.tsx");
    expect(src).toContain("setDraft({ ...DEFAULT_CLUB_THEME, appearance: NEW_CLUB_APPEARANCE })");
  });
});

/**
 * Chakra and Tiranga (6 Dec 2026): the navy club colour and its ready-made pair,
 * for design C, The Scorecard. The hexes are the ones the design spec printed
 * from the generator; a change to the ramp that moves them is a decision, not a
 * side effect.
 */
describe("Chakra and Tiranga", () => {
  const chakra = THEME_PRESETS.find((p) => p.key === "chakra");
  const hexes = (scale: Record<number, string>) => [100, 200, 300, 400, 500, 600, 700, 800, 900].map((s) => scale[s]);

  it("is a navy at hue 228, listed straight after Links, and is not a Pakistani green", () => {
    expect(chakra).toBeDefined();
    expect(chakra!.name).toBe("Chakra");
    expect(chakra!.hue).toBe(228);
    expect(chakra!.saturation).toBe(0.62);
    expect(chakra!.blurb).toBe("Deep navy, after the wheel at the heart of India's flag.");
    const keys = THEME_PRESETS.map((p) => p.key);
    expect(keys.indexOf("chakra")).toBe(keys.indexOf("links") + 1);
    // Pakistan's #01411C is hue 145; greens-are-leaf-greens bans 128-172.
    expect(hueDistance(chakra!.hue, 145)).toBeGreaterThan(60);
  });

  it("generates the light ramp the spec printed", () => {
    expect(hexes(themeScale(chakra!, LIGHT_GROUND))).toEqual([
      "#080d21", "#101a42", "#172663", "#203588", "#2c48ba", "#5a73d8", "#94a4e6", "#c9d2f2", "#eaeefa",
    ]);
  });

  it("generates the dark ramp the spec printed", () => {
    expect(hexes(themeScale(chakra!, DARK_GROUND))).toEqual([
      "#eef1fb", "#d2d9f4", "#acb9ec", "#7b8fe0", "#627ada", "#2f4dc6", "#253d9d", "#192a6b", "#0e163a",
    ]);
  });

  it("is Good in sun on light and Dim on dark, like the other blues", () => {
    const light = sunlightCheck(chakra!, LIGHT_GROUND);
    expect(light.ok).toBe(true);
    expect(light.worstStep).toBe(500);
    expect(light.worstRatio).toBeCloseTo(6.85, 1);
    const dark = sunlightCheck(chakra!, DARK_GROUND);
    expect(dark.ok).toBe(false);
    expect(dark.worstStep).toBe(500);
    expect(dark.worstRatio).toBeCloseTo(4.51, 1);
  });

  it("Tiranga pairs Chakra with Fairway in the traditional group, apart by more than the minimum", () => {
    const tiranga = THEME_PAIRS.find((p) => p.key === "tiranga");
    expect(tiranga).toBeDefined();
    expect(tiranga!.name).toBe("Tiranga");
    expect(tiranga!.accentKey).toBe("chakra");
    expect(tiranga!.secondaryKey).toBe("fairway");
    expect(hueDistance(chakra!.hue, FAIRWAY.hue)).toBeGreaterThan(MIN_HUE_SEPARATION);
    const keys = THEME_PAIRS.map((p) => p.key);
    expect(keys.indexOf("tiranga")).toBeGreaterThan(keys.indexOf("classic"));
    expect(keys.indexOf("tiranga")).toBeLessThan(keys.indexOf("azalea-week"));
    expect(pairFor("chakra", "fairway")?.key).toBe("tiranga");
  });
});

/**
 * THE CARD'S ROLES (6 Dec 2026): the six-plus colours design C's blocks are drawn
 * with, solved for both grounds and for every pair, never picked by eye.
 *
 * The mock aliased its link to accent-300, which is 6.87:1 (Violet) on the dark
 * card and fails the 7:1 this app asks of dark; the roles take accent-200. The
 * band and the Now cell do not invert on the dark ground (the spec's order of
 * authority: the look follows the UI/UX spec, the tokens follow the plan).
 */
describe("the card's roles", () => {
  const mixed = /^color-mix\(in srgb, (#[0-9a-f]{6}) (\d{1,3})%, (transparent|#[0-9a-f]{6})\)$/i;
  /** What a role paints over `backdrop`: a hex stays, a mix is worked channel by channel. */
  function paint(value: string, backdrop: string): string {
    const m = mixed.exec(value);
    if (!m) return value;
    const p = Number(m[2]) / 100;
    const under = m[3] === "transparent" ? backdrop : m[3];
    const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const out = [0, 1, 2].map((i) => Math.round(ch(m[1], i) * p + ch(under, i) * (1 - p)));
    return `#${out.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }
  /** The 7% band tint a leader's row and the lifted hole column sit on. */
  const tintOn = (link: string, surface: string) => paint(`color-mix(in srgb, ${link} 7%, ${surface})`, surface);

  const grounds = [DARK_GROUND, LIGHT_GROUND];
  /** The card's roles for two colours on one ground, as every club today draws them (the stored bar). */
  const cardRolesForPresets = (accent: ThemePreset, secondary: ThemePreset, g: Ground) =>
    deriveTokens({ main: accent, accent: secondary, ground: g.key, bar: "stored" }, g).card;
  const presetPair =(accentKey: string, secondaryKey: string): [ThemePreset, ThemePreset] => [
    resolveTheme(accentKey, ""),
    resolveSecondary(secondaryKey, ""),
  ];
  const pairs: Array<[string, ThemePreset, ThemePreset]> = [];
  for (const a of ACCENT_PRESETS) for (const s of SECONDARY_PRESETS) pairs.push([`${a.key}+${s.key}`, ...presetPair(a.key, s.key)]);
  for (const p of THEME_PAIRS) pairs.push([`pair ${p.key}`, ...presetPair(p.accentKey, p.secondaryKey)]);
  // Every hue at three saturations, as both colours (the colour a club types can be anything).
  for (const sat of [0.25, 0.62, 0.95]) {
    for (let hue = 0; hue < 360; hue += 3) {
      const p: ThemePreset = { key: `h${hue}s${sat}`, name: "x", blurb: "x", hue, saturation: sat };
      pairs.push([`hue ${hue} sat ${sat}`, p, p]);
    }
  }

  function faults(): string[] {
    const bad: string[] = [];
    const need = (label: string, ratio: number, floor: number) => {
      if (ratio < floor) bad.push(`${label}: ${ratio.toFixed(2)} < ${floor}`);
    };
    for (const [name, accent, secondary] of pairs) {
      for (const g of grounds) {
        const r = cardRolesForPresets(accent, secondary, g);
        const at = `${name} on ${g.key}`;
        need(`${at} on-band/band`, contrastRatio(r["--color-on-band"], r["--color-band"]), 7);
        need(
          `${at} on-band-muted/band`,
          contrastRatio(paint(r["--color-on-band-muted"], r["--color-band"]), r["--color-band"]),
          7,
        );
        need(`${at} on-hi/hi`, contrastRatio(r["--color-on-hi"], r["--color-hi"]), 7);
        // The lit cell's EDGE against the card it sits on (a non-text container edge: 1.5).
        need(`${at} hi/surface edge`, contrastRatio(r["--color-hi"], g.surface), 1.5);
        // The band's ring against the dark card, so a navy band does not vanish into it
        // (UI/UX Lead, 6 Dec: 1.64 is accepted, this floor keeps it from decaying).
        if (g.key === "dark") {
          need(
            `${at} band-line edge`,
            contrastRatio(paint(r["--color-band-line"], r["--color-band"]), g.surface),
            1.5,
          );
        }
        // Link: 7 on a dark card and page (the sunlight bar), 4.5 on paper.
        const linkBar = g.key === "dark" ? 7 : 4.5;
        need(`${at} link/surface`, contrastRatio(r["--color-link"], g.surface), linkBar);
        need(`${at} link/bg`, contrastRatio(r["--color-link"], g.bg), linkBar);
        // The ring is a mark, not text: 3.
        need(`${at} ring/surface`, contrastRatio(r["--color-ring"], g.surface), 3);
        // Text and muted words on the 7% tint.
        const tint = tintOn(r["--color-link"], g.surface);
        need(`${at} text/tint`, contrastRatio(g.text, tint), 7);
        need(
          `${at} muted/tint`,
          contrastRatio(paint(`color-mix(in srgb, ${g.text} ${g.mutedWeight}%, transparent)`, tint), tint),
          g.key === "dark" ? 7 : 4.5,
        );
      }
    }
    return bad;
  }

  it("clear their bars for every preset pair and every hue, on both grounds", () => {
    expect(pairs.length, "the sweep found no pairs").toBeGreaterThan(400);
    const bad = faults();
    expect(bad, bad.slice(0, 12).join("\n")).toEqual([]);
  });

  it("is solved against a bar it can fail: Violet's accent-300 on the dark card is under 7", () => {
    // The control for the sweep above: the mock's alias, measured.
    const violet = ACCENT_PRESETS.find((p) => p.key === "violet")!;
    expect(contrastRatio(themeScale(violet, DARK_GROUND)[300], DARK_GROUND.surface)).toBeLessThan(7);
    expect(contrastRatio(themeScale(violet, DARK_GROUND)[200], DARK_GROUND.surface)).toBeGreaterThan(9);
  });

  it("the link is accent-200 on both grounds", () => {
    for (const [, accent, secondary] of pairs.slice(0, 40)) {
      for (const g of grounds) {
        const r = cardRolesForPresets(accent, secondary, g);
        expect(r["--color-link"]).toBe(themeScale(accent, g)[200]);
      }
    }
  });

  /**
   * THE RING AND THE LIT CELL ARE MEANING, NOT THE CLUB'S SECOND COLOUR (Ajay, 8 Dec; QA gate on
   * #1492, binding on S0c (ii)-(iii)). #1492 drew the birdie ring in accent-2-300 and searched the Now
   * cell on the second colour's hue; S0c draws both from the ground alone. Asserted over every preset
   * AND a 1-degree sweep of second colours, because the Tiranga pin cannot see it (Fairway is green
   * already): a non-green second colour, Optic and a pure red, is named below.
   */
  it("the ring, the lit cell and its words are one value per ground, whatever the second colour", () => {
    const seconds: ThemePreset[] = [...SECONDARY_PRESETS];
    for (let hue = 0; hue < 360; hue += 1) seconds.push({ key: `h${hue}`, name: "x", blurb: "x", hue, saturation: 0.8 });
    const main = resolveTheme(DEFAULT_THEME, "");
    for (const g of grounds) {
      const want = semanticVars(g);
      const odd: string[] = [];
      for (const s of seconds) {
        const r = cardRolesForPresets(main, s, g);
        for (const k of ["--color-ring", "--color-hi", "--color-on-hi"]) if (r[k] !== want[k]) odd.push(`${s.key} ${k} on ${g.key}: ${r[k]}`);
      }
      expect(odd, odd.slice(0, 6).join("\n")).toEqual([]);
    }
    // The named non-green second colours: Optic, and a red typed as a custom colour.
    for (const theme of [
      { ...DEFAULT_CLUB_THEME, secondaryKey: "optic" },
      { ...DEFAULT_CLUB_THEME, secondaryKey: "custom", secondaryHex: "#d0021b" },
    ]) {
      expect(cardRolesFor(theme, DARK_GROUND)["--color-ring"]).toBe("#8dde85");
      expect(cardRolesFor(theme, LIGHT_GROUND)["--color-ring"]).toBe("#215f1c");
      for (const g of grounds) {
        expect(cardRolesFor(theme, g)["--color-hi"]).toBe("#9ee198");
        expect(cardRolesFor(theme, g)["--color-on-hi"]).toBe("#0b2009");
      }
    }
  });

  it("the band and the Now cell do not invert on the dark ground", () => {
    for (const [, accent, secondary] of pairs.slice(0, 40)) {
      const dark = cardRolesForPresets(accent, secondary, DARK_GROUND);
      const light = cardRolesForPresets(accent, secondary, LIGHT_GROUND);
      for (const k of ["--color-band", "--color-on-band", "--color-on-band-muted", "--color-hi", "--color-on-hi"]) {
        expect(dark[k], k).toBe(light[k]);
      }
    }
  });

  it("pins Tiranga (Chakra + Fairway)", () => {
    const t = (g: typeof LIGHT_GROUND) => cardRolesFor({ ...DEFAULT_CLUB_THEME, accentKey: "chakra", secondaryKey: "fairway" }, g);
    const light = t(LIGHT_GROUND);
    const dark = t(DARK_GROUND);
    // The band and the Now cell, the same on both grounds.
    for (const r of [light, dark]) {
      expect(r["--color-band"]).toBe("#101a42");
      expect(r["--color-on-band"]).toBe("#ffffff");
      expect(r["--color-hi"]).toBe("#9ee198");
      expect(r["--color-on-hi"]).toBe("#0b2009");
    }
    expect(light["--color-link"]).toBe("#101a42");
    expect(dark["--color-link"]).toBe("#d2d9f4");
    expect(light["--color-ring"]).toBe("#215f1c");
    expect(dark["--color-ring"]).toBe("#8dde85");
  });

  it("lets nothing club-typed reach the stylesheet, through cardCss too", () => {
    const attacks = [
      "#fff}body{display:none}",
      "red;} * {background:url(https://evil.example/x)",
      "#ff0000</style><script>alert(1)</script>",
      "expression(alert(1))",
      "#ab\\3c script",
    ];
    for (const hex of attacks) {
      for (const appearance of ["dark", "light", "auto"] as const) {
        const css = cardCss(
          { ...DEFAULT_CLUB_THEME, accentKey: "custom", accentHex: hex, secondaryKey: "custom", secondaryHex: hex, appearance },
          '#club-theme[data-look="card"]',
        );
        expect(css, hex).not.toContain("<");
        expect(css, hex).not.toContain("script");
        expect(css, hex).not.toContain("url(");
        expect(css, hex).not.toContain("expression");
        expect((css.match(/\{/g) ?? []).length, hex).toBe(appearance === "auto" ? 3 : 1);
        // Every role arrived: a value the safety pattern refused would be missing.
        expect(css, hex).toContain("--color-band:");
        expect(css, hex).toContain("--color-on-band-muted:");
        expect(css, hex).toContain("--color-hi:");
      }
    }
  });

  it("cardCss follows the club's appearance like themeCss does", () => {
    const sel = '#club-theme[data-look="card"]';
    expect(cardCss({ ...DEFAULT_CLUB_THEME, appearance: "dark" }, sel)).toContain(`${sel}{`);
    expect(cardCss({ ...DEFAULT_CLUB_THEME, appearance: "auto" }, sel)).toContain("prefers-color-scheme:light");
    const light = cardCss({ ...DEFAULT_CLUB_THEME, appearance: "light" }, sel);
    expect(light).toContain(cardRolesFor({ ...DEFAULT_CLUB_THEME, appearance: "light" }, LIGHT_GROUND)["--color-link"]);
  });
});

/* ── S0c: the palette, meaning fixed, and the sunlight bar enforced ──────── */

describe("the fixed meaning colours (UI/UX Lead's table, 8 Dec 2026)", () => {
  it("names every token semanticVars writes, in its order", () => {
    expect(Object.keys(semanticVars(DARK_GROUND))).toEqual([...SEMANTIC_TOKENS]);
    expect(Object.keys(semanticVars(LIGHT_GROUND))).toEqual([...SEMANTIC_TOKENS]);
  });

  it("pins the values: one green per ground, ink for over par and Final, danger and warning unchanged", () => {
    const dark = semanticVars(DARK_GROUND);
    const light = semanticVars(LIGHT_GROUND);
    for (const k of ["--color-good", "--color-good-mark", "--color-score-under", "--color-live", "--color-saved", "--color-money-in", "--color-ring"]) {
      expect(dark[k], k).toBe("#8dde85");
      expect(light[k], k).toBe("#215f1c");
    }
    for (const k of ["--color-score-over", "--color-final"]) {
      expect(dark[k], k).toBe("#e9e9ed");
      expect(light[k], k).toBe("#1a1c1e");
    }
    expect([dark["--color-danger"], dark["--color-danger-bg"], dark["--color-warning"]]).toEqual(["#f19a91", "#2a1512", "#f0b75e"]);
    expect([light["--color-danger"], light["--color-danger-bg"], light["--color-warning"]]).toEqual(["#971f19", "#fdecea", "#6d4200"]);
    // The lit Now cell: one value on both grounds (K8, named in S0c).
    for (const v of [dark, light]) {
      expect(v["--color-hi"]).toBe("#9ee198");
      expect(v["--color-on-hi"]).toBe("#0b2009");
    }
    // The good tint is 12% of the green over the card: #2e392b dark, #e4ebe0 light (UI/UX's figures).
    const tint = (v: Record<string, string>) => toHex(resolveToken(v["--color-good-bg"], v, true));
    expect(tint(dark)).toBe("#2e392b");
    expect(tint(light)).toBe("#e4ebe0");
  });

  it("production's stylesheet carries danger, its tint and warning at exactly these values", () => {
    for (const g of [DARK_GROUND, LIGHT_GROUND]) {
      const vars = themeVarsFor(DEFAULT_CLUB_THEME, g);
      const want = semanticVars(g);
      for (const k of ["--color-danger", "--color-danger-bg", "--color-warning"]) expect(vars[k], k).toBe(want[k]);
    }
  });
});

describe("a stored theme as a palette", () => {
  it("draws on the stored bar with no exact colour and moves nothing", () => {
    const theme: ClubTheme = { ...DEFAULT_CLUB_THEME, accentKey: "custom", accentHex: "#F5E663" };
    const p = paletteOf(theme, "stored");
    expect(p.main.exact).toBeUndefined();
    expect(p.bar).toBe("stored");
    for (const g of [DARK_GROUND, LIGHT_GROUND]) expect(deriveTokens(p, g).adjustments).toEqual([]);
  });

  it("keeps a typed main colour exactly on the sunlight bar, normalised, and only a typed one", () => {
    expect(paletteOf({ ...DEFAULT_CLUB_THEME, accentKey: "custom", accentHex: "#F5E663" }, "sunlight").main.exact).toBe("#f5e663");
    expect(paletteOf({ ...DEFAULT_CLUB_THEME, accentKey: "custom", accentHex: "abc" }, "sunlight").main.exact).toBe("#aabbcc");
    expect(paletteOf({ ...DEFAULT_CLUB_THEME, accentKey: "custom", accentHex: "#fff}body{" }, "sunlight").main.exact).toBeUndefined();
    expect(paletteOf({ ...DEFAULT_CLUB_THEME, accentKey: "chakra", accentHex: "#f5e663" }, "sunlight").main.exact).toBeUndefined();
  });
});

/**
 * ANY PALETTE IS READABLE IN SUN (S0c, QA condition C6).
 *
 * 1,000 palettes from a seeded generator (the seed is in every failure line), each a random main and
 * accent hex over the full range plus the corners (black, white, greys, the primaries), on the
 * sunlight bar, with `auto` so both grounds are emitted. Each palette's STYLESHEET is parsed (the sink)
 * and every pair in `ENFORCED_PAIRS` is resolved with `token-contrast.ts`'s `resolve()`, plain sRGB
 * arithmetic, a route the stylesheet does not take. Then the ramp's order, the adjustments, and the
 * idempotence of an approved band.
 */
describe("any palette is readable in sun", () => {
  const SEED = 0x5c0c;
  /** mulberry32: small, seeded, the same sequence on every machine. */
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
  const CORNERS = ["#000000", "#ffffff", "#808080", "#7f7f7f", "#202020", "#e0e0e0", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff"];
  function palettes(n: number): Array<{ label: string; palette: ClubPalette }> {
    const next = rng(SEED);
    const hexes: string[] = [...CORNERS];
    while (hexes.length < n) hexes.push(`#${Math.floor(next() * 0x1000000).toString(16).padStart(6, "0")}`);
    return hexes.map((main, i) => {
      const accent = i < CORNERS.length ? CORNERS[(i + 3) % CORNERS.length] : `#${Math.floor(next() * 0x1000000).toString(16).padStart(6, "0")}`;
      const theme: ClubTheme = { accentKey: "custom", accentHex: main, secondaryKey: "custom", secondaryHex: accent, appearance: "auto" };
      return { label: `seed ${SEED} #${i}: main ${main} accent ${accent}`, palette: paletteOf(theme, "sunlight") };
    });
  }

  const CARD_FILE = readSource("src/components/card/card.css");
  /** card.css's own tint, read from the file so a change to it is measured. */
  const TINT = (() => {
    const at = CARD_FILE.indexOf("--color-tint:");
    return CARD_FILE.slice(at + "--color-tint:".length, CARD_FILE.indexOf(";", at)).trim();
  })();

  /** The declarations of each block of a stylesheet, in order (dark, then light for `auto`). */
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

  /** Both grounds' tokens as the page would hold them: the theme sheet, the card sheet, card.css's tint. */
  function emitted(palette: ClubPalette): Array<[Ground, Record<string, string>]> {
    const theme = blocks(paletteCss(palette, "#x"));
    const card = blocks(paletteCardCss(palette, "#x"));
    const grounds = palette.ground === "auto" ? [DARK_GROUND, LIGHT_GROUND] : [palette.ground === "light" ? LIGHT_GROUND : DARK_GROUND];
    return grounds.map((g, i) => [g, { ...theme[i], ...card[i], "--color-tint": TINT }]);
  }

  function ratioOf(vars: Record<string, string>, fg: string, on: string, g: Ground): number {
    const back = over(resolveToken(`var(${on})`, vars), rgbaOf(g.bg));
    const front = over(resolveToken(`var(${fg})`, vars), back);
    return contrastRatio(toHex(front), toHex(back));
  }

  const floorOf = (floor: "outdoor" | "sunlight" | number, g: Ground) =>
    floor === "outdoor" ? (g.key === "light" ? 4.5 : SUNLIGHT_RATIO) : floor === "sunlight" ? SUNLIGHT_RATIO : floor;

  function faults(list: Array<{ label: string; palette: ClubPalette }>): string[] {
    const bad: string[] = [];
    for (const { label, palette } of list) {
      for (const [g, vars] of emitted(palette)) {
        const at = `${label} on ${g.key}`;
        for (const pair of ENFORCED_PAIRS) {
          const r = ratioOf(vars, pair.fg, pair.on, g);
          const floor = floorOf(pair.floor, g);
          if (r < floor - 1e-9) bad.push(`${at}: ${pair.fg} on ${pair.on} ${r.toFixed(2)} < ${floor}`);
        }
        // The ramp in order, and 300 / 400 / 500 three colours.
        for (const ramp of ["--color-accent", "--color-accent-2"]) {
          const lum = [100, 200, 300, 400, 500, 600, 700, 800, 900].map((s) => relativeLuminance(vars[`${ramp}-${s}`]));
          // Foreground at the low steps: lighter on dark, darker on light, so luminance runs one way.
          for (let i = 1; i < lum.length; i += 1) {
            const ordered = g.key === "dark" ? lum[i] < lum[i - 1] : lum[i] > lum[i - 1];
            if (!ordered) bad.push(`${at}: ${ramp} out of order at step ${(i + 1) * 100}`);
          }
          const three = new Set([300, 400, 500].map((s) => vars[`${ramp}-${s}`]));
          if (three.size !== 3) bad.push(`${at}: ${ramp} 300/400/500 collapse`);
        }
        // Adjustments name exactly the shades drawn differently from the supplied or designed one.
        const { adjustments } = deriveTokens(palette, g);
        const roles = new Set(adjustments.map((a) => a.role));
        const want = new Set<string>();
        const designedMain = themeScale(palette.main, g, "stored");
        const designedAccent = themeScale(palette.accent!, g, "stored");
        for (const s of [100, 200, 300, 400, 500, 600, 700, 800, 900]) {
          if (designedMain[s] !== vars[`--color-accent-${s}`]) want.add(`main ${s}`);
          if (designedAccent[s] !== vars[`--color-accent-2-${s}`]) want.add(`accent ${s}`);
        }
        if (palette.main.exact && palette.main.exact !== vars["--color-band"]) want.add("band");
        if ([...want].sort().join() !== [...roles].sort().join()) bad.push(`${at}: adjustments ${[...roles].sort().join()} but drawn ${[...want].sort().join()}`);
        // Idempotent on what is approved: the approved band moves no further and draws the same sheet.
        const approved = withApprovedBand(palette, g);
        const again = deriveTokens(approved, g);
        if (again.adjustments.some((a) => a.role === "band")) bad.push(`${at}: the approved band moved again`);
        if (JSON.stringify(again.card) !== JSON.stringify(deriveTokens(palette, g).card)) bad.push(`${at}: the approved band draws a different card`);
      }
    }
    return bad;
  }

  it("clears every enforced pair for 1,000 seeded palettes on both grounds", { timeout: 240_000 }, () => {
    const list = palettes(1000);
    expect(list.length).toBe(1000);
    const bad = faults(list);
    expect(bad, bad.slice(0, 12).join("\n")).toEqual([]);
  });

  it("does so on a 1-degree sweep at both saturation clamps, where random draws can miss a band", { timeout: 240_000 }, () => {
    const list: Array<{ label: string; palette: ClubPalette }> = [];
    for (const saturation of [0.25, 0.95]) {
      for (let hue = 0; hue < 360; hue += 1) {
        const c = { hue, saturation };
        list.push({ label: `hue ${hue} sat ${saturation}`, palette: { main: c, accent: c, ground: "auto", bar: "sunlight" } });
      }
    }
    const bad = faults(list);
    expect(bad, bad.slice(0, 12).join("\n")).toEqual([]);
  });

  it("emits the same blocks for dark and light as auto does", () => {
    for (const { palette } of palettes(40)) {
      const [[, dark], [, light]] = emitted(palette);
      expect(emitted({ ...palette, ground: "dark" })[0][1]).toEqual(dark);
      expect(emitted({ ...palette, ground: "light" })[0][1]).toEqual(light);
    }
  });

  it("is a bar the stored floors do NOT clear (control: hue 240 on the stored bar is under 7 on dark)", () => {
    const blue = { hue: 240, saturation: 0.95 };
    const stored = themeScale(blue, DARK_GROUND, "stored");
    const sun = themeScale(blue, DARK_GROUND, "sunlight");
    expect(contrastRatio(stored[500], DARK_GROUND.surface)).toBeLessThan(7);
    expect(contrastRatio(sun[500], DARK_GROUND.surface)).toBeGreaterThanOrEqual(7);
    // And a mid-tone typed band whose words fail as typed is moved, and says so.
    const mid = paletteOf({ ...DEFAULT_CLUB_THEME, accentKey: "custom", accentHex: "#3a8ad6" }, "sunlight");
    const out = deriveTokens(mid, LIGHT_GROUND);
    expect(out.card["--color-band"]).not.toBe("#3a8ad6");
    expect(out.adjustments.find((a) => a.role === "band")).toMatchObject({ from: "#3a8ad6", to: out.card["--color-band"] });
  });

  /** QA C6 / PE 3.2(d): the table and the stylesheet name the same tokens, in both directions. */
  it("names in ENFORCED_PAIRS only tokens the stylesheet emits, and every text role card.css draws", () => {
    const [[, vars]] = emitted(palettes(1)[0].palette);
    const missing = ENFORCED_PAIRS.flatMap((p) => [p.fg, p.on]).filter((t) => !(t in vars));
    expect(missing).toEqual([]);
    const fgs = new Set(ENFORCED_PAIRS.map((p) => p.fg));
    const textRoles = [...CARD_FILE.matchAll(/(?:^|[\s;{])color:\s*var\((--color-[a-z0-9-]+)\)/g)].map((m) => m[1]);
    expect(textRoles.length, "the read found no text role in card.css").toBeGreaterThan(3);
    expect([...new Set(textRoles)].filter((t) => !fgs.has(t))).toEqual([]);
  });
});
