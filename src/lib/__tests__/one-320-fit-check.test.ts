import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, stripComments } from "./source";

/**
 * ONE 320px FIT CHECK, IN ONE PLACE (backlog B154 K1, "one rule, one place").
 *
 * `expectFitsAt320` was written twice, once on the board's page object and once as a function in Messages, and the two
 * had drifted: one measured the document, the other the screen, the other also `overflowing`. Two copies of a rule
 * are two rules the first time somebody edits one. The only definition lives in `e2e/overflow.ts`; a console page
 * object may name its own region and hand it over, and says so by calling the shared function.
 *
 * Refused in EVERY file under `e2e/` except `e2e/overflow.ts`: a `scrollWidth`/`clientWidth` read within reach of a
 * 320-wide viewport, and a definition of `expectFitsAt320` that does not delegate to the shared one. In `e2e/console`
 * the bare `scrollWidth`-with-`clientWidth` comparison is refused too (other specs measure other things with it).
 */

const SHARED = "e2e/overflow.ts";

/** What is wrong with one file of `e2e/console`, as sentences; empty when it is clean. */
export function secondFitChecks(file: string, source: string): string[] {
  if (file === SHARED) return [];
  const code = stripComments(source);
  const out: string[] = [];
  const compares = /scrollWidth[\s\S]{0,200}clientWidth|clientWidth[\s\S]{0,200}scrollWidth/.test(code);
  const at320 = /width:\s*320\b[\s\S]{0,800}(?:scrollWidth|clientWidth)|(?:scrollWidth|clientWidth)[\s\S]{0,800}width:\s*320\b/.test(code);
  if ((compares && file.startsWith("e2e/console/")) || at320) {
    out.push(`${file}: measures scrollWidth/clientWidth at 320px; use expectFitsAt320 from ${SHARED}`);
  }
  // A definition: `function expectFitsAt320(` or a method `expectFitsAt320(...) {` / `async expectFitsAt320(...): ... {`.
  const def = /(?:function\s+|async\s+|^\s+)expectFitsAt320\s*\([^)]*\)[^{;]*\{([\s\S]*?)\n(?:\s{0,2})\}/m.exec(code);
  if (def && !/\bfitsAt320\(/.test(def[1])) {
    out.push(`${file}: defines expectFitsAt320 without delegating to ${SHARED}`);
  }
  return out;
}

describe("a 320px fit check is defined once, in e2e/overflow.ts", () => {
  const walk = (dir: string): string[] =>
    readdirSync(join(process.cwd(), dir)).flatMap((f) => {
      const rel = `${dir}/${f}`;
      return statSync(join(process.cwd(), rel)).isDirectory() ? walk(rel) : /\.(ts|mjs)$/.test(f) ? [rel] : [];
    });
  const files = walk("e2e");

  it("the shared file defines it, and walks every one of its assertions", () => {
    const shared = readSource(SHARED);
    expect(shared).toMatch(/export async function expectFitsAt320\(/);
    expect(shared).toMatch(/scrollWidth\s*-\s*document\.documentElement\.clientWidth/);
    expect(shared).toMatch(/scrollWidth\s*-\s*el\.clientWidth/);
    expect(shared).toMatch(/await overflowing\(page\)/);
    expect(shared).toMatch(/setViewportSize\(before\)/);
  });

  it("no file under e2e holds a second copy", () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files).toContain("e2e/console/messages.ts");
    const found = files.flatMap((f) => secondFitChecks(f, readSource(f)));
    expect(found).toEqual([]);
  });

  it("CONTROL: the detector goes red on the two copies origin/main held", () => {
    const boardCopy = `
export class P {
  async expectFitsAt320(where: string, controls: Locator[]): Promise<void> {
    await this.page.setViewportSize({ width: 320, height: 568 });
    const over = await this.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
  }
}
`;
    const messagesCopy = `
export async function expectFitsAt320(page: Page, where: string, controls: readonly Locator[]): Promise<void> {
  await page.setViewportSize({ width: 320, height: 568 });
  const sideways = await screen.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
}
`;
    expect(secondFitChecks("board.ts", boardCopy).length).toBeGreaterThan(0);
    expect(secondFitChecks("messages.ts", messagesCopy).length).toBeGreaterThan(0);
    // A delegating wrapper is clean.
    const wrapper = `
export function expectFitsAt320(page: Page, where: string, controls: readonly Locator[]): Promise<void> {
  return fitsAt320(page, region(page), where, controls);
}
`;
    expect(secondFitChecks("messages.ts", wrapper)).toEqual([]);
  });
});
