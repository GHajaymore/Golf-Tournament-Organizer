"use client";
import { useEffect } from "react";

/**
 * The browser asks "leave this page?" while something typed here has not reached the club.
 *
 * For a screen whose scores are kept on the phone and sent a moment later (`usePendingCard`):
 * a closed tab does not lose them, but the person who closes it should be told they are
 * not yet at the club. Active only while `unsent` is true, so a settled screen leaves quietly.
 */
export function useWarnBeforeLeaving(unsent: boolean) {
  useEffect(() => {
    if (!unsent) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsent]);
}
