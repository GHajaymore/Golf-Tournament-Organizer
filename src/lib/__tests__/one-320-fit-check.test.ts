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
  // Delegating is USING the shared check: its promise awaited or returned, because it asserts inside. A mention, a
  // reference or a bare call whose promise is dropped asserts nothing.
  if (def && !/(?:\bawait|\breturn|=>)\s+[\w$.]*\bfitsAt320\s*\(/.test(def[1])) {
    out.push(`${file}: defines expectFitsAt320 without delegating to ${SHARED}`);
  }
  for (const name of droppedFitCalls(code)) {
    out.push(`${file}: calls ${name}(...) without awaiting or returning it, so nothing asserts`);
  }
  return out;
}

/** Calls of the fit check whose result is dropped: not awaited, not returned, so nothing is asserted. */
export function droppedFitCalls(code: string): string[] {
  const out: string[] = [];
  const call = /(?<![\w$])(expectFitsAt320|fitsAt320)\s*\(/g;
  for (let m = call.exec(code); m; m = call.exec(code)) {
    const before = code.slice(0, m.index);
    if (/(?:function|async)\s+$/.test(before)) continue; // a definition
    const after = code.slice(m.index + m[0].length);
    if (/\n[ \t]*$/.test(before) && /^[^)]*\)\s*(?::[^{;=]*)?\{/.test(after)) continue; // a method definition
    const chain = before.replace(/[\w$.?]*$/, "");
    if (!/(?:\bawait|\breturn|=>)\s+$/.test(chain)) out.push(m[1]);
  }
  return out;
}

/**
 * A sideways-scroll MEASUREMENT, wherever it sits and however the viewport was set (a literal, a variable, a helper):
 * any code line reading `scrollWidth`, or the document's `clientWidth`. Counted per file, so a renamed copy of the
 * fit check cannot hide behind a width that is not written as `width: 320`.
 */
export function measuringLines(code: string): number {
  return code.split("\n").filter((l) => /scrollWidth|documentElement\.clientWidth/.test(l)).length;
}

/**
 * Specs that measured the page sideways before the shared check existed (swept from main at 085f8d21), each at the
 * viewport it chose. The list may only SHRINK: a file may not measure more than its cap, and a cap above what the
 * file now holds is refused too, so the list is lowered when a site moves to `expectFitsAt320`. A new file is never
 * added: it calls the shared check.
 */
export const EXEMPT_MEASURING: Record<string, number> = {
  "e2e/bracket-sections.spec.ts": 2,
  "e2e/casual-round.spec.ts": 3,
  "e2e/clubhouse-and-event-page.spec.ts": 1,
  "e2e/console-sweep.ts": 4,
  "e2e/dialog.spec.ts": 2,
  "e2e/event-setup-calm.spec.ts": 1,
  "e2e/every-text-box.spec.ts": 1,
  "e2e/faq-blocks.spec.ts": 1,
  "e2e/final-report.spec.ts": 1,
  "e2e/fixture-states.spec.ts": 1,
  "e2e/interest.spec.ts": 1,
  "e2e/knockout-opens-on-its-question.spec.ts": 1,
  "e2e/landing-legible.spec.ts": 1,
  "e2e/layout.spec.ts": 10,
  "e2e/league.spec.ts": 2,
  "e2e/lifecycle-menu.spec.ts": 1,
  "e2e/lifecycle-stepper.spec.ts": 1,
  "e2e/my-season.spec.ts": 1,
  "e2e/offline.spec.ts": 2,
  "e2e/organizer-cup.spec.ts": 1,
  "e2e/organizer-knockout-report.spec.ts": 1,
  "e2e/organizer-medal.spec.ts": 1,
  "e2e/print-kit-fits.spec.ts": 1,
  "e2e/print-kit.spec.ts": 1,
  "e2e/report-rich.spec.ts": 1,
  "e2e/roster.spec.ts": 2,
  "e2e/rounds-panel.spec.ts": 1,
  "e2e/rounds-timeline.spec.ts": 1,
  "e2e/scenarios/a-society-stableford.spec.ts": 1,
  "e2e/scenarios/b-better-ball.spec.ts": 1,
  "e2e/scenarios/c-club-championship.spec.ts": 1,
  "e2e/scenarios/d-spring-four-ball.spec.ts": 1,
  "e2e/scenarios/e-matchplay-knockout.spec.ts": 1,
  "e2e/scenarios/f-foursomes-and-four-ball.spec.ts": 1,
  "e2e/scenarios/g-stableford-league.spec.ts": 1,
  "e2e/scenarios/h-nine-hole-league.spec.ts": 1,
  "e2e/scenarios/i-two-course-open.spec.ts": 1,
  "e2e/scenarios/j-flighted-net-medal.spec.ts": 1,
  "e2e/scenarios/k-match-play-league.spec.ts": 1,
  "e2e/seasons.spec.ts": 1,
  "e2e/team-cup.spec.ts": 1,
};
/** The sum of the list above; lowered with it, never raised. */
export const EXEMPT_TOTAL_CAP = 60;

/** What is wrong with one file's sideways measuring, as sentences; empty when it is within its exemption. */
export function unexemptMeasuring(file: string, source: string): string[] {
  if (file === SHARED) return [];
  const n = measuringLines(stripComments(source));
  const cap = EXEMPT_MEASURING[file] ?? 0;
  if (n > cap) return [`${file}: ${n} sideways-scroll measurement line(s), ${cap} allowed; call expectFitsAt320 from ${SHARED}`];
  return [];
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

  it("no file measures the page sideways beyond its exemption, whatever the viewport code looks like", () => {
    const found = files.flatMap((f) => unexemptMeasuring(f, readSource(f)));
    expect(found).toEqual([]);
  });

  it("the exempt list only shrinks: each cap is exactly what the file holds, and every file is still there", () => {
    const stale = Object.entries(EXEMPT_MEASURING).flatMap(([f, cap]) => {
      if (!files.includes(f)) return [`${f}: no longer exists; remove it from EXEMPT_MEASURING`];
      const n = measuringLines(readSource(f));
      return n === cap ? [] : [`${f}: holds ${n} measuring line(s), the list says ${cap}; lower the list`];
    });
    expect(stale).toEqual([]);
    expect(Object.values(EXEMPT_MEASURING).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(EXEMPT_TOTAL_CAP);
    expect(EXEMPT_MEASURING[SHARED]).toBeUndefined();
  });

  it("every use of the shared check awaits or returns it", () => {
    for (const f of files) expect(droppedFitCalls(readSource(f)), f).toEqual([]);
  });

  it("CONTROL: a renamed copy at a variable width, and a bare mention, both go red", () => {
    const renamed = `
const W = 320;
export async function assertNoSidewaysScroll(page: Page) {
  await page.setViewportSize({ width: W, height: 568 });
  const d = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(d).toBeLessThanOrEqual(0);
}
`;
    expect(unexemptMeasuring("e2e/zz-scratch.spec.ts", renamed).length).toBeGreaterThan(0);
    // An exempt file that grows a second site is refused too.
    expect(unexemptMeasuring("e2e/interest.spec.ts", `${renamed}\n${renamed}`).length).toBeGreaterThan(0);
    const mention = `
export function expectFitsAt320(page: Page, where: string, controls: readonly Locator[]): Promise<void> {
  const unused = fitsAt320;
  fitsAt320(page, region(page), where, controls);
  return Promise.resolve();
}
`;
    expect(secondFitChecks("e2e/console/x.ts", mention).length).toBeGreaterThan(0);
    expect(droppedFitCalls("fitsAt320(page, a, b, []);")).toEqual(["fitsAt320"]);
    expect(droppedFitCalls("async function f() { await board.expectFitsAt320('x', []); return fitsAt320(p, r, w, c); }")).toEqual([]);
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
