/**
 * THE CONSOLE SHELL'S CEILINGS (navigation slice N0; the UI/UX Lead's "Card and Rail" plan, 8 Dec 2026).
 *
 * The shell is the chrome around a room: the phone's top bar, the event bar, the stepper strip, the
 * sidebar, the tab bar and its drawer. N0 only MEASURES it, so the slices that rebuild it (N1 to N9)
 * have a ceiling to ratchet DOWN. Same shape as `journey-budgets.ts`: `e2e/shell-budget.spec.ts` logs one
 * `SHELL {…}` line per width and shell, and a figure OVER its ceiling logs `SHELL-BREACH` and fails.
 *
 * STATUS: DESK-COUNTED. Every figure below is worked out from the stylesheets and the components
 * (`MobileTopBar` 56px sticky, `EventContextBar` 37px, `.app-main` padding 26px, the stepper strip about
 * 60px, `.m-tabbar` 80px, `NAV` 28 entries), NOT read off a browser. CI's first `SHELL` line confirms each
 * one; correct the figure from that line in the follow-up commit, as the journeys' ceilings were.
 * A ceiling is lowered in the pull request that earns it, with the figure pasted. None is raised.
 *
 * Counted per width (393 phone, 1280 desk) and shell (`production` = today's default; `preview` = the
 * `?stepper=1&build=1` shell Ajay previews). One phase only: the standing fixture is one tournament in
 * one state, so the four phases of the plan are not walked here; the unit test and the next slices say so.
 */

export type ShellShell = "production" | "preview";
export type ShellWidth = 393 | 1280;

/** What one room shows, measured in the browser (facts only; the judging below is pure). */
export type ShellFigures = {
  width: ShellWidth;
  shell: ShellShell;
  room: string;
  /** Px from the top of the page to the top of the room's own h1: the chrome stacked above the room. */
  h1Top: number;
  /** Px of fixed chrome at the bottom of the screen (the phone's tab bar; 0 where none is drawn). */
  bottomChrome: number;
  /** Computed font size, px, of the event's name in the event bar. */
  eventNamePx: number;
  /** h1 elements on the screen. */
  h1Count: number;
  /** 1 when the room's head is `PageHeader` (it carries the `page-kicker` line), else 0. */
  pageHeader: number;
  /** Links in the navigation: the phone's drawer once opened, or the desk's sidebar. */
  navLinks: number;
  /** Links on the screen that go UP or BACK (text "Back" / "Up", or an aria-label naming either). */
  backLinks: number;
};

/** The phone's Back button, pressed with the menu open: does it close the menu and stay on the room? */
export type BackFigure = { shell: ShellShell; room: string; closesMenu: boolean };

type Ceil = { h1Top: number; bottomChrome: number; eventNamePx: number; navLinks: number };

/** The rooms measured: the same six in every width and shell. Standing-fixture screens, no ids needed. */
export const SHELL_ROOMS = ["/dashboard", "/event", "/registration", "/leaderboard", "/roster", "/organization"] as const;

/**
 * DESK-COUNTED ceilings, per width and shell. `h1Top` is the figure that must fall (target 136 or less at
 * 393, plan 8 Dec); `bottomChrome` the tab bar (80 now; 56 without a Now line); `navLinks` the menu (28 now;
 * target 12 or fewer at a phone); `eventNamePx` is a FLOOR, not a ceiling (the name must not be smaller
 * than 13 today, and rises with N1), so it is held in `SHELL_FLOORS`.
 */
export const SHELL_CEILINGS: Record<ShellWidth, Record<ShellShell, Ceil>> = {
  393: {
    // 56 top bar + 37 event bar + 26 main padding, then the page's kicker line.
    production: { h1Top: 140, bottomChrome: 80, eventNamePx: 13, navLinks: 28 },
    // The stepper strip (about 60) stands above the head.
    preview: { h1Top: 200, bottomChrome: 80, eventNamePx: 13, navLinks: 28 },
  },
  1280: {
    // No phone top bar at a desk: 37 event bar + 26 padding, then the kicker.
    production: { h1Top: 80, bottomChrome: 0, eventNamePx: 13, navLinks: 28 },
    preview: { h1Top: 150, bottomChrome: 0, eventNamePx: 13, navLinks: 28 },
  },
};

/** The event name's smallest size today (px): N1 raises it, so the ratchet is a floor that must go UP. */
export const SHELL_FLOOR_EVENT_NAME_PX = 13;

/** Rooms that draw their own h1 and not `PageHeader`'s, at most (of the six): fewer is better, N5a to N5c. */
export const SHELL_OWN_H1_CEILING = 6;

/** Back with the menu open leaves the page today; N3 makes it close the sheet and flips this. */
export const SHELL_BACK_CLOSES_MENU_TODAY = false;

/** Links that go up or back, per room, at most today (three pages have one: courses, member, reports/final). */
export const SHELL_BACK_LINKS_CEILING = 1;

/**
 * Judge facts against ceilings. Pure. An empty list is clean. Pixels are compared rounded, so a
 * half-pixel of anti-aliasing is not a breach; a figure UNDER its ceiling is reported too, so that the
 * ceiling is lowered in the same pull request (the ratchet both ways, as the journeys').
 */
export function shellBreaches(
  figures: ShellFigures[],
  backs: BackFigure[],
  ceilings: typeof SHELL_CEILINGS = SHELL_CEILINGS,
): string[] {
  const out: string[] = [];
  for (const f of figures) {
    const c = ceilings[f.width]?.[f.shell];
    const at = `${f.room} at ${f.width} (${f.shell})`;
    if (!c) {
      out.push(`${at}: no ceiling is set for this width and shell`);
      continue;
    }
    for (const k of ["h1Top", "bottomChrome", "navLinks"] as const) {
      const got = Math.round(f[k]);
      if (got > c[k]) out.push(`${at}: ${k} is ${got}, over its ceiling ${c[k]}. This change added chrome.`);
      else if (got < c[k] && f.room === SHELL_ROOMS[0]) out.push(`${at}: ${k} is ${got}, under its ceiling ${c[k]}. Lower the ceiling in this pull request.`);
    }
    if (f.eventNamePx < SHELL_FLOOR_EVENT_NAME_PX) out.push(`${at}: the event's name is ${f.eventNamePx}px, under its floor ${SHELL_FLOOR_EVENT_NAME_PX}px.`);
    if (f.h1Count !== 1) out.push(`${at}: ${f.h1Count} h1 elements (exactly one is the rule).`);
    if (f.backLinks > SHELL_BACK_LINKS_CEILING) out.push(`${at}: ${f.backLinks} up/back links, over ${SHELL_BACK_LINKS_CEILING}.`);
  }
  const own = new Set(figures.filter((f) => f.pageHeader === 0).map((f) => f.room));
  if (own.size > SHELL_OWN_H1_CEILING) out.push(`${own.size} rooms draw their own h1, over ${SHELL_OWN_H1_CEILING}.`);
  for (const b of backs) {
    if (b.closesMenu !== SHELL_BACK_CLOSES_MENU_TODAY) {
      out.push(`${b.room} (${b.shell}): Back with the menu open ${b.closesMenu ? "now closes the menu" : "leaves the page"}; the ceiling says ${SHELL_BACK_CLOSES_MENU_TODAY ? "it closes" : "it leaves"}. Change SHELL_BACK_CLOSES_MENU_TODAY in the pull request that earns it.`);
    }
  }
  return out;
}
