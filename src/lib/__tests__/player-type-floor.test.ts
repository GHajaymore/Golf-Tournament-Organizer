import { describe, it, expect } from "vitest";
import { readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * THE PLAYER TYPE FLOOR, PINNED AT ZERO.
 *
 * `console-type-floor.test.ts` holds the organizer's screens at 13px. The
 * screens a golfer uses standing on the first tee are these folders, and the
 * last text under 13px in them (the casual set-up's way out, 12.5px) is fixed,
 * so no inline size under 13 may come back. Both the `fontSize: 12.5` form
 * (React style) and the `font-size: 12.5px` form (a CSS string) are refused.
 *
 * `src/app/error.tsx` is outside these folders on purpose: another open change
 * holds it.
 */
const FOLDERS = ["src/app/(player)", "src/app/match", "src/app/play", "src/app/live"];
const FLOOR = 13;

/** file:line -> "who holds it, until when". Empty: nothing is excused. */
const ALLOWED: Record<string, string> = {};

const ROOT = process.cwd();
function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "__tests__") walk(p, out);
    } else if (p.endsWith(".tsx")) out.push(relative(ROOT, p).split("\\").join("/"));
  }
  return out;
}

function smallSizes(src: string): { line: number; px: number }[] {
  const found: { line: number; px: number }[] = [];
  src.split("\n").forEach((text, i) => {
    for (const m of text.matchAll(/(?:fontSize:\s*|font-size:\s*)(\d+(?:\.\d+)?)/g)) {
      const px = Number(m[1]);
      if (px < FLOOR) found.push({ line: i + 1, px });
    }
  });
  return found;
}

const FILES = FOLDERS.flatMap((f) => walk(join(ROOT, f)));

describe("no player-facing text is set under 13px", () => {
  it("is reading something — the control", () => {
    expect(FILES.length).toBeGreaterThan(10);
    expect(smallSizes('style={{ fontSize: 12.5 }}')).toEqual([{ line: 1, px: 12.5 }]);
    expect(smallSizes('css = "font-size: 11px"')).toEqual([{ line: 1, px: 11 }]);
    expect(smallSizes("style={{ fontSize: 13 }}")).toEqual([]);
  });

  it("leaves error.tsx outside the swept folders", () => {
    expect(FILES).not.toContain("src/app/error.tsx");
  });

  it("names a file that exists for every allowance", () => {
    for (const k of Object.keys(ALLOWED)) expect(FILES, `${k} is allowed but gone`).toContain(k.split(":")[0]);
  });

  it("finds none", () => {
    const hits = FILES.flatMap((f) =>
      smallSizes(readSource(f)).map((s) => `${f}:${s.line} (${s.px}px)`),
    ).filter((h) => !(h.split(" ")[0] in ALLOWED));
    expect(hits).toEqual([]);
  });
});
