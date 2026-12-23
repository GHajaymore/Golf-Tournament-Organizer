"use client";
import { useEffect, useRef, useState } from "react";
import type { CardCell } from "@/lib/domain/card-write";
import type { Sides } from "@/lib/domain/drawn-as-seen";
import { notAtTheClub, readKeptTyping, typedKey, type KeptCell, type KeptTyping } from "@/lib/domain/kept-typing";

const NONE_HELD: readonly string[] = [];

/**
 * EVERY HOLE TYPED ON SCORE ENTRY IS KEPT ON THE DEVICE UNTIL THE CLUB HAS IT (`domain/kept-typing.ts` holds the rule).
 *
 * `cards` is each card on the screen as it stands NOW and as the club last said it held it; where they differ the card is
 * written to the device in the same commit that shows the hole, and forgotten as soon as they agree. A copy found when the
 * screen opens goes to `found` ONCE, before anything is written: the screen puts it back, or says why it did not.
 * Nothing here sends anything.
 *
 * `held` is the cards whose copy belongs to a pair no longer in the match (n13): it is the only place those figures are, so
 * while a card is held its copy is neither written over nor taken off. Let go, it is forgotten the one way every copy is.
 *
 * `notSaved` is the cards waiting, each with how many holes; `kept` is false where the device refused to keep one.
 */
export function useKeptTyping<C extends KeptCell = CardCell>({
  stageId,
  ids,
  cards,
  held = NONE_HELD,
  found,
}: {
  stageId: string;
  /** Every card this screen can show: whose kept copies are looked for when it opens. */
  ids: readonly string[];
  /** A match's card says the pair on the screen, and its copy carries them. */
  cards: readonly { id: string; now: readonly (C | null)[]; read: readonly (C | null)[]; seen?: Sides; names?: readonly [string, string] }[];
  held?: readonly string[];
  found: (copies: { id: string; kept: KeptTyping<C> }[]) => void;
}): { notSaved: { id: string; holes: number }[]; kept: boolean } {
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
    .map((c) => ({ id: c.id, holes: notAtTheClub(c.now, c.read).length }))
    .filter((c) => c.holes > 0);

  // After every render on purpose: what is on the screen is what is kept. `kept` is set only when it changes, so it settles.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Not before the copies from last time have been looked at: an untouched card would take its own copy off the device.
    if (!ready) return;
    const waiting = new Set(notSaved.map((c) => c.id));
    for (const { id, now, read, seen, names } of cards) {
      if (!waiting.has(id) || held.includes(id)) continue;
      const copy = JSON.stringify({ cells: now, read, ...(seen ? { seen, names } : {}) });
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
      if (waiting.has(id) || held.includes(id)) continue;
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
