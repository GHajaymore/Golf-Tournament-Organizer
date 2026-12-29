"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { isOtherEventError, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import { seenAfter, type Saw, type SawRecord } from "@/lib/domain/seen-figure";
import { inWords, mayHaveGoneThrough, type PressFailure, type PressSays } from "@/lib/press-in-words";
import {
  answeredNo,
  answeredYes,
  answerLost,
  boxKnown,
  boxLeft,
  boxOwes,
  boxUnsure,
  FORM_MAY_NOT_HAVE_SAVED,
  NOTHING_SENT,
  rowGone,
  screenIsUp,
  type TypedBox,
} from "@/lib/domain/typed-box";

type Answer = { ok: boolean; error?: string };

/**
 * WHAT A FORM WITH A SAVE BUTTON KNOWS OF THE CLUB (19 Dec 2026): `domain/typed-box.ts` is the rule, this is the one place that applies
 * it to a form, as `useTypedBoxes` is for a box that saves when it is left.
 *
 * A form never compares what is typed with the figure its screen was drawn with: after a save, before the screen has caught up, and
 * after a save whose answer was lost, that is not what the club holds. It asks `owes`.
 *
 * Each fact is ONE thing the club stores, EXACTLY AS IT WILL BE STORED (a name trimmed, a day as a day). An object is compared as it
 * is written out, so it is made in one place, its keys in one order.
 */
export interface StoredFacts<F extends object> {
  /** What the club is known to hold: what it last said yes to, else what the screen says. A form is started from this. */
  now: F;
  /** Must this be sent? Only what the club is KNOWN to hold is not, and nothing on its way is known to be held yet. */
  owes: <K extends keyof F & string>(fact: K, value: F[K]) => boolean;
  /** An answer about one of these was lost, and no yes has come since. */
  unsure: (...facts: readonly (keyof F & string)[]) => boolean;
  /**
   * Sends the press, which stores `values`, and keeps how it was answered. No answer is thrown on, for the form to say. One at a time:
   * a form is shut, or its Save is, while one is on its way. The action answers yes only when it stored them.
   */
  send: <R extends Answer>(values: Partial<F>, act: () => Promise<R>) => Promise<R>;
}

const text = (value: unknown): string => JSON.stringify(value) ?? "";

/** What a door that judges what was seen answers. */
type SeenAnswered = { ok: boolean; error?: string; changed?: Record<string, unknown> };

/**
 * WHAT THE PERSON SAW OF EACH FACT THEY CHANGED (D19-UNTOUCHED-BOX; the rule is `domain/seen-figure.ts`). A form tells it when a
 * fact is changed (`typed`, with what that box showed at that moment, the first change only); a press then sends ONLY the facts
 * typed, and the hook hands the door what was seen of every decision (`saw`), so the club can say what it kept.
 *
 * THE HOOK OWNS THE SEND (the Golf Product Lead's ruling of 23 Dec 2026, R1 to R6, and its finding 1: "It should not be possible
 * for a caller to forget"). `press` is the only way to a `saw`: it builds it, runs the press through `inWords`, and hears every
 * answer, moving what was seen by `seenAfter`. A yes settles what was sent. A refusal that names the figure held makes that the
 * only figure seen, so the next press is judged exactly like a first one: never a force. An answer that never came puts the figure
 * sent beside the ones seen, so the person's own lost save, typed over, is never refused as another screen's; and the form OWES the
 * club that fact (`unsure`) until an answer comes, so it never says Saved over a figure nobody knows.
 */
export interface SeenFigures {
  /** This fact was changed here, over what its box was showing. The first change only. */
  typed: (fact: string, showing: unknown) => void;
  isTyped: (fact: string) => boolean;
  /** A box put back to the club's figure after a refusal named it: not typed any more. */
  forget: (fact: string) => void;
  /** Put back to `value` by hand: not typed any more, where that is the one figure seen of it and no press of it is unanswered. */
  putBack: (fact: string, value: unknown) => void;
  /** A press of one of these went, its answer never came, and none has come since. No names: any fact. The form OWES it. */
  unsure: (...facts: readonly string[]) => boolean;
  /**
   * THE ONLY WAY TO A DOOR THAT JUDGES WHAT WAS SEEN. `sent`: each fact this press sends, as the club will hold it if it is
   * stored. `shown`: each DECISION fact of the form as the screen shows the club's figure now (a fact not typed says that). A fact
   * that is one decision is a plain object of its parts ({ startOn, endOn }); any other value goes under the fact's name. `act` is
   * handed `saw` (undefined when `shown` is empty) and is run through `inWords`: it never throws on to React.
   */
  press: <R extends SeenAnswered>(
    what: { sent: Readonly<Record<string, unknown>>; shown: Readonly<Record<string, unknown>> },
    act: (saw: Saw | undefined) => Promise<R>,
    says?: PressSays,
  ) => Promise<R | { ok: false; error: string; lock?: undefined; failed: PressFailure }>;
}

/** A fact that is one decision is its parts; any other is one figure under its own name. Nothing is no part. */
const isParts = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const partsOf = (fact: string, value: unknown): SawRecord =>
  Object.fromEntries(Object.entries(isParts(value) ? value : { [fact]: value }).filter(([, v]) => v !== undefined));

export function useSeenFigures(): SeenFigures {
  // Only events write these, never a screen being drawn. `seen`: each fact typed, every figure the club may hold, the newest first.
  const seen = useRef(new Map<string, readonly unknown[]>());
  /** Facts whose last press went and was never answered. */
  const owed = useRef(new Set<string>());
  /** Drawn again when what is owed moves, so a form's Save follows `unsure`. */
  const [, redraw] = useState(0);
  return useMemo<SeenFigures>(
    () => ({
      typed: (fact, showing) => {
        if (!seen.current.has(fact)) seen.current.set(fact, [showing]);
      },
      isTyped: (fact) => seen.current.has(fact),
      forget: (fact) => {
        seen.current.delete(fact);
        if (owed.current.delete(fact)) redraw((n) => n + 1);
      },
      putBack: (fact, value) => {
        const list = seen.current.get(fact);
        if (list?.length === 1 && text(list[0]) === text(value) && !owed.current.has(fact)) seen.current.delete(fact);
      },
      unsure: (...facts) => (facts.length === 0 ? owed.current.size > 0 : facts.some((fact) => owed.current.has(fact))),
      press: async (what, act, says) => {
        const facts = [...new Set([...Object.keys(what.sent), ...Object.keys(what.shown)])];
        // A fact sent and never typed (a venue the event only inherits) says what the screen shows at the press, as it always did.
        const lists = new Map<string, readonly unknown[]>(facts.map((fact) => [fact, seen.current.get(fact) ?? (fact in what.shown ? [what.shown[fact]] : [])]));
        const decisions = Object.keys(what.shown);
        const most = Math.max(0, ...decisions.map((fact) => lists.get(fact)!.length));
        const records: SawRecord[] = [];
        for (let i = 0; i < most; i++) {
          records.push(Object.assign({}, ...decisions.map((fact) => {
            const list = lists.get(fact)!;
            return partsOf(fact, list[Math.min(i, list.length - 1)]);
          })) as SawRecord);
        }
        const saw: Saw | undefined = records.length === 0 ? undefined : records.length === 1 ? records[0] : records;

        // Next answers with nothing at all when a redirect brought no screen with it. Nothing is not a yes: it is an answer lost.
        const answered = await inWords(async () => {
          const a = await act(saw);
          if (!a) throw new Error("The press was not answered.");
          return a;
        }, says);
        const answer: SeenAnswered | { ok: false; error: string; failed: PressFailure } = answered;
        const sent = Object.keys(what.sent);
        if (answer.ok) {
          for (const fact of sent) {
            seen.current.delete(fact);
            owed.current.delete(fact);
          }
        } else if ("changed" in answer && answer.changed) {
          // A refusal by rule 2 that names the figure held: that is the only figure seen of each fact it names (N6).
          const changed = answer.changed;
          for (const fact of sent) {
            const shape = what.shown[fact] ?? lists.get(fact)![0];
            const keys = isParts(shape) ? Object.keys(shape).filter((k) => k in changed) : fact in changed ? [fact] : [];
            if (keys.length === 0) continue;
            const held = isParts(shape) ? Object.fromEntries(keys.map((k) => [k, changed[k]])) : changed[fact];
            seen.current.set(fact, seenAfter(lists.get(fact)!, what.sent[fact], "changed", held) ?? []);
            owed.current.delete(fact);
          }
        } else if ("failed" in answer && mayHaveGoneThrough(answer.failed)) {
          // The answer never came: the club may hold what was sent, or still what was seen (R1).
          for (const fact of sent) {
            // A fact sent as nothing names no part: its list stays as it was, so the next press still says what was seen. Still owed.
            if (what.sent[fact] === undefined) { owed.current.add(fact); continue; }
            seen.current.set(fact, seenAfter(lists.get(fact)!, what.sent[fact], "lost") ?? []);
            owed.current.add(fact);
          }
        }
        // Anything else (a lock, a page out of date, a press that never left the phone, rule 2 words with no figure) moves nothing.
        redraw((n) => n + 1);
        return answered;
      },
    }),
    [],
  );
}

/**
 * WHAT THE PAGE SHOWS IS WHAT A PRESS NOW SEES. The hook is not told when a page is drawn again, so a box that saves as it is chosen
 * would go on saying a set it no longer shows. `drawn`: each fact by name as this page draws the club's own; one that is drawn
 * differently, or is gone, is forgotten. Never for a form with a Save: what was seen there is what was shown when it was typed.
 */
export function useForgetWhenRedrawn(seen: SeenFigures, drawn: Readonly<Record<string, unknown>>): void {
  const was = useRef(drawn);
  useLayoutEffect(() => {
    for (const fact of Object.keys(was.current)) if (text(was.current[fact]) !== text(drawn[fact])) seen.forget(fact);
    was.current = drawn;
  });
}

export function useStoredFacts<F extends object>(stored: F): StoredFacts<F> {
  /** What each fact knows, for a press: always the newest. Written when something happens, NEVER while a screen is being drawn. */
  const facts = useRef(new Map<string, TypedBox<string>>());
  /** The same, for drawing the form. */
  const [drawn, setDrawn] = useState<ReadonlyMap<string, TypedBox<string>>>(() => new Map());
  /** What the screen that is UP says is stored. A screen being drawn is not up yet. */
  const onScreen = useRef(stored);

  const keep = (fact: string, next: TypedBox<string>) => {
    if (next === (facts.current.get(fact) ?? NOTHING_SENT)) return;
    facts.current.set(fact, next);
    setDrawn(new Map(facts.current));
  };
  const shown = (fact: string) => text(onScreen.current[fact as keyof F]);

  // No list of what it depends on: every screen that goes up may show what the club said yes to.
  useLayoutEffect(() => {
    onScreen.current = stored;
    for (const [fact, box] of [...facts.current]) keep(fact, fact in stored ? screenIsUp(box, shown(fact)) : rowGone(box));
  });

  const now = { ...stored };
  for (const [fact, box] of drawn) {
    const key = fact as keyof F;
    if (box.held && fact in stored) now[key] = JSON.parse(boxKnown(box, text(stored[key]))) as F[keyof F];
  }

  return {
    now,
    owes: (fact, value) => boxOwes(drawn.get(fact) ?? NOTHING_SENT, text(value), text(stored[fact])),
    unsure: (...names) => names.some((fact) => boxUnsure(drawn.get(fact) ?? NOTHING_SENT)),
    send: async (values, act) => {
      const onWay = Object.keys(values).filter((fact) => {
        const left = boxLeft(facts.current.get(fact) ?? NOTHING_SENT, text(values[fact as keyof F]), shown(fact));
        keep(fact, left.box);
        return left.send;
      });
      const each = (next: (box: TypedBox<string>, fact: string) => TypedBox<string>) => {
        for (const fact of onWay) keep(fact, next(facts.current.get(fact) ?? NOTHING_SENT, fact));
      };
      try {
        const answer = await act();
        // Next answers with nothing at all when a redirect brought no screen with it. Nothing is not a yes.
        if (!answer) throw new Error("The press was not answered.");
        if (answer.ok) each((box, fact) => answeredYes(box, shown(fact)));
        else each((box) => answeredNo(box, answer.error ?? ""));
        return answer;
      } catch (e) {
        // A screen out of date is the club's own no: nothing was changed.
        if (isOtherEventError(e)) each((box) => answeredNo(box, OTHER_EVENT_WORDS));
        else each((box) => answerLost(box, FORM_MAY_NOT_HAVE_SAVED));
        throw e;
      }
    },
  };
}
