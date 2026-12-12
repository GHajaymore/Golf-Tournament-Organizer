/**
 * Builds `src/app/font-files/geist-symbols.woff2`: the few Geist glyphs the app
 * draws that Google's unicode ranges (which `@fontsource-variable/geist`
 * follows) leave out: arrows, triangles, an infinity sign, thirds.
 *
 *   node scripts/subset-geist-symbols.mjs
 *
 * Run from the repository root. It reads `node_modules/geist` (the same
 * typeface, "Version 1.800", OFL-1.1) and writes a subset that KEEPS the wght
 * axis, offline (harfbuzz compiled to wasm; nothing is fetched). The output is
 * committed, so a build never runs this; `font-hosts.test.ts` holds that the
 * file's characters equal `SYMBOLS` in `src/app/fonts.ts` and that it is small.
 *
 * To add a symbol: add its codepoint here AND to the `unicode-range` of
 * `geistSymbols` in `src/app/fonts.ts`, then run this and commit the file.
 * OFL: the licence names no Reserved Font Name, so the subset keeps the name;
 * the licence text sits beside the file.
 */
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import subsetFont from "subset-font";

const CODEPOINTS = [0x39b, 0x3a9, 0x2153, 0x2154, 0x2190, 0x2192, 0x2194, 0x221e, 0x2248, 0x25b2, 0x25b6, 0x25bc, 0x25c0];

const source = readFileSync("node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2");
const text = String.fromCodePoint(...CODEPOINTS);
const out = await subsetFont(source, text, { targetFormat: "woff2" });
mkdirSync("src/app/font-files", { recursive: true });
writeFileSync("src/app/font-files/geist-symbols.woff2", out);
copyFileSync("node_modules/geist/LICENSE.TXT", "src/app/font-files/LICENSE.txt");
console.log(`geist-symbols.woff2: ${out.length} bytes, ${CODEPOINTS.length} codepoints`);
