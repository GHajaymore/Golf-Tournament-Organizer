"use client";
import { useEffect } from "react";

/**
 * A VISIT KEEPS A PLAYER SIGNED IN. Drawn by the player's app only when the sign-in is over a day old, shows nothing, and asks the
 * server once, quietly: an answer that never comes costs nothing, because the next visit asks again.
 *
 * SIGN OUT DROPS THE CALL FIRST (`stopKeeping`). The answer carries a sign-in, so one that arrived after Sign out would put the
 * person back in on a phone they have just handed over. Leaving the player's app drops it too, so the sign-outs on the other
 * screens have none to wait for. What it cannot reach is another tab of the same browser.
 */
const keeping: { asked: AbortController | null; stopped: boolean } = { asked: null, stopped: false };

/** Called by Sign out before it asks to be signed out: drop the call that is out, and ask for no other. */
export function stopKeeping(): void {
  keeping.stopped = true;
  keeping.asked?.abort();
}

export function KeepSignedIn() {
  useEffect(() => {
    if (keeping.stopped) return;
    const asked = new AbortController();
    keeping.asked = asked;
    fetch("/api/keep-signed-in", { method: "POST", signal: asked.signal }).catch(() => {});
    return () => asked.abort();
  }, []);
  return null;
}
