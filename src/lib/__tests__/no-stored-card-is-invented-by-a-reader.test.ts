import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * NO READER OF A STORED CARD INVENTS ONE (C2, step 4). A course row's `pars` / `strokeIndex` that does not
 * parse is "no card" (`parseHoleArray` is null). A reader that turns that null into a number-filled card
 * (`?? DEFAULT_PARS`, `?? [4, 4, ...]`) scores against pars nobody played. The one allowed place is the
 * display list in `services/courses.ts`, which carries `hasCard` (computed from the same two parses) beside
 * the placeholder so every scoring reader can tell; this test holds that pairing too.
 */
const DEFAULTED = /parseHoleArray\(\s*[\w.?]*\.(?:pars|strokeIndex)\s*\)\s*\?\?\s*(?!\[\s*\])\S+/g;

export function inventedReads(src: string): string[] {
  return src.match(DEFAULTED) ?? [];
}

const ROOTS = [["src", "lib"], ["src", "app"]];
function sources(): string[] {
  const out: string[] = [];
  for (const root of ROOTS) {
    for (const f of readdirSync(join(process.cwd(), ...root), { recursive: true, withFileTypes: true })) {
      if (!f.isFile() || !/\.(ts|tsx)$/.test(f.name)) continue;
      const full = join(f.parentPath ?? (f as unknown as { path: string }).path, f.name).replace(/\\/g, "/");
      if (full.includes("/__tests__/") || /\.test\.tsx?$/.test(full)) continue;
      out.push(full.slice(full.indexOf("/src/") + 1));
    }
  }
  return out;
}

describe("no reader invents a card for a course that has none", () => {
  it("control: the matcher sees a defaulted read and lets an empty one through", () => {
    expect(inventedReads("const p = parseHoleArray(c.pars) ?? DEFAULT_PARS;")).toHaveLength(1);
    expect(inventedReads("const s = parseHoleArray(l.course.strokeIndex) ?? new Array(18).fill(1);")).toHaveLength(1);
    expect(inventedReads("const p = parseHoleArray(c.pars) ?? [];")).toHaveLength(0);
  });

  it("control: the sweep reads real files (the empty-defaulting readers are there to be found)", () => {
    const all = sources();
    expect(all.length).toBeGreaterThan(100);
    expect(readSource(...("src/lib/services/handicaps.ts".split("/"))).includes("parseHoleArray(c.pars) ?? []")).toBe(true);
  });

  it("only services/courses.ts defaults a stored card, and it carries hasCard beside the default", () => {
    const offenders = sources()
      .filter((f) => inventedReads(readSource(...f.split("/"))).length > 0)
      .filter((f) => f !== "src/lib/services/courses.ts");
    expect(offenders).toEqual([]);
    const display = readSource("src", "lib", "services", "courses.ts");
    expect(display).toMatch(/hasCard:\s*parseHoleArray\(c\.pars\)\s*!==\s*null\s*&&\s*parseHoleArray\(c\.strokeIndex\)\s*!==\s*null/);
    expect(display).toMatch(/parseHoleArray\(l\.course\.pars\)\s*!==\s*null\s*&&\s*parseHoleArray\(l\.course\.strokeIndex\)\s*!==\s*null/);
  });
});
