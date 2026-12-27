"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { inWords, useCaughtUp } from "./useAction";
import type { SaveQueue } from "./useSaveQueue";
import { saidAfterPress } from "@/lib/after-the-press";
import { isOtherEventError } from "@/lib/domain/shown-event";
import { changedElsewhere, saysChangedElsewhere, seenAfter, type Saw, type SawRecord } from "@/lib/domain/seen-figure";
import { mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import {
  answeredChanged,
  answeredNo,
  answeredYes,
  answerLost,
  boxLeft,
  boxKnown,
  boxLeftUntouched,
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

/** `changed`: the club refused because what it holds is no longer what the person saw, and this is what it holds (rule 2). */
type Answer = { ok: boolean; error?: string; lock?: unknown; changed?: Record<string, unknown> };

/** What a reader of a box may ask of it: the text, which may be the text that stood in it before (`TypedBeforeLoad`), and no other part. */
export type BoxText = Pick<HTMLInputElement, "value"> & Partial<Pick<HTMLInputElement, "validity">>;

/** How a screen reads and writes its boxes, and the queue its saves wait in. */
export interface TypedBoxesOf<V> {
  /**
   * What is in a box, EXACTLY AS THE CLUB WILL STORE IT, so the two can be compared. If the club tidies a figure the box did not
   * (" 3 & 2" kept as "3&2"), no screen ever shows what was sent, and the box goes on showing a figure that is not stored, unsaid.
   */
  read: (el: BoxText) => V;
  write: (value: V) => string;
  /**
   * The screen's `useSaveQueue`. The answers of a row are matched to what was sent BY THEIR ORDER, so two on their way at once
   * would give an answer to the wrong figure; and a box is never shut while another one saves.
   */
  queue: SaveQueue;
  /** A figure as the club says it ("$40", "18.0", "2&1"), for the line beside a box another screen changed. */
  say?: (value: V) => string;
  /** The figure a refusal names (`changed`), as a box holds it; undefined when it names none the box can show. */
  heldAs?: (changed: Record<string, unknown>) => V | undefined;
  /**
   * This row's box was typed in before the page was live, so no `typing` may come of it: for a form that keeps more than the box as typing
   * begins. `saw`: the figure that stood in the box, which is not the row's where the browser had put an old one back.
   */
  typedEarly?: (row: string, saw: V) => void;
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
   * The `onInput` of a box of this row: the person TYPED (or cleared) in it. Typed is told by this event, never by comparing the box
   * with the screen (ruling Q3). The figure the box showed when typing began is what the press says it saw.
   */
  typing: (row: string) => (e: { currentTarget: HTMLInputElement }) => void;
  /**
   * The box was left with this in it. Nothing typed since it was last settled: never sent (only what a person typed travels),
   * unless it is a press still to be settled. Typed: sent, in its turn, unless the club is known to hold it, with `saw`: the figure
   * the box showed when the typing began, and after an answer that never came every figure the club may hold, the newest first
   * (R1). The screen can only map it into the door's record (`saw((amount) => ({ amount }))`), never read or build it. True when
   * it is sent.
   */
  leave: (row: string, typed: V, send: (saw: SawBy<V>) => Promise<Answer>) => boolean;
  /**
   * The information line beside the box, or null: another screen changed it while the person was in it (Q1, Q4), or what they typed
   * was refused because they never saw the figure now held (Q2). Drawn with role="status", never as an alert.
   */
  said: (row: string) => string | null;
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

/**
 * What a box's press saw, as the door's record of each figure: `as` makes one record of one figure, and the hook hands back the
 * record, or after a lost answer the list of them, the newest first. Undefined: nothing was seen to say.
 */
export type SawBy<V> = (as: (figure: V) => SawRecord) => Saw | undefined;

/** The one figure a refusal names, when it names one a box can hold. */
function onlyFigure<V>(changed: Record<string, unknown>): V | undefined {
  const all = Object.values(changed);
  return all.length === 1 && (typeof all[0] === "string" || typeof all[0] === "number") ? (all[0] as V) : undefined;
}

export function useTypedBoxes<V extends string | number>(
  stored: ReadonlyMap<string, V>,
  { read, write, queue, say = String, heldAs = onlyFigure<V>, typedEarly }: TypedBoxesOf<V>,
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
  /** What each box showed last: what it was drawn with, or what this hook last put in it, or what it held when it was left. */
  const lastShown = useRef(new WeakMap<HTMLInputElement, V>());
  /** The rows typed in since they were last settled, and the figure the box showed when the typing began. */
  const typedOver = useRef(new Map<string, V>());
  /**
   * What each press on its way saw, in the order sent (beside `onWay`); and what the last one not settled saw. Each is every figure
   * the club may hold, the newest first (`seenAfter`); empty: nothing seen to say.
   */
  const sawOnWay = useRef(new Map<string, (readonly V[])[]>());
  const sawUnsettled = useRef(new Map<string, readonly V[]>());
  /** The line beside each box: another screen's figure (`refused` false), or a press refused for a figure never seen. */
  const [lines, setLines] = useState<ReadonlyMap<string, { words: string; refused: boolean }>>(() => new Map());
  const sayLine = (row: string, line: { words: string; refused: boolean } | null) =>
    setLines((were) => {
      if (!line) return were.has(row) ? new Map([...were].filter(([other]) => other !== row)) : were;
      const was = were.get(row);
      return was && was.words === line.words && was.refused === line.refused ? were : new Map(were).set(row, line);
    });
  /** A box is given a figure: what it shows is remembered with it, so a press typed over it says it saw that. */
  const put = (el: HTMLInputElement, value: V) => {
    el.value = write(value);
    lastShown.current.set(el, value);
  };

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
          if (el.ownerDocument.activeElement === el) {
            neverSent(row, read(el));
            typedOver.current.delete(row);
          }
          put(el, shows);
        } else if (el.ownerDocument.activeElement !== el) lastShown.current.set(el, shows);
      }
    }
  });

  const words = (row: string) => notSavedWords(drawn.get(row) ?? NOTHING_SENT);
  const notKept = new Map<string, V>();
  for (const [row, box] of drawn) if (!stored.has(row) && box.notSaved && words(row) !== null) notKept.set(row, box.notSaved.value);
  for (const [row, typed] of unsent) notKept.set(row, typed);

  /** Sends it and keeps the answer. What cannot be read as an answer is said, and thrown on: a sign-in redirect arrives that way. */
  const save = async (row: string, typed: V, send: (saw: SawBy<V>) => Promise<Answer>) => {
    // Every figure the club may hold, the newest first (R1): one, unless an answer was lost before this press.
    // Kept until it is answered: one left meanwhile was typed over a figure that may never get in, and says the one before it too.
    const list = sawOnWay.current.get(row)?.[0] ?? [];
    /** Any answer but a yes or a refusal naming the figure held (a lock, a figure out of range, no signal): what was seen stays (R3). */
    const unsettled = () => sawUnsettled.current.set(row, list);
    /** The answer never came: the club may hold what was sent, or what was seen (R1). */
    const lostNow = () => sawUnsettled.current.set(row, seenAfter(list, typed, "lost") ?? []);
    let lost = false;
    const asked = async () => {
      try {
        return await send((as) => (list.length === 0 ? undefined : list.length === 1 ? as(list[0]) : list.map(as)));
      } catch (e) {
        lost = !isOtherEventError(e); // that one is the club's own no: nothing was changed
        throw e;
      }
    };
    let answer: Answer | { ok: false; error: string; failed: PressFailure } | undefined;
    try {
      answer = await inWords(asked);
    } catch (e) {
      lostNow();
      keep(row, answerLost(now(row), MAY_NOT_HAVE_SAVED));
      throw e;
    } finally {
      sawOnWay.current.get(row)?.shift();
    }
    // Next answers with nothing at all when a redirect brought no screen with it. Nothing is not a yes.
    if (!answer) {
      lostNow();
      return keep(row, answerLost(now(row), MAY_NOT_HAVE_SAVED));
    }
    caughtUp(answer);
    if (answer.ok) {
      sawUnsettled.current.delete(row);
      sayLine(row, null);
      return keep(row, answeredYes(now(row), shownFor(row)));
    }
    if (lost) {
      // It may have gone through (`mayHaveGoneThrough`): the box's own sentence, "Leave the box again to send it" (Golf, 23 Dec, a),
      // and the figure sent may be the club's. Anything else (no signal when it was left, signed out) keeps `inWords`' sentence.
      const unsure = "failed" in answer && mayHaveGoneThrough(answer.failed);
      if (unsure) lostNow();
      else unsettled();
      return keep(row, answerLost(now(row), unsure ? MAY_NOT_HAVE_SAVED : (answer.error ?? MAY_NOT_HAVE_SAVED)));
    }
    // Refused because the club holds a figure the person never saw (rule 2): the figure it names, else (an answer that names none,
    // in the words of that refusal) the one the club is known to hold (what it said yes to, else the screen now up), when that is
    // not the one the press saw. Any other refusal (a lock, a figure out of range) is said in its own words only, keeps the typing
    // and leaves what was seen where it was (the review of 23 Dec, item 6; Golf, "Three sentences, 23 Dec", 3).
    const named = "changed" in answer && answer.changed ? heldAs(answer.changed) : undefined;
    const known = boxKnown(now(row), shownFor(row));
    const held = named !== undefined ? named : saysChangedElsewhere(answer.error) && list.length > 0 && !list.includes(known) ? known : undefined;
    if (held === undefined) {
      unsettled();
      return keep(row, answeredNo(now(row), answer.error ?? "That didn't save."));
    }
    sawUnsettled.current.delete(row);
    keep(row, answeredChanged(now(row), held, shownFor(row)));
    // The box shows what is held, and that is what the next press typed over it saw. One being typed in again is left alone.
    for (const el of boxes.current.get(row) ?? [])
      if (!(el.ownerDocument.activeElement === el && typedOver.current.has(row))) put(el, held);
    sayLine(row, { words: answer.error ?? changedElsewhere(say(held)), refused: true });
  };

  return {
    box: (row) => (el) => {
      if (!el) return;
      const there = boxes.current.get(row) ?? new Set<HTMLInputElement>();
      boxes.current.set(row, there.add(el));
      // A part of the screen can put a box up by itself (another section of a draw). It starts from what the row shows, as the rest do.
      if (onScreen.current.has(row)) {
        const shows = boxShows(now(row), shownFor(row));
        if (el.ownerDocument.activeElement !== el && read(el) !== shows) put(el, shows);
      }
      if (!lastShown.current.has(el)) {
        // The mark is `TypedBeforeLoad`'s: a value the browser put back is nobody's typing, and has none.
        const typedIn = (el as { __thqTypedIn?: 1 }).__thqTypedIn === 1 && onScreen.current.has(row);
        const early = typedIn && el.ownerDocument.activeElement === el; // left already, it has been given what the row shows, above
        const shows = typedIn ? boxShows(now(row), shownFor(row)) : read(el);
        // What the person saw is what stood in the box before their first letter: the browser may have put an old figure back in it. Where
        // that was not kept, what the row shows. Never their own figure (27 Dec 2026).
        const stood = early ? (el as { __thqStood?: string }).__thqStood : undefined;
        const saw = stood === undefined ? shows : read({ value: stood });
        lastShown.current.set(el, saw);
        // Typed in before the page was live, the keyboard in it still, and something else in it, or seen in it, than the row shows. The
        // typing has begun, whether or not its event is still to come.
        if (early && (read(el) !== shows || saw !== shows) && !typedOver.current.has(row)) {
          typedOver.current.set(row, saw);
          typedEarly?.(row, saw);
        }
      }
      return () => {
        there.delete(el);
        // Its last box has gone, and what was typed with it: the next box of the row is one nobody has typed in.
        if (typedOver.current.has(row)) queueMicrotask(() => void (there.size === 0 && typedOver.current.delete(row)));
        const typed = read(el);
        if (!onScreen.current.has(row) || typed === boxShows(now(row), shownFor(row))) return;
        // React lets go of every box at every screen and takes back, in the same breath, the ones still on it.
        queueMicrotask(() => {
          if (gone.current) return;
          if (!there.has(el)) neverSent(row, typed);
        });
      };
    },
    typing: (row) => (e) => {
      const el = e.currentTarget;
      if (!typedOver.current.has(row)) typedOver.current.set(row, lastShown.current.has(el) ? lastShown.current.get(el)! : boxShows(now(row), shownFor(row)));
      sayLine(row, null); // the line goes when they type in that box (Q4)
    },
    // A box is often left by pressing something else. Words that go as the finger comes down move the page under it, and that
    // press is lost (B165), so they wait until it has been delivered.
    leave: (row, typed, send) => {
      const els = [...(boxes.current.get(row) ?? [])];
      // Told by the input event. A box whose figure was put in some other way (an older test sets one) counts as typed when it holds
      // a figure no box of the row was given, and says it saw what the box was given.
      const given = els.map((el) => lastShown.current.get(el)).filter((v): v is V => v !== undefined);
      const typedHere = typedOver.current.has(row) || !given.includes(typed);
      const seen = typedOver.current.has(row) ? typedOver.current.get(row) : given[0];
      typedOver.current.delete(row);
      if (!typedHere) {
        // Nothing typed: never sent (only what a person typed travels), unless it is a press still to be settled.
        const untouched = boxLeftUntouched(now(row), typed, shownFor(row));
        const changed = untouched.changed;
        if (changed !== undefined) {
          // Another screen saved a newer figure while they were in it: the box shows that, and says so (Q1, Q4).
          for (const el of els) put(el, changed);
          saidAfterPress(() => sayLine(row, { words: changedElsewhere(say(changed)), refused: false }));
          return false;
        }
        if (!untouched.send) {
          keep(row, untouched.box, saidAfterPress);
          return false;
        }
      } else sayLine(row, null);
      for (const el of els) lastShown.current.set(el, read(el)); // what it shows now it has been left
      // A press typed now saw what the box showed when the typing began; one sent again repeats the press it stands for.
      // After a press whose answer has not come, or never came, the figure it sent is one the club may hold too (R1).
      const was = now(row);
      const onWayList = sawOnWay.current.get(row)?.at(-1);
      const before = was.onWay.length > 0 && onWayList ? seenAfter(onWayList, was.onWay[was.onWay.length - 1], "lost") : was.notSaved ? sawUnsettled.current.get(row) : undefined;
      const list: readonly V[] = typedHere
        ? (before && before.length > 0 ? before : seen === undefined ? [] : [seen])
        : (was.onWay.length > 0 ? (onWayList ?? []) : (sawUnsettled.current.get(row) ?? []));
      sawOnWay.current.set(row, [...(sawOnWay.current.get(row) ?? []), list]);
      const left = boxLeft(now(row), typed, shownFor(row));
      keep(row, left.box, saidAfterPress);
      if (left.send) queue.run(queue.tag(row, () => save(row, typed, send)));
      else sawOnWay.current.get(row)?.pop();
      return left.send;
    },
    said: (row) => lines.get(row)?.words ?? null,
    putBack: (row, el) => {
      typedOver.current.delete(row);
      const back = boxPutBack(now(row), shownFor(row));
      keep(row, back.box, saidAfterPress);
      el.value = write(back.shows);
      lastShown.current.set(el, back.shows);
      return back.shows;
    },
    forget: (row) => {
      setUnsent((were) => (were.has(row) ? new Map([...were].filter(([other]) => other !== row)) : were));
      if (!onScreen.current.has(row)) keep(row, withoutWords(now(row)));
    },
    notSaved: words,
    // Unsure is also said of a press that never left the phone, so that it is sent again; `inWords` opens that one's words with "Not saved".
    maybeSaved: (row) => (drawn.get(row)?.notSaved?.unsure ?? false) && !words(row)?.startsWith("Not saved"),
    // A refusal for a figure never seen is not saved until it is typed again or answered; another screen's figure kept is.
    anyNotSaved: [...stored.keys()].some((row) => words(row) !== null) || [...stored.keys()].some((row) => lines.get(row)?.refused === true),
    notKept,
  };
}
