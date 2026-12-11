import type { CSSProperties } from "react";
import localFont from "next/font/local";

/**
 * THE TWO DISPLAY FACES, FROM DISK (2026-10-08).
 *
 * Fraunces (headings) and Oswald (the hand-hung scoreboard) came from
 * `next/font/google`, which downloads them AT BUILD TIME. The site never
 * fetched a font from Google at runtime — but every build did, and when that
 * request failed the build died with "An error occurred in `next/font`",
 * blamed on `layout.tsx`. Four CI jobs on 2026-10-07 alone, on commits that
 * could not have caused it; `build-checked.mjs` retries it once and it still
 * got through. CLAUDE.md set the threshold — "if it becomes frequent,
 * self-hosting the two faces is the fix worth costing" — and it was crossed.
 *
 * So the files come from `@fontsource-variable/*` (OFL-1.1, the same Google
 * Fonts sources, pinned exact in package.json) and nothing in a build reaches
 * the network for a font. `font-hosts.test.ts` keeps `next/font/google` out.
 *
 * WHAT IS KEPT EXACTLY, measured against the Google build rather than assumed:
 *
 *   - the same character ranges. Google served Fraunces as latin, latin-ext
 *     and vietnamese, and Oswald as those plus cyrillic and cyrillic-ext, each
 *     a separate file with its own `unicode-range`, so a page downloads the
 *     latin file and a name like "Dvořák" pulls latin-ext only when it is on
 *     screen. One face per range below, with the same ranges, keeps that: a
 *     player's name never drops to a second typeface halfway through.
 *   - only the LATIN file is preloaded, as before.
 *   - the metric-matched fallbacks, "Fraunces Fallback" and "Oswald
 *     Fallback", with the exact values Google's build shipped. They are
 *     declared in globals.css rather than computed here: next/font/local
 *     measured Fraunces at size-adjust 126.68% against Google's 115.45%, and
 *     that drew a Cyrillic name in a heading visibly larger.
 *
 * WHY THE STACK IS ASSEMBLED BY HAND. next/font gives each call its own
 * family. They go first in range order — latin, then the ranges a name may
 * reach into — and the one fallback goes last. A fallback anywhere earlier is
 * a system face that HAS "ř", and it would win every accented letter ahead of
 * the latin-ext face.
 *
 * Every option below is a literal because next/font requires it: the loader
 * is compiled, and a shared constant for the ranges is a build error.
 *
 * WHAT IS PRELOADED, AND WHY IT IS SO LITTLE (2026-10-13).
 *
 * A preload is a download the page starts before it knows whether it will draw
 * the face. Every face called from the root layout without `preload: false` is
 * hinted on EVERY screen — and there were five: Geist Sans, Geist Mono, Fraunces
 * upright, Fraunces italic and Oswald, 248 KB, on a player's card as on the
 * front door. Measured across 42 screens on a phone, by what each one fetches
 * when nothing is hinted: Geist Sans 42, Fraunces upright 42, Geist Mono 4,
 * Oswald 1 (the player's Today), Fraunces italic none at all.
 *
 * So the root layout now hints the two every screen draws — the body face and
 * the upright heading face — and nothing else:
 *
 *   - Fraunces ITALIC is its own call, `preload: false`, and NAMES THE UPRIGHT
 *     FACE'S FAMILY in its declarations. One family, two styles, exactly as
 *     before — an italic in a heading is still the real italic, and it arrives
 *     when a heading asks for it. Without the shared name it would be a second
 *     family, which a browser never reaches for style: it slants the upright
 *     face itself instead. The upright call names the family too, so the two
 *     agree by what is written here rather than by how next/font happens to
 *     name a face. `font-hosts.test.ts` and `e2e/fonts.spec.ts` hold it.
 *   - Geist Mono is called here rather than taken from `geist/font/mono`,
 *     whose call cannot be told not to preload. Same file, same family name,
 *     same fallbacks.
 *   - Oswald's LATIN face is not here at all. It is in
 *     `src/components/scoreboard-face.ts`, which only the screen that hangs a
 *     scoreboard imports, so next/font hints it there and nowhere else. The
 *     stack below still names its family first.
 *
 * NOBODY SAW IT BECAUSE A WINDOWS BUILD HINTS NOTHING. next/font's manifest
 * plugin finds its own modules by looking for "/next-font-loader/index.js?" in
 * the module's request, with forward slashes; on Windows that path is written
 * with backslashes, the manifest comes out `"app": {}`, and no font is ever
 * preloaded. Every local run and every screenshot from this machine therefore
 * showed the app as if this change had already been made. Production is built
 * on Linux. `e2e/weight-budget.json` is kept per platform for that reason.
 */

/* ── Fraunces: headings. The full weight axis, upright and italic. ── */

const frauncesLatin = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "frauncesLatin" },
    { prop: "unicode-range", value: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
  display: "swap",
  adjustFontFallback: false,
});

/** The same family's italic — see "WHAT IS PRELOADED" above. Drawn by no screen today; fetched by the first that does. */
const frauncesLatinItalic = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2", weight: "100 900", style: "italic" }],
  declarations: [
    { prop: "font-family", value: "frauncesLatin" },
    { prop: "unicode-range", value: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

/**
 * Fraunces AT DISPLAY SIZE: the front door's headlines (2026-10-11).
 *
 * The faces above carry the weight axis alone, so they are Fraunces at its text
 * cut whatever size they are set at — right for a card title, loose and heavy
 * in the foot for a headline four lines tall. This file adds the optical-size
 * axis (9 to 144): at `"opsz" 144` the same letters tighten and their thins
 * thin, which is the cut the landing was designed in.
 *
 * Latin only, upright only, and NOT preloaded: one page uses it, for a handful
 * of headings, and the latin-ext and Vietnamese faces above still follow it in
 * the stack for a name it does not hold.
 */
const frauncesPoster = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" }],
  display: "swap",
  adjustFontFallback: false,
  preload: false,
});

const frauncesLatinExt = localFont({
  src: [
    { path: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-ext-wght-normal.woff2", weight: "100 900", style: "normal" },
    { path: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-ext-wght-italic.woff2", weight: "100 900", style: "italic" },
  ],
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

const frauncesVietnamese = localFont({
  src: [
    { path: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-vietnamese-wght-normal.woff2", weight: "100 900", style: "normal" },
    { path: "../../node_modules/@fontsource-variable/fraunces/files/fraunces-vietnamese-wght-italic.woff2", weight: "100 900", style: "italic" },
  ],
  declarations: [{ prop: "unicode-range", value: "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

/* ── Oswald: the scoreboard. Its weight axis runs 200–700. ── */

/**
 * The family of Oswald's latin face, which is called in
 * `src/components/scoreboard-face.ts` — see "WHAT IS PRELOADED" above. Named
 * here because the stack on <html> leads with it; `font-hosts.test.ts` holds
 * the two spellings together.
 */
const oswaldLatin: Face = { style: { fontFamily: "'oswaldLatin'" } };

const oswaldLatinExt = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/oswald/files/oswald-latin-ext-wght-normal.woff2", weight: "200 700", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

const oswaldVietnamese = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/oswald/files/oswald-vietnamese-wght-normal.woff2", weight: "200 700", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

const oswaldCyrillic = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/oswald/files/oswald-cyrillic-wght-normal.woff2", weight: "200 700", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

const oswaldCyrillicExt = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/oswald/files/oswald-cyrillic-ext-wght-normal.woff2", weight: "200 700", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

/* ── Geist Mono: codes, pasted cards, a colour's hex. Never preloaded. ── */

/**
 * `geist/font/mono` makes this same call with `preload` left on, and a call
 * cannot be changed from outside. Everything else is the package's own: the
 * file, the variable, the fallbacks, and a family named after the constant.
 */
export const GeistMono = localFont({
  src: [{ path: "../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2", weight: "100 900" }],
  variable: "--font-geist-mono",
  fallback: ["ui-monospace", "SFMono-Regular", "Roboto Mono", "Menlo", "Monaco", "Liberation Mono", "DejaVu Sans Mono", "Courier New", "monospace"],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

/* ── Geist Sans: the body face. Latin is hinted; every other range waits to be drawn. ── */

/**
 * THE BODY FACE IN ITS RANGES (2026-12-11, weight slice S1).
 *
 * `geist/font/sans` made one `localFont` call over `Geist-Variable.woff2`, the
 * whole typeface in a single 69.7 KB file, and preloaded it on every screen:
 * Latin, Latin-ext, Vietnamese and Cyrillic for a front door and a score pad
 * that are drawn in English. The Latin file alone is 29.4 KB, so the other
 * 40 KB was downloaded by every screen and drawn on none.
 *
 * Now it is the pattern Fraunces and Oswald above already use: one face per
 * range, each with the range's own `unicode-range`, and only the Latin file
 * preloaded. A name like "Dvořák" or "Иванов" pulls its range's file when it is
 * on screen, as the display faces do; a script this app has no range for
 * (Thai, Arabic and so on) falls to the system face, exactly as it did.
 *
 * SAME TYPEFACE, MEASURED (not assumed). The files are `@fontsource-variable/
 * geist` (OFL-1.1; Google Fonts' Geist), the full file is the `geist` package's
 * (vercel/geist-font 1.7.2). Both report "Version 1.800", a wght axis of
 * 100 to 900 and 1000 units per em, and 900 glyph-and-weight comparisons (every
 * codepoint of the Latin file at wght 100, 400, 700 and 900) gave identical
 * advance widths and identical outlines. The metric-matched fallback below was
 * computed from both by next/font's own formula and is the same to the hundredth
 * of a percent, so nothing moves while the face loads either.
 *
 * Upright only, as before: the package never shipped an italic file, so an
 * italic is the browser's slant of this face and stays so.
 *
 * `--font-geist-sans` keeps its name, so `design-system.css` and the landing's
 * stylesheet read it unchanged; it is set on <html> by `bodyFontVars` instead of
 * by a next/font class. The Latin face's family is named here for the same
 * reason Fraunces' is, and `font-hosts.test.ts` holds the preloads: ONLY the
 * Latin face is hinted, so a build on Linux emits one Geist preload.
 */
const geistLatin = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [
    { prop: "font-family", value: "geistLatin" },
    { prop: "unicode-range", value: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD" },
  ],
  display: "swap",
  adjustFontFallback: false,
});

const geistLatinExt = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/geist/files/geist-latin-ext-wght-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

const geistVietnamese = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/geist/files/geist-vietnamese-wght-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

const geistCyrillic = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/geist/files/geist-cyrillic-wght-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

const geistCyrillicExt = localFont({
  src: [{ path: "../../node_modules/@fontsource-variable/geist/files/geist-cyrillic-ext-wght-normal.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

/**
 * THE 120 CODEPOINTS THE RANGES ABOVE DO NOT COVER (found, not guessed).
 *
 * Google's ranges, which fontsource follows, leave out the arrows, geometric
 * shapes, superscripts and a few maths signs that the full Geist file does
 * carry, and this app writes fifteen of them (→ ← ↔ ≈ ◀ ▶ ▲ ▼ ∞ ⅓ ⅔ ≤ and so on:
 * link arrows, the cup scoreboard's triangles, the report's trend marks). With
 * only the five faces above they would fall to the system face and change shape
 * on the landing page and in the console. So these codepoints, and only these,
 * come from the `geist` package's own full file (the same typeface; see above),
 * never preloaded: a screen that draws none of them downloads nothing for them,
 * and one that draws an arrow downloads it once, as it always did. The list is
 * the full file's character set minus the five ranges' union, and
 * `font-hosts.test.ts` holds that this face is never hinted.
 */
const geistSymbols = localFont({
  src: [{ path: "../../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2", weight: "100 900", style: "normal" }],
  declarations: [{ prop: "unicode-range", value: "U+2D8-2D9,U+2DB,U+302,U+306-307,U+30A-30C,U+312,U+31B,U+326-328,U+335-338,U+39B,U+3A9,U+3BB-3BC,U+3C0,U+3C9,U+E3F,U+2070,U+2074-2079,U+2080-2089,U+2117,U+2153-2155,U+215B-215E,U+2190,U+2192,U+2194-2199,U+219D,U+21A9-21AA,U+21B0-21B1,U+21B3-21B5,U+21E4-21E5,U+21E7,U+2202,U+2206,U+220F,U+2211,U+221A,U+221E,U+222B,U+2236,U+2248,U+2260,U+2264-2265,U+2460-2468,U+24EA,U+24FF,U+25B2-25B3,U+25B6-25B7,U+25BC-25BD,U+25C0-25C1,U+25CA-25CC,U+25CF,U+2639-263A,U+2776-277E,U+3003,U+301C,U+F8FF,U+FB01-FB02" }],
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

type Face = { style: { fontFamily: string } };

/**
 * One family's faces as one stack: every range's face, latin first, then the
 * metric-matched fallback declared in globals.css. See the note above. A
 * family that two calls share (Fraunces latin, upright and italic) is named
 * once.
 */
export function fontStack(faces: Face[], fallback: string): string {
  return [...new Set(faces.map((f) => f.style.fontFamily)), `"${fallback}"`].join(", ");
}

/**
 * The two custom properties the stylesheets already read — `--font-display`
 * (globals.css, `--font-heading`) and `--font-board` (design-system.css,
 * `--font-scoreboard`) — set on <html>.
 */
export const displayFontVars = {
  "--font-display": fontStack([frauncesLatin, frauncesLatinItalic, frauncesLatinExt, frauncesVietnamese], "Fraunces Fallback"),
  "--font-board": fontStack(
    [oswaldLatin, oswaldLatinExt, oswaldVietnamese, oswaldCyrillic, oswaldCyrillicExt],
    "Oswald Fallback",
  ),
} as CSSProperties;

/**
 * `--font-geist-sans`, the body face's stack, set on <html> (the name
 * `geist/font/sans` gave its class). Latin first, then the ranges a name may
 * reach into, and the metric-matched "Geist Fallback" (globals.css) last, so a
 * system face never takes "ř" ahead of the latin-ext file.
 */
export const bodyFontVars = {
  "--font-geist-sans": fontStack([geistLatin, geistLatinExt, geistVietnamese, geistCyrillic, geistCyrillicExt, geistSymbols], "Geist Fallback"),
} as CSSProperties;

/**
 * The landing's headline stack, set on the landing's own root (`app/page.tsx`)
 * rather than on <html>: the display cut first, then the heading faces for
 * the ranges it does not carry, then the metric-matched fallback.
 */
export const posterFontVars = {
  "--font-poster": fontStack([frauncesPoster, frauncesLatinExt, frauncesVietnamese], "Fraunces Fallback"),
} as CSSProperties;
