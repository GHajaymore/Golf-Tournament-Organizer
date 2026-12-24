"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { inWords, useCaughtUp } from "./useAction";
import type { SaveQueue } from "./useSaveQueue";
import { saidAfterPress } from "@/lib/after-the-press";
import { isOtherEventError } from "@/lib/domain/shown-event";
import {
  answeredNo,
  answeredYes,
  answerLost,
  boxKnown,
  boxLeft,
  boxPutBack,
  boxShows,
  MAY_NOT_HAVE_SAVED,
  NOTHING_SENT,
  notSavedWords,
  rowGone,
  screenIsUp,
  withoutWords,
  type TypedBox,
} from "@/lib/domain/typed-box";

type Answer = { ok: boolean; error?: string; lock?: unknown };

/** How a screen reads and writes its boxes, and the queue its saves wait in. */
export interface TypedBoxesOf<V> {
  /**
   * What is in a box, EXACTLY AS THE CLUB WILL STORE IT, so the two can be compared. If the club tidies a figure the box did not
   * (" 3 & 2" kept as "3&2"), no screen ever shows what was sent, and the box goes on showing a figure that is not stored, unsaid.
   */
  read: (el: HTMLInputElement) => V;
  write: (value: V) => string;
  /**
   * The screen's `useSaveQueue`. The answers of a row are matched to what was sent BY THEIR ORDER, so two on their way at once
   * would give an answer to the wrong figure; and a box is never shut while another one saves.
   */
  queue: SaveQueue;
}

/**
 * BOXES THAT SAVE WHEN THEY ARE LEFT, one row at a time: each shows what is stored, or its row says it is not saved
 * (`domain/typed-box.ts` is the rule, this is the one place that applies it).
 *
 * The screen hands it what it says is stored, by row, and how a box is read and written. ONLY rows whose words the screen draws: a
 * row that is not saved stops the whole screen from saying Saved, so its words have to be somewhere a person can read them. A row may have more than one box on the
 * page (a list drawn for a phone and for a desk, one of them shown): they are kept the same, and the one with the keyboard in
 * it is never touched.
 *
 * AN ACTION BEHIND A BOX ANSWERS YES ONLY WHEN IT STORED THE FIGURE. "ok" for a row it did not find is believed here, and "Saved" is
 * said of something nobody holds.
 */
export interface TypedBoxes<V> {
  /** The `ref` of a box of this row. */
  box: (row: string) => (el: HTMLInputElement | null) => void | (() => void);
  /**
   * The box was left with this in it: it is sent, in its turn, unless the club is known to hold it. True when it is sent. `known`: what
   * the club is known to hold as this one GOES, for a door that asks which figure this one was typed over: this row's own last yes, or
   * what the screen says, so a second one left behind the first is over the first, and one behind a refusal is not.
   */
  leave: (row: string, typed: V, send: (known: V) => Promise<Answer>) => boolean;
  /** The box was left with something it does not take: it goes back to what the row holds, which is the answer. */
  putBack: (row: string, el: HTMLInputElement) => V;
  /** The words that say this row is not saved, or null. */
  notSaved: (row: string) => string | null;
  /** Those words say the club may hold it all the same (its answer was lost), so a short label beside the box may not say Not saved. */
  maybeSaved: (row: string) => boolean;
  /** Some row on the screen is not saved, so the screen may not say Saved. */
  anyNotSaved: boolean;
  /**
   * What was typed, is not stored, and has no box to stand in any more, by row: the row left the screen (a tie's winner changed)
   * before it was sent or stored, or its box was shut or taken off the page while somebody was typing. A screen whose rows can go
   * like that says these, or a figure vanishes without a word.
   */
  notKept: ReadonlyMap<string, V>;
  /** The person has answered what `notKept` said of this row. */
  forget: (row: string) => void;
}

export function useTypedBoxes<V extends string | number>(
  stored: ReadonlyMap<string, V>,
  { read, write, queue }: TypedBoxesOf<V>,
): TypedBoxes<V> {
  /** What each row knows, for a press: always the newest. Written when something happens, NEVER while a screen is being drawn. */
  const rows = useRef(new Map<string, TypedBox<V>>());
  /** The same, for drawing the words. */
  const [drawn, setDrawn] = useState<ReadonlyMap<string, TypedBox<V>>>(() => new Map());
  /** What the screen that is UP says is stored. A screen being drawn is not up yet, and the boxes on the page are the old one's. */
  const onScreen = useRef(stored);
  const boxes = useRef(new Map<string, Set<HTMLInputElement>>());
  /** Typed in a box that was shut, or went, before it was left: nothing will ever send it. */
  const [unsent, setUnsent] = useState<ReadonlyMap<string, V>>(() => new Map());
  const caughtUp = useCaughtUp();

  const now = (row: string): TypedBox<V> => rows.current.get(row) ?? NOTHING_SENT;
  /** What a row knows is kept at once; `draw` says when the words may follow. */
  const keep = (row: string, next: TypedBox<V>, draw: (say: () => void) => void = (say) => say()) => {
    if (next === now(row)) return;
    rows.current.set(row, next);
    draw(() => setDrawn(new Map(rows.current)));
  };
  const shownFor = (row: string) => onScreen.current.get(row) as V;
  const neverSent = (row: string, typed: V) => setUnsent((were) => new Map(were).set(row, typed));

  /** The whole screen has gone, and the words with it: a box let go of then has nowhere left to say anything. */
  const gone = useRef(false);
  useLayoutEffect(function whileItIsUp() {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  // No list of what it depends on: every screen that goes up is a chance for a box to differ from what it says is stored.
  useLayoutEffect(() => {
    onScreen.current = stored;
    for (const row of rows.current.keys()) if (!stored.has(row)) keep(row, rowGone(now(row)));
    for (const [row, value] of stored) {
      keep(row, screenIsUp(now(row), value));
      const shows = boxShows(now(row), value);
      for (const el of boxes.current.get(row) ?? []) {
        // The one being typed in is left alone, unless it has been shut under the person: a shut box is not left, so nothing would send it.
        if ((el.disabled || el.ownerDocument.activeElement !== el) && read(el) !== shows) {
          if (el.ownerDocument.activeElement === el) neverSent(row, read(el));
          el.value = write(shows);
        }
      }
    }
  });

  const words = (row: string) => notSavedWords(drawn.get(row) ?? NOTHING_SENT);
  const notKept = new Map<string, V>();
  for (const [row, box] of drawn) if (!stored.has(row) && box.notSaved && words(row) !== null) notKept.set(row, box.notSaved.value);
  for (const [row, typed] of unsent) notKept.set(row, typed);

  /** Sends it and keeps the answer. What cannot be read as an answer is said, and thrown on: a sign-in redirect arrives that way. */
  const save = async (row: string, send: () => Promise<Answer>) => {
    let lost = false;
    const asked = async () => {
      try {
        return await send();
      } catch (e) {
        lost = !isOtherEventError(e); // that one is the club's own no: nothing was changed
        throw e;
      }
    };
    let answer: Answer | undefined;
    try {
      answer = await inWords(asked);
    } catch (e) {
      keep(row, answerLost(now(row), MAY_NOT_HAVE_SAVED));
      throw e;
    }
    // Next answers with nothing at all when a redirect brought no screen with it. Nothing is not a yes.
    if (!answer) return keep(row, answerLost(now(row), MAY_NOT_HAVE_SAVED));
    caughtUp(answer);
    if (answer.ok) keep(row, answeredYes(now(row), shownFor(row)));
    else if (lost) keep(row, answerLost(now(row), answer.error ?? MAY_NOT_HAVE_SAVED));
    else keep(row, answeredNo(now(row), answer.error ?? "That didn't save."));
  };

  return {
    box: (row) => (el) => {
      if (!el) return;
      const there = boxes.current.get(row) ?? new Set<HTMLInputElement>();
      boxes.current.set(row, there.add(el));
      // A part of the screen can put a box up by itself (another section of a draw). It starts from what the row shows, as the rest do.
      if (onScreen.current.has(row)) {
        const shows = boxShows(now(row), shownFor(row));
        if (el.ownerDocument.activeElement !== el && read(el) !== shows) el.value = write(shows);
      }
      return () => {
        there.delete(el);
        const typed = read(el);
        if (!onScreen.current.has(row) || typed === boxShows(now(row), shownFor(row))) return;
        // React lets go of every box at every screen and takes back, in the same breath, the ones still on it.
        queueMicrotask(() => {
          if (gone.current) return;
          if (!there.has(el)) neverSent(row, typed);
        });
      };
    },
    // A box is often left by pressing something else. Words that go as the finger comes down move the page under it, and that
    // press is lost (B165), so they wait until it has been delivered.
    leave: (row, typed, send) => {
      const left = boxLeft(now(row), typed, shownFor(row));
      keep(row, left.box, saidAfterPress);
      // The row may leave the screen while this one waits its turn: it was typed over what the screen said then.
      const over = shownFor(row);
      if (left.send) queue.run(queue.tag(row, () => save(row, () => send(boxKnown(now(row), onScreen.current.has(row) ? shownFor(row) : over)))));
      return left.send;
    },
    putBack: (row, el) => {
      const back = boxPutBack(now(row), shownFor(row));
      keep(row, back.box, saidAfterPress);
      el.value = write(back.shows);
      return back.shows;
    },
    forget: (row) => {
      setUnsent((were) => (were.has(row) ? new Map([...were].filter(([other]) => other !== row)) : were));
      if (!onScreen.current.has(row)) keep(row, withoutWords(now(row)));
    },
    notSaved: words,
    // Unsure is also said of a press that never left the phone, so that it is sent again; `inWords` opens that one's words with "Not saved".
    maybeSaved: (row) => (drawn.get(row)?.notSaved?.unsure ?? false) && !words(row)?.startsWith("Not saved"),
    anyNotSaved: [...stored.keys()].some((row) => words(row) !== null),
    notKept,
  };
}
