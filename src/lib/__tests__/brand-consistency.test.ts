import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { stripComments } from "./source";
import { join } from "node:path";

/**
 * One mark, one wordmark, one set of sizes.
 *
 * The landing page had grown its own hand-drawn copy of the logo — same idea,
 * a slightly larger cup, a thinner flagstick, the ball half a unit lower — so
 * the mark above the sign-in button was not the mark inside the app. And the
 * logo was being called at 17, 19, 22 and 23 across five files, four sizes
 * chosen one at a time.
 *
 * Neither is the sort of thing anyone reports. They are the sort of thing that
 * makes a product feel assembled rather than made, so they get a test.
 */

const root = process.cwd();
const read = (p: string) => stripComments(readFileSync(join(root, p), "utf8"));

/**
 * The front door, as the files it is made of. Since the 2026-09-27 redesign the
 * page's stylesheet lives in `lib/landing/styles.ts` (shared with /faq) and its
 * nav and footer lockups in `components/landing/chrome.tsx`, so a rule about the
 * landing reads all three — moving a line between them must not move it out of
 * reach of the test.
 */
const readLanding = () =>
  ["src/app/page.tsx", "src/components/landing/chrome.tsx", "src/lib/landing/styles.ts"].map(read).join("\n");

/** Every .tsx under src, so a new file cannot quietly reintroduce either. */
function allTsx(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) allTsx(rel, out);
    else if (e.name.endsWith(".tsx")) out.push(rel);
  }
  return out;
}

describe("the brand mark is drawn once", () => {
  const files = allTsx("src");

  it("has exactly one copy of the flagstick geometry in the app", () => {
    // The flagstick is the mark's signature. A second file containing it
// means somebody drew the logo again instead of importing it.
const drawing = files.filter((f) => read(f).includes('d="M18.6 6.1 V23.1"'));
    expect(drawing, `logo geometry duplicated in: ${drawing.join(", ")}`).toEqual([
      "src/components/Logo.tsx",
    ]);
  });

  it("keeps the icon generator's copy in step with the component", () => {
    // This test used to walk .tsx only, so scripts/gen-icons.mjs — which
    // carries its own copy of the mark for the PWA tiles and the favicon —
    // escaped it entirely, and did not receive the centring fix.
    //
    // The duplicate is legitimate: those files are built by sharp at a
    // different scale, outside React, and cannot import a component.
    //
    // What has to agree is now the ABSENCE of a correction. The pin monogram
    // is drawn centred in its own box, so neither file nudges it — and a
    // translate reappearing in one of them means the two have diverged.
    const gen = stripComments(readFileSync(join(root, "scripts/gen-icons.mjs"), "utf8"));
    const logo = read("src/components/Logo.tsx");
    expect(logo, "the component nudges the mark").toContain('viewBox="0 0 32 32"');
    expect(gen, "the generator nudges the mark").not.toMatch(/translate\(0,\s*\d/);
    // And the generator's grid is the component's, x16.
    expect(gen).toContain('M297.6 97.6 V369.6');
    expect(logo).toContain('M18.6 6.1 V23.1');
  });

  it("lets a different palette re-skin the one drawing", () => {
    // Why the duplicate existed: the landing page has its own colours. The
    // variables are what make one component serve both, so they have to stay.
    const logo = read("src/components/Logo.tsx");
    expect(logo).toContain("--logo-flag");
    expect(logo).toContain("--logo-stick");
    // The cup is back, and filled rather than outlined, so the variable
// that colours it has to exist again. --logo-rim does not: there is
// no outline to colour.
    expect(logo).toContain("--logo-cup");
    expect(logo, "an outline variable survives a fill-only cup").not.toContain(
      "var(--logo-rim",
    );
    // The variables stay so a renderer with no stylesheet (the share card) can
    // be given colours — but no PAGE re-skins the mark's flag or ball any
    // more. TourneyHQ looks the same everywhere (2026-09-18).
    expect(readLanding(), "the homepage recolours the flag again").not.toContain('"--logo-flag"');
  });
});

describe("the mark is drawn at a chosen size", () => {
  const files = allTsx("src");

  it("never hard-codes a logo size", () => {
    // Sizes come from LOGO_SIZE. A bare number here is a fifth size nobody
    // decided on.
    const offenders = files.filter((f) => /<Logo\s+size=\{\d/.test(read(f)));
    expect(offenders, `hard-coded logo size in: ${offenders.join(", ")}`).toEqual([]);
  });

  it("keeps the wordmark's typography in one place", () => {
    // It used to be pasted inline at each call site, so half of them carried
    // the heading font and half rendered the wordmark in the body face.
    const offenders = files
      .filter((f) => f !== "src/components/BrandMark.tsx")
      .filter((f) => /<BrandMark[^/>]*fontFamily/.test(read(f)));
    expect(offenders, `wordmark styled inline in: ${offenders.join(", ")}`).toEqual([]);
    expect(read("src/components/BrandMark.tsx")).toContain("var(--font-heading)");
  });
});

describe("the wordmark is written once too", () => {
  const files = allTsx("src");

  it("has exactly one copy of the TourneyHQ lockup", () => {
    // The landing page carried its own: "Tourney" in the sans face with an
    // italic "HQ", against the app's Fraunces "Tourney" in gradient foil beside
    // a solid "HQ" badge chip. Not a near-miss — two different marks, one above
    // the sign-in button and one inside the product a click later.
    //
    // The geometry test above caught the same thing for the flagstick. This is
    // the wordmark half of it: the lockup's letters may be assembled in
    // BrandMark and nowhere else.
    const offenders = files.filter((f) => /Tourney<span/.test(read(f)));
    expect(offenders, `wordmark rebuilt by hand in: ${offenders.join(", ")}`).toEqual([]);
  });

  it("uses the one lockup on the homepage too, in the same colours", () => {
    // The homepage used to re-point the wordmark's --color-accent* at its own
    // amber. The wordmark now reads the fixed --thq-* colours, so the homepage
    // renders exactly the lockup the app does — and must not re-skin it.
    //
    // Through `<Lockup>` since 2026-09-27, which draws BrandMark itself and
    // takes no style for it — `markStyle` reaches the mark's stick and cup
    // only. So the homepage cannot re-skin the wordmark even by accident.
    const landing = readLanding();
    expect(landing).toContain("<Lockup");
    expect(landing, "the homepage re-skins the wordmark again").not.toMatch(/<BrandMark[^>]*style=/);
    expect(read("src/components/Lockup.tsx")).toContain("<BrandMark size={size} />");
  });

  it("assembles the mark and the wordmark in one place: <Lockup>", () => {
    /**
     * Five files built the pair by hand, each setting the mark's box to the
     * wordmark's own number, so the mark came out the height of a capital
     * letter beside it — "tiny", Ajay said of the console sidebar
     * (2026-09-27). Three of them also put the mark in a tinted tile, a third
     * treatment of "the logo". A file that draws BOTH is building a lockup,
     * and the lockup is built once.
     */
    const offenders = allTsx("src")
      .filter((f) => f !== "src/components/Lockup.tsx")
      .filter((f) => {
        const src = read(f);
        return /<Logo[\s>]/.test(src) && /<BrandMark[\s>/]/.test(src);
      });
    expect(offenders, `mark and wordmark paired by hand in: ${offenders.join(", ")}`).toEqual([]);
    expect(read("src/components/OrgBrand.tsx"), "OrgBrand builds its own pair again").toContain("<Lockup");
  });

  it("keeps the wordmark readable on the light ground, without touching the flag", async () => {
    /**
     * Ajay, 2026-09-27: deeper orange for the wordmark ONLY on a light ground.
     * The dark-ground stops measured 1.8, 2.3 and 3.1:1 on #f4f2ee. Computed
     * here against the real grounds rather than quoted, and the dark stops are
     * checked unchanged so the fix cannot dim the dark mode it did not touch.
     */
    const { LIGHT_GROUND, DARK_GROUND } = await import("../themes");
    const css = read("src/app/globals.css");
    const hex = (name: string) => new RegExp(`--thq-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1] ?? "";
    const lum = (h: string) => {
      const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    for (const stop of ["word-light-1", "word-light-2", "word-light-3"]) {
      expect(hex(stop), `--thq-${stop} is not declared`).toMatch(/^#/);
      expect(ratio(hex(stop), LIGHT_GROUND.bg), `--thq-${stop} on the light ground`).toBeGreaterThanOrEqual(3.5);
    }
    for (const stop of ["orange-light", "flag", "orange-deep"]) {
      expect(ratio(hex(stop), DARK_GROUND.bg), `--thq-${stop} on the dark ground`).toBeGreaterThanOrEqual(5);
    }
    // Wired through light-dark() in the wordmark, and the flag keeps one colour.
    const mark = css.slice(css.indexOf(".brand-mark {"), css.indexOf("}", css.indexOf(".brand-mark {")));
    expect(mark).toContain("light-dark(var(--thq-word-light-1), var(--thq-orange-light))");
    expect(read("src/components/Logo.tsx"), "the flag follows the ground now").not.toContain("word-light");
    // And the landing declares the scheme of EACH ground it draws, or the wordmark takes the
    // wrong stops for it. Dark-first since the 2026-10-11 redesign (midnight navy on every
    // page that shares this stylesheet): the page declares dark, a band re-declares dark, and
    // the one light surface declares light. It was light-first from 2026-09-29, when this
    // pinned the page as light with dark bands — the guarantee is the same one, a scheme
    // stated for every ground, not that the page is any particular colour.
    expect(readLanding()).toMatch(/\.thq \{[^}]*color-scheme: dark/);
    expect(readLanding()).toMatch(/\.thq \.band \{[^}]*color-scheme: dark/);
    expect(readLanding()).toMatch(/\.thq \.lightband \{[^}]*color-scheme: light/);
  });

  it("sizes the mark so it stands the full height of the wordmark", async () => {
    // The flat mark's artwork spans 22.2 of its 32 units (y 4.9 to 27.1).
    // At a box equal to the wordmark's size it stood ~0.69 of it.
    const { markSizeFor, LOGO_SIZE } = await import("@/components/Logo");
    const ARTWORK = (27.1 - 4.9) / 32;
    for (const step of [LOGO_SIZE.sm, LOGO_SIZE.md, LOGO_SIZE.lg]) {
      expect(markSizeFor(step) * ARTWORK, `${step}px wordmark`).toBeGreaterThanOrEqual(step * 0.98);
    }
    expect(read("src/components/Lockup.tsx")).toContain("markSizeFor(size, emblem)");
  });

  it("spaces the pair by what is SEEN, not by the mark's box", async () => {
    /**
     * The gap used to start at the edge of the mark's box, which is a fifth
     * empty on the right — 18px of daylight between flag and "T" at lg, so
     * the lockup read as two pieces (2026-09-29). The visible space, gap plus
     * the mark's own air, is now the same share of the wordmark at every size.
     */
    const { lockupGap } = await import("@/components/Lockup");
    // The flat mark's artwork ends at x 25.8 of its 32-unit box; the target is 0.42 of the wordmark.
    const MARK_RIGHT_AIR = (32 - 25.8) / 32, LOCKUP_VISIBLE_GAP = 0.42;
    const { LOGO_SIZE, markSizeFor } = await import("@/components/Logo");
    for (const size of [LOGO_SIZE.sm, LOGO_SIZE.md, LOGO_SIZE.lg, LOGO_SIZE.share]) {
      const seen = lockupGap(size) + markSizeFor(size) * MARK_RIGHT_AIR;
      expect(Math.abs(seen - size * LOCKUP_VISIBLE_GAP), `visible gap at ${size}`).toBeLessThanOrEqual(1);
    }
    expect(read("src/components/Lockup.tsx")).toContain("gap: lockupGap(size, emblem)");
  });
});

describe("colour comes from the theme, not from the component", () => {
  const files = allTsx("src");

  /**
   * A club's palette is only as themeable as its least disciplined component.
   *
   * `--color-danger` went undeclared for a long time while nineteen components
   * wrote `var(--color-danger, #e0665a)`. The fallback is what actually
   * rendered, so error red was the one colour a club could never change — and
   * once the token WAS declared the fallbacks became twenty-five copies of a
   * value nobody would think to update.
   *
   * The rule is not "no hex anywhere": a few places legitimately hold one.
   * They are listed, so each is a decision rather than a habit.
   */
  const ALLOWED = [
    // The mark itself is artwork, drawn once, re-skinned by variables.
    "src/components/Logo.tsx",
    // The colour picker: a placeholder and a sample the club types over.
    "src/components/ThemePicker.tsx",
    // The landing page owns a separate identity on purpose — its palette must
    // not leak into the console, nor the console's into it.
    "src/app/page.tsx",
    // The status-bar colour. A <meta name="theme-color"> cannot reference a
    // CSS variable, so these two values are unavoidably literal — and are
    // checked against the grounds they mirror in the test below.
    "src/app/layout.tsx",
    // The styleguide's whole job is to show the palette.
    "src/app/styleguide/page.tsx",
    // Test fixtures, not shipped UI.
    "src/lib/__tests__/render.test.tsx",
    // THE PRINTED SCORECARD IS PAPER, not a screen, and that is the whole
    // reason it holds literals. It is drawn white with black ink and grey
    // shading on the totals because the question it answers is "what will come
    // out of the printer" — a card wearing the club's accent would answer a
    // different one, and would also hand a club's own printer a colour it may
    // render badly or not at all. Tokens here would follow the theme, which is
    // exactly what must not happen.
    "src/components/TeeSheetPrint.tsx",
    // The Print kit's pages (2026-10-23), for the same reason: black ink on white
    // paper, and the club's theme colour kept off paper on purpose (decision E).
    "src/components/print/PrintPages.tsx",
    // The mark in the centre of a printed QR (2026-11-05): ink on a white square, for paper, and passed
    // to `<Logo>` as explicit colours because the print-kit test rasterises the SVG with no stylesheet.
    "src/components/QrLogoMark.tsx",
    // The glyph beside TourneyHQ's name opens a real code (2026-12-06): a scannable code is ink on white whatever the theme.
    "src/components/TourneyHQCodeButton.tsx",
    // The share cards' code (2026-12-06): dark modules on a white tile, drawn by Satori, which has no stylesheet.
    "src/components/share-card-code.tsx",
  ];

  it("has no hard-coded hex colours outside the places that own one", () => {
    const offenders = files
      .filter((f) => !ALLOWED.includes(f))
      .filter((f) => /#[0-9a-fA-F]{6}\b/.test(read(f)));
    expect(
      offenders,
      `hard-coded colour in: ${offenders.join(", ")} — use a --color-* token`,
    ).toEqual([]);
  });

  it("never re-adds a fallback to the danger token", () => {
    // The specific shape that hid the missing token for so long. A fallback
    // reads as caution and behaves as a second source of truth.
    const offenders = files.filter((f) => /var\(--color-danger,/.test(read(f)));
    expect(offenders, `--color-danger given a fallback in: ${offenders.join(", ")}`).toEqual([]);
  });
});

describe("the status bar matches the app behind it", () => {
  it("keeps themeColor in step with the two grounds", async () => {
    /**
     * `<meta name="theme-color">` cannot reference a CSS variable, so the two
     * values in layout.tsx are a hand-copy of DARK_GROUND.bg and
     * LIGHT_GROUND.bg. Unavoidable duplication — but duplication that drifts
     * silently gives you a dark bar above a light app, which is the tell that
     * a web view has been wrapped rather than an app built.
     *
     * Checked rather than trusted, so changing a ground fails here instead of
     * on somebody's phone.
     */
    const { DARK_GROUND, LIGHT_GROUND } = await import("../themes");
    const layout = read("src/app/layout.tsx");
    expect(layout, `light themeColor should be ${LIGHT_GROUND.bg}`).toContain(LIGHT_GROUND.bg);
    expect(layout, `dark themeColor should be ${DARK_GROUND.bg}`).toContain(DARK_GROUND.bg);
  });
});

describe("nothing is set smaller than it can be read", () => {
  const files = allTsx("src");

  it("has no text below 10px anywhere in the app", () => {
    /**
     * This app is read on a phone, held at arm's length, outdoors, by a
     * membership that skews older than most software's. `.tag` is designed at
     * 11px and two call sites had shrunk it to 9 and 9.5 — a size that is
     * marginal on a desk and gone entirely in sunlight.
     *
     * A floor rather than a scale: the codebase has 877 inline font sizes
     * across twenty distinct values and genuinely needs a type scale, but
     * that is a migration to make in daylight with someone looking at the
     * screens. This only stops the bottom falling out in the meantime.
     */
    const SKIP = [
      // Its own type system, expressed in a CSS string rather than as React
      // style numbers.
      "src/app/page.tsx",
      // Paper, not a screen: 9pt on a printed tee sheet is read at desk
      // distance and is entirely normal.
      "src/components/TeeSheetPrint.tsx",
      // Demonstrating sizes is the page's whole purpose.
      "src/app/styleguide/page.tsx",
    ];

    const offenders: string[] = [];
    for (const f of files) {
      if (SKIP.includes(f)) continue;
      const src = read(f);
      for (const m of src.matchAll(/fontSize: (\d+(?:\.\d+)?)/g)) {
        if (Number(m[1]) >= 10) continue;
        // An icon font's `fontSize` is the glyph's diameter, not a reading
        // size — the live-status dot is drawn as a 6px filled circle and is
        // not text at all. Judged by what the size is applied TO.
        //
        // `<Icon>` as well as `<i>`: icons stopped being a webfont glyph and
        // became a sprite reference, but `fontSize` still sizes them — the
        // component is 1em square by design, precisely so that the hundred
        // call sites that size their icon in `fontSize` did not have to
        // change. This exclusion had to follow them, and until it did the
        // live-status dot read as 6px TEXT in two files.
        const context = src.slice(Math.max(0, m.index - 140), m.index);
        if (/<(i|Icon)\b[^>]*$/.test(context)) continue;
        offenders.push(`${f} (${m[1]}px)`);
      }
    }
    expect(offenders, `text below 10px in: ${offenders.join(", ")}`).toEqual([]);
  });

  it("keeps the wordmark's HQ chip at 10px or more, at every size the wordmark is set", async () => {
    /**
     * The sweep above reads LITERAL sizes, and the chip has none: it is
     * `0.42em` of whatever the wordmark is set at. So it rendered at 9.2px in
     * every page header, 8px in the phone top bar and 6.7px in the landing
     * footer, and this file stayed green (found 2026-09-27, measuring the
     * landing's lockup). So compute it: every LOGO_SIZE step, and every
     * literal `<BrandMark size={N}>` in the app.
     */
    const { LOGO_SIZE } = await import("@/components/Logo");
    const css = read("src/app/globals.css");
    const block = /\.brand-hq\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const decl = /font-size:\s*([^;]+);/.exec(block)?.[1]?.trim() ?? "";
    expect(decl, "found the chip's font-size (control)").not.toBe("");
    const em = Number(/([\d.]+)em/.exec(decl)?.[1] ?? NaN);
    const floor = Number(/max\(\s*([\d.]+)px/.exec(decl)?.[1] ?? 0);
    expect(em, "the chip is sized in em").toBeGreaterThan(0);
    const chipAt = (wordmark: number) => Math.max(floor, em * wordmark);

    const sizes = new Set<number>([LOGO_SIZE.sm, LOGO_SIZE.md, LOGO_SIZE.lg]);
    for (const f of allTsx("src")) {
      for (const m of read(f).matchAll(/<BrandMark[^>]*size=\{(\d+(?:\.\d+)?)\}/g)) sizes.add(Number(m[1]));
    }
    const under = [...sizes].filter((s) => chipAt(s) < 10).map((s) => `${s}px wordmark -> ${chipAt(s).toFixed(2)}px chip`);
    expect(under, `HQ chip below 10px: ${under.join(", ")}`).toEqual([]);
  });
});

describe("the mark is the same colour in both renderings", () => {
  /**
   * The geometry test above proves the component and the icon generator draw
   * the same SHAPES. Nothing proved they filled them the same way, and they
   * did not: the generator drew an orange ball while the component drew it in
   * `currentColor` — near-white wherever it actually sat. The icon on a home
   * screen did not match the app it opened, and the flag and ball were the
   * reverse of the intended mark in both.
   *
   * Orange flag, green ball. Asserted against the palette rather than against
   * literal hex, so changing the club ramp cannot leave the icons behind.
   */
  const logo = read("src/components/Logo.tsx");
  const gen = stripComments(readFileSync(join(root, "scripts/gen-icons.mjs"), "utf8"));

  /**
   * TOURNEYHQ'S OWN COLOURS, NOT THE CLUB'S — decided 2026-09-18.
   *
   * These two cells used to assert the opposite: that the flag fell back to
   * `--color-accent` and the ball to `--color-accent-2`. Both are written by
   * `themeCss` from each club's palette, so the mark was a different colour at
   * every club. Ajay decided TourneyHQ looks the same everywhere, so the mark
   * now reads `--thq-*`, which nothing a club sets can reach — and it must not
   * drift back to a club token.
   */
  it("draws the flag in TourneyHQ's own orange, never the club's accent", () => {
    expect(logo).toContain("var(--logo-flag, var(--thq-flag))");
    expect(logo, "the flag follows the club's palette again").not.toMatch(/--logo-flag, var\(--color-accent/);
  });

  it("draws the ball in TourneyHQ's own green, never the club's second colour", () => {
    expect(logo).toContain("var(--logo-ball, var(--thq-ball))");
    expect(logo, "the ball follows the club's palette again").not.toMatch(/--logo-ball, var\(--color-accent-2/);
    // `currentColor` is not a colour decision, it is the absence of one.
    expect(logo, "the ball must not be currentColor again").not.toMatch(
      /<circle[^>]*fill="currentColor"/,
    );
  });

  it("gives the app mark exactly the home-screen icon's colours", () => {
    // One drawing, one pair of colours: the icon generator writes FLAG and
    // BALL as hex because a rasterizer cannot read custom properties, and the
    // app's --thq-* must be those two values, not a near miss.
    const css = read("src/app/globals.css");
    const thq = (name: string) => new RegExp(`--thq-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1]?.toLowerCase();
    const flag = /const FLAG = "(#[0-9a-fA-F]{6})"/.exec(gen)?.[1]?.toLowerCase();
    const ball = /const BALL = "(#[0-9a-fA-F]{6})"/.exec(gen)?.[1]?.toLowerCase();
    expect(thq("flag"), "--thq-flag is not declared").toBeTruthy();
    expect(thq("flag")).toBe(flag);
    expect(thq("ball")).toBe(ball);
  });

  it("builds the wordmark from TourneyHQ's colours, not the club's accent", () => {
    const css = read("src/app/globals.css");
    const block = (sel: string) => css.slice(css.indexOf(sel), css.indexOf("}", css.indexOf(sel)));
    expect(block(".brand-mark {"), "the wordmark gradient follows the club again").not.toContain("--color-accent");
    expect(block(".brand-hq {"), "the HQ chip follows the club again").not.toContain("--color-accent");
    expect(block(".brand-mark {")).toContain("--thq-flag");
  });

  it("uses the same two colours in the generated icons", async () => {
    // The rasterizer cannot read custom properties, so these are written out —
    // which is exactly why they drifted. FLAG must be the accent orange and
    // BALL the secondary green, matching the component's fallbacks above.
    const { THEME_PRESETS, themeScale, SECONDARY_PRESETS, themeFor } = await import("../themes");
    void THEME_PRESETS;
    void SECONDARY_PRESETS;
    const orange = themeScale(themeFor("sunset"))[500].toLowerCase();

    const flag = /const FLAG = "(#[0-9a-fA-F]{6})"/.exec(gen)?.[1]?.toLowerCase();
    const ball = /const BALL = "(#[0-9a-fA-F]{6})"/.exec(gen)?.[1]?.toLowerCase();

    expect(flag, "FLAG should be the accent orange").toBe(orange);
    // The ball is lifted one step off the in-app green, which goes muddy at
    // 48px — so it is checked as "a green", not as an exact token.
    expect(ball, "BALL should be a green, not the orange").not.toBe(orange);
    expect(ball).toMatch(/^#[0-9a-f]{6}$/);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(ball!.slice(i, i + 2), 16));
    expect(g, `BALL ${ball} should be green-dominant`).toBeGreaterThan(r);
    expect(g, `BALL ${ball} should be green-dominant`).toBeGreaterThan(b);
  });

  it("leaves the mark's colours to TourneyHQ on the homepage too", () => {
    // It used to map the flag and ball to this page's own amber and green —
    // honest about its own palette, and a different logo from the app's. One
    // brand now: the homepage sets neither.
    const landing = readLanding();
    expect(landing).not.toContain('"--logo-flag"');
    expect(landing).not.toContain('"--logo-ball"');
  });

  /**
   * THE MARK DOES NOT FOLLOW THE PAGE.
   *
   * This is the rule those three assertions were reaching for and did not
   * state. They pinned the literal token NAMES the mapping happened to use at
   * the time — `var(--brass)` and `var(--flag)` — which are the landing page's
   * ACCENT and its GREEN. Both are design variables: retuning the palette
   * moved them, and the logo silently recoloured with it. A brand changed
   * because a background did, and the suite held green throughout, because
   * the name it asserted had not changed.
   *
   * So assert the property instead of the spelling: whatever the mark is
   * wired to must not be a token the page's design is free to retune.
   */
  it("never wires the mark to a colour the page is free to retune", () => {
    const landing = readLanding();

    // The mappings that still colour the mark on this page, as
    // `"--token": "value"` pairs. The flag, ball and wordmark mappings are
    // gone (TourneyHQ's own --thq-* colours now); the stick and cup answer to
    // the page's ground and are what remains.
    const marks = ["--logo-stick", "--logo-cup"];
    // The page's own design variables. Every one of these is retuned whenever
    // the landing palette is redesigned.
    // Every one of these is now GENERATED by landing-palette.ts, which makes
    // the point sharper rather than softer: a solver that may move a colour to
    // clear a contrast floor is the last thing a logo should be wired to.
    // `--flag-soft` and `--incised` used to be on this list and are gone —
    // both were declared on both grounds and referenced by no rule at all, and
    // the ban-list was the only thing keeping them alive.
    const palette = ["--brass", "--brass-ui", "--brass-hi", "--flag", "--under", "--paper-accent"];

    for (const mark of marks) {
      // A JS style mapping (`"--logo-stick": "…"`) or, since the 2026-09-29 redesign, a CSS
      // declaration in the landing stylesheet (`--logo-stick: …;`).
      const line =
        landing.match(new RegExp(`"${mark}":\\s*"([^"]+)"`)) ?? landing.match(new RegExp(`${mark}:\\s*([^;]+);`));
      expect(line, `${mark} is no longer mapped on the landing page`).not.toBeNull();
      const value = line![1];
      for (const p of palette) {
        expect(
          value,
          `${mark} is wired to ${p}, which the page palette retunes — the logo would change colour with the design`,
        ).not.toContain(`var(${p})`);
      }
    }
  });

  it("draws the mark in one pair of colours, on both grounds", () => {
    // The decision this used to guard — the homepage's own amber and green,
    // a different pair per ground — was reversed on 2026-09-18: TourneyHQ is
    // the same colour everywhere. So the colours are declared ONCE, in
    // globals.css, and no ground or theme block redeclares them. A redesign
    // that wants a different logo still has to say so here.
    const css = read("src/app/globals.css");
    for (const token of ["--thq-flag", "--thq-ball"]) {
      const declarations = [...css.matchAll(new RegExp(`${token}:\\s*(#[0-9A-Fa-f]{6})`, "g"))];
      expect(declarations.length, `${token} is declared ${declarations.length} times`).toBe(1);
    }
    // And nothing theme-driven may write them: themeCss emits --color-* only.
    const themes = read("src/lib/themes.ts");
    expect(themes, "the club theme writes a TourneyHQ colour").not.toContain("--thq-");
  });
});
