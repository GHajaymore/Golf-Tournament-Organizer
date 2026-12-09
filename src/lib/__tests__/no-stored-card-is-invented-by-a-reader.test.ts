import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * NO READER OF A STORED CARD INVENTS ONE (C2, step 4). A course row's `pars` / `strokeIndex` that does not
 * parse is "no card" (`parseHoleArray` is null). A reader that turns that null into a number-filled card
 * (`?? DEFAULT_PARS`, `|| [4, 4, ...]`, on a course's or an event's own card, directly or through a local
 * variable) scores against pars nobody played. The one allowed place is the display list in
 * `services/courses.ts`, which keeps a `hasCard` flag beside the placeholder so every scoring reader can
 * tell. The guarantee is the pairing, not the shape of the flag.
 */
const NOT_EMPTY = String.raw`(?!\[\s*\])\S`;
const DIRECT = new RegExp(String.raw`parseHoleArray\([^)]*(?:pars|strokeindex)[^)]*\)\s*(?:\?\?|\|\|)\s*` + NOT_EMPTY, "gi");

/** A defaulted read of a stored card: directly, or through a local variable holding the parse. */
export function inventedReads(src: string): string[] {
  const out: string[] = [...(src.match(DIRECT) ?? [])];
  for (const m of src.matchAll(/(?:const|let)\s+(\w+)\s*=\s*parseHoleArray\([^)]*(?:pars|strokeindex)/gi)) {
    const viaLocal = new RegExp(String.raw`(?<!!)\b${m[1]}\s*(?:\?\?|\|\|)\s*` + NOT_EMPTY, "g");
    out.push(...(src.match(viaLocal) ?? []));
  }
  return out;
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
  it("control: the matcher sees every way of defaulting a card and lets an empty one through", () => {
    expect(inventedReads("const p = parseHoleArray(c.pars) ?? DEFAULT_PARS;")).toHaveLength(1);
    expect(inventedReads("const s = parseHoleArray(l.course.strokeIndex) ?? new Array(18).fill(1);")).toHaveLength(1);
    expect(inventedReads("const p = parseHoleArray(c.pars) || DEFAULT_PARS;")).toHaveLength(1);
    expect(inventedReads("const p = parseHoleArray(event.customPars) ?? DEFAULT_PARS;")).toHaveLength(1);
    expect(inventedReads("const raw = parseHoleArray(x.pars);\nconst p = raw ?? DEFAULT_PARS;")).toHaveLength(1);
    expect(inventedReads("const raw = parseHoleArray(x.pars);\nconst p = raw || [4, 4];")).toHaveLength(1);
    expect(inventedReads("const p = parseHoleArray(c.pars) ?? [];")).toHaveLength(0);
    expect(inventedReads("const raw = parseHoleArray(x.pars);\nconst p = raw ?? [];")).toHaveLength(0);
  });

  it("control: the sweep reads real files (the empty-defaulting readers are there to be found)", () => {
    expect(sources().length).toBeGreaterThan(100);
    expect(readSource("src", "lib", "services", "handicaps.ts").includes("parseHoleArray(c.pars) ?? []")).toBe(true);
  });

  it("only services/courses.ts defaults a stored card, and every default there sits beside a hasCard", () => {
    const offenders = sources()
      .filter((f) => inventedReads(readSource(...f.split("/"))).length > 0)
      .filter((f) => f !== "src/lib/services/courses.ts");
    expect(offenders).toEqual([]);

    const lines = readSource("src", "lib", "services", "courses.ts").split("\n");
    const defaulted = lines
      .map((l, i) => (inventedReads(l).length > 0 || /\?\?\s*DEFAULT_/.test(l) ? i : -1))
      .filter((i) => i >= 0);
    expect(defaulted.length).toBeGreaterThan(0);
    for (const i of defaulted) {
      expect(lines.slice(Math.max(0, i - 20), i + 21).join("\n"), `line ${i + 1} defaults a card with no hasCard beside it`).toMatch(/hasCard/);
    }
  });
});
