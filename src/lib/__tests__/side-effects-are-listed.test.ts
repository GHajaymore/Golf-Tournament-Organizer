import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STYLE_SHEETS, readTree, sideEffectModules } from "../../../scripts/qa/side-effects.mjs";
import { WHOLE_TREE_SWEEP_TIMEOUT, stripComments } from "./source";

/**
 * `sideEffects` IN PACKAGE.JSON NAMES EVERY MODULE THAT DOES SOMETHING BY BEING IMPORTED
 * (weight slice S2, 11 Dec 2026).
 *
 * The list lets webpack leave out of a screen's script any module nothing there uses. A module that is
 * NOT on it and is imported for its effect alone vanishes from the build without a word: no type error, no
 * warning, and the print kit's cards go to paper in the fallback face. So the list is held to a scan of
 * the source, both ways:
 *
 *   MISSING from the list → that module's effect can be dropped. Add its path to `sideEffects`.
 *   STALE on the list     → webpack is told to keep a module it could have left out. Take it off.
 *
 * `node scripts/qa/side-effects.mjs` prints each module with the reason.
 */
const sources = readTree(process.cwd().split("\\").join("/"));
const listed: unknown = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")).sideEffects;
const list = listed as string[];

/** Webpack's own reading of the list, from the copy Next builds with: a pattern is judged by it, not by us. */
const bundler = createRequire(import.meta.url)("next/dist/compiled/webpack/webpack");
bundler.init();
const keeps = (path: string) =>
  bundler.webpack.optimize.SideEffectsFlagPlugin.moduleHasSideEffects(`./${path}`, list, new Map()) as boolean;

/** What the scan says of a few invented files. */
const said = (files: Record<string, string>) => [...sideEffectModules(new Map(Object.entries(files))).keys()].sort();

describe("package.json's sideEffects", () => {
  it("is a list that keeps every style sheet (never `false`, which drops them all)", () => {
    expect(Array.isArray(listed)).toBe(true);
    expect(list).toContain(STYLE_SHEETS);
    const sheets = [...sources.keys()].filter((f) => f.endsWith(".css"));
    expect(sheets.length, "CONTROL: the tree has style sheets").toBeGreaterThan(2);
    expect(sheets.filter((f) => !keeps(f))).toEqual([]);
  });

  it("names every module whose import has an effect, and no other", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = sideEffectModules(sources);
    expect(sources.size, "CONTROL: the whole of src was read").toBeGreaterThan(1000);
    expect([...found.keys()], "CONTROL: the scan finds a face imported for its effect").toContain("src/components/print-face.ts");

    const missing = [...found].filter(([file]) => !list.includes(file)).map(([file, why]) => `${file}: ${why.join("; ")}`);
    expect(missing, "MISSING from package.json sideEffects: webpack may drop what these modules do").toEqual([]);
    const stale = list.filter((file) => file !== STYLE_SHEETS && !found.has(file));
    expect(stale, "STALE in package.json sideEffects: nothing in these modules needs keeping").toEqual([]);

    // And webpack reads each path as that file: `(app)` and `[token]` are not letters to a pattern.
    expect([...found.keys()].filter((file) => !keeps(file))).toEqual([]);
  });

  it("lets webpack leave out the modules the weight was in", () => {
    const dead = ["index", "draw", "types", "setup-flow", "committee-figure", "locale", "attendance"].map((f) => `src/lib/domain/${f}.ts`);
    dead.push("src/lib/tournament-settings.ts", "src/lib/format-chain.ts");
    expect(dead.filter((f) => !sources.has(f)), "CONTROL: they are still where they were measured").toEqual([]);
    expect(dead.filter(keeps)).toEqual([]);
  });

  it("a component asks the domain's own module, never the barrel", () => {
    const barrel = /from\s*["'](?:@\/lib\/domain|(?:\.\.?\/)+(?:lib\/)?domain)(?:\/index)?["']/;
    const client = [...sources].filter(([file, text]) => /\.tsx?$/.test(file) && (file.startsWith("src/components/") || /^\s*["']use client["']/.test(stripComments(text))));
    expect(client.length, "CONTROL").toBeGreaterThan(200);
    expect(barrel.test('import { draw } from "@/lib/domain";') && barrel.test('} from "../domain";')).toBe(true);
    expect(barrel.test('import { draw } from "@/lib/domain/draw";')).toBe(false);
    expect(client.filter(([, text]) => barrel.test(stripComments(text))).map(([file]) => file)).toEqual([]);
  });
});

describe("the scan sees each way a module can reach out, and lets a quiet one by", () => {
  it("a bare import marks both ends", () => {
    expect(said({ "src/a.ts": 'import "./b";\nexport const a = 1;', "src/b.ts": "export const b = 2;" })).toEqual(["src/a.ts", "src/b.ts"]);
    expect(said({ "src/a.ts": 'import "some-package/register";' })).toEqual(["src/a.ts"]);
    expect(said({ "src/a.ts": 'import "server-only";\nimport { b } from "./b";', "src/b.ts": "export const b = 2;" })).toEqual([]);
  });

  it("a font, a statement, and an action registered for another module", () => {
    expect(said({ "src/a.ts": 'import localFont from "next/font/local";\nexport const f = localFont({});' })).toEqual(["src/a.ts"]);
    expect(said({ "src/a.ts": "if (typeof document !== 'undefined') listen();\nfunction listen() {}" })).toEqual(["src/a.ts"]);
    expect(said({ "src/a.ts": '"use server";\nexport { b } from "./b";', "src/b.ts": "export async function b() {}" })).toEqual(["src/a.ts"]);
  });

  it("a declaration that writes outside itself, here or through a function in another file", () => {
    for (const a of [
      "export const x = (globalThis.y = 1);",
      "const g = globalThis as unknown as { x?: number };\nexport const x = (g.x ??= 1);",
      'export const stop = window.addEventListener("blur", () => {});',
      "export const t = setInterval(() => {}, 1000);",
      "export const p = Object.assign(Array.prototype, { last: 1 });",
      'import { start } from "unheard-of";\nexport const s = start();',
      'import { all } from "./b";\nexport const n = all.push(1);',
      'import { join } from "./b";\nexport const j = join("a");',
      'import { Bell } from "./b";\nexport const b = new Bell();',
      "export const ids = [1].map((n) => (window.name = String(n)));",
      "export class A { static x = (document.title = 'a'); }",
    ])
      expect(said({ "src/a.ts": a, "src/b.ts": "export const all: number[] = [];\nconst seen = new Set<string>();\nexport function join(x: string) { seen.add(x); count += 1; return x; }\nlet count = 0;\nexport class Bell { constructor() { document.title = 'x'; } }" }), a).toEqual(["src/a.ts"]);
  });

  it("CONTROL: a module that only makes its own values is quiet", () => {
    for (const a of [
      '"use client";\nimport { createContext } from "react";\nexport const C = createContext(null);',
      'import dynamic from "next/dynamic";\nexport const D = dynamic(() => { window.name = "x"; return import("./b"); });',
      "export const T = (() => { const t = new Uint32Array(9); for (let n = 0; n < 9; n++) t[n] = n; return t; })();",
      'import { B } from "./b";\nexport const keys = new Set(B.map((b) => b.toUpperCase()));',
      "export function press() { window.name = 'x'; document.title = 'y'; }",
      "declare global { interface Window { va?: number } }\nexport type A = 1;",
      "export enum E { A, B }",
      'import type { X } from "./b";\nexport const x: X | null = null;',
      'import { up } from "./b";\nexport const x = up("a");',
    ])
      expect(said({ "src/a.ts": a, "src/b.ts": 'export const B = ["a"];\nexport type X = 1;\nexport const up = (s: string) => { const out = []; out.push(s); return out; };' }), a).toEqual([]);
  });
});
