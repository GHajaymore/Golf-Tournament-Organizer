"use client";
import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import type { ConsoleMode } from "@/lib/console-url";
import type { PublishDialog } from "./NowPress";

/**
 * WHAT HOME'S DOCK PRESSES WITH (K7, H2 steps 5 and 7). The Publish box's facts are worked in the layout, once (`launchShellFor`,
 * `publishLinesFor`), and the page holds none of them: the layout hands them down here, ONLY WHERE THE NEW HOME IS SHOWN, and
 * Home's Dock reads them. Off, nothing mounts this and `useNowFacts()` answers null.
 *
 * `final` is how the Dock presses "Make results final": the status card, which holds every question asked before a completion,
 * leaves its own press here while it is an Organizer's and the machine allows it (`LifecycleBar`), and takes it away again. It goes
 * with H4, when those boxes leave the card.
 *
 * A LEAF: React and two types. Every console page is sent it.
 */
export interface NowFacts {
  publish: PublishDialog | null;
  previewMode: ConsoleMode | null;
  final: { current: (() => void) | null };
}

const NowFactsContext = createContext<NowFacts | null>(null);

export function NowFactsProvider({ publish, previewMode, children }: { publish: PublishDialog | null; previewMode: ConsoleMode | null; children?: ReactNode }) {
  const final = useRef<(() => void) | null>(null);
  const facts = useMemo<NowFacts>(() => ({ publish, previewMode, final }), [publish, previewMode]);
  return <NowFactsContext.Provider value={facts}>{children}</NowFactsContext.Provider>;
}

/** The facts, or null where the new Home is not shown. */
export function useNowFacts(): NowFacts | null {
  return useContext(NowFactsContext);
}
