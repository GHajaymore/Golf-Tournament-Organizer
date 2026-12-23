"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { isOtherEventError, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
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

/**
 * WHAT THE PERSON SAW OF EACH FACT THEY CHANGED (D19-UNTOUCHED-BOX; the rule is `domain/seen-figure.ts`). A form tells it when a
 * fact is changed (`typed`, with what that box showed at that moment, the first change only); a press then sends ONLY the facts
 * typed, each with the figure seen (`saw`), and the rest as the screen shows them, so the club can say what it kept. A yes settles
 * what was sent; a refusal names the figure now held (`changed`), and that is what the person has now seen, so the next press is
 * judged exactly like a first one: never a force.
 */
export interface SeenFigures {
  /** This fact was changed here, over what its box was showing. */
  typed: (fact: string, showing: unknown) => void;
  isTyped: (fact: string) => boolean;
  /** What the person saw of `fact`: what its box showed when they began changing it, else what it shows now. */
  saw: (fact: string, showingNow: unknown) => unknown;
  /** A yes for these: they are the club's now, and typed no more. */
  settle: (facts: readonly string[]) => void;
  /** A refusal named what is held: seen now. No figure: the person has seen whatever the screen shows at the next press. */
  tookNow: (fact: string, held?: unknown) => void;
  /** Changed back: the box is the club's again, not typed. */
  forget: (fact: string) => void;
  /**
   * A press of these went and its answer was lost, so the club may hold what it sent. Sent again with nothing typed, it repeats what
   * that press saw; typed in again, it is a new change over what the box shows then, as a box that is left begins one
   * (`useTypedBoxes`). Without it the person's own lost save, typed over, is refused as another screen's.
   */
  lost: (facts: readonly string[]) => void;
}

const SHOWN_AT_PRESS = Symbol("shown at the press");

export function useSeenFigures(): SeenFigures {
  // Only events write it, never a screen being drawn, and nothing is drawn from it.
  const seen = useRef(new Map<string, unknown>());
  /** Facts whose last press went and was never answered: the next typing in one begins a new change. */
  const unanswered = useRef(new Set<string>());
  return useMemo<SeenFigures>(
    () => ({
      typed: (fact, showing) => {
        if (!seen.current.has(fact) || unanswered.current.has(fact)) seen.current.set(fact, showing);
        unanswered.current.delete(fact);
      },
      isTyped: (fact) => seen.current.has(fact),
      saw: (fact, showingNow) => {
        const was = seen.current.has(fact) ? seen.current.get(fact) : showingNow;
        return was === SHOWN_AT_PRESS ? showingNow : was;
      },
      settle: (facts) => {
        for (const fact of facts) {
          seen.current.delete(fact);
          unanswered.current.delete(fact);
        }
      },
      tookNow: (fact, held) => {
        unanswered.current.delete(fact);
        if (seen.current.has(fact)) seen.current.set(fact, held === undefined ? SHOWN_AT_PRESS : held);
      },
      forget: (fact) => {
        seen.current.delete(fact);
        unanswered.current.delete(fact);
      },
      lost: (facts) => {
        for (const fact of facts) if (seen.current.has(fact)) unanswered.current.add(fact);
      },
    }),
    [],
  );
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
