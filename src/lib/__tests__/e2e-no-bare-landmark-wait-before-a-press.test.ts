import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * NO BARE LANDMARK WAIT RIGHT BEFORE A PRESS (backlog B108, process ledger slip 73).
 *
 * `await expect(page.locator("main")).toBeVisible()` followed by a `.fill(` or `.click(` proves the page is DRAWN,
 * not that it is HYDRATED: the next press can land on a page that is not interactive yet ("typing before load",
 * docs/claude/e2e-traps.md). Two batches of B108 replaced `networkidle` with exactly that and the gate refused both.
 *
 * Refused: a visibility wait on `main`, `body`, `h1`, `main h1` or an unnamed `getByRole("heading")` (any `.first()`,
 * any message argument) that is the LAST statement of a helper (the press is in the caller), or has a fill, click,
 * press, check, selectOption or type within the next four lines of the same block.
 * Fine: waiting on the very control that is pressed next (`toBeEnabled`), or on a heading with its name.
 *
 * Existing uses are a RATCHET: ALLOWED lists them by file and may only shrink (a new one fails; a fixed one must be
 * deleted from the list). Source is read through `readSource` (comments stripped).
 */

/** file -> how many bare waits it holds, measured on main. NEVER RAISE: lower as they are fixed. */
export const ALLOWED: Record<string, number> = {
  "e2e/bracket-sections.spec.ts": 1, // :106
  "e2e/club-course.spec.ts": 1, // :180
  "e2e/club-settings-tabs.spec.ts": 1, // :50
  "e2e/commentary.spec.ts": 2, // :67, :71
  "e2e/country-words.spec.ts": 1, // :92
  "e2e/course-cards-and-venues.spec.ts": 1, // :74
  "e2e/expect-tournament-locks.ts": 1, // :54
  "e2e/kind-change-asks-about-money.spec.ts": 1, // :44
  "e2e/knockout-opens-on-its-question.spec.ts": 1, // :51
  "e2e/rounds-fixture.ts": 1, // :213
  "e2e/rounds-panel.spec.ts": 1, // :49
  "e2e/rounds-timeline.spec.ts": 1, // :39
  "e2e/switched-off-services-answer-in-words.spec.ts": 1, // :130
  "e2e/tees-shut-once-frozen.spec.ts": 2, // :202, :209
  "e2e/the-draw-prints.spec.ts": 1, // :37
};

const PRESS = /\.(fill|click|dblclick|press|pressSequentially|check|uncheck|selectOption|type)\(/;
/**
 * The landmark: main / body / h1 (optionally `main h2` style is NOT one), or an unnamed heading, with an optional
 * `.first()`, and an optional message argument (`expect(x, "msg")`). Real shapes from B108 batches 1 and 2:
 *   await expect(page.locator("main").first()).toBeVisible();
 *   await expect(page.locator("h1").first(), `${path} has not drawn its heading`).toBeVisible({ timeout: 20_000 });
 *   await expect(page.getByRole("heading", { level: 1 }).first(), `...`).toBeVisible(...);
 */
const BARE =
  /^await expect\(\s*[\w.]+\.(?:locator\(\s*["'`](?:main|body|h1|main h[1-3])["'`]\s*\)|getByRole\(\s*["'`]heading["'`]\s*(?:,\s*\{\s*level:\s*\d\s*\}\s*)?\))(?:\.first\(\))?\s*(?:,.*?)?\)\.toBeVisible\(/;

/**
 * Line numbers (1-based) of bare landmark waits that come BEFORE A PRESS: the next statement presses something, or
 * the wait is the LAST statement of a helper (`open(page, path)` / `goto`), so the press is in the caller.
 */
export function bareWaits(src: string): number[] {
  const lines = src.split("\n");
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!BARE.test(lines[i].trim())) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    if (j < lines.length && (lines[j].trim() === "}" || lines[j].trim() === "};")) {
      hits.push(i + 1);
      continue;
    }
    // The next four lines of code, up to the end of the block: a press there lands on the page just waited for.
    let next = "";
    let seen = 0;
    for (let k = j; k < lines.length && seen < 4; k++) {
      const t = lines[k].trim();
      if (t === "") continue;
      if (t.startsWith("}")) break;
      next += t + " ";
      seen++;
    }
    if (PRESS.test(next)) hits.push(i + 1);
  }
  return hits;
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? tsFiles(p) : e.name.endsWith(".ts") ? [p] : [];
  });
}

describe("no bare landmark wait before a press", () => {
  it("CONTROL: refuses a landmark wait then a press", () => {
    for (const lm of [
      'page.locator("main")',
      'page.locator("body")',
      'page.locator("h1")',
      'page.getByRole("heading", { level: 1 })',
      'page.getByRole("heading")',
    ]) {
      const src = `  await expect(${lm}).toBeVisible({ timeout: 30_000 });\n  await page.getByLabel("Name").fill("zz-x");\n`;
      expect(bareWaits(src), lm).toEqual([1]);
    }
    expect(
      bareWaits(`await expect(page.locator("main")).toBeVisible();\n\nawait page\n  .getByRole("button")\n  .click();\n`),
    ).toEqual([1]);
  });

  it("CONTROL: refuses the three real B108 shapes (.first(), a message argument, the last line of a helper)", () => {
    // #1289 first head: the wait ends the helper; the press is in the caller.
    expect(
      bareWaits(`async function openToday(page: Page) {\n  await page.goto(\`/me\`);\n  await expect(page.locator("main h1").first(), "/me has not drawn its heading").toBeVisible();\n}\n`),
    ).toEqual([3]);
    // #1293 first head: message argument with a template string and a timeout.
    expect(
      bareWaits(`async function open(page: Page, path: string) {\n  await page.goto(path);\n  await expect(page.locator("h1").first(), \`\${path} has not drawn its heading\`).toBeVisible({ timeout: 20_000 });\n}\n`),
    ).toEqual([3]);
    expect(
      bareWaits(`  await expect(page.getByRole("heading", { level: 1 }).first(), \`\${path} x\`).toBeVisible({ timeout: 20_000 });\n  expect(new URL(page.url()).pathname, "m").toBe(path);\n  const gotIt = page.getByRole("button", { name: "Got it" });\n  if (await gotIt.count()) await gotIt.click();\n`),
    ).toEqual([1]);
    // A press well past the wait, behind the end of the block, is not this wait's.
    expect(bareWaits(`await expect(page.locator("main")).toBeVisible();\n});\ntest("b", async () => {\n  await a.click();\n`)).toEqual([]);
  });

  it("CONTROL: passes a wait on the enabled control, a named heading, or no press after", () => {
    expect(
      bareWaits(
        `await expect(page.getByRole("button", { name: "Save" })).toBeEnabled();\nawait page.getByRole("button", { name: "Save" }).click();\n`,
      ),
    ).toEqual([]);
    expect(
      bareWaits(
        `await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();\nawait page.getByRole("button").click();\n`,
      ),
    ).toEqual([]);
    expect(
      bareWaits(`await expect(page.locator("main")).toBeVisible();\nawait expect(page.getByText("x")).toBeVisible();\n`),
    ).toEqual([]);
  });

  it("e2e/** holds no bare landmark wait before a press beyond the ratchet", () => {
    const found: Record<string, number> = {};
    const where: Record<string, number[]> = {};
    for (const f of tsFiles(join(process.cwd(), "e2e"))) {
      const rel = relative(process.cwd(), f).split("\\").join("/");
      const hits = bareWaits(readSource(rel));
      if (hits.length) {
        found[rel] = hits.length;
        where[rel] = hits;
      }
    }
    const over = Object.entries(found).filter(([k, n]) => n > (ALLOWED[k] ?? 0));
    expect(
      over.map(([k]) => `${k}:${where[k].join(",")}`),
      "a bare landmark wait before a press: wait on the control you press (toBeEnabled) instead",
    ).toEqual([]);
    const under = Object.entries(ALLOWED).filter(([k, n]) => (found[k] ?? 0) < n);
    expect(under, "fixed: lower ALLOWED").toEqual([]);
  });
});
