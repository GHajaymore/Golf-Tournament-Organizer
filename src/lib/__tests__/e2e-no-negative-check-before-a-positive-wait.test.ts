import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * NO NEGATIVE CHECK STRAIGHT AFTER A NAVIGATION (backlog B168; QA gate 1 of #1296, the third B108 batch in a row).
 *
 * `toHaveCount(0)`, `.not.toContainText`, `.not.toBeVisible`, `expect(await x.innerText()).not.toMatch(...)` pass on a
 * blank, loading or wrong page: nothing was there to be absent. After a `goto`, a `reload`, or an `open()`-style helper
 * the page must first be shown to have DRAWN ITS OWN CONTENT (a positive wait the following step relies on), and only
 * then may it be asked what is NOT there.
 *
 * Refused: a negative check whose nearest preceding wait, since the last navigation of the same page in the same
 * test, is absent or a bare landmark (`main`, `body`, a nameless heading, a `nav`: every screen has one).
 * Counts as a positive wait: a non-negated web-first assertion on specific content (`toBeVisible`, `toContainText`,
 * `toHaveCount(n>=1)`, ...), a `waitFor`, a press (`click`, `fill`, ... auto-wait for the control), or a `ready`
 * locator handed to the `open()` helper itself (`open(page, "/me", page.getByRole("heading", { name }))`).
 *
 * A light, line-based scan in the style of e2e-no-bare-landmark-wait-before-a-press.test.ts; source is read through
 * `readSource`. It pins the guarantee (something specific was waited for) and not one expression. Helper BODIES are
 * not followed: a helper that ends in a navigation is a navigation at its call sites.
 *
 * Existing uses are a RATCHET: EXEMPT lists them by file and may only shrink.
 */

/** file -> how many such checks it holds, measured on main. NEVER RAISE: lower as they are fixed. */
export const EXEMPT: Record<string, number> = {
  "e2e/a-guest-takes-full-part.spec.ts": 3,
  "e2e/a-new-device-is-confirmed.spec.ts": 1,
  "e2e/a-tie-at-the-cut.spec.ts": 2,
  "e2e/account.spec.ts": 2,
  "e2e/announcements.spec.ts": 1,
  "e2e/casual-round-kept.spec.ts": 2,
  "e2e/casual-round.spec.ts": 3,
  "e2e/club-staff.spec.ts": 1,
  "e2e/code-event-no-mobile.spec.ts": 2,
  "e2e/commentary.spec.ts": 4,
  "e2e/completed-offers-refuse-in-words.spec.ts": 2,
  "e2e/day-of-field-changes.spec.ts": 2, // an open PR's file: not touched here
  "e2e/draws-and-play-offs.spec.ts": 3,
  "e2e/expect-tournament-locks.ts": 2,
  "e2e/field-changes-after-the-draw.spec.ts": 1,
  "e2e/interclub-league.spec.ts": 2,
  "e2e/knockout-opens-on-its-question.spec.ts": 2,
  "e2e/layout.spec.ts": 2,
  "e2e/league.spec.ts": 3,
  "e2e/lifecycle-menu.spec.ts": 2,
  "e2e/lifecycle-stepper.spec.ts": 1,
  "e2e/locked-setup-refuses-in-words.spec.ts": 2,
  "e2e/locked-sides-refuse-in-words.spec.ts": 1,
  "e2e/match-kept-by.spec.ts": 2,
  "e2e/members.spec.ts": 1,
  "e2e/messages-to-a-flight.spec.ts": 3,
  "e2e/my-season.spec.ts": 5,
  "e2e/no-handicap-net-round.spec.ts": 2,
  "e2e/old-setting-up-rows-keep-their-word.spec.ts": 2,
  "e2e/organizer-championship.spec.ts": 4,
  "e2e/organizer-knockout.spec.ts": 1,
  "e2e/organizer-stableford.spec.ts": 2,
  "e2e/organizer.spec.ts": 2,
  "e2e/play-suspended.spec.ts": 4,
  "e2e/player.spec.ts": 1,
  "e2e/pot-on-the-scores.spec.ts": 1,
  "e2e/print-kit.spec.ts": 3,
  "e2e/prizes.spec.ts": 1,
  "e2e/refused-prize-amount-never-says-saved.spec.ts": 1,
  "e2e/roster-handicap-and-field.spec.ts": 1,
  "e2e/roster.spec.ts": 1, // an open PR's file: not touched here
  "e2e/round-code-certify-and-result.spec.ts": 1,
  "e2e/round-day.spec.ts": 3,
  "e2e/round-handicap.spec.ts": 1,
  "e2e/rounds-and-formats.spec.ts": 1, // an open PR's file: not touched here
  "e2e/rounds-locked-once.spec.ts": 1,
  "e2e/rounds-panel.spec.ts": 1,
  "e2e/scenarios/c-club-championship.spec.ts": 2,
  "e2e/secretary-copy-last-event.spec.ts": 1,
  "e2e/setup-checklist-outlives-the-field.spec.ts": 1,
  "e2e/side-bet-named-winner.spec.ts": 1,
  "e2e/skins-pot.spec.ts": 1,
  "e2e/status-casual.spec.ts": 2,
  "e2e/status-knockout-flights.spec.ts": 1, // an open PR's file: not touched here
  "e2e/status-stroke.spec.ts": 1,
  "e2e/team-cup.spec.ts": 1,
  "e2e/tournaments-copied-switched-deleted.spec.ts": 1,
};
/** The total on the day this guard landed (114 found on main, 11 fixed in the same PR). It may only fall. */
export const EXEMPT_CEILING = 103;

const PRESS = /\.(fill|click|dblclick|press|pressSequentially|check|uncheck|selectOption|type|setInputFiles)\(/;
const NAV = /\.(goto|reload|goBack|goForward)\(/;
const BARE_LOC = /(?:locator\(\s*["'`](?:main|body|html|nav[^)]*|h1|main h[1-3])["'`]\s*\)|getByRole\(\s*["'`](?:heading|navigation|main)["'`]\s*(?:,\s*\{\s*level:\s*\d\s*\}\s*)?\))/;
const POSITIVE_MATCHER =
  /\.(toBeVisible|toBeEnabled|toBeAttached|toContainText|toHaveText|toHaveValue|toBeChecked|toBeEditable|toHaveAttribute|toHaveClass|toHaveCSS|toBeFocused|toHaveJSProperty)\(/;

/** Statements: lines joined until one ends in `;`, `{` or `}`. */
function statements(src: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let buf = "";
  let start = 0;
  src.split("\n").forEach((raw, i) => {
    const t = raw.trim();
    if (!t) return;
    if (!buf) start = i + 1;
    buf += (buf ? " " : "") + t;
    if (/[;{}]$/.test(t) || /^\)/.test(t) && /;$/.test(t)) {
      out.push({ line: start, text: buf });
      buf = "";
    }
  });
  if (buf) out.push({ line: start, text: buf });
  return out;
}

/** The page a statement is about: `page.goto`, `open(member, ...)`, `expect(member.locator(...))`. */
function subject(text: string): string {
  // `page.goto(...)`, `member.reload()`: the receiver is the page, not the first word of the argument.
  const recv = /^(?:await\s+)?(?!expect\b)(\w+)\.\w+\(/.exec(text);
  if (recv) return recv[1];
  const m =
    /^(?:await\s+)?(?:expect(?:\.poll)?\(\s*(?:await\s+)?|(?:[\w.]+\.)?\w+\(\s*)?(?:\(\)\s*=>\s*)?(\w+)/.exec(text);
  return m ? m[1] : "";
}

/** `.not.toMatch` and friends compare a VALUE; `toHaveCount(0)`, `toBeHidden`, `.not.toBeVisible` ask a LOCATOR. */
const VALUE_NEG =
  /\.not\.(?:toMatch|toContain|toBe|toEqual|toStrictEqual|toBeNull|toBeTruthy|toBeFalsy|toBeUndefined|toHaveLength|toContainEqual)\(/;
const INLINE_READ = /expect\(\s*(?:\(\s*)?await\s+[^;]*\.(?:innerText|textContent|allInnerTexts|allTextContents|inputValue)\(/;

function isNegative(t: string): boolean {
  if (!/\bexpect(?:\.poll)?\(/.test(t) || /\.(?:toHaveURL|toHaveTitle)\(/.test(t)) return false; // a URL is not content
  // A one-shot read of a count, compared with zero: nothing to retry on.
  if (/expect\(\s*await\s+[^;]*\.count\(\)\s*\)\.(?:toBe|toEqual|toStrictEqual|toHaveLength)\(\s*0\s*\)/.test(t)) return true;
  // A value compared (a prisma row, a path, a list) is no page read unless the page text was read inline.
  if (VALUE_NEG.test(t)) return INLINE_READ.test(t);
  return /\.not\./.test(t) || /\.toHaveCount\(\s*0\s*\)/.test(t) || /\.toBeHidden\(/.test(t);
}

function isPositive(t: string): boolean {
  if (/\.waitFor(?:Selector|Function)?\(/.test(t) && !/waitForURL|waitForLoadState|waitForTimeout/.test(t)) return true;
  if (PRESS.test(t) && /\bawait\b/.test(t)) return true;
  if (/^await\s+expect[A-Z]\w*\(/.test(t)) return true; // expectNamesWhole(page): an assertion helper looks at the page
  if (!/^await\s+expect(?:\.poll)?\(|^expect\.poll\(/.test(t)) return false;
  if (isNegative(t) || /\.not\./.test(t)) return false;
  // `toHaveURL` retries until the redirect lands: the page it names has arrived (a wait, though not on content).
  if (/\.toHaveURL\(/.test(t)) return true;
  const count = /\.toHaveCount\(\s*([1-9]\d*)\s*\)/.test(t);
  if (!count && !POSITIVE_MATCHER.test(t) && !/^await\s+expect\.poll\(/.test(t)) return false;
  // A landmark every screen has proves the page is up, not that its content is: not a positive wait here.
  const arg = t.slice(t.indexOf("(") + 1);
  // Only a visibility/attachment wait can be bare: a text, value or count wait on `main` is about its content.
  const target = arg.split(/\)\s*\.to[A-Z]/)[0] ?? arg;
  if (/\.(?:toBeVisible|toBeAttached)\(/.test(t) && BARE_LOC.test(target) && !/\bname\s*:/.test(target)) return false;
  return true;
}

/**
 * Line numbers (1-based) of negative checks that come after a navigation with no positive wait on that page between.
 * `navHelpers` are names declared in the file (or known) that navigate; `open`/`goto*` always do.
 */
export function vacuousNegatives(src: string): number[] {
  const stmts = statements(src);
  const helpers = new Set<string>(["open"]);
  // A function declared in this file whose body goes to a URL is a navigation at its call sites.
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /(?:function\s+(\w+)\s*\(|const\s+(\w+)\s*=\s*(?:async\s*)?\()/.exec(lines[i]);
    if (!m) continue;
    const name = m[1] ?? m[2];
    const indent = /^\s*/.exec(lines[i])![0].length;
    for (let k = i + 1; k < lines.length; k++) {
      const ind = /^\s*/.exec(lines[k])![0].length;
      if (lines[k].trim() && ind <= indent && /^[}\]]/.test(lines[k].trim())) break;
      if (NAV.test(lines[k])) {
        helpers.add(name);
        break;
      }
    }
  }
  const call = new RegExp(`^(?:await\\s+)?(?:${[...helpers].join("|")}|goto\\w*)\\(`);
  const stale = new Map<string, number>(); // page -> line of the navigation still awaiting a positive wait
  // Every name this file ever navigates (`page`, `member`, `v`): a positive wait on one never clears another's.
  const known = new Set<string>(["page"]);
  for (const { text } of stmts) {
    if ((NAV.test(text) || call.test(text)) && /^await\b/.test(text) && !/^await\s+(?:function|async)/.test(text)) known.add(subject(text) || "page");
  }
  const taint = new Map<string, number>(); // variable holding a one-shot read of a page not yet shown alive
  const hits: number[] = [];
  const anyStale = () => stale.size > 0;
  for (const { line, text } of stmts) {
    if (/^(?:test|it)(?:\.\w+)*\(/.test(text)) {
      stale.clear();
      taint.clear();
      continue;
    }
    const who = subject(text);
    if (NAV.test(text) && /^await\b/.test(text) && !/=\s*await\s+Promise|waitForNavigation/.test(text)) {
      stale.set(who || "page", line);
      known.add(who || "page");
      continue;
    }
    if (call.test(text) && !/^(?:await\s+)?(?:function|async)/.test(text)) {
      // A `ready` locator handed to the helper is the positive wait.
      const args = text.slice(text.indexOf("(") + 1);
      known.add(who);
      if (/\b(?:getBy\w+|locator|ready)\b/.test(args)) stale.delete(who);
      else stale.set(who, line);
      continue;
    }
    // `const text = await page.locator("main").innerText()`: a one-shot read, tainted when the page was not shown alive.
    const read = /^(?:const|let)\s+(\w+)\s*=\s*(?:\(\s*)?await\s+(\w+)[^;]*\.(?:innerText|textContent|allInnerTexts|allTextContents|inputValue)\(/.exec(text);
    if (read) {
      if (known.has(read[2]) ? stale.has(read[2]) : anyStale()) taint.set(read[1], line);
      else taint.delete(read[1]);
      continue;
    }
    const v = /^(?:await\s+)?expect\(\s*(\w+)\s*(?:,[^)]*)?\)\./.exec(text);
    if (v && !known.has(v[1]) && /\)\.(?:not\.)?(?:toMatch|toContain|toBe|toEqual|toStrictEqual|toBeNull|toBeTruthy|toBeFalsy|toBeUndefined|toHaveLength|toContainEqual)\(/.test(text)) {
      // A plain variable holding a value: only a tainted one-shot read is a page read; a positive match proves the page alive.
      if (VALUE_NEG.test(text)) {
        if (taint.has(v[1])) hits.push(line);
      } else taint.delete(v[1]);
      continue;
    }
    if (isNegative(text)) {
      if (known.has(who) ? stale.has(who) : anyStale()) hits.push(line);
      continue;
    }
    if (isPositive(text)) {
      if (known.has(who)) stale.delete(who);
      else stale.clear();
    }
  }
  return hits;
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? tsFiles(p) : e.name.endsWith(".ts") ? [p] : [];
  });
}

describe("no negative check straight after a navigation", () => {
  it("CONTROL: the five #1296 sites at a6fbc82e (QA gate 1) are each refused", () => {
    // organizer-teesheet.spec.ts:118 and :135 - a one-shot read of main, then a negative match.
    expect(
      vacuousNegatives(
        `await open(member, "/me");\nexpect(await member.locator("main").innerText()).not.toMatch(/Group \\d+ · \\d/);\n`,
      ),
    ).toEqual([2]);
    // course-cards-and-venues.spec.ts:176 - openEntry(page) with no ready, then toHaveCount(0).
    expect(
      vacuousNegatives(
        `async function openEntry(page: Page, ready?: Locator) {\n  await page.goto("/score");\n  if (ready) await expect(ready).toBeVisible();\n}\n` +
          `await openEntry(page);\nawait expect(page.getByText("Set up this course"), "Score entry still asks for a card it has").toHaveCount(0);\n`,
      ),
    ).toEqual([6]);
    // tee-sheet-moves.spec.ts:280 - open(page, stageId) then getByText(...).toHaveCount(0).
    expect(
      vacuousNegatives(
        `await open(page, stageId);\nawait expect(page.getByText(NAMES[5], { exact: false })).toHaveCount(0);\n`,
      ),
    ).toEqual([2]);
    // old-setting-up-rows-keep-their-word.spec.ts:122 - a visitor, open(v, "/me"), then two body negatives.
    expect(
      vacuousNegatives(
        `await open(v, "/me");\nawait expect(v.locator("body")).not.toContainText(moved.event.name);\nawait expect(v.locator("body")).not.toContainText(plain.event.name);\n`,
      ),
    ).toEqual([2, 3]);
  });

  it("CONTROL: the shapes it refuses", () => {
    for (const neg of [
      `await expect(page.getByText("x")).toHaveCount(0);`,
      `await expect(page.getByText("x")).not.toBeVisible();`,
      `await expect(page.locator("main")).not.toContainText("x");`,
      `expect(await page.locator("main").textContent()).not.toMatch(/x/);`,
      `expect(await page.getByText("x").count()).toBe(0);`,
      `await expect(page.getByText("x")).toBeHidden();`,
    ]) {
      expect(vacuousNegatives(`await page.goto("/a");\n${neg}\n`), neg).toEqual([2]);
      expect(vacuousNegatives(`await page.reload();\n${neg}\n`), neg).toEqual([2]);
    }
    // A bare landmark is not a positive wait.
    for (const lm of [
      `await expect(page.locator("main")).toBeVisible();`,
      `await expect(page.locator("body")).toBeVisible();`,
      `await expect(page.locator("h1").first(), "m").toBeVisible();`,
      `await expect(page.getByRole("heading", { level: 1 })).toBeVisible();`,
      `await expect(page.locator('nav[aria-label="Sections"]')).toBeVisible();`,
    ]) {
      expect(vacuousNegatives(`await page.goto("/a");\n${lm}\nawait expect(page.getByText("x")).toHaveCount(0);\n`), lm).toEqual([3]);
    }
  });

  it("CONTROL: the shapes it passes", () => {
    const after = (wait: string) => `await page.goto("/a");\n${wait}\nawait expect(page.getByText("x")).toHaveCount(0);\n`;
    for (const wait of [
      `await expect(page.getByRole("heading", { name: "Entries" })).toBeVisible();`,
      `await expect(page.locator("main")).toContainText(/Quayle/i);`,
      `await expect(page.getByRole("button", { name: "Save" })).toBeEnabled();`,
      `await expect(page.locator("tr")).toHaveCount(3);`,
      `await page.getByText("Go").click();`,
      `await page.getByText("Go").waitFor();`,
    ]) {
      expect(vacuousNegatives(after(wait)), wait).toEqual([]);
    }
    // The open() helper handed a ready locator.
    expect(
      vacuousNegatives(`await open(member, "/me/board", member.getByRole("heading", { name: /Prizes/ }));\nawait expect(member.locator("main")).not.toContainText("x");\n`),
    ).toEqual([]);
    // No navigation: nothing to be vacuous about; a new test starts afresh.
    expect(vacuousNegatives(`await expect(page.getByText("x")).toHaveCount(0);\n`)).toEqual([]);
    expect(vacuousNegatives(`await page.goto("/a");\ntest("b", async () => {\nawait expect(page.getByText("x")).toHaveCount(0);\n});\n`)).toEqual([]);
    // Another page's wait does not clear this page's navigation.
    expect(
      vacuousNegatives(`await open(v, "/me");\nawait expect(page.getByText("y")).toBeVisible();\nawait expect(v.locator("body")).not.toContainText("x");\n`),
    ).toEqual([3]);
  });

  it("e2e/** holds no negative check straight after a navigation beyond the exempt list", () => {
    const found: Record<string, number> = {};
    const where: Record<string, number[]> = {};
    for (const f of tsFiles(join(process.cwd(), "e2e"))) {
      const rel = relative(process.cwd(), f).split("\\").join("/");
      const hits = vacuousNegatives(readSource(rel));
      if (hits.length) {
        found[rel] = hits.length;
        where[rel] = hits;
      }
    }
    const over = Object.entries(found).filter(([k, n]) => n > (EXEMPT[k] ?? 0));
    expect(
      over.map(([k]) => `${k}:${where[k].join(",")}`),
      "a negative check straight after a navigation: wait first for content the page draws (a heading with its name, a field, a row), then ask what is absent",
    ).toEqual([]);
    const under = Object.entries(EXEMPT).filter(([k, n]) => (found[k] ?? 0) < n);
    expect(under, "fixed: lower EXEMPT").toEqual([]);
  });

  it("the exempt list may only shrink", () => {
    const total = Object.values(EXEMPT).reduce((a, b) => a + b, 0);
    expect(total, "EXEMPT_CEILING is the count on main when this guard landed: lower it, never raise it").toBeLessThanOrEqual(EXEMPT_CEILING);
  });
});
