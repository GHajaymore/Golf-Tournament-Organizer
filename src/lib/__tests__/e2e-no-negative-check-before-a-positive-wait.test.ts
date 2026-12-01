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
/** file -> the exact negative checks it holds, measured on main (statement text, 110 chars). Fixed ones are DELETED; never add. */
export const EXEMPT: Record<string, string[]> = {
  "e2e/a-guest-takes-full-part.spec.ts": [
    "await expect( u pendedBanner, \"CONTROL: told play i   u pended before anybody  u pended it\").toHaveCount(0);",
    "await expect(b.getByTe tId(\"player-view- witch\")).toHaveCount(0);",
    "await expect(b.getByTe tId(\"gue t-event\")).toHaveCount(0);",
  ],
  "e2e/a-new-device-is-confirmed.spec.ts": [
    "await expect(a.getByRole(\"heading\", { name: \"Confirm it'  you\" })).toBeHidden();",
  ],
  "e2e/a-tie-at-the-cut.spec.ts": [
    "await expect(page.getByText(\"The cut i  waiting on a tie\")).toHaveCount(0);",
    "await expect(phone.locator(\"main\")).not.toContainText(\"nobody in the tie ha  mi ed the cut\");",
  ],
  "e2e/account.spec.ts": [
    "await expect(onClubhou e.getByRole(\"heading\", { level: 1, name: \"Your account\" })).toHaveCount(0);",
    "await expect(page.getByText(/You aren.t entered|not in thi  tournament/i)).toHaveCount(0);",
  ],
  "e2e/announcements.spec.ts": [
    "await expect(me age .region(de k).getByText(TITLE, { exact: true }), \"a deleted notice i   till li ted after a",
  ],
  "e2e/casual-round-kept.spec.ts": [
    "await expect(page.getByText(/Deleted after a day/), \"a kept round  till  ay  it will be deleted, after a reloa",
    "await expect(partnerPage.getByText(/Deleted after a day/), \"the partner i   till told a kept round will be del",
  ],
  "e2e/casual-round.spec.ts": [
    "expect(text).not.toMatch(/awaiting review|confirm (the )?card|di pute/i);",
    "expect(text, \"the pot i   till provi ional with every card in\").not.toMatch(/Provi ional/);",
    "await expect(page.getByRole(\"columnheader\", { name: \"Net\", exact: true })).toHaveCount(0);",
  ],
  "e2e/closing-a-round-nobody-has-played.spec.ts": [
    "await expect(que tion( ection)).toHaveCount(0);",
    "await expect(que tion(clo ed)).toHaveCount(0);",
  ],
  "e2e/club-staff.spec.ts": [
    "await expect(row(), \" omebody removed i   till on the li t\").toHaveCount(0);",
  ],
  "e2e/code-event-no-mobile.spec.ts": [
    "await expect(page.getByText(/Mobile\\ *·\\ *required/)).toHaveCount(0);",
  ],
  "e2e/commentary.spec.ts": [
    "await expect( trip(phone), \"CONTROL: a player'  Board ha  a commentary  trip with nothing  aid\").toHaveCount(0",
    "await expect( trip(board), \"CONTROL: the public board ha  a commentary  trip with nothing  aid\").toHaveCount(0",
    "await expect( trip(phone), \"a player'  Board  till  how  a line that wa  taken down\").toHaveCount(0);",
    "await expect( trip(board), \"the public board  till  how  a line that wa  taken down\").toHaveCount(0);",
  ],
  "e2e/course-cards-and-venues.spec.ts": [
    "await expect(page.getByText(\"Set up thi  cour e\"), \"Score entry  till a k  for a card it ha \").toHaveCount(0);",
    "await expect(page.getByText(\"Where wa  thi  played?\"), \"the player i  a ked again after an wering\").toHaveCoun",
  ],
  "e2e/dashboard-day.spec.ts": [
    "await expect(page.getByText(\"Who can  ee the leaderboard\"), \"the Event card  till draw  the  hare block\").toHa",
    "await expect(page.locator(\".card-title\", { ha Text: /^Round Code $/ }), \"the Event card  till draw  the round ",
  ],
  "e2e/day-of-field-changes.spec.ts": [
    "await expect(de k.getByTe tId(\"unplaced-flag\")).toHaveCount(0);",
    "await expect(fourthRow.getByLabel(`Flight for ${LATE_FOURTH}`), \"every round i  clo ed,  o no flight i  offere",
  ],
  "e2e/draws-and-play-offs.spec.ts": [
    "await expect(page.getByRole(\"heading\", { name: \"A re ult to approve\" }), \"the turned-down report i   till wait",
    "await expect(page.getByRole(\"textbox\", { name: new RegExp(`^Re ult of .*${top.name}`) }), \"a re ult went on th",
    "await expect(hi .getByText(/Waiting for the organi[ z]er to approve it/), \"the player i   till told hi  report",
  ],
  "e2e/expect-tournament-locks.ts": [
    "await expect(banner, `${path}  ay   omething i  locked`).toHaveCount(0);",
    "await expect(page.locator(\"main\").getByRole(\"button\", { name: CORRECTION }), `${path} offer  a correction with",
  ],
  "e2e/field-changes-after-the-draw.spec.ts": [
    "await expect(de k.getByTe tId(\"unplaced-flag\")).toHaveCount(0);",
  ],
  "e2e/interclub-league.spec.ts": [
    "await expect(league.getByText(\"a  the table  tand \"), \"a fini hed  ea on'  final i   till printed a  provi ion",
    "await expect(league.getByText(/Not  ettled yet/)).toHaveCount(0);",
  ],
  "e2e/knockout-opens-on-its-question.spec.ts": [
    "await expect( topOf()).not.toHaveAttribute(\"data- tate\", \"done\");",
    "await expect(page.getByText(ROUND_NO_DATE)).toHaveCount(0);",
  ],
  "e2e/layout.spec.ts": [
    "await expect(page.locator(\"#__next_error__\")).toHaveCount(0);",
    "await expect(page.locator(\"#__next_error__\")).toHaveCount(0);",
  ],
  "e2e/league.spec.ts": [
    "await expect(page.locator(\"#__next_error__\")).toHaveCount(0);",
    "await expect(page.locator(\"#__next_error__\")).toHaveCount(0);",
    "await expect(page.getByRole(\"button\", { name:  taffOnly })).toHaveCount(0);",
  ],
  "e2e/lifecycle-menu.spec.ts": [
    "await expect(menu.locator(\"[data-nav- top]\"), \"the old menu ha  no  top \").toHaveCount(0);",
    "await expect(menu.locator(\"[data-nav- cope]\")).toHaveCount(0);",
  ],
  "e2e/lifecycle-stepper.spec.ts": [
    "await expect(page.getByRole(\"region\", { name: \"Where thi  tournament i \" }).getByRole(\"link\")).toHaveCount(0);",
  ],
  "e2e/locked-setup-refuses-in-words.spec.ts": [
    "if ( tep.drawnWithout) await expect(drawn.filter({ ha Text:  tep.drawnWithout }), `${ tep.label}: the  creen w",
    "el e await expect(drawn, `${ tep.label}: the  creen wa  drawn locked`).toHaveCount(0);",
  ],
  "e2e/locked-sides-refuse-in-words.spec.ts": [
    "await expect(page.getByRole(\"region\", { name: \"Locked\" }), `${label}: the  creen wa  drawn locked`).toHaveCoun",
  ],
  "e2e/match-kept-by.spec.ts": [
    "await expect(page.getByRole(\"navigation\", { name: \"Matche  in thi  round\" })).not.toContainText(\"Awaiting appr",
    "await expect(page.getByRole(\"group\", { name: \"Sign off thi  re ult\" })).toHaveCount(0);",
  ],
  "e2e/members.spec.ts": [
    "await expect(row(page, cy)).toHaveCount(0);",
  ],
  "e2e/messages-to-a-flight.spec.ts": [
    "await expect(row(memberB, TO_A), \"a member of Flight B wa   hown the me age to Flight A\").toHaveCount(0);",
    "await expect(row(memberA, TO_B), \"a member of Flight A wa   hown the me age to Flight B\").toHaveCount(0);",
    "await expect(row(memberB, TO_A), \"a member of Flight B wa   hown the me age to Flight A\").toHaveCount(0);",
  ],
  "e2e/money-nav.spec.ts": [
    "await expect(page.locator(\"body\")).not.toContainText(money.prizeLabel);",
  ],
  "e2e/my-season.spec.ts": [
    "expect(whole).not.toContain(E.captain.name);",
    "expect(whole).not.toContain(E.la t.name);",
    "expect(whole).not.toContain(\"Autumn champion\");",
    "expect(whole).not.toMatch(/not entered|aren.t entered/i);",
    "expect(whole, `${hi } i  on Fenella'   ea on`).not.toContain(hi );",
  ],
  "e2e/no-handicap-net-round.spec.ts": [
    "await expect(page.getByText(/need( )?  troke  from you/)).toHaveCount(0);",
    "await expect(page.getByRole(\"note\").filter({ ha Text: \"have no handicap index\" })).toHaveCount(0);",
  ],
  "e2e/old-setting-up-rows-keep-their-word.spec.ts": [
    "await expect(m.getByRole(\"heading\", { name: /ha n.t opened yet/ }), \"a row A045 moved i   hut to a member it w",
  ],
  "e2e/organizer-championship.spec.ts": [
    "expect(before, `the board promi e  a play-off the cut will not hold:\\n${before}`).not.toMatch(/play-off/i);",
    "await expect(page.getByRole(\"region\", { name: \"The cut i  ready\" })).toHaveCount(0);",
    "await expect(page.getByRole(\"region\", { name: \"The cut i  ready\" })).toHaveCount(0);",
    "expect(board).not.toMatch(/didn't play Round 2/);",
  ],
  "e2e/organizer-knockout.spec.ts": [
    "await expect( taff.locator(\"main\")).not.toContainText(\"Each flight i  it  own knockout,  eeded in order.\");",
  ],
  "e2e/organizer-stableford.spec.ts": [
    "expect(board).not.toMatch(/acro  all flight /);",
    "expect(board).not.toMatch(/Advancing row /);",
  ],
  "e2e/organizer.spec.ts": [
    "await expect(page.getByText(\"Un aved change  to player  &  coring\")).toHaveCount(0);",
    "await expect(page.getByText(\"Un aved change  to the tournament\")).toHaveCount(0);",
  ],
  "e2e/play-suspended.spec.ts": [
    "await expect(banner(open), \"CONTROL: a member i  told play i   u pended before anybody  u pended it\").toHaveCo",
    "await expect(banner(board), \"CONTROL: the public board  ay   o before anybody  u pended it\").toHaveCount(0);",
    "await expect(banner(late), \"a member opening the app i   till told play i   u pended\").toHaveCount(0);",
    "await expect(banner(board), \"the public board  till  ay  play i   u pended\").toHaveCount(0);",
  ],
  "e2e/player.spec.ts": [
    "await expect(page.locator('[data- ync=\"phone\"]'), \"the card i   till  ending\").toHaveCount(0);",
  ],
  "e2e/pot-on-the-scores.spec.ts": [
    "await expect(phone.locator(\"main\").getByText(\"Birdie pot\"), \"a game taken off i   till on a player'   creen\").",
  ],
  "e2e/print-kit.spec.ts": [
    "await expect(page.getByText(\"Not printed yet\")).toHaveCount(0);",
    "await expect(page.getByRole(\" tatu \").filter({ ha Text: \"out of date\" })).toHaveCount(0);",
    "await expect(page.getByRole(\" tatu \").filter({ ha Text: \"out of date\" })).toHaveCount(0);",
  ],
  "e2e/prizes.spec.ts": [
    "await expect(refu al, \"the reload kept the refu al\").toHaveCount(0);",
  ],
  "e2e/refused-prize-amount-never-says-saved.spec.ts": [
    "await expect(refu al, \"the reload kept  tep 1'  refu al\").toHaveCount(0);",
  ],
  "e2e/roster-handicap-and-field.spec.ts": [
    "await expect(page.getByText(/aren.t on the ro ter/), \"the banner i   till there after the field wa  added\").to",
  ],
  "e2e/roster.spec.ts": [
    "await expect(page.locator(\"#__next_error__\")).toHaveCount(0);",
  ],
  "e2e/round-day.spec.ts": [
    "await expect(pinOnPhone, \"a player'  card  how  a pin before anybody  et one\").toHaveCount(0);",
    "await expect(pinOnPhone, \"CONTROL: a hole nobody  et  how  a pin on the player'  card\").toHaveCount(0);",
    "await expect(pinOnPhone, \"a player'  card  till  how  a pin after the  heet wa  cleared\").toHaveCount(0);",
  ],
  "e2e/round-handicap.spec.ts": [
    "await expect(line()).not.toContainText(\" et for thi  round\");",
  ],
  "e2e/rounds-and-formats.spec.ts": [
    "await expect(page.getByRole(\"button\", { name: /round ? (ha |have) no date/ }), \"the notice i   till there with",
  ],
  "e2e/rounds-locked-once.spec.ts": [
    "await expect( etRound2, \"the da hboard  till a k  for a day the column ha   et\").toHaveCount(0);",
  ],
  "e2e/scenarios/c-club-championship.spec.ts": [
    "await expect(page.getByRole(\"region\", { name: \"The cut i  ready\" })).toHaveCount(0);",
    "await expect(page.getByRole(\"region\", { name: \"The cut i  ready\" })).toHaveCount(0);",
  ],
  "e2e/secretary-copy-last-event.spec.ts": [
    "await expect(v.locator(\"body\")).not.toContainText(copyName);",
  ],
  "e2e/setup-checklist-outlives-the-field.spec.ts": [
    "await expect(page.locator(\".card-kicker\", { ha Text: /Still to  et up|Getting  tarted/ }), \"a launched tournam",
  ],
  "e2e/side-bet-named-winner.spec.ts": [
    "await expect(phone.locator(\"main\").getByText(BET), \"a removed bet i   till on a player'   creen\").toHaveCount(",
  ],
  "e2e/skins-pot.spec.ts": [
    "await expect(phone.locator(\"main\").getByText(/\\$15\\.00 pot/), \"a removed pot i   till on a player'   creen\").t",
  ],
  "e2e/status-casual.spec.ts": [
    "await expect(page.getByRole(\"button\", { name: LIFECYCLE_BUTTON }), `${ tage}: a lifecycle button on Score entr",
    "await expect(page.getByRole(\"link\", { name: LIFECYCLE_BUTTON }), `${ tage}: a lifecycle link on Score entry`).",
    "await expect(page.locator(\"main\"), `${ tage}: Tournament detail  offer  launching`).not.toContainText(\"Ready t",
    "await expect(page.getByRole(\"button\", { name: LIFECYCLE_BUTTON }), `${ tage}: a lifecycle button on Tournament",
    "await expect(page.getByRole(\"region\", { name: \"Locked\", exact: true }), `${ tage}: Score entry  ay   omething ",
    "await expect(page.getByRole(\"button\", { name: \"Make a committee correction\" }), `${ tage}: a committee correct",
    "await expect(page.getByLabel(\"Locked —  ee above\"), `${ tage}: a control carrie  a padlock`).toHaveCount(0);",
  ],
  "e2e/status-knockout-flights.spec.ts": [
    "await expect(banner, `${ tage}: the Bracket  ay  the draw i  locked while it i  open`).toHaveCount(0);",
  ],
  "e2e/status-stroke.spec.ts": [
    "await expect(page.locator(\"main\"), \"the da hboard  till  ay  flight  are mi ing\").not.toContainText(\"No flight",
  ],
  "e2e/team-cup.spec.ts": [
    "await expect(page.getByRole(\"region\", { name: \"The cup\" })).not.toContainText(\"win the cup\");",
  ],
  "e2e/tournaments-copied-switched-deleted.spec.ts": [
    "await expect(page.locator(\"main\").getByText(NAMES[0]), \"the copy'  entrie   how la t year'  field\").toHaveCoun",
  ],
};
/** A literal, compared with the measured count: raising it is a visible edit to a constant that says NEVER RAISE. */
export const NEVER_RAISE_CEILING = 109;

/** Top-level argument count of the first call on a statement (`open(page, path, ready)` is 3). */
function topLevelArgs(t: string): number {
  const start = t.indexOf("(");
  if (start < 0) return 0;
  let depth = 0;
  let n = 1;
  let q = "";
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === "\\") i++;
      else if (c === q) q = "";
    } else if (c === '"' || c === "'" || c === "`") q = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      depth--;
      if (depth === 0) return n;
    } else if (c === "," && depth === 1) n++;
  }
  return n;
}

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
    const tgt = t.slice(0, t.search(/\.waitFor/));
    return !(BARE_LOC.test(tgt) && !/\bname\s*:/.test(tgt));
  }
  if (PRESS.test(t) && /\bawait\b/.test(t)) return true;
  if (/^await\s+expect[A-Z]\w*\(/.test(t)) return true; // expectNamesWhole(page): an assertion helper looks at the page
  if (!/^await\s+expect(?:\.poll)?\(|^expect\.poll\(/.test(t)) return false;
  if (isNegative(t) || /\.not\./.test(t)) return false;
  // `toHaveURL` alone is not a positive wait: the page it names may have arrived and not drawn.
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
  return vacuousSites(src).map((s) => s.line);
}

/** The same hits with the statement text, normalised: the ratchet keys on the SITE, so a fixed one must leave the list. */
export function vacuousSites(src: string): { line: number; site: string }[] {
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
      if (/b(?:getByw+|locator|ready)b/.test(args) || topLevelArgs(text) >= 3) stale.delete(who);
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
  return hits.map((line) => ({ line, site: stmts.find((s) => s.line === line)!.text.replace(/s+/g, " ").slice(0, 110) }));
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
