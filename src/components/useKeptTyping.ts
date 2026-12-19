"use client";
import { useEffect, useRef, useState } from "react";
import type { CardCell } from "@/lib/domain/card-write";
import { keptCopy, notAtTheClub, readKeptTyping, typedKey, type KeptCell, type KeptTyping, type ToKeep } from "@/lib/domain/kept-typing";

/**
 * EVERY HOLE TYPED ON SCORE ENTRY IS KEPT ON THE DEVICE UNTIL THE CLUB HAS IT (`domain/kept-typing.ts` holds the rule).
 *
 * `cards` is each card on the screen as it stands NOW and as the club last said it held it; where they differ the card is
 * written to the device in the same commit that shows the hole, and forgotten as soon as they agree. A copy found when the
 * screen opens goes to `found` ONCE, before anything is written: the screen puts it back, or says why it did not.
 * Nothing here sends anything.
 *
 * `notSaved` is the cards waiting, each with how many holes, and how many of them a Clear with no answer was to take off: those
 * wait on the screen and are not kept (`keptCopy`). `kept` is false where the device refused to keep one.
 */
export function useKeptTyping<C extends KeptCell = CardCell>({
  stageId,
  ids,
  cards,
  found,
}: {
  stageId: string;
  /** Every card this screen can show: whose kept copies are looked for when it opens. */
  ids: readonly string[];
  cards: readonly ({ id: string } & ToKeep<C>)[];
  found: (copies: { id: string; kept: KeptTyping<C> }[]) => void;
}): { notSaved: { id: string; holes: number; cleared: number }[]; kept: boolean } {
  const [ready, setReady] = useState(false);
  const [kept, setKept] = useState(true);
  /** What this screen has on the device now, so a render that changed nothing writes nothing. */
  const written = useRef<Record<string, string>>({});

  useEffect(() => {
    const copies: { id: string; kept: KeptTyping<C> }[] = [];
    for (const id of ids) {
      try {
        const raw = window.localStorage.getItem(typedKey(stageId, id));
        if (raw === null) continue;
        // On the device already: known, so it is taken off again once the club has it or the screen has said why not.
        written.current[id] = raw;
        const copy = readKeptTyping<C>(raw);
        if (copy) copies.push({ id, kept: copy });
      } catch {
        /* a store that cannot be read holds nothing for us */
      }
    }
    if (copies.length > 0) found(copies);
    setReady(true);
    // Once, for the round this screen was drawn for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageId]);

  const notSaved = cards
    .map((c) => {
      const waiting = notAtTheClub(c.now, c.read);
      return { id: c.id, holes: waiting.length, cleared: waiting.filter((i) => c.off?.includes(i)).length };
    })
    .filter((c) => c.holes > 0);

  // After every render on purpose: what is on the screen is what is kept. `kept` is set only when it changes, so it settles.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Not before the copies from last time have been looked at: an untouched card would take its own copy off the device.
    if (!ready) return;
    const waiting = new Set<string>();
    for (const { id, ...card } of cards) {
      const keeping = keptCopy(card);
      if (!keeping) continue;
      waiting.add(id);
      const copy = JSON.stringify(keeping);
      if (written.current[id] === copy) continue;
      try {
        window.localStorage.setItem(typedKey(stageId, id), copy);
        written.current[id] = copy;
        if (!kept) setKept(true);
      } catch {
        if (kept) setKept(false);
      }
    }
    for (const id of Object.keys(written.current)) {
      if (waiting.has(id)) continue;
      delete written.current[id];
      try {
        window.localStorage.removeItem(typedKey(stageId, id));
      } catch {
        /* nothing to take off a store that cannot be reached */
      }
    }
  });

  return { notSaved, kept };
}
