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
  "e2e/expect-tournament-locks.ts": 1, // :54
  "e2e/kind-change-asks-about-money.spec.ts": 1, // :44 (caller goes on to press through chooseGolfClub)
  "e2e/rounds-panel.spec.ts": 1, // :49 (caller presses with head().click())
  "e2e/knockout-opens-on-its-question.spec.ts": 1, // :51
  "e2e/rounds-fixture.ts": 1, // :213
  "e2e/switched-off-services-answer-in-words.spec.ts": 1, // :130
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
    const line = lines[i].trim();
    // A wait on the URL alone (`waitForURL`, often `.catch`ed) that ends a helper after a pathname check.
    const e = nextIndex(lines, i + 1);
    const urlOnly =
      /^await page\.waitForURL\(/.test(line) && e >= 0 && /^expect\(new URL\(/.test(lines[e].trim()) && endsBlock(lines, e + 1);
    if (!BARE.test(line) && !urlOnly) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    if (urlOnly || (j < lines.length && endsBlock(lines, j))) {
      if (helperIsSafe(lines, i)) continue;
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
    // A press, or a `.count()` read (`if (await x.count()) ...`): both act on the page before it is known alive.
    const firstTwo = [j, nextIndex(lines, j + 1)].map((k) => (k < 0 ? "" : lines[k])).join(" ");
    if (PRESS.test(next) || /\.count\(\)/.test(firstTwo)) hits.push(i + 1);
  }
  return hits;
}

/**
 * `await name(...)` that may be looked through: a helper declared in this file whose body does not press, on a
 * statement that does not itself end in a press (`await head().click()` is a press, whatever comes before it).
 */
function isQuietHelperCall(lines: string[], line: string): boolean {
  const t = line.trim();
  const m = /^await\s+(?!expect\b)(\w+)\(/.exec(t);
  if (!m || PRESS.test(t)) return false;
  const decl = lines.findIndex((l) => new RegExp(`(?:function\\s+${m[1]}\\s*\\(|const\\s+${m[1]}\\s*=\\s*(?:async\\s*)?\\()`).test(l));
  if (decl < 0) return true; // imported (`centre`, a scroll): taken as quiet unless the statement itself presses
  for (let k = decl + 1; k < lines.length; k++) {
    const b = lines[k].trim();
    if (b === "}" || b === "};") return true;
    if (PRESS.test(b)) return false;
  }
  return false;
}

/** `const x = page.locator(...)` / `getBy...` / a locator helper call: a binding only, no await and no action. */
function isLocatorOnly(line: string): boolean {
  const t = line.trim();
  return /^const\s+\w+\s*=\s*[^=]/.test(t) && t.endsWith(";") && !/\bawait\b/.test(t) && !PRESS.test(t);
}

function nextIndex(lines: string[], from: number): number {
  for (let k = from; k < lines.length; k++) if (lines[k].trim() !== "") return k;
  return -1;
}

function nextCode(lines: string[], from: number): string {
  const k = nextIndex(lines, from);
  return k < 0 ? "" : lines[k].trim();
}

/** True when the first code line at/after `from` closes a helper body (`}` or `};`). */
function endsBlock(lines: string[], from: number): boolean {
  const t = nextCode(lines, from);
  return t === "}" || t === "};";
}

/**
 * The wait ends a helper, so the press is in the caller. The helper is SAFE when it is declared in this file and
 * EVERY `await name(` call is followed by an `expect` on specific content; a call followed by a press, by anything
 * else, or no call at all in the file, leaves it a hit.
 */
function helperIsSafe(lines: string[], at: number): boolean {
  let name = "";
  let decl = -1;
  for (let k = at; k >= 0; k--) {
    const m = /(?:function\s+(\w+)\s*\(|const\s+(\w+)\s*=\s*(?:async\s*)?\()/.exec(lines[k]);
    if (m) {
      name = m[1] ?? m[2];
      decl = k;
      break;
    }
  }
  if (!name) return false;
  const call = new RegExp(`\\bawait\\s+${name}\\(`);
  let calls = 0;
  for (let k = 0; k < lines.length; k++) {
    if (k === decl || !call.test(lines[k])) continue;
    calls++;
    // Another bare helper call straight after (`await openPhone(); await openBoard();`) is looked through.
    // A plain locator declaration (`const x = flightCard(page, "A");`: no await, no action) is looked through too.
    let n = nextIndex(lines, k + 1);
    for (let hop = 0; hop < 4 && n >= 0 && (isQuietHelperCall(lines, lines[n]) || isLocatorOnly(lines[n])); hop++)
      n = nextIndex(lines, n + 1);
    const after = n < 0 ? "" : lines[n].trim();
    if (!/^(?:await\s+)?expect(?:\.poll)?\(/.test(after) || BARE.test(after)) return false;
  }
  return calls > 0;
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
      bareWaits("async function open(page: Page, path: string) {\n  await page.goto(path);\n  await expect(page.locator(\"h1\").first(), `${path} has not drawn its heading`).toBeVisible({ timeout: 20_000 });\n}\n"),
    ).toEqual([3]);
    expect(
      bareWaits("  await expect(page.getByRole(\"heading\", { level: 1 }).first(), `${path} x`).toBeVisible({ timeout: 20_000 });\n  expect(new URL(page.url()).pathname, \"m\").toBe(path);\n  const gotIt = page.getByRole(\"button\", { name: \"Got it\" });\n  if (await gotIt.count()) await gotIt.click();\n"),
    ).toEqual([1]);
    // Count-read shape (boards-by-the-rules at 443573a0): the page is read before it is known alive.
    expect(
      bareWaits(`  await expect(page.locator("main").first()).toBeVisible();\n  const tables = page.locator("main table");\n  const n = await tables.count();\n  if (n === 0) return null;\n`),
    ).toEqual([1]);
    // URL-only wait ending a helper (one-name-in-play at e444ac09), the caller presses.
    const urlOnly = `async function open(page: Page, path: string) {\n  await page.goto(path);\n  await page.waitForURL((u) => u.pathname === path).catch(() => {});\n  expect(new URL(page.url()).pathname).toBe(path);\n}\nawait open(page, "/a");\nawait page.getByLabel("x").fill("y");\n`;
    expect(bareWaits(urlOnly)).toEqual([3]);
    // A press well past the wait, behind the end of the block, is not this wait's.
    expect(bareWaits(`await expect(page.locator("main")).toBeVisible();\n});\ntest("b", async () => {\n  await a.click();\n`)).toEqual([]);
  });

  it("CONTROL: the call-site rule - a helper ending in a landmark wait is safe only when EVERY caller expects", () => {
    const helper = `async function openToday(page: Page) {\n  await page.goto("/me");\n  await expect(page.locator("main h1").first(), "m").toBeVisible();\n}\n`;
    const expecting = `${helper}await openToday(page);\nawait expect(page.getByText("Today")).toBeVisible();\nawait openToday(p2);\nawait expect.poll(() => n).toBe(1);\n`;
    expect(bareWaits(expecting)).toEqual([]);
    expect(bareWaits(`${expecting}await openToday(p3);\nawait p3.getByRole("button").click();\n`)).toEqual([3]);
    expect(bareWaits(helper), "no caller in the file proves nothing").toEqual([3]);
    // #1293 3b3ba28c knockout-flights-adjust: a locator-only declaration sits between the call and the expect.
    const withConst = `${helper}await openToday(page);\nconst after = flightCard(page, "A");\nawait expect(after.locator("summary"), "m").toBeVisible({ timeout: 20_000 });\nawait after.locator("summary").click();\n`;
    expect(bareWaits(withConst)).toEqual([]);
    // A helper called in between that itself presses (kind-change: chooseGolfClub) is never looked through.
    const pressing = `async function chooseGolfClub(page: Page) {\n  await page.getByRole("radio").click();\n}\n`;
    expect(bareWaits(`${helper}${pressing}await openToday(page);\nawait chooseGolfClub(page);\nawait expect(x).toBeVisible();\n`)).toEqual([3]);
    // A statement ending in a press is a press, whatever comes before it (rounds-panel: head().click()).
    expect(bareWaits(`${helper}const head = () => page.locator("summary");\nawait openToday(page);\nawait head().click();\nawait expect(x).toBeVisible();\n`)).toEqual([3]);
    // ...but a declaration that awaits or acts is not looked through.
    expect(bareWaits(`${helper}await openToday(page);\nconst n = await rows.count();\nawait expect(x).toBeVisible();\n`)).toEqual([3]);
    expect(bareWaits(`${helper}await openToday(page);\nconst r = await page.getByRole("button").click();\nawait expect(x).toBeVisible();\n`)).toEqual([3]);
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
