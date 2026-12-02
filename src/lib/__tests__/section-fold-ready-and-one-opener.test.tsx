import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { SectionFold } from "@/components/setup/SectionFold";
import { readSource } from "./source";

/**
 * B144. The fold is drawn open by the server and folds in a mount effect, so a browser test that reads or presses
 * its line first sees the server's "true" or loses the click. The line says `data-fold-ready` once the effect has
 * run, and `openFold` (e2e/console/index.ts) is the ONE opener that waits for it.
 */
describe("SectionFold says when it has settled", () => {
  it("draws no ready mark on the server, where no effect has run", () => {
    const html = renderToString(
      <SectionFold id="x" title="T" state="s" needsYou={false} openOnPhone={false}>
        <p>body</p>
      </SectionFold>,
    );
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain("data-fold-ready");
  });

  it("sets the mark only from state that the mount effect turns on", () => {
    const src = readSource("src", "components", "setup", "SectionFold.tsx");
    expect(src).toMatch(/data-fold-ready=\{ready \? "true" : undefined\}/);
    expect(src).toMatch(/useState\(false\)/);
    const effect = src.slice(src.indexOf("useEffect("));
    expect(effect.slice(0, effect.indexOf("[openOnPhone]"))).toMatch(/setReady\(true\)/);
    expect(src.match(/setReady\(/g)?.length).toBe(1);
  });
});

/**
 * B169. The class B144 fixed for SectionFold is wider than folds: any e2e code that READS `aria-expanded` and then
 * clicks loses the click when it lands before hydration. Every disclosure is opened through `openFold` (a section
 * fold) or `openDisclosure` (a menu, a round's head, a "customize" line), both in e2e/console/index.ts, which press
 * until the page says it is open. Nothing else in e2e/ may read the attribute to decide a press.
 */
const READS_ARIA_EXPANDED = /getAttribute\(\s*["']aria-expanded["']\s*\)/g;
export const countReads = (src: string): number => src.match(READS_ARIA_EXPANDED)?.length ?? 0;

/**
 * B172. `getAttribute` is one spelling of "read the state, then press". These are the others, each counted per statement
 * (source cut at `;`), none of them an assertion that merely waits for the state:
 *  (a) `toHaveAttribute("aria-expanded", ...)` made into a value: in an `if`/`while`/`try`, a ternary, `&&`/`||`/`!`,
 *      assigned or returned, or followed by `.catch(` / `.then(` / `.finally(`;
 *  (b) a selector that names the state, `[aria-expanded=false]` or `=true`, quoted or not, in a statement that is not an
 *      `expect(...)`, which is where a click follows it;
 *  (c) `ariaExpanded` read as a property (`el.ariaExpanded`, `{ ariaExpanded }`), as in an `evaluate`.
 */
const AS_A_VALUE =
  /(?:\b(?:if|while)\s*\(|\btry\s*\{|\b(?:const|let|var)\s+\w+\s*=|\breturn\b|[?&|!]\s*)[^\n]*\bexpect\b[^\n]*toHaveAttribute\(\s*["']aria-expanded["']/;
const THEN_OR_CATCH = /toHaveAttribute\(\s*["']aria-expanded["'][^;]*?\)\s*\.(?:catch|then|finally)\s*\(/;
const STATE_SELECTOR = /\[\s*aria-expanded\s*=\s*\\?["']?(?:true|false)\\?["']?\s*\]/;
const PROPERTY_READ = /\.ariaExpanded\b|\[\s*["']ariaExpanded["']\s*\]|\{\s*ariaExpanded\b/;
export const countOtherReads = (src: string): number =>
  src.split(";").filter((s) => AS_A_VALUE.test(s) || THEN_OR_CATCH.test(s) || (STATE_SELECTOR.test(s) && !/\bexpect\(/.test(s)) || PROPERTY_READ.test(s)).length;

/** The two openers live here and are the only place the attribute is read. */
const THE_OPENERS = "e2e/console/index.ts";

/**
 * Copies that could not be routed through an opener, with how many and why. The list may only SHRINK: a file leaves it
 * when converted, a count falls when a copy goes, nothing is added.
 */
export const EXEMPT: Readonly<Record<string, { reads: number; why: string }>> = {
  "e2e/expect-tournament-locks.ts": { reads: 1, why: "its bare landmark wait sits in the #1294 ratchet; converting lowers that ALLOWED entry (B168's guard file), so convert with it" },
  "e2e/player-journey.spec.ts": { reads: 1, why: "an open PR edits this spec; convert it once that PR merges" },
  "e2e/stages-scoring-setup.spec.ts": { reads: 2, why: "an open PR edits this spec; convert it once that PR merges" },
};

function e2eFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    return e.isDirectory() ? e2eFiles(p) : /\.(ts|tsx|mjs)$/.test(e.name) ? [p] : [];
  });
}

describe("one opener for a disclosure (B169)", () => {
  const files = e2eFiles("e2e");
  const reads = (f: string) => countReads(readSource(...f.split("/")));

  it("sees the whole of e2e/, not only the console page objects (control)", () => {
    expect(files).toEqual(
      expect.arrayContaining(["e2e/console/prizes.ts", "e2e/rounds-fixture.ts", "e2e/end-early.ts", "e2e/scenarios/d-spring-four-ball.spec.ts"]),
    );
    expect(files.length).toBeGreaterThan(200);
  });

  it("the matcher refuses today's real copies (control: lines as they stood on main at 4c32a43f)", () => {
    const today = [
      // e2e/rounds-fixture.ts, openRound
      '  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();',
      // e2e/end-early.ts
      '    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();',
      // e2e/organizer-championship.spec.ts
      '  if (!(await box.isVisible()) || (await header.getAttribute("aria-expanded")) !== "true") await header.click();',
      // e2e/organizer-rounds-screen.spec.ts
      '    if ((await r1.getAttribute("aria-expanded")) !== "true") await r1.click();',
    ];
    for (const line of today) expect(countReads(line), line).toBe(1);
    // an assertion on the attribute decides no press and is not refused
    expect(countReads('await expect(head).toHaveAttribute("aria-expanded", "true");')).toBe(0);
  });

  it("(a) refuses an aria-expanded assertion read into a branch, accepts the plain wait (control)", () => {
    const refused = [
      '  if (await expect(head).not.toHaveAttribute("aria-expanded", "true").then(() => true, () => false)) await head.click();',
      '  const shut = await expect(head).toHaveAttribute("aria-expanded", "false").then(() => true).catch(() => false);',
      '  try { await expect(head).toHaveAttribute("aria-expanded", "false", { timeout: 500 }); await head.click(); } catch {}',
      '  await expect(head).toHaveAttribute("aria-expanded", "false", { timeout: 500 }).catch(() => head.click());',
    ];
    for (const line of refused) expect(countOtherReads(line), line).toBe(1);
    const accepted = [
      'await expect(head).toHaveAttribute("aria-expanded", "true");',
      'await expect(head, "the fold stayed shut").toHaveAttribute("aria-expanded", "true", { timeout: 1_500 });',
      'await expect(page.locator("button[aria-expanded]").first()).toHaveAttribute("aria-expanded", "false");',
    ];
    for (const line of accepted) expect(countOtherReads(line), line).toBe(0);
  });

  it("(b) refuses a selector that names the state, accepts an assertion about it (control)", () => {
    const refused = [
      "await page.locator('[aria-expanded=false]').first().click();",
      'await page.locator("button[aria-expanded=true]").click();',
      'await page.locator(\'[aria-expanded="false"]\').first().click();',
      "const shut = card.locator('button[aria-expanded=\"false\"]');",
    ];
    for (const line of refused) expect(countOtherReads(line), line).toBe(1);
    const accepted = [
      'await expect(page.locator("[aria-expanded=false]")).toHaveCount(0);',
      'await openFold(card.locator("button[aria-expanded]").first());',
      'await openDisclosure(page.getByRole("button", { name: "More" }));',
    ];
    for (const line of accepted) expect(countOtherReads(line), line).toBe(0);
  });

  it("(c) refuses an evaluate that reads ariaExpanded, accepts the opener and an assertion (control)", () => {
    const refused = [
      "const open = await head.evaluate((el) => (el as HTMLElement).ariaExpanded === \"true\");",
      "const open = await page.evaluate(() => document.querySelector(\"#x\")!.ariaExpanded);",
      "const { ariaExpanded } = await head.evaluate((el) => el);",
    ];
    for (const line of refused) expect(countOtherReads(line), line).toBe(1);
    const accepted = [
      "await openFold(head);",
      'await expect(head).toHaveJSProperty("ariaExpanded", "true");',
      'await expect(head).toHaveAttribute("aria-expanded", "true");',
    ];
    for (const line of accepted) expect(countOtherReads(line), line).toBe(0);
  });

  it("nothing in e2e/ reads aria-expanded in those other spellings either, outside the openers", () => {
    const others = files.filter((f) => f !== THE_OPENERS && countOtherReads(readSource(...f.split("/"))) > 0);
    expect(others, "open it with openFold / openDisclosure from e2e/console").toEqual([]);
  });

  it("nothing in e2e/ reads aria-expanded to decide a press, except the openers and the exempt list", () => {
    const offenders = files.filter((f) => f !== THE_OPENERS && !(f in EXEMPT) && reads(f) > 0);
    expect(offenders, "open it with openFold / openDisclosure from e2e/console").toEqual([]);
  });

  it("the exempt list may only shrink: each entry still has exactly its reads, and a converted file leaves it", () => {
    for (const [f, { reads: n, why }] of Object.entries(EXEMPT)) {
      expect(why.length, f).toBeGreaterThan(10);
      expect(reads(f), `${f}: lower the count, or delete the entry once converted`).toBe(n);
    }
  });

  it("the openers wait for the ready mark and retry by state", () => {
    const src = readSource("e2e", "console", "index.ts");
    expect(src).toMatch(/data-fold-ready/);
    expect(src).toMatch(/export async function openDisclosure/);
    expect(src.match(/toPass\(/g)?.length).toBe(2);
    expect(reads(THE_OPENERS)).toBe(2);
  });
});
