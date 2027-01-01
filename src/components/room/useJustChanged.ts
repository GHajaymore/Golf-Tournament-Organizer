"use client";
import { useEffect, useState } from "react";

/** How long a press that has just become another act takes nothing. */
export const NEW_ACT_MS = 1000;

/**
 * HAS WHAT STANDS HERE ONLY JUST CHANGED? (1 Jan 2027.) A second tap meant for "Save tees" must not fall on "Publish to players",
 * which stands there the moment the save is in. True for one second after `what` becomes something else, and never as it is first
 * drawn. `free`: the new one was asked for by the person, so it takes a press at once.
 */
export function useJustChanged(what: string, free = false): boolean {
  const [seen, setSeen] = useState({ what, waits: false });
  const changed = seen.what !== what;
  const waits = changed ? !free : seen.waits;
  if (changed) setSeen({ what, waits });
  useEffect(() => {
    if (!waits) return;
    const over = setTimeout(() => setSeen((s) => ({ ...s, waits: false })), NEW_ACT_MS);
    return () => clearTimeout(over);
  }, [what, waits]);
  return waits;
}
