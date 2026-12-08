"use client";

import { useEffect } from "react";

/**
 * KEEP THE SCREEN AWAKE WHILE A PLAYER ENTERS SCORES (Golf Product Lead, 8 Dec 2026).
 *
 * A phone that dims between shots makes a player wake it, unlock it and find the
 * card again. The Screen Wake Lock API holds the screen on while the card is open.
 *
 * Silent by design: no wake lock in the browser, a refused request, or a lock the
 * browser drops all leave the screen to behave as it always did. No message, no
 * error report, nothing stored or sent. Feature-detected only, never by user agent.
 * The browser drops the lock whenever the page is hidden, so it is asked for again
 * when the page is visible again.
 */

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

interface NavigatorLike {
  wakeLock?: { request(type: "screen"): Promise<WakeLockSentinelLike> };
}

interface DocumentLike {
  visibilityState?: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/** Holds the lock until the returned function is called. Never throws. */
export function keepAwake(nav: NavigatorLike | undefined, doc: DocumentLike | undefined): () => void {
  if (!nav || !doc || !nav.wakeLock || typeof nav.wakeLock.request !== "function") return () => {};
  const wakeLock = nav.wakeLock;
  let stopped = false;
  let held: WakeLockSentinelLike | null = null;
  let asking = false;

  const acquire = () => {
    if (stopped || held || asking) return;
    asking = true;
    try {
      wakeLock.request("screen").then(
        (sentinel) => {
          asking = false;
          if (stopped) {
            sentinel.release().catch(() => {});
            return;
          }
          held = sentinel;
        },
        () => {
          asking = false;
        },
      );
    } catch {
      asking = false;
      // Refused or missing: the screen simply behaves as before.
    }
  };

  const onVisible = () => {
    if (doc.visibilityState === "visible") {
      // The browser released the lock when the page was hidden.
      held = null;
      acquire();
    }
  };

  acquire();
  doc.addEventListener("visibilitychange", onVisible);

  return () => {
    stopped = true;
    doc.removeEventListener("visibilitychange", onVisible);
    const sentinel = held;
    held = null;
    if (sentinel) {
      try {
        sentinel.release().catch(() => {});
      } catch {
        // Nothing to do.
      }
    }
  };
}

/**
 * The whole of the hook's effect, as a plain function so it can be tested without a DOM:
 * disabled asks for nothing and listens to nothing; enabled holds the lock. Either way it
 * returns the function that lets go, which React calls when `enabled` changes or the card
 * unmounts.
 */
export function keepAwakeWhile(
  enabled: boolean,
  nav: NavigatorLike | undefined,
  doc: DocumentLike | undefined,
): () => void {
  if (!enabled) return () => {};
  return keepAwake(nav, doc);
}

/**
 * Keeps the screen on while `enabled` and the calling component is mounted.
 * The effect is an expression body on purpose: it RETURNS keepAwakeWhile's cleanup,
 * which is the only thing that ever releases the lock (`use-keep-awake.test.ts` pins it).
 * Effects never run on the server, so `navigator` and `document` are always there.
 */
export function useKeepAwake(enabled: boolean): void {
  useEffect(() => keepAwakeWhile(enabled, navigator, document), [enabled]);
}
