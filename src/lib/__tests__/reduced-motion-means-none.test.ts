import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * UNDER REDUCED MOTION, TRANSITIONS ARE OFF — NOT SHORTENED.
 *
 * `transition-property` defaults to `all`. So a reduced-motion rule that sets
 * only `transition-duration` on `*` does not shorten the transitions the app
 * declares: it gives one to EVERY property of EVERY element, and each change
 * is drawn a frame late.
 *
 * Measured 2026-10-06, sampling the "More about" panel per frame at 320px: its
 * first frame drew at the unplaced position, right edge 323.5, while the inline
 * transform that placed it was already set. CI read that frame twice as 324
 * against 321, and the panel then came to rest 11px off because a second
 * measurement landed in the gap. Playwright runs every test with reduced
 * motion, so the whole e2e suite was measuring a page one frame behind itself.
 *
 * EVERY STYLESHEET, FOUND BY WALKING THE FILES (UX-1, 8 Dec 2026, delight bar D2). This read a hand list of two
 * sheets, so `lifecycle-stepper.css`, `play-status-control.css`, `rounds-timeline.css` and every sheet the card
 * redesign adds (`card.css`, the track's) were outside it: a duration-only rule written there would pass. The walk
 * is `cssSheets()`: every `.css` under `src/`, so a sheet written tomorrow is swept the day it is committed.
 * What it cannot see: a style string inside a `.ts` file. The landing page's (`lib/landing/*-styles.ts`) is the
 * site session's own and is not swept here.
 */

/** Every `.css` file under `root`, as paths relative to the repository, sorted. Skips build output. */
export function cssSheets(root: string, base: string = root): string[] {
  const out: string[] = [];
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".next")) continue;
    const here = join(root, e.name);
    if (e.isDirectory()) out.push(...cssSheets(here, base));
    else if (e.name.endsWith(".css")) out.push(relative(base, here).split("\\").join("/"));
  }
  return out.sort();
}

/** The walk, with its CONTROL built in: a walk that finds nothing is a broken walk, never a clean one. */
export function sheetsOrThrow(root: string, base: string): string[] {
  const found = cssSheets(root, base);
  if (found.length === 0) throw new Error(`the stylesheet walk found no .css under ${root}: the test would pass on nothing`);
  return found;
}

const REPO = process.cwd();
const SHEETS = sheetsOrThrow(join(REPO, "src"), REPO);

/** The body of every `@media (prefers-reduced-motion: reduce)` block. */
function reducedMotionBlocks(css: string): string[] {
  const blocks: string[] = [];
  const opener = /prefers-reduced-motion\s*:\s*reduce/g;
  for (;;) {
    const m = opener.exec(css);
    if (!m) return blocks;
    const open = css.indexOf("{", m.index);
    let depth = 0;
    let i = open;
    for (; i < css.length; i++) {
      if (css[i] === "{") depth++;
      if (css[i] === "}" && --depth === 0) break;
    }
    blocks.push(css.slice(open, i + 1));
    opener.lastIndex = i;
  }
}

describe("reduced motion turns transitions off", () => {
  const sources = SHEETS.map((f) => ({ f, css: readSource(f) }));
  const blocks = sources.flatMap(({ f, css }) => reducedMotionBlocks(css).map((b) => ({ f, b })));

  it("finds the reduced-motion rules at all (control)", () => {
    expect(blocks.some(({ f }) => f.endsWith("design-system.css"))).toBe(true);
  });

  it("walks every stylesheet, the stepper's, the status control's and the timeline's among them (control)", () => {
    for (const must of ["src/app/design-system.css", "src/app/globals.css", "src/components/lifecycle-stepper.css", "src/components/play-status-control.css", "src/app/(app)/stages/rounds-timeline.css"]) {
      expect(SHEETS, `the walk missed ${must}`).toContain(must);
    }
  });

  it("an empty walk fails instead of passing on nothing (control)", () => {
    const empty = mkdtempSync(join(tmpdir(), "no-sheets-"));
    try {
      expect(() => sheetsOrThrow(empty, empty)).toThrow(/found no \.css/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it("every mention of reduced motion in a sheet is a block this test reads", () => {
    for (const { f, css } of sources) {
      const mentions = (css.match(/prefers-reduced-motion/g) ?? []).length;
      const readBlocks = reducedMotionBlocks(css).length;
      const other = (css.match(/prefers-reduced-motion\s*:\s*no-preference/g) ?? []).length;
      expect(readBlocks + other, `${f}: a prefers-reduced-motion query this test does not read`).toBe(mentions);
    }
  });

  it("the global rule switches transitions off", () => {
    const global = blocks.find(({ f, b }) => f.endsWith("design-system.css") && b.includes("*, *::before, *::after"));
    expect(global, "the global reduced-motion rule in design-system.css").toBeDefined();
    expect(global!.b).toMatch(/transition:\s*none\s*!important/);
  });

  it("no reduced-motion rule only shortens a transition", () => {
    for (const { f, b } of blocks) {
      expect(b, `${f} sets a transition duration under reduced motion`).not.toMatch(/transition-duration/);
    }
  });
});
