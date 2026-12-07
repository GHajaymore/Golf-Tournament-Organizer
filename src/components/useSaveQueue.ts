"use client";
import { startTransition as startRawTransition, useCallback, useRef, useState } from "react";

/**
 * SAVES THAT WAIT THEIR TURN, WITHOUT SHUTTING A BOX (walk A, WA-4).
 *
 * `useTransition` has ONE `pending` for a whole list, and the prize table disabled every amount box while it was true. Leaving
 * Winner's box started a save, which switched Runner-up's box off while somebody was typing in it, and what they had typed
 * was dropped. Here a save is QUEUED instead: each one starts only when the one before it has finished, every box stays
 * typeable (only the lock shuts it), and the row being saved says "Saving…" (`saving`).
 *
 * `run(work)` is the transition's own shape, so a screen's one `press` wrapper stays the one door. `tag(key, work)` names the row a
 * press belongs to. Each queued piece of work still runs inside a real transition, so `useOptimistic` reverts as it did.
 */
export interface SaveQueue {
  /** Anything saving or waiting to save: what the screen's "Saving…" badge asks. */
  pending: boolean;
  /** The keys (`tag`) of the rows with a save running or waiting. */
  saving: ReadonlySet<string>;
  run: (work: Tagged | (() => Promise<void>)) => void;
  tag: (key: string, work: () => Promise<void>) => Tagged;
}

type Tagged = (() => Promise<void>) & { saveKey?: string };

export function useSaveQueue(): SaveQueue {
  const tail = useRef<Promise<void>>(Promise.resolve());
  const [waiting, setWaiting] = useState<readonly string[]>([]);

  const run = useCallback((work: Tagged) => {
    const key = work.saveKey ?? "";
    setWaiting((w) => [...w, key]);
    const leave = () =>
      setWaiting((w) => {
        const at = w.indexOf(key);
        return at < 0 ? w : [...w.slice(0, at), ...w.slice(at + 1)];
      });
    tail.current = tail.current.then(
      () =>
        new Promise<void>((resolve) => {
          startRawTransition(async () => {
            try {
              await work();
            } finally {
              leave();
              resolve();
            }
          });
        }),
    );
  }, []);

  const tag = useCallback((key: string, work: () => Promise<void>): Tagged => Object.assign(() => work(), { saveKey: key }), []);

  return { pending: waiting.length > 0, saving: new Set(waiting.filter((k) => k !== "")), run, tag };
}
