"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import "./shell.css";
import { KEEPS_SIDEBAR, keepsSidebar, pathOf } from "@/lib/shell-here";
import { EventRail, type EventRailProps } from "./EventRail";
import { TopBar, type TopBarProps } from "./TopBar";

/**
 * THE ORGANIZER'S DESKTOP FRAME (RD-15): one top bar, and one rail that is the event's menu and its progress track. What it
 * replaces on a desktop is the sidebar, the event bar and the one-line strip; the notices that are left are the top of the page,
 * one after the other, and nothing stands between them.
 *
 * DRAWN ON EVERY CONSOLE SCREEN once any room is shown, bar-only where no event is open: the frame is the console's, not a room's, so
 * moving between two screens never swaps one whole frame for another (the review of 14 Dec). The exceptions are the few addresses
 * named in `KEEPS_SIDEBAR`; there it hands back the sidebar it was given (`old`), untouched. It asks the address itself because a
 * layout is not drawn again as an organizer moves between its screens.
 *
 * ON A PHONE IT IS NOT DRAWN AT ALL: both parts carry `app-sidebar`, which the console hides at 820px and under and on paper, and
 * the phone keeps its own bar, strip and tab bar. RD-16 reuses `EventRail` and `RailNow` in the phone's frame.
 */
export interface ConsoleFrameProps {
  /** The sidebar, for the addresses that keep it; the layout sends it only while there are any. */
  old: ReactNode;
  bar: TopBarProps;
  /** The event's rail; none where no event is open, and the bar stands alone. */
  rail: EventRailProps | null;
  /** The addresses that keep the sidebar: the list in `shell-here`; given only by a test. */
  keeps?: Readonly<Record<string, string>>;
  /** The address: read from the router; given only by a test. */
  here?: string;
}

export function ConsoleFrame({ old, bar, rail, keeps = KEEPS_SIDEBAR, here: told }: ConsoleFrameProps) {
  const path = usePathname();
  const here = told ?? path;
  if (keepsSidebar(here, keeps)) return <>{old}</>;
  // The club's own screens, and those behind More: the rail is the way back to the event, and asks for nothing there.
  const clubScreen = [...bar.club.rows, ...(bar.help ? [bar.help] : []), ...bar.account.rows].some((r) => r.href !== null && pathOf(r.href) === here);
  return (
    <>
      <TopBar {...bar} here={here ?? ""} />
      {rail && <EventRail {...rail} club={clubScreen} here={here ?? ""} />}
    </>
  );
}
