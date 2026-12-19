"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { inWords, useCaughtUp } from "./useAction";
import { isOtherEventError } from "@/lib/domain/shown-event";
import {
  answeredNo,
  answeredYes,
  answerLost,
  boxLeft,
  boxPutBack,
  boxShows,
  MAY_NOT_HAVE_SAVED,
  NOTHING_SENT,
  notSavedWords,
  screenIsUp,
  type TypedBox,
} from "@/lib/domain/typed-box";

type Answer = { ok: boolean; error?: string; lock?: unknown };

/**
 * BOXES THAT SAVE WHEN THEY ARE LEFT, one row at a time: each shows what is stored, or its row says it is not saved
 * (`domain/typed-box.ts` is the rule, this is the one place that applies it).
 *
 * The screen hands it what it says is stored, by row, and how a box is read and written. A row may have more than one box on the
 * page (a list drawn for a phone and for a desk, one of them shown): they are kept the same, and the one with the keyboard in
 * it is never touched.
 *
 * `save` takes the answers of a row in the order they were sent, so the screen sends them one at a time (`useSaveQueue`).
 */
export interface TypedBoxes<V> {
  /** The `ref` of a box of this row. */
  box: (row: string) => (el: HTMLInputElement | null) => void | (() => void);
  /** The box was left with this in it. True: it has to be sent, so `save` must follow. */
  leave: (row: string, typed: V) => boolean;
  /** The box was left with something it does not take: it goes back to what the row holds. */
  putBack: (row: string, el: HTMLInputElement) => void;
  /** Sends it and keeps the answer. What cannot be read as an answer is said, and thrown on: a sign-in redirect arrives that way. */
  save: (row: string, send: () => Promise<Answer>) => Promise<void>;
  /** The words that say this row is not saved, or null. */
  notSaved: (row: string) => string | null;
  /** Some row on the screen is not saved, so the screen may not say Saved. */
  anyNotSaved: boolean;
}

export function useTypedBoxes<V extends string | number>(
  stored: ReadonlyMap<string, V>,
  { read, write }: { read: (el: HTMLInputElement) => V; write: (value: V) => string },
): TypedBoxes<V> {
  /** What each row knows, for a press: always the newest. Written when something happens, NEVER while a screen is being drawn. */
  const rows = useRef(new Map<string, TypedBox<V>>());
  /** The same, for drawing the words. */
  const [drawn, setDrawn] = useState<ReadonlyMap<string, TypedBox<V>>>(() => new Map());
  /** What the screen that is UP says is stored. A screen being drawn is not up yet, and the boxes on the page are the old one's. */
  const onScreen = useRef(stored);
  const boxes = useRef(new Map<string, Set<HTMLInputElement>>());
  const caughtUp = useCaughtUp();

  const now = (row: string): TypedBox<V> => rows.current.get(row) ?? NOTHING_SENT;
  const keep = (row: string, next: TypedBox<V>) => {
    if (next === now(row)) return;
    rows.current.set(row, next);
    setDrawn(new Map(rows.current));
  };
  const shownFor = (row: string) => onScreen.current.get(row) as V;

  // No list of what it depends on: every screen that goes up is a chance for a box to differ from what it says is stored.
  useLayoutEffect(() => {
    onScreen.current = stored;
    for (const [row, value] of stored) {
      keep(row, screenIsUp(now(row), value));
      const shows = boxShows(now(row), value);
      for (const el of boxes.current.get(row) ?? []) {
        if (el.ownerDocument.activeElement !== el && read(el) !== shows) el.value = write(shows);
      }
    }
  });

  const words = (row: string) => notSavedWords(drawn.get(row) ?? NOTHING_SENT);

  return {
    box: (row) => (el) => {
      if (!el) return;
      const there = boxes.current.get(row) ?? new Set<HTMLInputElement>();
      boxes.current.set(row, there.add(el));
      return () => void there.delete(el);
    },
    leave: (row, typed) => {
      const left = boxLeft(now(row), typed, shownFor(row));
      keep(row, left.box);
      return left.send;
    },
    putBack: (row, el) => {
      const back = boxPutBack(now(row), shownFor(row));
      keep(row, back.box);
      el.value = write(back.shows);
    },
    save: async (row, send) => {
      let lost = false;
      const asked = async () => {
        try {
          return await send();
        } catch (e) {
          lost = !isOtherEventError(e); // that one is the club's own no: nothing was changed
          throw e;
        }
      };
      let answer: Answer;
      try {
        answer = await inWords(asked);
      } catch (e) {
        keep(row, answerLost(now(row), MAY_NOT_HAVE_SAVED));
        throw e;
      }
      caughtUp(answer);
      if (answer.ok) keep(row, answeredYes(now(row), shownFor(row)));
      else if (lost) keep(row, answerLost(now(row), answer.error ?? MAY_NOT_HAVE_SAVED));
      else keep(row, answeredNo(now(row), answer.error ?? "That didn't save."));
    },
    notSaved: words,
    anyNotSaved: [...stored.keys()].some((row) => words(row) !== null),
  };
}
