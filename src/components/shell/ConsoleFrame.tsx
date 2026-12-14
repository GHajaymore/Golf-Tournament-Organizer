"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import "./shell.css";
import { framed } from "@/lib/shell-here";
import { EventRail, type EventRailProps } from "./EventRail";
import { TopBar, type TopBarProps } from "./TopBar";

/**
 * THE ORGANIZER'S DESKTOP FRAME (RD-15): one top bar, and one rail that is the event's menu and its progress track. What it
 * replaces on a desktop is the sidebar, the event bar and the one-line strip; the notices that are left are the top of the page,
 * one after the other, and nothing stands between them.
 *
 * DRAWN ONLY ON A NEW-LOOK ROOM. Everywhere else it hands back the sidebar it was given (`old`), untouched. It asks the address
 * itself because a layout is not drawn again as an organizer moves between its screens.
 *
 * ON A PHONE IT IS NOT DRAWN AT ALL: both parts carry `app-sidebar`, which the console hides at 820px and under and on paper, and
 * the phone keeps its own bar, strip and tab bar. RD-16 reuses `EventRail` and `RailNow` in the phone's frame.
 */
export interface ConsoleFrameProps {
  /** The addresses drawn in the new look (`framePaths`). */
  paths: readonly string[];
  /** The sidebar, for every other address. */
  old: ReactNode;
  bar: TopBarProps;
  rail: EventRailProps;
  /** The address: read from the router; given only by a test. */
  here?: string;
}

export function ConsoleFrame({ paths, old, bar, rail, here: told }: ConsoleFrameProps) {
  const path = usePathname();
  const here = told ?? path;
  if (!framed(paths, here)) return <>{old}</>;
  return (
    <>
      <TopBar {...bar} here={here ?? ""} />
      <EventRail {...rail} here={here ?? ""} />
    </>
  );
}
