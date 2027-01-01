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
 *       and a helper's callers are judged where they load. A `test.step` is not a top: the step before it is read.
 *       (A page object's callback, `withScoreEntry(...)`, loads through `openScreen`, which waits for every control.)
 *   WHAT IT CANNOT SEE: a click that navigates and so starts a new page, followed by a press with no load line
 *   between (a click is taken as proof of life), and a load done inside a helper. Those are on review.
 *
 * Source is read through `readSource` (comments stripped). A line that already calls `live(` is a pass.
 */

const TARGET = /\.(selectOption|check|uncheck)\(/;
const LOAD = /\.(goto|reload|goBack|goForward)\(|\bwaitForURL\(|\bawait\s+(?:goto|open|visit|load)\w*\(|\.open\w*\(/;
const PROOF = /\b(live)\(|\.(fill|click|dblclick|press|pressSequentially|tap|setInputFiles|selectOption|check|uncheck)\(/;
const STEP = /\btest\.step\(/;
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
      if (TOP_OF_FUNCTION.test(t) && !STEP.test(t)) break;
    }
  }
  return hits;
}

/**
 * THE SAME FOR THE "PUBLISH TO PLAYERS" BUTTON (nightly 52153709890, Firefox).
 *
 * The server draws the button enabled, so `toBeEnabled` passes before React has the page, and a press made then is
 * never heard: no dialog, no error. A first `.click(` on it after a load must follow `live(button)` or an earlier
 * press. The button is known by its name in `getByRole("button", ...)`, by `launchButton()`, or by a name a
 * `const` / `let` in the same file gave to either. A press inside the dialog is not the button (the dialog is open
 * only because the page heard a press). Helpers that are known to load a page count as a load; a `toPass`
 * wrapper is read through.
 *   WHAT IT CANNOT SEE: an earlier click that started a new page (a click is taken as proof of life); a load inside a
 *   helper not named in PUBLISH_LOAD; a chain split over lines; a button handed to another file or function as an
 *   argument (`walk.press(publish, ...)` in e2e/publish-from-tee-times.ts); a press that is not `.click(`.
 */
const PUBLISH_BUTTON = /getByRole\(\s*"button",\s*\{\s*name:\s*(?:"|\/\^?)publish to players|\blaunchButton\(\)/i;
const IN_DIALOG = /dialog|\bbox\b|LaunchBox/i;
const PUBLISH_LOAD = /\bawait\s+(?:read|onHome|expectTournamentSays)\w*\(/;
const RETRY_WRAPPER = /\bexpect\(\s*async\s*\(\)\s*=>\s*\{\s*$/;

/** Line numbers (1-based, in the comment-stripped source) of a first press on Publish to players with no `live()`. */
export function unguardedFirstPublishPresses(src: string): number[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const held = new Set<string>();
  for (const line of lines) {
    const given = line.match(/\b(?:const|let)\s+(\w+)\s*=(.*)$/);
    if (given && PUBLISH_BUTTON.test(given[2]) && !IN_DIALOG.test(given[2])) held.add(given[1]);
  }
  const byName = [...held].map((name) => new RegExp("(?<![.\\w])" + name + "(?:\\.(?:first|last|nth|locator|filter)\\([^()]*\\))*\\.click\\("));
  const hits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const at = lines[i].indexOf(".click(");
    if (at < 0 || /\blive\(/.test(lines[i])) continue;
    const receiver = lines[i].slice(0, at);
    const direct = PUBLISH_BUTTON.test(receiver) && !IN_DIALOG.test(receiver);
    if (!direct && !byName.some((re) => re.test(lines[i]))) continue;
    for (let k = i - 1; k >= 0; k--) {
      const t = lines[k];
      if (t.trim() === "" || RETRY_WRAPPER.test(t)) continue;
      if (LOAD.test(t) || PUBLISH_LOAD.test(t)) {
        hits.push(i + 1);
        break;
      }
      if (PROOF.test(t) || TOP_OF_FUNCTION.test(t)) break;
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
    const nextStep = ['await page.goto("/x");', "});", 'await test.step("then", async () => {', 'await box.check();'].join("\n");
    expect(unguardedFirstPresses(nextStep)).toEqual([4]);
    const helper = ["async function pick(page) {", 'await page.getByLabel("A").selectOption("1");', "}", 'await page.goto("/x");'].join("\n");
    expect(unguardedFirstPresses(helper)).toEqual([]);
    const secondLoad = ['await page.goto("/x");', 'await page.getByLabel("T").fill("a");', 'await page.goto("/y");', 'await box.uncheck();'].join("\n");
    expect(unguardedFirstPresses(secondLoad)).toEqual([4]);
  });

  it("no spec presses Publish to players first after a load without live()", () => {
    const bad: string[] = [];
    for (const file of specFiles(E2E)) {
      const rel = relative(process.cwd(), file).replace(/\\/g, "/");
      const lines = unguardedFirstPublishPresses(readSource(rel));
      if (lines.length) bad.push(`${rel}: ${lines.join(", ")} (lines of the comment-stripped source)`);
    }
    expect(bad, "Publish to players pressed first after a load must follow `await live(button)` (e2e/live.ts, docs/claude/e2e-traps.md)").toEqual([]);
  });

  it("CONTROL: the Publish rule refuses a press that can be lost and passes a guarded one", () => {
    const load = 'await page.goto("/dashboard");';
    const named = 'page.getByRole("button", { name: "Publish to players" })';
    const racy = (...rest: string[]) => unguardedFirstPublishPresses([load, ...rest].join("\n"));
    expect(racy(`await ${named}.first().click();`)).toEqual([2]);
    // Enabled is what the server draws: it is not proof that the page is live.
    expect(racy(`const launch = ${named}.first();`, "await expect(launch).toBeEnabled();", "await launch.click();")).toEqual([4]);
    expect(racy("await home.launchButton().click();")).toEqual([2]);
    expect(racy("const go = home.launchButton();", "await go.click({ force: true });")).toEqual([3]);
    expect(racy('await page.getByRole("button", { name: /^publish to players$/i }).click();')).toEqual([2]);
    expect(racy(`const publish = ${named};`, "await expect(async () => {", "await publish.click();")).toEqual([4]);
    expect(unguardedFirstPublishPresses(['await read(page, "/dashboard", "x");', `await ${named}.click();`].join("\n"))).toEqual([2]);
    expect(racy(`await live(${named});`, `await ${named}.click();`)).toEqual([]);
    expect(racy(`const launch = ${named};`, "await live(launch);", "await launch.click();")).toEqual([]);
    expect(racy('await page.getByLabel("T").fill("a");', `await ${named}.click();`)).toEqual([]);
    // The press in the dialog, and another control altogether, are not this button.
    expect(racy('await dialog.getByRole("button", { name: "Publish to players" }).click();')).toEqual([]);
    expect(racy('await page.getByRole("button", { name: "Save" }).click();')).toEqual([]);
  });
});
