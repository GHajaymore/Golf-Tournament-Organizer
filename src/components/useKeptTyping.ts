"use client";
import { useEffect, useRef, useState } from "react";
import type { CardCell } from "@/lib/domain/card-write";
import { memoryKept } from "@/lib/domain/club-card";
import type { Sides } from "@/lib/domain/drawn-as-seen";
import { keptCopy, readKeptTyping, typedKey, waitsOnTheClub, type KeptCell, type KeptTyping, type ToKeep } from "@/lib/domain/kept-typing";
import type { SaveFrom } from "@/lib/domain/save-order";

const NONE_HELD: readonly string[] = [];

/**
 * One card: as it stands on the screen NOW, as the club last said it held it, and every score sent there and not heard about
 * (`ClubCard`). `unheard` null: a match kept by tapping, or its result, whose `read` is what it waits against already.
 * `seen` and `names`: the pair of a match's card, by id and by name (n13).
 * `from`: the order of its presses, asked for as the copy is written, so a page opened again sends it exactly as it was made.
 */
type KeptCard<C extends KeptCell> = { id: string; seen?: Sides; names?: readonly [string, string]; from?: () => SaveFrom | undefined } & ToKeep<C>;

/**
 * EVERY HOLE TYPED ON SCORE ENTRY IS KEPT ON THE DEVICE UNTIL THE CLUB HAS IT (`domain/kept-typing.ts` holds the rule).
 *
 * `cards` is each card on the screen (`KeptCard`); where a hole of it waits for the club the card is
 * written to the device in the same commit that shows the hole, and forgotten as soon as they agree. A copy found when the
 * screen opens goes to `found` ONCE, before anything is written: the screen puts it back, or says why it did not.
 * Nothing here sends anything.
 *
 * `held` is the cards whose copy belongs to a pair no longer in the match (n13): it is the only place those figures are, so
 * while a card is held its copy is neither written over nor taken off. Let go, it is forgotten the one way every copy is.
 *
 * `keepNow` writes one card at this instant: called as a save GOES, so the copy says it went before it can land. The screen may be
 * left in the same moment, and is then not drawn again.
 *
 * `notSaved` is the cards waiting, each with how many holes, and how many of them a Clear with no answer was to take off: those
 * wait on the screen and are not kept (`keptCopy`). `kept` is false where the device refused to keep one.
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
  /** A match's card says the pair on the screen too (`KeptCard`), and its copy carries them. */
  cards: readonly KeptCard<C>[];
  held?: readonly string[];
  found: (copies: { id: string; kept: KeptTyping<C> }[]) => void;
}): { notSaved: { id: string; holes: number; cleared: number }[]; kept: boolean; keepNow: (card: KeptCard<C>) => void } {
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
      const waiting = waitsOnTheClub<C>(c);
      return { id: c.id, holes: waiting.length, cleared: waiting.filter((i) => c.off?.includes(i)).length };
    })
    .filter((c) => c.holes > 0);

  /** Writes the copy of a card that has one (`keptCopy`): true, whether or not the device took it. */
  const write = ({ id, seen, names, from: orderNow, ...card }: KeptCard<C>): boolean => {
    const keeping = keptCopy<C>(card);
    // Held: the figures of a pair no longer in the match are on this copy and nowhere else, whoever asks for it to be written.
    if (!keeping || held.includes(id)) return false;
    const from = orderNow?.();
    const copy = JSON.stringify({ ...keeping, ...(keeping.unheard ? { unheard: memoryKept<C>(keeping.unheard) } : {}), ...(seen ? { seen, names } : {}), ...(from ? { from } : {}) });
    if (written.current[id] === copy) return true;
    try {
      window.localStorage.setItem(typedKey(stageId, id), copy);
      written.current[id] = copy;
      if (!kept) setKept(true);
    } catch {
      if (kept) setKept(false);
    }
    return true;
  };

  // After every render on purpose: what is on the screen is what is kept. `kept` is set only when it changes, so it settles.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Not before the copies from last time have been looked at: an untouched card would take its own copy off the device.
    if (!ready) return;
    const waiting = new Set<string>();
    for (const card of cards) if (write(card)) waiting.add(card.id);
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

  const keepNow = (card: KeptCard<C>) => void write(card);
  return { notSaved, kept, keepNow };
}
