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

/** The rooms measured: the same six in every width and shell. Standing-fixture screens, no ids needed. */
export const SHELL_ROOMS = ["/dashboard", "/event", "/registration", "/leaderboard", "/roster", "/organization"] as const;
export type ShellRoom = (typeof SHELL_ROOMS)[number];

/**
 * ONE ROOM'S BUDGET. Per room, because the rooms differ (the set-up rail sits above the h1 on /event and
 * /registration; the dashboard's head sits under its own blocks), and a ceiling shared by six rooms lets
 * every room but the tallest grow unseen. Judged BOTH ways on every room.
 *
 * - `h1Top`, `bottomChrome`, `navLinks`: the figure must equal it (over = chrome was added; under = lower it in the PR).
 * - `pageHeader`: 1 if the room's head is `PageHeader`, 0 if it draws its own h1. Pinned both ways, so a room
 *   adopting the standard head (N5a to N5c) must say so here, and one that leaves it cannot do so quietly.
 * - `backMin` / `backMax`: the up/back links the room shows. The FLOOR is what N1's up chevron must raise and
 *   must never fall below once raised; the ceiling stops a second one appearing by accident.
 *
 * NOT YET MEASURED, and to land (an "N0b") BEFORE the gates of N2, N4 and N7 open: a LIVE-DAY phase (the
 * play-status row, about 58px above the room, which N7 moves) and the Now's-words count and the
 * drawings-of-progress count (which N2 and N4 reduce). Until then those slices have nothing to ratchet.
 */
export type RoomBudget = {
  h1Top: number;
  bottomChrome: number;
  navLinks: number;
  pageHeader: 0 | 1;
  backMin: number;
  backMax: number;
};
export type ShellBudgets = Record<ShellWidth, Record<ShellShell, Record<string, RoomBudget>>>;

const everyRoom = (b: RoomBudget): Record<string, RoomBudget> => Object.fromEntries(SHELL_ROOMS.map((r) => [r, { ...b }]));

/**
 * DESK-COUNTED, per room (see the header). Only the base is worked out from the stylesheets, so each room
 * starts from it and CI's first SHELL lines give each room its own figure (the follow-up commit pastes
 * them). `h1Top` is the figure that must fall (target 136 or less at 393); `navLinks` the menu (target 12
 * or fewer at a phone); the phone's drawer holds `NAV` entries (28 today, counted in shell-measure.test.ts).
 * Every room's head is its own h1 today (pageHeader 0) and none of the six shows an up link (0 to 0).
 */
export const SHELL_BUDGETS: ShellBudgets = {
  393: {
    // 56 top bar + 37 event bar + 26 main padding, then the page's kicker line.
    production: everyRoom({ h1Top: 140, bottomChrome: 80, navLinks: 28, pageHeader: 0, backMin: 0, backMax: 0 }),
    // The stepper strip (about 60) stands above the head.
    preview: everyRoom({ h1Top: 200, bottomChrome: 80, navLinks: 28, pageHeader: 0, backMin: 0, backMax: 0 }),
  },
  1280: {
    // No phone top bar at a desk: 37 event bar + 26 padding, then the kicker.
    production: everyRoom({ h1Top: 80, bottomChrome: 0, navLinks: 28, pageHeader: 0, backMin: 0, backMax: 0 }),
    preview: everyRoom({ h1Top: 150, bottomChrome: 0, navLinks: 28, pageHeader: 0, backMin: 0, backMax: 0 }),
  },
};

/** The event name's smallest size today (px): N1 raises it, so the ratchet is a floor that must go UP. */
export const SHELL_FLOOR_EVENT_NAME_PX = 13;

/** Back with the menu open leaves the page today; N3 makes it close the sheet and flips this. */
export const SHELL_BACK_CLOSES_MENU_TODAY = false;

/**
 * Judge facts against budgets. Pure. An empty list is clean. Pixels are compared rounded, so a half-pixel of
 * anti-aliasing is not a breach; a figure UNDER its ceiling is reported too, so the ceiling is lowered in
 * the same pull request (the ratchet both ways, as the journeys'). Every room is judged on its own budget.
 */
export function shellBreaches(
  figures: ShellFigures[],
  backs: BackFigure[],
  budgets: ShellBudgets = SHELL_BUDGETS,
): string[] {
  const out: string[] = [];
  for (const f of figures) {
    const c = budgets[f.width]?.[f.shell]?.[f.room];
    const at = `${f.room} at ${f.width} (${f.shell})`;
    if (!c) {
      out.push(`${at}: no budget is set for this room, width and shell`);
      continue;
    }
    for (const k of ["h1Top", "bottomChrome", "navLinks"] as const) {
      const got = Math.round(f[k]);
      if (got > c[k]) out.push(`${at}: ${k} is ${got}, over its ceiling ${c[k]}. This change added chrome.`);
      else if (got < c[k]) out.push(`${at}: ${k} is ${got}, under its ceiling ${c[k]}. Lower the ceiling in this pull request.`);
    }
    if (f.eventNamePx < SHELL_FLOOR_EVENT_NAME_PX) out.push(`${at}: the event's name is ${f.eventNamePx}px, under its floor ${SHELL_FLOOR_EVENT_NAME_PX}px.`);
    if (f.h1Count !== 1) out.push(`${at}: ${f.h1Count} h1 elements (exactly one is the rule).`);
    if (f.pageHeader !== c.pageHeader) {
      out.push(`${at}: the head is ${f.pageHeader ? "PageHeader's" : "the room's own h1"}, the budget says ${c.pageHeader ? "PageHeader's" : "its own h1"}. Change the budget in the pull request that moves it.`);
    }
    if (f.backLinks > c.backMax) out.push(`${at}: ${f.backLinks} up/back links, over its ceiling ${c.backMax}.`);
    if (f.backLinks < c.backMin) out.push(`${at}: ${f.backLinks} up/back links, under its floor ${c.backMin}. An up link was lost.`);
  }
  for (const b of backs) {
    if (b.closesMenu !== SHELL_BACK_CLOSES_MENU_TODAY) {
      out.push(`${b.room} (${b.shell}): Back with the menu open ${b.closesMenu ? "now closes the menu" : "leaves the page"}; the budget says ${SHELL_BACK_CLOSES_MENU_TODAY ? "it closes" : "it leaves"}. Change SHELL_BACK_CLOSES_MENU_TODAY in the pull request that earns it.`);
    }
  }
  return out;
}

