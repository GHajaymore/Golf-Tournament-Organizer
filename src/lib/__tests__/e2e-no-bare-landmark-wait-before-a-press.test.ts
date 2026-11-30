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
 * Refused: a visibility wait on `main`, `body`, `h1` or an unscoped `getByRole("heading")` (no name, at most a
 * level), whose NEXT statement in the same block is a fill, click, press, check, selectOption or type.
 * Fine: waiting on the very control that is pressed next (`toBeEnabled`), or on a heading with its name.
 *
 * Existing uses are a RATCHET: ALLOWED lists them by file and may only shrink (a new one fails; a fixed one must be
 * deleted from the list). Source is read through `readSource` (comments stripped).
 */

/** file -> how many bare waits it holds, measured on main. NEVER RAISE: lower as they are fixed. */
export const ALLOWED: Record<string, number> = {};

const PRESS = /\.(fill|click|dblclick|press|pressSequentially|check|uncheck|selectOption|type)\(/;
const BARE =
  /^await expect\(\s*[\w.]+\.(?:locator\(\s*["'`](?:main|body|h1)["'`]\s*\)|getByRole\(\s*["'`]heading["'`]\s*(?:,\s*\{\s*level:\s*\d\s*\}\s*)?\))\s*\)\.toBeVisible\(/;

/** Line numbers (1-based) of bare landmark waits whose next statement presses something. */
export function bareWaits(src: string): number[] {
  const lines = src.split("\n");
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!BARE.test(lines[i].trim())) continue;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    let next = "";
    for (let k = j; k < lines.length && k < j + 6; k++) {
      next += lines[k].trim() + " ";
      if (lines[k].includes(";")) break;
    }
    if (PRESS.test(next.split(";")[0])) hits.push(i + 1);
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
