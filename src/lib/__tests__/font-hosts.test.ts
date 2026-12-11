import { describe, it, expect } from "vitest";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { readSource, readVerbatim, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * No stylesheet in this app fetches a font from somebody else's server.
 *
 * `layout.tsx` has said so in a comment since Geist was adopted — "next/font
 * emits the files from node_modules at build time and serves them same-origin,
 * so there is no CDN to block and no flash of fallback text". It was not true.
 * `globals.css` imported Fraunces from Google's CDN a second time, under the
 * same family name next/font was already serving it under, so production
 * fetched the face twice: once from `_next/static/media`, and once as 67KB
 * from fonts.gstatic.com behind a render-blocking stylesheet on two origins
 * the page otherwise never touched. `design-system.css` imported Inter on top
 * of that, for a face nothing renders.
 *
 * Swept off the filesystem rather than listed, so a stylesheet added later is
 * covered the day it is added — the same reason `e2e/layout.spec.ts` derives
 * its routes. A hand list covers the files somebody thought about.
 *
 * READ THROUGH `readSource`, which strips comments, for both reasons at once:
 * the explanations above these deletions name `fonts.gstatic.com` out loud and
 * would otherwise trip the assertion, and — the direction that actually
 * matters — a stripper that mangled a CSS `url()` would let a real import
 * through unseen. Mutation-checked below rather than assumed.
 *
 * The gap this file used to declare is now closed. It said, in this comment:
 * "layout.tsx still links two Phosphor icon stylesheets from unpkg.com, and
 * they pull a 148KB icon font from that origin." Those `<link>` tags are gone
 * — the package is a dependency and the CSS is imported, so Next emits both
 * fonts under `_next/static/media` and no third-party origin is left in the
 * critical path. The `<link>` ban below is what keeps them gone.
 */

/** Every stylesheet under src, found rather than named. */
function stylesheets(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) stylesheets(full, found);
    else if (entry.name.endsWith(".css")) found.push(full);
  }
  return found;
}

/** The display faces, since 2026-10-08 — see "no build fetches a font". */
const FONTS = readSource("src/app/fonts.ts");
/** The scoreboard's latin face, since 2026-10-13 — see "a screen is hinted only the faces it draws". */
const SCOREBOARD_FACE = readSource("src/components/scoreboard-face.ts");
/** The same face for the Print kit, unhinted, since 2026-10-31 — see "the print kit draws its cards in Oswald". */
const PRINT_FACE = readSource("src/components/print-face.ts");
/** Every call to next/font in the app, whichever of the three files it is in. */
const CALLS = [FONTS, SCOREBOARD_FACE, PRINT_FACE].flatMap((f) => f.split("localFont({").slice(1));

const SHEETS = stylesheets(join(process.cwd(), "src")).map((f) =>
  f.slice(process.cwd().length + 1).split("\\").join("/"),
);

describe("no stylesheet pulls a font from another origin", () => {
  it("finds the stylesheets at all", () => {
    // A sweep that silently matched nothing would pass every assertion below.
    expect(SHEETS.length).toBeGreaterThan(0);
    expect(SHEETS).toContain("src/app/globals.css");
    expect(SHEETS).toContain("src/app/design-system.css");
  });

  it.each(["fonts.googleapis.com", "fonts.gstatic.com"])("never references %s", (host) => {
    const offenders = SHEETS.filter((f) => readSource(f).includes(host));
    expect(offenders, `${host} referenced in: ${offenders.join(", ")}`).toEqual([]);
  });

  it("imports nothing over http at all", () => {
    /**
     * Banned by SHAPE rather than by host. A rule naming the two Google
     * domains is satisfied by moving to a third CDN, which is the same defect
     * with a different DNS name — an extra origin in the critical path and a
     * font this app does not control the delivery of.
     */
    const offenders = SHEETS.filter((f) => /@import\s+url\(\s*['"]?https?:/i.test(readSource(f)));
    expect(offenders, `remote @import in: ${offenders.join(", ")}`).toEqual([]);
  });
});

describe("nothing in the document head loads from another origin", () => {
  /**
   * The stylesheets, not just the fonts. Two `<link rel="stylesheet">` tags
   * pointed at unpkg.com for the Phosphor icon set: render-blocking, on an
   * origin the page otherwise never touched, each one a DNS lookup and a TLS
   * handshake before a single icon could be measured — and then a 147KB font
   * from that same third party, the largest asset on the page. A CDN outage or
   * a proxy blocking unpkg took every icon in the product with it.
   *
   * Banned by SHAPE — any absolute `href` on a `<link>` — rather than by host,
   * for the same reason the CSS rule above is: naming unpkg is satisfied by
   * moving to jsdelivr, which is the identical defect somewhere else.
   */
  it("has no external <link> in the root layout", () => {
    const layout = readSource("src/app/layout.tsx");
    const offenders = [...layout.matchAll(/<link[^>]*href=["'](https?:)?\/\/[^"']+["']/g)].map(
      (m) => m[0],
    );
    expect(offenders, `external <link> in layout.tsx: ${offenders.join(", ")}`).toEqual([]);
  });

  /**
   * THE OTHER HALF, which used to be "and it still imports the icon font".
   *
   * Removing a `<link>` without importing the package would pass the assertion
   * above and ship an app with no icons at all, so something had to check that
   * icons still came from somewhere. That somewhere is no longer a font: the
   * webfont was 272.6 KB of woff2 for about 120 glyphs out of roughly 1,500,
   * and `font-display: block`, so every icon was invisible until it arrived.
   *
   * The sprite carries only what the app uses and is already in the document.
   * So the rule is the same rule — icons must come from somewhere, and that
   * somewhere must not be a third party — and only its subject has changed.
   */
  it("mounts the icon sprite in the root layout", () => {
    const layout = readSource("src/app/layout.tsx");
    expect(layout, "nothing renders IconSprite; every <use href> would dangle").toMatch(
      /<IconSprite\s*\/>/,
    );
    expect(layout).toMatch(/from "@\/components\/IconSprite"/);
  });

  it("no longer ships the icon webfont it replaced", () => {
    const layout = readSource("src/app/layout.tsx");
    expect(layout, "the icon webfont is back alongside the sprite — that is both").not.toMatch(
      /@phosphor-icons\/web/,
    );
    const pkg = JSON.parse(readVerbatim("package.json")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(
      pkg.dependencies?.["@phosphor-icons/web"],
      "@phosphor-icons/web is a runtime dependency again",
    ).toBeUndefined();
    // The SVG source the sprite is generated FROM is a build-time dependency,
    // and belongs in devDependencies — nothing in it is shipped.
    expect(
      pkg.devDependencies?.["@phosphor-icons/core"],
      "the sprite generator's source is not a declared devDependency",
    ).toBeTruthy();
  });
});

describe("every font token names a face the app actually serves", () => {
  /**
   * `--font-body` said `"Inter", system-ui, sans-serif` and rendered no Inter.
   * Nothing was broken enough to notice: the stack simply fell through to
   * system-ui, so the app looked slightly different on every machine and
   * looked fine on all of them. Meanwhile GeistSans and GeistMono were fetched
   * on every page — ~141KB together — and rendered essentially nothing.
   *
   * A font stack whose FIRST family is never served is the failure mode here,
   * because the fallback hides it completely. So the rule is: the families
   * these tokens name must be ones this app loads — a next/font variable, or a
   * generic/system keyword as a fallback. A bare quoted family name is the
   * shape that went wrong.
   */
  const TOKENS = ["--font-body", "--font-mono", "--font-heading", "--font-scoreboard"];
  const DS = readSource("src/app/design-system.css");

  it.each(TOKENS)("%s leads with a served face, not a bare family name", (token) => {
    const m = DS.match(new RegExp(`${token}\\s*:\\s*([^;]+);`));
    expect(m, `${token} is not declared in design-system.css`).toBeTruthy();
    const first = m![1].split(",")[0].trim();
    expect(
      first,
      `${token} leads with ${first}, a family nothing in this app loads`,
    ).toMatch(/^var\(--font-/);
  });

  it("declares --font-mono at all", () => {
    /**
     * It was ABSENT, not wrong. Eight components ask for
     * `var(--font-mono, monospace)`, and an undeclared custom property makes
     * the fallback the thing that renders — silently, forever, while GeistMono
     * was downloaded on every page. An assertion that only checked the VALUE
     * would have passed on the empty string.
     */
    expect(DS, "--font-mono is undeclared; the fallback is what renders").toMatch(/--font-mono\s*:/);
  });
});

describe("the heading face has one source", () => {
  it("points --font-heading at the self-hosted family, not a bare name", () => {
    /**
     * The duplicate survived as long as it did because `--font-heading:
     * "Fraunces", …` looks self-sufficient — the family name resolved, so
     * nothing was visibly wrong, and the second download was invisible without
     * opening the network panel. Naming the variable instead means the token
     * cannot resolve to a copy nobody declared.
     */
    const css = readSource("src/app/globals.css");
    expect(css).toMatch(/--font-heading:\s*var\(--font-display/);
  });

  it("serves every weight the headings ask for", () => {
    /**
     * The trap in removing the CDN copy. It supplied 500, 600 and 700; the
     * self-hosted one supplied 600 and 700, and `--font-heading-weight` plus a
     * long tail of call sites set 500. Dropping the import without adding 500
     * substitutes 600 and quietly thickens every heading in the app — a
     * regression that looks like nothing in a diff and like a redesign on a
     * screen.
     */
    // Since 2026-10-08 every face is a variable one from `src/app/fonts.ts`,
    // declared over a weight RANGE. Each range must cover 500 to 700 — a face
    // declared at one weight is synthesised bold by the browser at the others.
    const ranges = [...(FONTS + SCOREBOARD_FACE).matchAll(/weight:\s*"(\d+) (\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(ranges.length, "no weight ranges found in fonts.ts").toBeGreaterThan(0);
    for (const [lo, hi] of ranges) {
      expect(lo <= 500 && hi >= 700, `a face covers only ${lo}–${hi}`).toBe(true);
    }
  });
});

/** Every source file under src, found rather than named. */
function sources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) sources(full, found);
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) found.push(full);
  }
  return found;
}

describe("no build fetches a font", () => {
  /**
   * `next/font/google` served the faces same-origin, but DOWNLOADED them from
   * Google on every build, and a failed download failed the build — four CI
   * jobs on 2026-10-07, on commits that could not have caused it. The faces
   * come from `@fontsource-variable/*` on disk now (see `src/app/fonts.ts`),
   * and this keeps it that way: re-adding a Google font is one import line and
   * reads as harmless in a diff.
   */
  const FILES = sources(join(process.cwd(), "src")).map((f) =>
    f.slice(process.cwd().length + 1).split("\\").join("/"),
  );

  it("finds the font module at all", () => {
    // The control: a sweep that matched no files would pass the next test.
    expect(FILES).toContain("src/app/fonts.ts");
    expect(FILES).toContain("src/app/layout.tsx");
    expect(FONTS).toMatch(/from "next\/font\/local"/);
  });

  it("imports next/font/google nowhere", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // The import itself, static or dynamic — not the words, which the build
    // log fixtures in `build-retries-only-the-font-fetch.test.ts` quote.
    const offenders = FILES.filter((f) => /(from|import\()\s*["']next\/font\/google["']/.test(readSource(f)));
    expect(offenders, `next/font/google in: ${offenders.join(", ")}`).toEqual([]);
  });

  it("names font files that exist", () => {
    // All three files sit two directories below the repository, so one base resolves any's paths.
    const paths = [...(FONTS + SCOREBOARD_FACE + PRINT_FACE).matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(paths.length).toBe(18);
    const missing = paths.filter((p) => !existsSync(join(process.cwd(), "src/app", p)));
    expect(missing, "a package update moved these").toEqual([]);
  });

  it("pins the font packages exactly, because fonts.ts names their files", () => {
    const pkg = JSON.parse(readVerbatim("package.json")) as { dependencies?: Record<string, string> };
    for (const name of ["@fontsource-variable/fraunces", "@fontsource-variable/geist", "@fontsource-variable/oswald"]) {
      expect(pkg.dependencies?.[name], name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it("gives every display face its character range", () => {
    /**
     * A face with no `unicode-range` claims every character, so the first one
     * in the stack would take "ř" and render it as a missing glyph's fallback
     * instead of letting the latin-ext face have it.
     */
    const display = CALLS.filter((f) => /@fontsource-variable\//.test(f));
    // Fraunces in three ranges — its latin range as two calls since 2026-10-13,
    // upright and italic — and its display cut (2026-10-11: the optical-size
    // axis, latin only, for the front door's headlines); Oswald in five, its
    // latin called twice since 2026-10-31 (the scoreboard's hinted, the print kit's not).
    expect(display.length, "Fraunces: latin upright, latin italic, display cut, latin-ext, vietnamese; Oswald in 5, latin twice; Geist Sans in 3").toBe(14);
    for (const face of display) expect(face).toMatch(/prop: "unicode-range"/);
    // Geist Mono is one file for every character it has, as its package ships it. Geist Sans's symbols face
    // is the full file limited to the codepoints the five fontsource ranges leave out, so it has a range too.
    expect(CALLS.length, "the fourteen display calls, Geist Mono and Geist Sans's symbols").toBe(16);
    const symbols = CALLS.filter((f) => /geist-symbols\.woff2/.test(f));
    expect(symbols.length).toBe(1);
    expect(symbols[0]).toMatch(/prop: "unicode-range"/);
  });

  it("keeps the fallbacks Google's build shipped, and puts each last", () => {
    /**
     * next/font/local computes a fallback from the file's default instance,
     * and for Fraunces it came out at size-adjust 126.68% against the 115.45%
     * Google published — a Cyrillic name in a heading drew visibly larger. So
     * the two are declared in globals.css, and no face computes its own.
     */
    for (const face of CALLS) expect(face).toMatch(/adjustFontFallback: false/);
    const css = readSource("src/app/globals.css");
    const block = (family: string) => css.match(new RegExp(`font-family:\\s*"${family}";[^}]*`))?.[0] ?? "";
    expect(block("Fraunces Fallback")).toMatch(/local\("Times New Roman"\)[\s\S]*size-adjust:\s*115\.45%/);
    expect(block("Oswald Fallback")).toMatch(/local\("Arial"\)[\s\S]*size-adjust:\s*81\.43%/);
    expect(FONTS).toMatch(/"Fraunces Fallback"\)/);
    expect(FONTS).toMatch(/"Oswald Fallback",?\s*\)/);
  });
});

describe("a screen is hinted only the faces it draws", () => {
  /**
   * A face called with its preload on is downloaded by every screen whose
   * layout or page imports the call, before any of them knows whether it will
   * draw a letter in it. Until 2026-10-13 five faces were called that way from
   * the root layout — 248 KB on every screen in the app — and a player's card
   * draws two. Measured over 42 screens: the body face and the upright heading
   * face are on all of them, the scoreboard's on one, Geist Mono on four, and
   * the heading's italic on none.
   *
   * Nothing here could see it from this machine: a build made on Windows
   * writes an empty font manifest and hints nothing (`src/app/fonts.ts`). So
   * these read the calls themselves; `e2e/fonts.spec.ts` asks the browser, and
   * `e2e/weight.spec.ts` holds the bytes.
   */
  const preloads = (calls: string[]) => calls.filter((f) => !/preload: false/.test(f));
  const FILES = sources(join(process.cwd(), "src"))
    .map((f) => f.slice(process.cwd().length + 1).split("\\").join("/"))
    .filter((f) => !f.includes("__tests__"));
  const importing = (what: RegExp) => FILES.filter((f) => what.test(readSource(f)));

  it("preloads two faces from the root layout's own file: the upright heading and the body's latin", () => {
    const calls = FONTS.split("localFont({").slice(1);
    // The control: the calls were found, and most of them say they do not preload.
    expect(calls.length).toBe(14);
    const on = preloads(calls);
    expect(on.length, "a third face is preloaded on every screen in the app").toBe(2);
    const fraunces = on.filter((c) => /fraunces-latin-wght-normal\.woff2/.test(c));
    expect(fraunces.length).toBe(1);
    expect(fraunces[0], "the heading's italic is back in the preloaded call").not.toMatch(/italic/);
    expect(on.filter((c) => /geist-latin-wght-normal\.woff2/.test(c)).length, "the body's latin face is not the other preload").toBe(1);
  });

  it("serves the body face in its ranges, and hints only the latin one (weight slice S1)", () => {
    /**
     * `geist/font/sans` is one call over the whole typeface, 69.7 KB, hinted on
     * every screen; the latin file is 29.4 KB. Importing it again puts those 40 KB
     * back on every screen in the app, and nothing would look wrong.
     */
    const everyFile = sources(join(process.cwd(), "src"))
      .map((f) => f.slice(process.cwd().length + 1).split("\\").join("/"))
      .filter((f) => !f.includes("__tests__"));
    const importsIt = everyFile.filter((f) => /(from|import\()\s*["']geist\/font\/sans["']/.test(readSource(f)));
    expect(importsIt, "geist/font/sans is imported again: its whole typeface is preloaded on every screen").toEqual([]);

    const geist = FONTS.split("localFont({").slice(1).filter((f) => /@fontsource-variable\/geist\//.test(f));
    // The control: the three ranges were found.
    expect(geist.length).toBe(3);
    const hinted = preloads(geist);
    expect(hinted.length, "more than the latin Geist file is hinted").toBe(1);
    expect(hinted[0]).toMatch(/geist-latin-wght-normal\.woff2/);
    // The symbols face is hinted nowhere, and is never the package's whole 69.7 KB file.
    expect(FONTS, "the symbols face points at the whole typeface again").not.toMatch(/geist-sans\/Geist-Variable\.woff2/);
    const whole = FONTS.split("localFont({").slice(1).filter((f) => /geist-symbols\.woff2/.test(f));
    expect(whole.length).toBe(1);
    expect(preloads(whole), "the symbols face is hinted: the whole typeface downloads on every screen").toEqual([]);

    // The name every stylesheet reads is still set, on <html>, ahead of the metric-matched fallback.
    expect(FONTS).toMatch(/"--font-geist-sans": fontStack\(/);
    expect(FONTS).toMatch(/"Geist Fallback"\)/);
    expect(readSource("src/app/layout.tsx")).toMatch(/\.\.\.bodyFontVars/);
    expect(readSource("src/app/globals.css")).toMatch(/font-family:\s*"Geist Fallback";[^}]*size-adjust:\s*106\.28%/);
  });

  it("keeps the symbols subset small, whole, and covering every symbol the app writes", () => {
    /**
     * Google's ranges leave out the arrows and triangles the app draws. They come from a
     * 3 KB subset of Geist (scripts/subset-geist-symbols.mjs). Pointing it back at the
     * whole file puts 69.7 KB on the front door, whose arrow is in the body face.
     */
    type Kit = { version: string; characterSet: number[]; variationAxes: Record<string, { min: number; max: number }> };
    const fontkit = createRequire(import.meta.url)("next/dist/compiled/@next/font/dist/fontkit").default as (b: Buffer) => Kit;
    const bytes = readFileSync(join(process.cwd(), "src/app/font-files/geist-symbols.woff2"));
    expect(bytes.length, "the symbols file is no longer the small subset").toBeLessThan(4_500);
    const font = fontkit(bytes);
    expect(font.version).toBe("Version 1.800");
    expect(font.variationAxes.wght.min).toBe(100);
    expect(font.variationAxes.wght.max).toBe(900);

    const declared = (call: string): number[] =>
      (call.match(/"unicode-range", value: "([^"]+)"/)?.[1] ?? "").split(",").flatMap((t) => {
        const [a, b] = t.slice(2).split("-");
        const lo = parseInt(a, 16);
        const hi = parseInt(b ?? a, 16);
        return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
      });
    const calls = FONTS.split("localFont({").slice(1);
    const symbolsRange = declared(calls.filter((c) => /geist-symbols\.woff2/.test(c))[0]);
    expect(symbolsRange.length, "the control: the symbols range was read").toBeGreaterThan(5);
    // U+FFFF is the subsetter's own placeholder.
    const inFile = font.characterSet.filter((c) => c < 0xfffe).sort((a, b) => a - b);
    expect(inFile, "the file's characters are not the declared unicode-range").toEqual([...symbolsRange].sort((a, b) => a - b));

    // Every character the app writes (outside comments and tests) that the full Geist has and no
    // other Geist face covers must be in the symbols range, or it falls to the system face.
    const full = fontkit(readFileSync(join(process.cwd(), "node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2")));
    const fullSet = new Set(full.characterSet);
    const covered = new Set([...calls.filter((c) => /@fontsource-variable\/geist\//.test(c)).flatMap(declared), ...symbolsRange]);
    const missing = new Set<string>();
    for (const f of sources(join(process.cwd(), "src"))) {
      const rel = f.slice(process.cwd().length + 1).split("\\").join("/");
      if (rel.includes("__tests__") || /\.test\./.test(rel)) continue;
      for (const ch of readSource(rel)) {
        const cp = ch.codePointAt(0)!;
        // U+0300-036F is the accent-stripping regex's own range in four lookup helpers, never drawn.
        if (cp > 0x7f && !(cp >= 0x300 && cp <= 0x36f) && fullSet.has(cp) && !covered.has(cp)) missing.add("U+" + cp.toString(16).toUpperCase() + " " + ch);
      }
    }
    expect([...missing], "the app writes these in Geist and no Geist face has them: add them to scripts/subset-geist-symbols.mjs and the range").toEqual([]);
  }, WHOLE_TREE_SWEEP_TIMEOUT);

  it("takes Geist Mono from its own call, because the package's cannot be told not to preload", () => {
    expect(importing(/["']geist\/font\/mono["']/), "geist/font/mono preloads on every route that imports it").toEqual([]);
    const mono = FONTS.split("localFont({").slice(1).filter((f) => /GeistMono-Variable\.woff2/.test(f));
    expect(mono.length).toBe(1);
    expect(mono[0]).toMatch(/preload: false/);
    expect(mono[0]).toMatch(/variable: "--font-geist-mono"/);
    expect(readSource("src/app/layout.tsx")).toMatch(/GeistMono\.variable/);
  });

  it("keeps the heading's italic in the upright face's family", () => {
    /**
     * Two calls, one family. Named differently they are two families, and a
     * browser does not go to a second family for a style: it slants the
     * upright face. Nothing would look broken enough to report.
     */
    const latin = FONTS.split("localFont({").slice(1).filter((f) => /fraunces-latin-wght-(normal|italic)\.woff2/.test(f));
    expect(latin.length).toBe(2);
    for (const call of latin) expect(call).toMatch(/\{ prop: "font-family", value: "frauncesLatin" \}/);
    expect(latin.filter((f) => /style: "italic"/.test(f)).length).toBe(1);
  });

  it("declares the scoreboard's latin face once, outside every layout, under the name the stack leads with", () => {
    const calls = SCOREBOARD_FACE.split("localFont({").slice(1);
    expect(calls.length).toBe(1);
    expect(calls[0]).toMatch(/oswald-latin-wght-normal\.woff2/);
    expect(preloads(calls).length, "the one screen that hangs a scoreboard is hinted its face").toBe(1);
    expect(calls[0]).toMatch(/\{ prop: "font-family", value: "oswaldLatin" \}/);
    expect(FONTS, "the stack on <html> no longer leads with the scoreboard face's family").toMatch(/fontFamily: "'oswaldLatin'"/);
    expect(FONTS, "the latin face is called from the root layout's file again").not.toMatch(/oswald-latin-wght-normal/);

    const face = /["']@\/components\/scoreboard-face["']/;
    const layouts = importing(face).filter((f) => /(^|\/)(layout|template)\.tsx$/.test(f) || f === "src/app/fonts.ts");
    expect(layouts, "a layout that imports the face preloads it on every screen under it").toEqual([]);
  });

  it("has every screen that hangs a scoreboard bring the scoreboard's face", () => {
    /**
     * `Scoreboard.tsx` cannot import the face itself — it is rendered in unit
     * tests, where next/font does not exist — so the screen does. A screen
     * that forgot would hang its board in squeezed Arial.
     */
    const screens = importing(/from "@\/components\/Scoreboard"/);
    // The control: the one screen that does is found.
    expect(screens).toContain("src/app/(player)/me/page.tsx");
    const without = screens.filter((f) => !/["']@\/components\/scoreboard-face["']/.test(readSource(f)));
    expect(without, "these render a scoreboard without its face").toEqual([]);
  });

  it("has the print kit draw its cards in Oswald without being hinted it", () => {
    /**
     * The kit's cards are measured and printed in the scoreboard's face, but a
     * visit that shows no sheet draws no letter of it. A hinted call there
     * downloads 28 KB for nothing (`e2e/fonts.spec.ts`, 31 Oct). So the kit
     * brings the same file under the same family, never preloaded, and waits
     * for it before it calls the printer.
     */
    const calls = PRINT_FACE.split("localFont({").slice(1);
    expect(calls.length).toBe(1);
    const board = SCOREBOARD_FACE.split("localFont({").slice(1)[0];
    const file = (c: string) => c.match(/path:\s*"([^"]+)"/)?.[1];
    expect(file(calls[0]), "the kit measures in a different file from the one the board hangs in").toBe(file(board));
    expect(calls[0]).toMatch(/\{ prop: "font-family", value: "oswaldLatin" \}/);
    expect(preloads(calls), "the print kit's face is hinted, so a visit with no sheet downloads it").toEqual([]);

    const screens = importing(/from "@\/components\/print\/PrintKitClient"/);
    // The control: the kit's own screen is found.
    expect(screens).toContain("src/app/(app)/print/page.tsx");
    for (const s of screens) {
      const src = readSource(s);
      expect(src, `${s} renders the kit without its face — the cards would measure and print in the fallback`).toMatch(/["']@\/components\/print-face["']/);
      expect(src, `${s} brings the scoreboard's HINTED face: every visit downloads it, sheets or not`).not.toMatch(/["']@\/components\/scoreboard-face["']/);
    }
    // And the kit asks for the face before the printer reads the page.
    expect(readSource("src/components/print/PrintKitClient.tsx")).toMatch(/document\.fonts\.load\([^)]*oswaldLatin[\s\S]*window\.print\(\)/);
  });
});
