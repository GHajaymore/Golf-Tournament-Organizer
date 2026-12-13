import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * NO READER OF A STORED CARD INVENTS ONE (C2, step 4). A course row's `pars` / `strokeIndex` that does not
 * parse is "no card" (`parseHoleArray` is null). A reader that turns that null into a number-filled card
 * (`?? DEFAULT_PARS`, `|| [4, 4, ...]`, on a course's or an event's own card, directly or through a local
 * variable) scores against pars nobody played. There is NO allowed place since S2b: the display list in
 * `services/courses.ts` kept a placeholder with a `hasCard` flag beside it, and score entry's course prompt
 * put the placeholder in its boxes and saved it as the event's card, stroke index 1 to 18.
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

  it("nobody defaults a stored card, the club's own course list included", () => {
    expect(sources().filter((f) => inventedReads(readSource(...f.split("/"))).length > 0)).toEqual([]);
    // CONTROL: the list is among the files read, and hands over an empty list where there is nothing.
    expect(sources()).toContain("src/lib/services/courses.ts");
    expect(readSource("src", "lib", "services", "courses.ts")).toContain("parseHoleArray(c.strokeIndex) ?? []");
  });
});
