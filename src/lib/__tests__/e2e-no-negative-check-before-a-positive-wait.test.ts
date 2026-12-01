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
 * A click that navigates is a navigation too (B173): `await page.waitForURL(...)` after a click, or
 * `Promise.all([page.waitForURL(...), link.click()])`, leaves the page on a screen that has not been shown to draw.
 *
 * Existing uses are a RATCHET: EXEMPT lists them by file and may only shrink.
 */
/** file -> the exact negative checks it holds, measured on main (statement text, 110 chars). Fixed ones are DELETED; never add. */
export const EXEMPT: Record<string, string[]> = {
  "e2e/a-guest-takes-full-part.spec.ts": [
    "await expect(suspendedBanner, \"CONTROL: told play is suspended before anybody suspended it\").toHaveCount(0);",
    "await expect(b.getByTestId(\"player-view-switch\")).toHaveCount(0);",
    "await expect(b.getByTestId(\"guest-event\")).toHaveCount(0);",
  ],
  "e2e/a-new-device-is-confirmed.spec.ts": [
    "await expect(a.getByRole(\"heading\", { name: \"Confirm it's you\" })).toBeHidden();",
  ],
  "e2e/a-tie-at-the-cut.spec.ts": [
    "await expect(page.getByText(\"The cut is waiting on a tie\")).toHaveCount(0);",
    "await expect(phone.locator(\"main\")).not.toContainText(\"nobody in the tie has missed the cut\");",
  ],
  "e2e/account.spec.ts": [
    "await expect(onClubhouse.getByRole(\"heading\", { level: 1, name: \"Your account\" })).toHaveCount(0);",
    "await expect(page.getByText(/You aren.t entered|not in this tournament/i)).toHaveCount(0);",
  ],
  "e2e/announcements.spec.ts": [
    "await expect(messages.region(desk).getByText(TITLE, { exact: true }), \"a deleted notice is still listed after ",
  ],
  "e2e/casual-round-kept.spec.ts": [
    "await expect(page.getByText(/Deleted after a day/), \"a kept round still says it will be deleted, after a reloa",
    "await expect(partnerPage.getByText(/Deleted after a day/), \"the partner is still told a kept round will be del",
  ],
  "e2e/casual-round.spec.ts": [
    "expect(text).not.toMatch(/awaiting review|confirm (the )?card|dispute/i);",
    "expect(text, \"the pot is still provisional with every card in\").not.toMatch(/Provisional/);",
    "await expect(page.getByRole(\"columnheader\", { name: \"Net\", exact: true })).toHaveCount(0);",
  ],
  "e2e/club-staff.spec.ts": [
    "await expect(row(), \"somebody removed is still on the list\").toHaveCount(0);",
  ],
  "e2e/code-event-no-mobile.spec.ts": [
    "await expect(page.getByText(/Mobile\\s*·\\s*required/)).toHaveCount(0);",
    "await expect(page.getByText(/Mobile\\s*·\\s*required/)).toHaveCount(0);",
  ],
  "e2e/commentary.spec.ts": [
    "await expect(strip(phone), \"CONTROL: a player's Board has a commentary strip with nothing said\").toHaveCount(0",
    "await expect(strip(board), \"CONTROL: the public board has a commentary strip with nothing said\").toHaveCount(0",
    "await expect(strip(phone), \"a player's Board still shows a line that was taken down\").toHaveCount(0);",
    "await expect(strip(board), \"the public board still shows a line that was taken down\").toHaveCount(0);",
  ],
  "e2e/day-of-field-changes.spec.ts": [
    "await expect(desk.getByTestId(\"unplaced-flag\")).toHaveCount(0);",
    "await expect(fourthRow.getByLabel(`Flight for ${LATE_FOURTH}`), \"every round is closed, so no flight is offere",
  ],
  "e2e/draws-and-play-offs.spec.ts": [
    "await expect(page.getByRole(\"heading\", { name: \"A result to approve\" }), \"the turned-down report is still wait",
    "await expect(page.getByRole(\"textbox\", { name: new RegExp(`^Result of .*${top.name}`) }), \"a result went on th",
    "await expect(his.getByText(/Waiting for the organi[sz]er to approve it/), \"the player is still told his report",
  ],
  "e2e/expect-tournament-locks.ts": [
    "await expect(banner, `${path} says something is locked`).toHaveCount(0);",
    "await expect(page.locator(\"main\").getByRole(\"button\", { name: CORRECTION }), `${path} offers a correction with",
  ],
  "e2e/field-changes-after-the-draw.spec.ts": [
    "await expect(desk.getByTestId(\"unplaced-flag\")).toHaveCount(0);",
  ],
  "e2e/layout.spec.ts": [
    "await expect(page.locator(\"#__next_error__\")).toHaveCount(0);",
    "await expect(page.locator(\"#__next_error__\")).toHaveCount(0);",
  ],
  "e2e/lifecycle-menu.spec.ts": [
    "await expect(menu.locator(\"[data-nav-stop]\"), \"the old menu has no stops\").toHaveCount(0);",
    "await expect(menu.locator(\"[data-nav-scope]\")).toHaveCount(0);",
  ],
  "e2e/locked-setup-refuses-in-words.spec.ts": [
    "if (step.drawnWithout) await expect(drawn.filter({ hasText: step.drawnWithout }), `${step.label}: the screen w",
    "else await expect(drawn, `${step.label}: the screen was drawn locked`).toHaveCount(0);",
  ],
  "e2e/match-kept-by.spec.ts": [
    "await expect(page.getByRole(\"navigation\", { name: \"Matches in this round\" })).not.toContainText(\"Awaiting appr",
    "await expect(page.getByRole(\"group\", { name: \"Sign off this result\" })).toHaveCount(0);",
  ],
  "e2e/members.spec.ts": [
    "await expect(row(page, cy)).toHaveCount(0);",
  ],
  "e2e/messages-to-a-flight.spec.ts": [
    "await expect(row(memberB, TO_A), \"a member of Flight B was shown the message to Flight A\").toHaveCount(0);",
    "await expect(row(memberA, TO_B), \"a member of Flight A was shown the message to Flight B\").toHaveCount(0);",
    "await expect(row(memberB, TO_A), \"a member of Flight B was shown the message to Flight A\").toHaveCount(0);",
  ],
  "e2e/my-season.spec.ts": [
    "expect(whole).not.toContain(E.captain.name);",
    "expect(whole).not.toContain(E.last.name);",
    "expect(whole).not.toContain(\"Autumn champion\");",
    "expect(whole).not.toMatch(/not entered|aren.t entered/i);",
    "expect(whole, `${his} is on Fenella's season`).not.toContain(his);",
  ],
  "e2e/no-handicap-net-round.spec.ts": [
    "await expect(page.getByText(/need(s)? strokes from you/)).toHaveCount(0);",
    "await expect(page.getByRole(\"note\").filter({ hasText: \"have no handicap index\" })).toHaveCount(0);",
  ],
  "e2e/old-setting-up-rows-keep-their-word.spec.ts": [
    "await expect(m.getByRole(\"heading\", { name: /hasn.t opened yet/ }), \"a row A045 moved is shut to a member it w",
  ],
  "e2e/organizer-championship.spec.ts": [
    "expect(before, `the board promises a play-off the cut will not hold:\\n${before}`).not.toMatch(/play-off/i);",
    "await expect(page.getByRole(\"region\", { name: \"The cut is ready\" })).toHaveCount(0);",
    "await expect(page.getByRole(\"region\", { name: \"The cut is ready\" })).toHaveCount(0);",
    "expect(board).not.toMatch(/didn't play Round 2/);",
  ],
  "e2e/organizer-stableford.spec.ts": [
    "expect(board).not.toMatch(/across all flights/);",
    "expect(board).not.toMatch(/Advancing rows/);",
  ],
  "e2e/organizer.spec.ts": [
    "await expect(page.getByText(\"Unsaved changes to players & scoring\")).toHaveCount(0);",
    "await expect(page.getByText(\"Unsaved changes to the tournament\")).toHaveCount(0);",
  ],
  "e2e/play-suspended.spec.ts": [
    "await expect(banner(open), \"CONTROL: a member is told play is suspended before anybody suspended it\").toHaveCo",
    "await expect(banner(board), \"CONTROL: the public board says so before anybody suspended it\").toHaveCount(0);",
    "await expect(banner(late), \"a member opening the app is still told play is suspended\").toHaveCount(0);",
    "await expect(banner(board), \"the public board still says play is suspended\").toHaveCount(0);",
  ],
  "e2e/player.spec.ts": [
    "await expect(page.locator('[data-sync=\"phone\"]'), \"the card is still sending\").toHaveCount(0);",
  ],
  "e2e/pot-on-the-scores.spec.ts": [
    "await expect(phone.locator(\"main\").getByText(\"Birdie pot\"), \"a game taken off is still on a player's screen\").",
  ],
  "e2e/roster-handicap-and-field.spec.ts": [
    "await expect(page.getByText(/aren.t on the roster/), \"the banner is still there after the field was added\").to",
  ],
  "e2e/round-code-certify-and-result.spec.ts": [
    "await expect(sign, \"Certify is offered before the card is finished\").toHaveCount(0);",
  ],
  "e2e/round-day.spec.ts": [
    "await expect(pinOnPhone, \"a player's card shows a pin before anybody set one\").toHaveCount(0);",
    "await expect(pinOnPhone, \"CONTROL: a hole nobody set shows a pin on the player's card\").toHaveCount(0);",
    "await expect(pinOnPhone, \"a player's card still shows a pin after the sheet was cleared\").toHaveCount(0);",
  ],
  "e2e/round-handicap.spec.ts": [
    "await expect(line()).not.toContainText(\"set for this round\");",
  ],
  "e2e/rounds-and-formats.spec.ts": [
    "await expect(page.getByRole(\"button\", { name: /rounds? (has|have) no date/ }), \"the notice is still there with",
  ],
  "e2e/rounds-locked-once.spec.ts": [
    "await expect(setRound2, \"the dashboard still asks for a day the column has set\").toHaveCount(0);",
  ],
  "e2e/scenarios/c-club-championship.spec.ts": [
    "await expect(page.getByRole(\"region\", { name: \"The cut is ready\" })).toHaveCount(0);",
    "await expect(page.getByRole(\"region\", { name: \"The cut is ready\" })).toHaveCount(0);",
  ],
  "e2e/secretary-copy-last-event.spec.ts": [
    "await expect(v.locator(\"body\")).not.toContainText(copyName);",
  ],
  "e2e/setup-checklist-outlives-the-field.spec.ts": [
    "await expect(page.locator(\".card-kicker\", { hasText: /Still to set up|Getting started/ }), \"a launched tournam",
  ],
  "e2e/side-bet-named-winner.spec.ts": [
    "await expect(phone.locator(\"main\").getByText(BET), \"a removed bet is still on a player's screen\").toHaveCount(",
  ],
  "e2e/skins-pot.spec.ts": [
    "await expect(phone.locator(\"main\").getByText(/\\$15\\.00 pot/), \"a removed pot is still on a player's screen\").t",
  ],
  "e2e/status-stroke.spec.ts": [
    "await expect(page.locator(\"main\"), \"the dashboard still says flights are missing\").not.toContainText(\"No fligh",
  ],
  "e2e/tournament-access.spec.ts": [
    "await expect(row(), \"a removed helper is still listed\").toHaveCount(0);",
    "await expect(row(section, helperEmail), \"a removed helper is still listed after a reload\").toHaveCount(0);",
  ],
  "e2e/tournaments-copied-switched-deleted.spec.ts": [
    "await expect(page.locator(\"main\").getByText(NAMES[0]), \"the copy's entries show last year's field\").toHaveCoun",
  ],
};
/** A literal, compared with the measured count: raising it is a visible edit to a constant that says NEVER RAISE. */
export const NEVER_RAISE_CEILING = 81;

/** The top-level arguments of the first call on a statement (`open(page, path, ready)` has three). */
export function splitArgs(t: string): string[] {
  const start = t.indexOf("(");
  if (start < 0) return [];
  const out: string[] = [];
  let depth = 0;
  let q = "";
  let cur = "";
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (q) {
      cur += c;
      if (c === "\\") cur += t[++i] ?? "";
      else if (c === q) q = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") q = c;
    if ("([{".includes(c)) {
      depth++;
      if (depth === 1) continue;
    } else if (")]}".includes(c)) {
      depth--;
      if (depth === 0) break;
    } else if (c === "," && depth === 1) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const BARE_LOC = /(?:locator\(\s*["'`](?:main|body|html|nav[^)]*|h1|main h[1-3])["'`]\s*\)|getByRole\(\s*["'`](?:heading|navigation|main)["'`]\s*(?:,\s*\{\s*level:\s*\d\s*\}\s*)?\))/;

/**
 * True only when the WHOLE expression is a landmark (`page.locator("main")`, `.first()` allowed). A landmark that is
 * merely the start of a chain (`member.locator("main").getByText(/your card/)`) is content, not bare.
 */
export function isBareChain(expr: string): boolean {
  const m = BARE_LOC.exec(expr.trim());
  if (!m) return false;
  const e = expr.trim();
  return /^(?:[\w.]*\.)?$/.test(e.slice(0, m.index)) && /^(?:\.(?:first|last)\(\))?$/.test(e.slice(m.index + m[0].length));
}

/**
 * The third argument of `open(page, url, ready)` counts only when it names CONTENT: a getBy* (a role WITH a name, text,
 * label, test id...), a locator that is not a landmark, a regex or string naming a heading, or a variable holding one.
 */
export function isContentReady(arg: string | undefined): boolean {
  if (!arg) return false;
  const a = arg.trim();
  if (/^(?:undefined|null|false|true|0)$/.test(a)) return false;
  if (isBareChain(a)) return false;
  if (/\bgetByRole\(/.test(a) && !/\.(?:getBy\w+|locator)\(/.test(a.replace(/^.*?getByRole\(/, ""))) return /\bname\s*:/.test(a); // a role needs its name
  return true;
}

const PRESS = /\.(fill|click|dblclick|press|pressSequentially|check|uncheck|selectOption|type|setInputFiles)\(/;
const NAV = /\.(goto|reload|goBack|goForward)\(/;
const POSITIVE_MATCHER =
  /\.(toBeVisible|toBeEnabled|toBeAttached|toContainText|toHaveText|toHaveValue|toBeChecked|toBeEditable|toHaveAttribute|toHaveClass|toHaveCSS|toBeFocused|toHaveJSProperty)\(/;

/**
 * A click that navigates (B173): `await page.waitForURL(...)` straight after a click, or
 * `await Promise.all([page.waitForURL(...), link.click()])` (also `const [, r] = await Promise.all(...)`).
 * The page named is on a NEW screen that has not been shown to draw its content, so it is a navigation exactly as a
 * `goto` is. Returns the page's name, or "" when the statement is not one. A `waitForURL` inside `expect(...)` is not.
 */
export function navigatingClickPage(t: string): string {
  if (!/^(?:await\s+|(?:const|let)\s+[^=]+=\s*await\s+)(?:Promise\.all\(\s*\[|\w+\.waitForURL\(|\w+\.waitForNavigation\()/.test(t)) return "";
  const m = /\b(\w+)\.(?:waitForURL|waitForNavigation)\(/.exec(t);
  if (!m) return "";
  if (/^await\s+Promise\.all/.test(t) || /=\s*await\s+Promise\.all/.test(t)) {
    // Only when the group also presses something: a bare `Promise.all([page.waitForURL(..)])` is a wait, not a click.
    if (!/\.(?:click|dblclick|press|check|selectOption)\(/.test(t)) return "";
  }
  return m[1];
}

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

/** `expect.poll(() => x.count()).toBe(0)`: retried, but still true of a blank page. Only a poll that reads the PAGE. */
function isNegativePoll(t: string): boolean {
  if (!/^(?:await\s+)?expect\.poll\(/.test(t)) return false;
  if (!/\b(?:innerText|textContent|isVisible|locator|getBy\w+|allInnerTexts)\b/.test(t)) return false;
  return /\)\.(?:not\.\w+|toBe\(\s*(?:0|false)\s*\)|toEqual\(\s*(?:0|false|\[\s*\])\s*\)|toHaveLength\(\s*0\s*\)|toBeNull\(\)|toBeFalsy\(\))/.test(t);
}

function isNegative(t: string): boolean {
  if (isNegativePoll(t)) return true;
  if (/^(?:await\s+)?expect\.poll\(/.test(t)) return false;
  if (!/\bexpect(?:\.poll)?\(/.test(t) || /\.(?:toHaveURL|toHaveTitle)\(/.test(t)) return false; // a URL is not content
  // A one-shot read of a count, compared with zero: nothing to retry on.
  if (/expect\(\s*await\s+[^;]*\.count\(\)\s*\)\.(?:toBe|toEqual|toStrictEqual|toHaveLength)\(\s*0\s*\)/.test(t)) return true;
  // A value compared (a prisma row, a path, a list) is no page read unless the page text was read inline.
  if (VALUE_NEG.test(t)) return INLINE_READ.test(t);
  return /\.not\./.test(t) || /\.toHaveCount\(\s*0\s*\)/.test(t) || /\.toBeHidden\(/.test(t);
}

function isPositive(t: string): boolean {
  if (/\.waitFor(?:Selector|Function)?\(/.test(t) && !/waitForURL|waitForLoadState|waitForTimeout/.test(t)) {
    // `page.locator("main").waitFor()` is the bare landmark again.
    const tgt = t.slice(0, t.search(/\.waitFor/)).replace(/^await\s+/, "");
    return !isBareChain(tgt);
  }
  if (PRESS.test(t) && /\bawait\b/.test(t)) return true;
  if (/^await\s+expect[A-Z]\w*\(/.test(t)) return true; // expectNamesWhole(page): an assertion helper looks at the page
  if (!/^await\s+expect(?:\.poll)?\(|^expect\.poll\(/.test(t)) return false;
  if (isNegative(t) || /\.not\./.test(t)) return false;
  // `toHaveURL` alone is not a positive wait: the page it names may have arrived and not drawn.
  const count = /\.toHaveCount\(\s*([1-9]\d*)\s*\)/.test(t);
  if (!count && !POSITIVE_MATCHER.test(t) && !/^await\s+expect\.poll\(/.test(t)) return false;
  // A landmark every screen has proves the page is up, not that its content is: not a positive wait here.
  // Only a visibility/attachment wait can be bare: a text, value or count wait on `main` is about its content.
  const target = splitArgs(t.replace(/^await\s+/, ""))[0] ?? "";
  if (/\.(?:toBeVisible|toBeAttached)\(/.test(t) && isBareChain(target)) return false;
  return true;
}

/**
 * Line numbers (1-based) of negative checks that come after a navigation with no positive wait on that page between.
 * `navHelpers` are names declared in the file (or known) that navigate; `open`/`goto*` always do.
 */
export function vacuousNegatives(src: string): number[] {
  return vacuousSites(src).map((s) => s.line);
}

/** The same hits with the statement text, normalised: the ratchet keys on the SITE, so a fixed one must leave the list. */
export function vacuousSites(src: string): { line: number; site: string }[] {
  const stmts = statements(src);
  const helpers = new Set<string>(["open"]);
  // Helpers whose third argument is documented as the ready locator: `open`, and any declared here with a `ready` third parameter.
  const readyThird = new Set<string>(["open"]);
  // A function declared in this file whose body goes to a URL is a navigation at its call sites.
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /(?:function\s+(\w+)\s*\(|const\s+(\w+)\s*=\s*(?:async\s*)?\()/.exec(lines[i]);
    if (!m) continue;
    const name = m[1] ?? m[2];
    // A helper whose THIRD parameter is named `ready` takes the locator that proves the page drew.
    if (/^\s*(?:async\s+)?(?:function\s+\w+\s*|const\s+\w+\s*=\s*(?:async\s*)?)\(\s*[^,)]+,\s*[^,)]+,\s*ready\b/.test(lines[i])) readyThird.add(name);
    // A one-line arrow (`const q = (s) => s.getByRole(...)`) has no body to scan: it is not a navigation.
    if (/=>/.test(lines[i]) && !/[{(]\s*$/.test(lines[i].trim())) continue;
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
    // A test starts afresh; so does a helper's body (a navigation inside one helper says nothing of the next function).
    if (/^(?:test|it)(?:\.\w+)*\(/.test(text) || /^(?:export\s+)?(?:async\s+)?function\s+\w+/.test(text) || /^(?:export\s+)?const\s+\w+\s*=\s*(?:async\s*)?\([^)]*\)[^=]*=>\s*\{$/.test(text)) {
      stale.clear();
      taint.clear();
      continue;
    }
    const who = subject(text);
    const clicked = navigatingClickPage(text);
    if (clicked) {
      stale.set(clicked, line);
      known.add(clicked);
      continue;
    }
    if (NAV.test(text) && /^await\b/.test(text) && !/=\s*await\s+Promise|waitForNavigation/.test(text)) {
      stale.set(who || "page", line);
      known.add(who || "page");
      continue;
    }
    if (call.test(text) && !/^(?:await\s+)?(?:function|async)/.test(text)) {
      // A `ready` locator handed to the helper is the positive wait.
      known.add(who);
      const a = splitArgs(text);
      const callee = /^(?:await\s+)?(\w+)\(/.exec(text)?.[1] ?? "";
      // `open(page, "/me", ready)`: the third argument, only for a helper that documents it; `openEntry(page, ready)`:
      // a second one that is a locator.
      if ((readyThird.has(callee) && isContentReady(a[2])) || (/\b(?:getBy\w+|locator|ready)\b/.test(a[1] ?? "") && isContentReady(a[1]))) stale.delete(who);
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
  return hits.map((line) => ({ line, site: stmts.find((s) => s.line === line)!.text.replace(/\s+/g, " ").slice(0, 110) }));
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

  it("CONTROL (gate 1 of #1310): a ready that is a variable or a regex is a wait; a bare-landmark waitFor, a negative poll and a lone toHaveURL are not", () => {
    // completed-offers-refuse-in-words:171 and :323 - `open(page, path, ready)` with a ready that is no getBy/locator text.
    expect(vacuousNegatives(`await open(step.on, step.path, step.heading);\nawait expect(step.on.getByRole("region", { name: "Locked" })).toHaveCount(0);\n`)).toEqual([]);
    expect(vacuousNegatives(`await open(page, "/prizes", /^Prizes & payouts$/);\nawait expect(page.getByRole("region")).toHaveCount(0);\n`)).toEqual([]);
    expect(vacuousNegatives(`await open(page, "/prizes");\nawait expect(page.getByRole("region")).toHaveCount(0);\n`)).toEqual([2]);
    // waitFor on a landmark is the bare landmark; waitFor on a named control is a wait.
    expect(vacuousNegatives(`await page.goto("/a");\nawait page.locator("main").waitFor();\nawait expect(page.getByText("x")).toHaveCount(0);\n`)).toEqual([3]);
    expect(vacuousNegatives(`await page.goto("/a");\nawait page.getByRole("button", { name: "Save" }).waitFor();\nawait expect(page.getByText("x")).toHaveCount(0);\n`)).toEqual([]);
    // A negative poll on the page is a negative check; a poll on a database row is not.
    expect(vacuousNegatives(`await page.goto("/a");\nawait expect.poll(() => page.getByText("x").count()).toBe(0);\n`)).toEqual([2]);
    expect(vacuousNegatives(`await page.goto("/a");\nawait expect.poll(() => page.locator("main").innerText()).not.toContain("x");\n`)).toEqual([2]);
    expect(vacuousNegatives(`await page.goto("/a");\nawait expect.poll(() => prisma.thing.count()).toBe(0);\n`)).toEqual([]);
    // toHaveURL alone proves the page arrived, not that it drew.
    expect(vacuousNegatives(`await page.goto("/a");\nawait expect(page).toHaveURL(/\\/a/);\nawait expect(page.getByText("x")).toHaveCount(0);\n`)).toEqual([3]);
    // A site is keyed by its statement, so a fixed one leaves the list whatever line it moves to.
    expect(vacuousSites(`\n\nawait page.goto("/a");\nawait expect(page.getByText("x")).toHaveCount(0);\n`)).toEqual([
      { line: 4, site: 'await expect(page.getByText("x")).toHaveCount(0);' },
    ]);
  });

  it("CONTROL (re-gate of #1310): the open() ready must name content; and the regexes keep their backslashes", () => {
    const neg = `await expect(page.getByText("x")).toHaveCount(0);\n`;
    // Refused: no ready, undefined, null, a bare landmark, an unnamed heading, a word that only contains `locator`.
    for (const bad of ["undefined", "null", 'page.locator("main")', 'page.locator("body")', 'page.getByRole("heading")', 'page.getByRole("heading", { level: 1 })', 'page.locator("nav")']) {
      expect(vacuousNegatives(`await open(page, "/a", ${bad});\n${neg}`), bad).toEqual([2]);
    }
    expect(vacuousNegatives(`await open(page, "/a");\n${neg}`)).toEqual([2]);
    expect(vacuousNegatives(`await open(page, abclocatorxyz);\n${neg}`)).toEqual([2]);
    // Accepted: a role with its name, text, label, a test id, a non-landmark locator, a regex, a string, a variable.
    for (const good of ['page.getByRole("heading", { name: "Prizes" })', 'page.getByText("Prizes")', 'page.getByLabel("Email")', 'page.getByTestId("card")', 'page.locator("tr.sc-par")', "/^Prizes$/", '"Prizes"', "step.heading"]) {
      expect(vacuousNegatives(`await open(page, "/a", ${good});\n${neg}`), good).toEqual([]);
    }
    expect(vacuousNegatives(`await open(page, page.locator("tr.sc-par").first());\n${neg}`)).toEqual([]);
    // Argument splitting survives nested calls, commas in strings and braces.
    expect(splitArgs('await open(page, "/a,b", f(x, y), { a: 1, b: 2 });')).toEqual(["page", '"/a,b"', "f(x, y)", "{ a: 1, b: 2 }"]);
    // Site keys: whitespace is collapsed (not the letter s), and statements differing in an `s` stay distinct.
    const [one, two] = vacuousSites(`await page.goto("/a");\nawait expect(page.getByText("Seasons")).toHaveCount(0);\nawait expect(page.getByText("Reasons")).toHaveCount(0);\n`);
    expect(one.site).toBe('await expect(page.getByText("Seasons")).toHaveCount(0);');
    expect(two.site).not.toBe(one.site);
    const [wrapped] = vacuousSites(`await page.goto("/a");\nawait expect(\n  page.getByText("x"),\n).toHaveCount(0);\n`);
    expect(wrapped.site).toBe('await expect( page.getByText("x"), ).toHaveCount(0);');
    // Word boundaries: `locator` inside a longer name is not a locator; a heading named in a regex is.
    expect(/\b(?:getBy\w+|locator|ready)\b/.test("abclocatorxyz")).toBe(false);
    expect(/\b(?:getBy\w+|locator|ready)\b/.test("page.getByText")).toBe(true);
  });

  it("CONTROL (second re-gate of #1310): only open() and a declared `ready` helper take a ready third argument; a one-line arrow is no navigation; a chain from a landmark is content", () => {
    const neg = `await expect(page.getByText("x")).toHaveCount(0);\n`;
    // code-event-no-mobile:127 and round-code-certify:167 - ANOTHER helper's third argument is not a ready.
    expect(vacuousNegatives(`async function visit(page: Page, path: string) {\n  await page.goto(path);\n}\nawait visit(page, "/a", page.getByText("Prizes"));\n${neg}`)).toEqual([5]);
    expect(vacuousNegatives(`async function as(page: Page, base: string, ids: string) {\n  await page.goto(base);\n}\nawait as(page, baseURL!, ids.code);\n${neg}`)).toEqual([5]);
    // ...but a helper that DECLARES a third parameter named ready is one.
    expect(vacuousNegatives(`async function visit(page: Page, path: string, ready: Locator) {\n  await page.goto(path);\n  await expect(ready).toBeVisible();\n}\nawait visit(page, "/a", page.getByText("Prizes"));\n${neg}`)).toEqual([]);
    // closing-a-round: a one-line arrow that only builds a locator is not a navigation, whatever follows it.
    expect(
      vacuousNegatives(`const question = (section: Locator) => section.getByRole("group", { name: "Close?" });\nawait page.goto("/a");\nawait expect(page.getByText("y")).toBeVisible();\nawait expect(question(section)).toHaveCount(0);\nawait question(section).click();\nawait open(page, "/b");\n`),
    ).toEqual([]);
    // ...and the arrow is not mistaken for a helper that navigates: a call to it is no navigation.
    expect(
      vacuousNegatives(`const question = (s: Locator) => s.getByRole("group");\nawait page.goto("/a");\nawait expect(page.getByText("y")).toBeVisible();\nawait question(section).hover();\nawait expect(page.getByText("x")).toHaveCount(0);\n`),
    ).toEqual([]);
    // organizer-teesheet:118,135 - a ready that CHAINS from main is content, a bare main is not.
    expect(vacuousNegatives(`await open(member, "/me", member.locator("main").getByText(/your card/i).first());\nawait expect(member.locator("main")).not.toContainText(/Group/);\n`)).toEqual([]);
    expect(vacuousNegatives(`await open(member, "/me", member.locator("main").first());\nawait expect(member.locator("main")).not.toContainText(/Group/);\n`)).toEqual([2]);
    expect(isBareChain('page.locator("main")')).toBe(true);
    expect(isBareChain('page.locator("main").first()')).toBe(true);
    expect(isBareChain('page.locator("main").getByText("x")')).toBe(false);
    // The same for a visibility wait and a waitFor.
    expect(vacuousNegatives(`await page.goto("/a");\nawait expect(page.locator("main").getByText("x")).toBeVisible();\n${neg}`)).toEqual([]);
    expect(vacuousNegatives(`await page.goto("/a");\nawait page.locator("main").getByText("x").waitFor();\n${neg}`)).toEqual([]);
  });

  it("CONTROL (train 14): the three forms the combined tree showed - hasText locator, a filtered variable with a message, a disclosure helper", () => {
    // roster.spec.ts after #1306: a `{ hasText }` locator with `.first()` is a real positive wait.
    expect(
      vacuousNegatives(
        `await page.goto("/roster");\nawait expect(page.locator("tr", { hasText: "Ned Calloway" }).first()).toBeVisible();\nawait expect(page.locator("#__next_error__")).toHaveCount(0);\n`,
      ),
    ).toEqual([]);
    // status-knockout-flights.spec.ts after #1306: a variable built with `.filter({ hasText })`, then `.first()` and a message.
    expect(
      vacuousNegatives(
        `await page.goto("/bracket");\nconst line = page.locator("main p").filter({ hasText: /Each is its own knockout\\./ });\nawait expect(line.first(), \`\${stage}: the line\`).toBeVisible({ timeout: 30_000 });\nawait expect(banner, "no lock").toHaveCount(0);\n`,
      ),
    ).toEqual([]);
    // a-guest-takes-full-part.spec.ts after #1309: `openDisclosure(button)` opens a panel, it does not navigate, and a
    // navigation inside ANOTHER helper (openEntries) is not this helper's.
    const guest =
      `async function openEntries(page: Page) {\n  await page.goto("/registration");\n}\n` +
      `async function openPanel(page: Page) {\n  await openDisclosure(button);\n  const panel = page.locator("[data-player-link]");\n  await expect(panel.getByTestId("status")).not.toHaveText("Checking", { timeout: 20_000 });\n}\n`;
    expect(vacuousNegatives(guest)).toEqual([]);
    // CONTROL: the same negative straight after a real navigation inside the same function is still refused.
    expect(vacuousNegatives(`async function openPanel(page: Page) {\n  await page.goto("/x");\n  await expect(page.getByTestId("status")).not.toHaveText("Checking");\n}\n`)).toEqual([3]);
  });

  it("CONTROL (B173): a click that navigates is a navigation; the same click followed by a content wait is not refused", () => {
    const neg = `await expect(page.getByText("x")).toHaveCount(0);\n`;
    // Refused: a link click then waitForURL, then a negative check.
    expect(vacuousNegatives(`await page.getByRole("link", { name: "Next" }).click();\nawait page.waitForURL(/\\/next/);\n${neg}`)).toEqual([3]);
    // Refused: the Promise.all form, with and without a result binding.
    expect(vacuousNegatives(`await Promise.all([page.waitForURL(/\\/next/), page.getByRole("link", { name: "Next" }).click()]);\n${neg}`)).toEqual([2]);
    expect(vacuousNegatives(`const [, res] = await Promise.all([page.waitForURL(/\\/next/), page.getByText("Go").click()]);\n${neg}`)).toEqual([2]);
    expect(vacuousNegatives(`await Promise.all([\n  page.waitForURL(/\\/next/),\n  page.getByRole("link", { name: "Next" }).click(),\n]);\n${neg}`)).toEqual([5]);
    // Accepted: a positive wait on the new page's own content between the navigation and the negative check.
    expect(
      vacuousNegatives(
        `await Promise.all([page.waitForURL(/\\/next/), page.getByText("Go").click()]);\nawait expect(page.getByRole("heading", { name: "Next" })).toBeVisible();\n${neg}`,
      ),
    ).toEqual([]);
    expect(
      vacuousNegatives(
        `await page.getByText("Go").click();\nawait page.waitForURL(/\\/next/);\nawait expect(page.getByRole("heading", { name: "Next" })).toBeVisible();\n${neg}`,
      ),
    ).toEqual([]);
    // Not a navigation: a click with no waitForURL, a waitForURL inside expect, a Promise.all with no URL wait.
    expect(vacuousNegatives(`await page.getByText("Go").click();\n${neg}`)).toEqual([]);
    expect(vacuousNegatives(`await Promise.all([page.getByText("a").click(), page.getByText("b").click()]);\n${neg}`)).toEqual([]);
    // Another page's navigation does not stale this page.
    expect(vacuousNegatives(`await Promise.all([other.waitForURL(/\\/next/), other.getByText("Go").click()]);\n${neg}`)).toEqual([]);
    expect(navigatingClickPage(`await page.waitForURL(/\\/a/);`)).toBe("page");
    expect(navigatingClickPage(`await expect(page).toHaveURL(/\\/a/);`)).toBe("");
  });

  it("e2e/** holds no negative check straight after a navigation beyond the exempt list (per SITE)", () => {
    const found: Record<string, string[]> = {};
    for (const f of tsFiles(join(process.cwd(), "e2e"))) {
      const rel = relative(process.cwd(), f).split("\\").join("/");
      const sites = vacuousSites(readSource(rel)).map((s) => s.site);
      if (sites.length) found[rel] = sites;
    }
    // Multiset difference: each exempt entry licenses exactly one site.
    const minus = (a: string[], b: string[]) => {
      const left = [...b];
      return a.filter((x) => {
        const i = left.indexOf(x);
        if (i < 0) return true;
        left.splice(i, 1);
        return false;
      });
    };
    const over = Object.entries(found).flatMap(([k, s]) => minus(s, EXEMPT[k] ?? []).map((x) => `${k}: ${x}`));
    expect(over, "a negative check straight after a navigation: wait first for content the page draws (a heading with its name, a field, a row), then ask what is absent").toEqual([]);
    const under = Object.entries(EXEMPT).flatMap(([k, s]) => minus(s, found[k] ?? []).map((x) => `${k}: ${x}`));
    expect(under, "fixed (or reworded): delete the site from EXEMPT").toEqual([]);
  });

  it("the exempt list may only shrink: the measured count is compared with a literal ceiling", () => {
    const measured = tsFiles(join(process.cwd(), "e2e")).reduce(
      (n, f) => n + vacuousSites(readSource(relative(process.cwd(), f).split("\\").join("/"))).length,
      0,
    );
    const listed = Object.values(EXEMPT).reduce((n, s) => n + s.length, 0);
    expect(measured, "NEVER_RAISE_CEILING is a literal: a new site is fixed, not added").toBeLessThanOrEqual(NEVER_RAISE_CEILING);
    expect(listed).toBeLessThanOrEqual(NEVER_RAISE_CEILING);
  });
});
