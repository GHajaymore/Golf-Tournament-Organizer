import { describe, it, expect } from "vitest";
import { readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * LIVE() BEFORE THE FIRST DROPDOWN OR TICK-BOX PRESS AFTER A PAGE LOAD (nightly G117-1).
 *
 * `TypedBeforeLoad.tsx` puts a dropdown or tick-box changed before React owns it back, by design, so a spec that
 * calls `selectOption` / `check` / `uncheck` straight after a `goto` / `reload` is a race: the choice is made and
 * then read as the old value (a "9" chosen at the instant of hydration read "18" again). `e2e/live.ts` waits until
 * React holds the control; this test refuses a press that comes first after a load without it.
 *
 * THE STATIC RULE (it cannot know what a helper does, so it reads only the lines of one test or function):
 *   walking BACK from a `selectOption` / `check` / `uncheck` line, the first of these that is met decides:
 *     - a load (`goto`, `reload`, `goBack`, `goForward`, `waitForURL`)  -> refused, unless `live(` was met first;
 *     - an earlier press (fill, click, press, selectOption, check, ...) or a `live(` -> fine, the page has shown
 *       it is live;
 *     - the top of the function / test (an arrow or `function` body opening)  -> fine: the load is the caller's,
 *       and a helper's callers are judged where they load.
 *   WHAT IT CANNOT SEE: a click that navigates and so starts a new page, followed by a press with no load line
 *   between (a click is taken as proof of life), and a load done inside a helper. Those are on review.
 *
 * Source is read through `readSource` (comments stripped). A line that already calls `live(` is a pass.
 */

const TARGET = /\.(selectOption|check|uncheck)\(/;
const LOAD = /\.(goto|reload|goBack|goForward)\(|\bwaitForURL\(|\bawait\s+(?:goto|open|visit|load)\w*\(|\.open\w*\(/;
const PROOF = /\b(live)\(|\.(fill|click|dblclick|press|pressSequentially|tap|setInputFiles|selectOption|check|uncheck)\(/;
const TOP_OF_FUNCTION = /(=>\s*\{|\bfunction\b[^{]*\{)\s*$/;

/** Line numbers (1-based, in the comment-stripped source) of a first dropdown or tick-box press with no `live()`. */
export function unguardedFirstPresses(src: string): number[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!TARGET.test(lines[i]) || /\blive\(/.test(lines[i])) continue;
    for (let k = i - 1; k >= 0; k--) {
      const t = lines[k];
      if (t.trim() === "") continue;
      if (LOAD.test(t)) {
        hits.push(i + 1);
        break;
      }
      if (PROOF.test(t)) break;
      if (TOP_OF_FUNCTION.test(t)) break;
    }
  }
  return hits;
}

function specFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...specFiles(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

const E2E = join(process.cwd(), "e2e");

describe("a dropdown or tick-box is pressed only once the page is live", () => {
  it("the helper exists and waits for React to hold the control", () => {
    const helper = join(E2E, "live.ts");
    expect(existsSync(helper)).toBe(true);
    const src = readSource("e2e/live.ts");
    expect(src).toMatch(/export async function live\(/);
    expect(src).toMatch(/__reactProps\$/);
  });

  it("no spec presses a dropdown or tick-box first after a load without live()", () => {
    const bad: string[] = [];
    for (const file of specFiles(E2E)) {
      const rel = relative(process.cwd(), file).replace(/\\/g, "/");
      const lines = unguardedFirstPresses(readSource(rel));
      if (lines.length) bad.push(`${rel}: ${lines.join(", ")} (lines of the comment-stripped source)`);
    }
    expect(
      bad,
      "a dropdown or tick-box pressed first after a goto/reload must follow `await live(control)` (e2e/live.ts, docs/claude/e2e-traps.md)",
    ).toEqual([]);
  });

  it("CONTROL: the rule sees a press straight after a goto, and not one that follows proof of life", () => {
    const racy = ['await page.goto("/x");', 'await page.getByLabel("A").selectOption("1");'].join("\n");
    expect(unguardedFirstPresses(racy)).toEqual([2]);
    const racyTick = ['await page.reload();', 'await box.check();'].join("\n");
    expect(unguardedFirstPresses(racyTick)).toEqual([2]);
    // A page object's open() is a load too (console/*.ts: goto and a marker wait, no hydration proof).
    const pageObject = ["await screen.open();", 'await page.getByLabel("A").selectOption("1");'].join("\n");
    expect(unguardedFirstPresses(pageObject)).toEqual([2]);
    const guarded = ['await page.goto("/x");', 'await live(page.getByLabel("A"));', 'await page.getByLabel("A").selectOption("1");'].join("\n");
    expect(unguardedFirstPresses(guarded)).toEqual([]);
    const second = ['await page.goto("/x");', 'await page.getByLabel("T").fill("a");', 'await page.getByLabel("A").selectOption("1");'].join("\n");
    expect(unguardedFirstPresses(second)).toEqual([]);
    const helper = ["async function pick(page) {", 'await page.getByLabel("A").selectOption("1");', "}", 'await page.goto("/x");'].join("\n");
    expect(unguardedFirstPresses(helper)).toEqual([]);
    const secondLoad = ['await page.goto("/x");', 'await page.getByLabel("T").fill("a");', 'await page.goto("/y");', 'await box.uncheck();'].join("\n");
    expect(unguardedFirstPresses(secondLoad)).toEqual([4]);
  });
});
