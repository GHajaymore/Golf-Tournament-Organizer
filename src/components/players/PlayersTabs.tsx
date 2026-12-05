import { ScreenTabs } from "@/components/setup/ScreenTabs";
import { playerTabHref, type PlayerTab, type PlayerTabKey } from "@/lib/domain/players-tabs";

/**
 * THE PLAYERS ROOM'S TAB STRIP (R6): Entries, Flights, Teams and Cup teams, one of them current.
 *
 * It computes nothing: `tabs` is `playerTabsFor`'s list and `search` is the request's preview query, so a
 * link stays inside the preview. Each tab is a link to its own address (the tab's lock banner and its
 * payload stay its own). Drawn by `ScreenTabs`, the one strip (B154 K1, D-R13-1): it used to draw its own,
 * which scrolled sideways and left the current tab the least marked of the row.
 */
export function PlayersTabs({ tabs, active, search }: { tabs: readonly PlayerTab[]; active: PlayerTabKey; search: string }) {
  return (
    <ScreenTabs
      label="Players"
      tabs={tabs.map((t) => ({ key: t.key, label: t.label, href: playerTabHref(t, search) }))}
      active={active}
    />
  );
}
