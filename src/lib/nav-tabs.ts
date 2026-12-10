import type { NavItem, NavSection } from "./nav";

/**
 * The three console screens the phone's tab bar promotes, in order.
 *
 * ONLY THE SHORT LABEL LIVES HERE. The href and the icon come from `NAV`,
 * because the tab bar used to carry its own copy of all three and a copy is a
 * second source of truth: change an icon in `NAV` and the bar keeps the old
 * one, silently, on the surface nobody checks on a desktop.
 *
 * The label is the one thing that legitimately differs — "Board" and "Scores"
 * rather than "Leaderboard" and "Score entry" — because a tab is about
 * 80px wide. That is a deliberate exception to the rule `screenName()` states,
 * and it is confined to this list so it cannot spread.
 *
 * In a file of its own (B180): `MobileTabBar` is a client component on every console screen, and `nav.ts` is the whole menu (48 KB
 * of source and what it imports). `nav.ts` still exports `primaryTabs`.
 */
/** The event home's one word: the first tab says what the menu's first entry says (S6a, unconditional since the stepper went on). */
export const HOME_WORD = "Home";

const PRIMARY_TABS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "dashboard", label: HOME_WORD },
  { key: "leaderboard", label: "Board" },
  { key: "entry", label: "Scores" },
];

/**
 * The tab bar's primary tabs, DERIVED from the same filtered sections the
 * sidebar renders.
 *
 * The bar used to render a static list, so the phone offered doors the desktop
 * sidebar deliberately hides. `navForRole` drops "leaderboard" in a blind
 * event and "entry" in an organizer-scored one — precisely so nobody is given
 * a tab that bounces straight back to /dashboard.
 *
 * Taking `sections` rather than a role means this cannot drift from the
 * sidebar: they are the same list, filtered once.
 */
export function primaryTabs(sections: NavSection[]): NavItem[] {
  const byKey = new Map(sections.flatMap((s) => s.items).map((i) => [i.key, i]));
  return PRIMARY_TABS.flatMap((tab) => {
    const item = byKey.get(tab.key);
    return item ? [{ ...item, label: tab.label }] : [];
  });
}

