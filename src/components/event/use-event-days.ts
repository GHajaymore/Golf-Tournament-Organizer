"use client";
import { useState, type Dispatch, type SetStateAction } from "react";
import { daysFromStored, daysInWords, pickFirst, pickLast, type DaysPicked } from "@/lib/domain/event-days";

/** The part of an event form that holds its days. */
export interface FormDays {
  startOn: string;
  endOn: string;
  dates: string;
}

/**
 * THE TWO DAY BOXES, for both screens that draw them (Event, Event details): the rule is `domain/event-days.ts`, this only holds what
 * the person has picked. `keep` puts back what the server says it stored after a Save, so the boxes and the sentence are never left
 * showing something that was not kept.
 */
export function useEventDays<F extends FormDays>(initial: FormDays, locale: string, setForm: Dispatch<SetStateAction<F>>) {
  const [stored, setStored] = useState(initial);
  const [picked, setPicked] = useState<DaysPicked>(() => daysFromStored(initial.startOn, initial.endOn));

  const put = (next: DaysPicked) => {
    setPicked(next);
    setForm((prev) => ({ ...prev, startOn: next.start, endOn: next.end, dates: daysInWords(next.start, next.end, locale, stored) }));
  };

  return {
    onStart: (v: string) => put(pickFirst(picked, v)),
    onEnd: (v: string) => put(pickLast(picked, v)),
    /** `sent` is what the press sent: days changed again while it was on its way are the person's, and stay. */
    keep: (sent: FormDays, kept: FormDays) => {
      setStored(kept);
      const asSent = (start: string, end: string) => start === sent.startOn && end === sent.endOn;
      setPicked((prev) => (asSent(prev.start, prev.end) ? daysFromStored(kept.startOn, kept.endOn) : prev));
      setForm((prev) => (asSent(prev.startOn, prev.endOn) ? { ...prev, ...onlyDays(kept) } : prev));
    },
  };
}

/** The three fields and nothing else, so no other part of an answer reaches the form. */
export const onlyDays = (d: FormDays): FormDays => ({ startOn: d.startOn, endOn: d.endOn, dates: d.dates });
