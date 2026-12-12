import type { Locator, Page } from "@playwright/test";
import { seriousAxeFaults, type AxeFault } from "./screen-checks";
import { overflowing, pageSidewaysPx } from "./overflow";

/**
 * THE DELIGHT BAR'S SHARED BROWSER CHECKS (UX-1, 8 Dec 2026).
 *
 * The UI/UX Lead's bar (`uiux-delight-bar-8dec.md`, section 7 "UX-1") asks every redesign slice (C1-C5, S5, S5b,
 * NAV-2) to pass the same five measurements. They are written ONCE, here, and the slices CALL them: a slice
 * that copies one has two rules, and the day one is edited the other quietly stops guarding.
 *
 *   firstResponseMs(...)                F1  a press shows a change within 100 ms
 *   primariesInFirstScreen(page)        E3/E4  how many filled primaries are in the first screen, and where
 *   noPageScrollX(page)                 O6  the page never scrolls sideways (only a scroller may)
 *   watchLayoutShift / layoutShift      F7  cumulative layout shift from first paint to settled
 *   animationsUnderReducedMotion(page)  D2  nothing is moving under reduced motion
 *   withMotion(page, fn)                D2  the suite runs with motion OFF; this turns it ON for one step
 *   whileOffline(...)                   F3  offline is told, never hidden
 *
 * SHAPE. Every check MEASURES in the browser and then JUDGES in plain functions (`*Verdict`) that return `null`
 * when the bar is met and one sentence when it is not. The judging is unit-tested (`the-bar.test.ts`, mutated);
 * the measuring is proved on a planted fault by `the-bar-controls.spec.ts`. A spec asserts
 * `expect(verdict, "...").toBeNull()` so the sentence is the failure message.
 *
 * Playwright is imported for TYPES only (its `expect` arrives through `overflow.ts`, which a unit test may load), so the unit tests can load this file.
 */

/* ── the figures, as the bar writes them ─────────────────────────────────────────────────────────────────── */

/** F1: the pressed control shows a change a person can see within this many milliseconds. */
export const FIRST_RESPONSE_MS = 100;
/** F7: cumulative layout shift, first paint to settled, at 393 px. */
export const SHIFT_CEILING = 0.05;
/** E3: the first screen of a room holds exactly one filled primary, or none while it waits or is complete. */
export const PRIMARIES_IN_A_ROOM = 1;

/* ── what main does not meet yet: each entry names the slice that empties it ─────────────────────────────── */

/**
 * THE BAR ASSERTS ONLY WHAT MAIN ALREADY MEETS. Everything the bar asks that main does not meet yet is a line
 * here, naming the slice that must meet it. The slice deletes its own lines in its own PR (and the unit test
 * `the-bar.test.ts` refuses an entry with no owner, and an owner that is not a known slice), so the list only
 * ever gets shorter and each entry has a person on the hook. A screen on this list is MEASURED and logged by
 * `the-bar.spec.ts` (the figure appears in the CI log as `[bar]`) but not failed.
 */
export type NotYet = { check: "primaries" | "first-screen" | "layout-shift" | "first-response"; screen: string; slice: string; why: string };

export const SLICES = ["C1", "C2", "C3", "C4", "C5", "S4", "S5", "S5b", "NAV-2", "GP-5"] as const;

/**
 * The screens the bar's first-screen checks name, with the slice that owns each one's figures (section 7 of the bar).
 *   firstScreenLimit  E4: the lowest a primary may end, at 393x851; null where the bar names none for this screen.
 *   noPrimary         E3: what a room showing NO primary may mean. "never" unless the owning slice sets
 *                     "waiting-or-complete" for a room that can truly be waiting or complete.
 */
type OwnedScreen = { screen: string; slice: string; name: string; firstScreenLimit: number | null; noPrimary: "never" | "waiting-or-complete" };
const OWNED_SCREENS: readonly OwnedScreen[] = [
  { screen: "/dashboard", slice: "C1", name: "the home", firstScreenLimit: 420, noPrimary: "never" },
  // E4 on score entry is S5b's ("E4 card-first", bar section 7): the first hole box's TOP < 771, not a primary's bottom, so it has no limit here (see FIRST_SCREEN_OWED).
  { screen: "/entry", slice: "C2", name: "score entry", firstScreenLimit: null, noPrimary: "never" },
  // The bar names no E4 on the board.
  { screen: "/leaderboard", slice: "C3", name: "the board", firstScreenLimit: null, noPrimary: "never" },
  { screen: "/money", slice: "C4", name: "Winners & money", firstScreenLimit: 771, noPrimary: "never" },
];

/** E4's limit for a screen (null: the bar names none here, or it is measured another way). */
export function firstScreenLimit(screen: string): number | null {
  return OWNED_SCREENS.find((o) => o.screen === screen)?.firstScreenLimit ?? null;
}

/**
 * E4's figures are for a phone of exactly this size, and no project in `playwright.config.ts` is it on every engine:
 * Chromium's `phone` is a Pixel 5, whose VIEWPORT is 393x727 (851 is its screen), WebKit's is an iPhone 13 (390x664),
 * and only Firefox's is 393x851. So the E4 walk sets this size itself (`test.use`), on every engine's phone project.
 */
export const E4_VIEWPORT = { width: 393, height: 851 } as const;

/** The screens the E4 walk judges: those the bar gives a limit. */
export const E4_SCREENS: readonly string[] = OWNED_SCREENS.filter((o) => o.firstScreenLimit !== null).map((o) => o.screen);

/**
 * The CONTROL on the E4 walk: it ran at the bar's size and judged every screen that has a limit. A sentence when
 * not, so an E4 that silently judged nothing (the wrong size, a screen skipped) fails with the reason.
 */
export function firstScreenWalkVerdict(size: { width: number; height: number } | null, judged: number): string | null {
  if (!size || size.width !== E4_VIEWPORT.width || size.height !== E4_VIEWPORT.height)
    return `E4 CONTROL: the walk ran at ${size ? `${size.width}x${size.height}` : "no viewport"}, not the bar's ${E4_VIEWPORT.width}x${E4_VIEWPORT.height}, so E4 judged nothing`;
  if (judged !== E4_SCREENS.length) return `E4 CONTROL: the walk judged ${judged} of the ${E4_SCREENS.length} screens the bar gives a limit`;
  return null;
}

/** E3's allowance for a room showing no primary, per screen. */
export function noPrimaryAllowance(screen: string): "never" | "waiting-or-complete" {
  return OWNED_SCREENS.find((o) => o.screen === screen)?.noPrimary ?? "never";
}

const NOT_YET_SCREEN_CHECKS: NotYet[] = OWNED_SCREENS.flatMap(({ screen, slice, name, firstScreenLimit: limit }) => {
  const lines: NotYet[] = [{ check: "primaries", screen, slice, why: `E3: ${name} has not been measured for exactly one filled primary; ${slice} sets the figure and deletes this line` }];
  if (limit !== null) lines.push({ check: "first-screen", screen, slice, why: `E4: ${name}'s primary must end by y ${limit} at 393x851; ${slice} deletes this line` });
  return lines;
});

/**
 * F1 ON THE PRESSES MAIN ALREADY HAS (UX-1, 11 Dec 2026). `the-bar-first-response.spec.ts` presses each of these as the
 * person who would, and prints the figure as `[bar] F1 <press> (<project>): N ms`. NO FIGURE HAS BEEN MEASURED YET (the
 * author could not run a browser): every press is on `NOT_YET` as `first-response`, so a slow one is PRINTED and not failed.
 * The first CI run's lines are the measurement; a press that met 100 ms has its line deleted by the slice named (it
 * is then asserted), one that did not is that slice's finding. `screen` on a first-response line is the press's name.
 * A confirm is its own press: it is the one that does the work.
 */
export const F1_PRESSES: readonly { press: string; slice: string }[] = [
  { press: "Save scorecard", slice: "C2" },
  { press: "Close Round", slice: "NAV-2" },
  { press: "Close Round (confirm)", slice: "NAV-2" },
  { press: "Make results final", slice: "S5" },
  { press: "Make results final (confirm)", slice: "S5" },
  { press: "Award prizes", slice: "C4" },
  { press: "Award (choose the winner)", slice: "C4" },
  { press: "Publish to players", slice: "NAV-2" },
  { press: "Publish to players (confirm)", slice: "NAV-2" },
  { press: "What's next row", slice: "C1" },
];

const NOT_YET_FIRST_RESPONSE: NotYet[] = F1_PRESSES.map(({ press, slice }) => ({
  check: "first-response",
  screen: press,
  slice,
  why: `F1: "${press}" has no measured figure on main; the first CI run prints it as [bar] F1; ${slice} deletes this line once it answers within ${FIRST_RESPONSE_MS} ms`,
}));

export const NOT_YET: readonly NotYet[] = [
  ...NOT_YET_SCREEN_CHECKS,
  ...NOT_YET_FIRST_RESPONSE,
  { check: "layout-shift", screen: "/dashboard", slice: "C1", why: "F7: the home's shift is unmeasured on main; C1 records it, then asserts <= 0.05" },
  { check: "layout-shift", screen: "/entry", slice: "C2", why: "F7: score entry's shift is unmeasured on main; C2 records it, then asserts <= 0.05" },
  { check: "layout-shift", screen: "/leaderboard", slice: "C3", why: "F7: the board's shift is unmeasured on main; C3 records it, then asserts <= 0.05" },
  { check: "layout-shift", screen: "/money", slice: "C4", why: "F7: Winners & money has no shift figure on main; C4 records it, then asserts <= 0.05" },
];

/**
 * F1 on a press that does NOT exist on main, so no spec in this folder can press it. This is a register of who owes
 * one, not a list a spec reads (the presses main has are `F1_PRESSES`, above). The owning slice calls
 * `firstResponseMs` (with its pressed control's cell as `scope`) in its OWN spec and removes its line in the same PR.
 */
export const FIRST_RESPONSE_OWED: readonly { press: string; slice: string; why: string }[] = [
  // The one-player card's pad key is measured and asserted in `one-press-score-pad.spec.ts` (C2a).
  { press: "pad key, group card", slice: "C2", why: "the group's pad does not exist yet; C2b measures it with firstResponseMs" },
  { press: "Publish", slice: "S4", why: "measured when S4 lands the Publish dialog" },
];

/**
 * F3 on the STAFF card. The bar asks for a hole entered with the network cut on the staff card too (`/entry`, "Save scorecard"
 * offline: it must not say Saved); `the-bar.spec.ts` does only the player's card (`/me/card`). It is a register, not a
 * NOT_YET line, because a NOT_YET line must be read by a spec and counts against its slice's ceiling (this is neither: no spec
 * reads it yet, and it is a gap in what is MEASURED, not a figure main misses). C2 adds the step, using `whileOffline` and
 * `offlineStatusVerdict`, and deletes this line in the same PR.
 */
export const OFFLINE_OWED: readonly { screen: string; slice: string; why: string }[] = [
  { screen: "/entry", slice: "C2", why: "F3 on the staff card is not measured: C2 enters a hole offline on /entry and asserts the status never says Saved" },
];

/**
 * E4 measured ANOTHER way, NOT asserted here: a register of who owes one, not a list the spec reads (as
 * `FIRST_RESPONSE_OWED`). Score entry's E4 is the first hole box's TOP above y 771 at 393x851 (bar section 7,
 * "E4 card-first"), not a primary's bottom, so `firstScreenVerdict` cannot judge it. S5b measures it in its own
 * spec and removes its line in the same PR.
 */
export const FIRST_SCREEN_OWED: readonly { screen: string; slice: string; why: string }[] = [
  { screen: "/entry", slice: "S5b", why: "score entry's first hole box must start above y 771 at 393x851; S5b measures the box's top in its own spec" },
];

/** The screens the first-screen checks walk on main, in the order the bar names them. */
export const BAR_SCREENS: readonly string[] = OWNED_SCREENS.map((o) => o.screen);

/**
 * The screens `the-bar.spec.ts` asks `notYet(check, screen)` about, per kind: E3 and F7 on every bar screen, E4 only
 * where the bar gives a limit. A NOT_YET line on any other screen is read by nobody, so deleting it would start
 * nothing; `the-bar.test.ts` refuses such a line.
 */
export function screensJudgedFor(check: NotYet["check"]): readonly string[] {
  if (check === "first-response") return F1_PRESSES.map((p) => p.press);
  return check === "first-screen" ? E4_SCREENS : BAR_SCREENS;
}

/** Is this check on this screen waiting for its slice? */
export function notYet(check: NotYet["check"], screen: string): NotYet | undefined {
  return NOT_YET.find((n) => n.check === check && n.screen === screen);
}

/* ── the judging: plain functions, no browser ────────────────────────────────────────────────────────────── */

export type ShiftEntry = { value: number; hadRecentInput: boolean };

/** The CLS score: shifts that follow the person's own input do not count (the web-vitals definition). */
export function layoutShiftScore(entries: readonly ShiftEntry[]): number {
  return entries.reduce((sum, e) => (e.hadRecentInput ? sum : sum + e.value), 0);
}

export function shiftVerdict(score: number, where: string, ceiling: number = SHIFT_CEILING): string | null {
  return score <= ceiling ? null : `F7: ${where} shifted ${score.toFixed(3)} from first paint to settled; the bar is ${ceiling}`;
}

export function firstResponseVerdict(ms: number | null, what: string, ceiling: number = FIRST_RESPONSE_MS): string | null {
  if (ms === null) return `F1: pressing ${what} changed nothing a person can see within 2 s`;
  return ms <= ceiling ? null : `F1: pressing ${what} first showed a change after ${Math.round(ms)} ms; the bar is ${ceiling} ms`;
}

export type Primaries = { count: number; bottoms: number[] };

/** E3: exactly one filled primary in the first screen; none is allowed only when the room says it is waiting or complete. */
export function primariesVerdict(found: Primaries, where: string, none: "waiting-or-complete" | "never" = "never"): string | null {
  if (found.count === PRIMARIES_IN_A_ROOM) return null;
  if (found.count === 0 && none === "waiting-or-complete") return null;
  return `E3: ${where} shows ${found.count} filled primary buttons in its first screen; the bar is exactly ${PRIMARIES_IN_A_ROOM}${none === "waiting-or-complete" ? " (or none while waiting or complete)" : ""}`;
}

/** E4: the primary's bottom edge sits inside the first screen's limit. */
export function firstScreenVerdict(found: Primaries, limit: number, where: string): string | null {
  if (found.count === 0) return `E4: ${where} shows no primary at all in its first screen`;
  const lowest = Math.max(...found.bottoms);
  return lowest <= limit ? null : `E4: ${where}'s primary ends at y ${Math.round(lowest)}; the bar is ${limit}`;
}

export type Sideways = { over: number; offenders: string[] };

/** O6: the page never scrolls sideways. A scroller (`overflow-x: auto|scroll`) may; it is not counted. */
export function scrollXVerdict(found: Sideways, where: string): string | null {
  if (found.over <= 0 && found.offenders.length === 0) return null;
  return `O6: ${where} scrolls sideways by ${found.over}px${found.offenders.length ? `; past the edge: ${found.offenders.slice(0, 5).join(", ")}` : ""}`;
}

/** D2: under reduced motion nothing is moving. `names` are the animations still running or pending. */
export function stillMovingVerdict(names: readonly string[], where: string): string | null {
  return names.length === 0 ? null : `D2: ${where} still has ${names.length} animation(s) running under reduced motion: ${names.slice(0, 5).join(", ")}`;
}

/** F3: the words a screen may not use for a score that has not reached the server. */
export const WHEN_NOT_SENT_THE_SCREEN_NEVER_SAYS = /\b(saved|sent)\b(?!\s+on this phone)/i;

/** F3: offline, a status line may not say Saved/Sent (a score held "saved on this phone" is the honest word). */
export function offlineStatusVerdict(statusText: readonly string[], where: string): string | null {
  if (statusText.every((t) => t.trim() === "")) return `F3: ${where} said nothing at all about a score entered with no signal`;
  const lie = statusText.find((t) => WHEN_NOT_SENT_THE_SCREEN_NEVER_SAYS.test(t.replace(/not saved|not sent/gi, "")));
  return lie ? `F3: ${where} said "${lie.trim().slice(0, 80)}" while the phone was offline` : null;
}


/**
 * A5. axe's SERIOUS and CRITICAL faults on a redesigned screen opened under the preview (`?stepper=1&build=1`), at
 * the project's width, on each ground. The faults the console sweep already lists for that screen at 320
 * (`e2e/built-screen-checks-known.json`, each with a backlog id and a date) are known; any other rule is new.
 * C2 and C3 call the same function with the card look on.
 */
export const GROUNDS = ["dark", "light"] as const;

/** The axe rule ids the sweep's known list holds for `path` (any width, either ground, any section of it). */
export function knownAxeRules(knownLines: readonly string[], path: string): string[] {
  const rules = new Set<string>();
  for (const line of knownLines) {
    const m = /^\d+ (?:dark|light) (\S+?)(?:#\S+)? :: a11y :: (\S+)/.exec(line);
    if (m && m[1] === path) rules.add(m[2]);
  }
  return [...rules].sort();
}

export function axeVerdict(faults: readonly { rule: string; impact: string; elements: string[] }[], known: readonly string[], where: string): string | null {
  const fresh = faults.filter((f) => !known.includes(f.rule));
  if (fresh.length === 0) return null;
  return `A5: ${where} has ${fresh.length} serious or critical accessibility fault(s) that are not on the known list: ${fresh.map((f) => `${f.rule} (${f.impact}) ${f.elements[0] ?? ""}`).join("; ")}`;
}

/** Run axe (`axeSource` is `node_modules/axe-core/axe.min.js`, read once) and return only what is serious or critical. */
export async function axeSeriousFaults(page: Page, axeSource: string): Promise<AxeFault[]> {
  return seriousAxeFaults(page, axeSource);
}

/* ── the measuring: in the browser ───────────────────────────────────────────────────────────────────────── */

/**
 * F1. Press, and read how long the page took to SHOW something. `press` is the Playwright press itself
 * (`() => locator.click()`), so a slice measures the press it already makes. The clock starts at the page's own
 * `click` (capture phase, before any handler; a press is the click, not the finger resting on the glass) and stops at the first change that BELONGS TO THE PRESS or, for a go
 * link, at `pagehide`. What belongs to it: a change inside the pressed control (its label, `disabled`, `aria-busy`, a class),
 * the pressed control taken out of the page (a confirm that closes its dialog), inside what it names with `aria-controls`,
 * `aria-owns` or `aria-describedby`, a status, alert or dialog added anywhere, or the address changing (a soft navigation).
 * For a dropdown or text box the control's own row or form counts, since its value is not a mutation. A clock, a poll or a
 * late hydration elsewhere does not answer for the press. `scope` limits where the observer looks at all. `null` = nothing within 2 s.
 */
export async function firstResponseMs(page: Page, press: () => Promise<unknown>, scope?: Locator): Promise<number | null> {
  // Self-contained: Playwright sends this function's source to the page.
  const arm = (root: Element | null) => {
    const w = window as unknown as { __barFirst?: { t0: number | null; at: number | null; stop: () => void } };
    w.__barFirst?.stop();
    try {
      sessionStorage.removeItem("bar:first");
    } catch {
      /* storage refused: the in-page figure still answers */
    }
    const state = { t0: null as number | null, at: null as number | null, stop: () => {} };
    let pressed: Element | null = null;
    const href0 = location.href;
    const LIVE = '[role="status"], [role="alert"], [role="dialog"], [role="alertdialog"], dialog';
    const onDown = (e: Event) => {
      if (state.t0 !== null) return;
      state.t0 = performance.now();
      const el = e.target instanceof Element ? e.target : null;
      pressed = el ? (el.closest("button, a, select, input, textarea, summary, [role=button], [role=link], [role=menuitem]") ?? el) : null;
    };
    // Whether a change is the pressed control's own (see the docblock of firstResponseMs).
    const belongs = (r: MutationRecord): boolean => {
      const p = pressed;
      if (!p) return false;
      const target = r.target;
      const box = p.matches("select, input, textarea") ? (p.closest("li, tr, [role=row], fieldset, form, [role=group]") ?? p) : p;
      if (box.contains(target)) return true;
      for (const attr of ["aria-controls", "aria-owns", "aria-describedby"]) {
        for (const id of (p.getAttribute(attr) ?? "").split(/\s+/).filter(Boolean)) {
          const named = document.getElementById(id);
          if (named && named.contains(target)) return true;
        }
      }
      for (const n of Array.from(r.removedNodes)) if (n.contains(p)) return true;
      for (const n of Array.from(r.addedNodes)) if (n instanceof Element && (n.matches(LIVE) || n.querySelector(LIVE))) return true;
      return location.href !== href0;
    };
    const mark = () => {
      if (state.t0 === null || state.at !== null) return;
      state.at = performance.now();
      try {
        sessionStorage.setItem("bar:first", String(state.at - state.t0));
      } catch {
        /* as above */
      }
    };
    const mo = new MutationObserver((records) => {
      if (records.some(belongs)) mark();
    });
    mo.observe(root ?? document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    document.addEventListener("click", onDown, true);
    document.addEventListener("change", onDown, true);
    window.addEventListener("pagehide", mark, true);
    state.stop = () => {
      mo.disconnect();
      document.removeEventListener("click", onDown, true);
      document.removeEventListener("change", onDown, true);
      window.removeEventListener("pagehide", mark, true);
    };
    w.__barFirst = state;
  };
  if (scope) await scope.evaluate(arm);
  else await page.evaluate(arm, null);
  await press();
  // A go link starts a navigation: the page that measured it is gone, and its figure waits in sessionStorage.
  const read = () =>
    page.evaluate(() => {
      const s = (window as unknown as { __barFirst?: { t0: number | null; at: number | null } }).__barFirst;
      if (s && s.t0 !== null && s.at !== null) return s.at - s.t0;
      const kept = sessionStorage.getItem("bar:first");
      return kept === null ? null : Number(kept);
    });
  const deadline = Date.now() + 2000;
  for (;;) {
    const ms = await read().catch(() => null);
    if (ms !== null) return ms;
    if (Date.now() > deadline) return null;
    await page.waitForTimeout(25);
  }
}

/** E3/E4. The filled primaries (`.btn-primary`, `.c-primary`) visible in the first screen, and where each ends. */
export async function primariesInFirstScreen(page: Page): Promise<Primaries> {
  return page.evaluate(() => {
    const vh = window.innerHeight;
    const bottoms: number[] = [];
    document.querySelectorAll(".btn-primary, .c-primary").forEach((el) => {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || el.closest("[hidden], [aria-hidden='true']")) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.top >= vh || r.bottom <= 0) return;
      bottoms.push(r.bottom);
    });
    return { count: bottoms.length, bottoms };
  });
}

/** O6. The page's own sideways scroll, and anything past the right edge that no scroller holds (the shared `overflowing`). */
export async function noPageScrollX(page: Page): Promise<Sideways> {
  const past = await overflowing(page);
  return { over: await pageSidewaysPx(page), offenders: past.map((o) => o.cls || o.text || "?") };
}

/** F7, step 1: call BEFORE `goto`. Records every layout shift from the first paint of the next page. */
export async function watchLayoutShift(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __barShifts: { value: number; hadRecentInput: boolean }[]; __barObserver?: PerformanceObserver };
    w.__barShifts = [];
    try {
      const take = (list: { getEntries(): PerformanceEntry[] }) => {
        for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) w.__barShifts.push({ value: e.value, hadRecentInput: e.hadRecentInput });
      };
      const observer = new PerformanceObserver((list) => take(list));
      observer.observe({ type: "layout-shift", buffered: true });
      w.__barObserver = observer;
    } catch {
      /* a browser with no layout-shift entries (WebKit) records nothing; layoutShift() says so */
    }
  });
}

/** F7, step 2: after the page has settled. `supported: false` where the browser has no such entries (do not judge it). */
export async function layoutShift(page: Page): Promise<{ score: number; supported: boolean; seen: string }> {
  await page.waitForLoadState("load");
  await page.waitForTimeout(1000);
  return page.evaluate(() => {
    const w = window as unknown as { __barShifts?: { value: number; hadRecentInput: boolean }[]; __barObserver?: PerformanceObserver };
    // An observer reports when the main thread is idle: take what it holds but has not yet handed over.
    for (const e of (w.__barObserver?.takeRecords() ?? []) as unknown as { value: number; hadRecentInput: boolean }[]) (w.__barShifts ??= []).push({ value: e.value, hadRecentInput: e.hadRecentInput });
    const supported = typeof PerformanceObserver !== "undefined" && (PerformanceObserver.supportedEntryTypes ?? []).includes("layout-shift");
    const entries = w.__barShifts ?? [];
    const seen = `${entries.length} entries, ${entries.filter((e) => e.hadRecentInput).length} after input, raw total ${entries.reduce((s, e) => s + e.value, 0).toFixed(3)}`;
    return { score: entries.reduce((s, e) => (e.hadRecentInput ? s : s + e.value), 0), supported, seen };
  });
}

/**
 * D2. Put the page under reduced motion, let it draw, and name every animation or transition still running.
 * Finished animations do not count (a `fill: forwards` end state is a held picture, not motion); the global rule
 * in `design-system.css` gives every animation one 0.01 ms run, so it is polled to rest for up to 1 s.
 */
export async function animationsUnderReducedMotion(page: Page): Promise<string[]> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let names: string[] = [];
  for (let i = 0; i < 20; i++) {
    names = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === "running" || a.pending)
        .map((a) => {
          const anim = a as CSSAnimation & CSSTransition;
          const target = (a.effect as KeyframeEffect | null)?.target as Element | null;
          const where = target ? target.tagName.toLowerCase() + (typeof target.className === "string" && target.className ? "." + target.className.split(" ")[0] : "") : "?";
          return `${anim.animationName ?? anim.transitionProperty ?? "animation"} on ${where}`;
        }),
    );
    if (names.length === 0) return names;
    await page.waitForTimeout(50);
  }
  return names;
}

/**
 * D2, motion ON. Every browser test runs with motion OFF (`playwright.config.ts`), so motion is never proved.
 * `withMotion` turns it ON for the steps in `during` and puts reduced motion back, even if they throw. Returns
 * what `during` returned. Prefer this to `E2E_MOTION=full` (a whole-suite switch nobody sets on a PR).
 */
export async function withMotion<T>(page: Page, during: () => Promise<T>): Promise<T> {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  try {
    return await during();
  } finally {
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
}

/** True when the page believes the person has asked for reduced motion (the control for `withMotion`). */
export async function prefersReducedMotion(page: Page): Promise<boolean> {
  return page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/**
 * F3. Cut the network, run `act` (enter a hole and press Save), read every `role="status"` line, then put the
 * network back and let `after` drain. Returns the status lines for `offlineStatusVerdict`.
 */
export async function whileOffline(
  page: Page,
  context: { setOffline: (offline: boolean) => Promise<void> },
  act: () => Promise<unknown>,
  after?: () => Promise<unknown>,
): Promise<string[]> {
  await context.setOffline(true);
  try {
    await act();
    await page.waitForTimeout(500);
    // Only a status line a person can see: a hidden region's text is not told to anybody.
    return await page.locator('[role="status"]:visible').allInnerTexts();
  } finally {
    await context.setOffline(false);
    if (after) await after();
  }
}
