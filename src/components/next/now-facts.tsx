"use client";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ConsoleMode } from "@/lib/console-url";
import type { PublishDialog } from "./NowPress";

/**
 * WHAT HOME'S DOCK PRESSES PUBLISH WITH (K7, H2 steps 5 and 7). The Publish box's facts are worked in the layout, once
 * (`launchShellFor`, `publishLinesFor`), and the page holds none of them: the layout hands them down here, ONLY WHERE THE NEW HOME
 * IS SHOWN, and Home's Dock reads them. Off, nothing mounts this and `useNowFacts()` answers null.
 *
 * "Make results final" is not here any more (H4): the Dock holds that press and its boxes itself (`useStatusMoves`), so nothing
 * is left by one part for another to find.
 *
 * A LEAF: React and two types. Every console page is sent it.
 */
export interface NowFacts {
  publish: PublishDialog | null;
  previewMode: ConsoleMode | null;
}

const NowFactsContext = createContext<NowFacts | null>(null);

export function NowFactsProvider({ publish, previewMode, children }: { publish: PublishDialog | null; previewMode: ConsoleMode | null; children?: ReactNode }) {
  const facts = useMemo<NowFacts>(() => ({ publish, previewMode }), [publish, previewMode]);
  return <NowFactsContext.Provider value={facts}>{children}</NowFactsContext.Provider>;
}

/** The facts, or null where the new Home is not shown. */
export function useNowFacts(): NowFacts | null {
  return useContext(NowFactsContext);
}
