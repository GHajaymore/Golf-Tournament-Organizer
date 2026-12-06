/**
 * THE EVENT'S FIRST AND LAST DAY: one rule for both screens and the server (WA-8, 6 Dec 2026).
 *
 * A native date input reports a value while the year is still being typed ("0002-12-05", then
 * "0020-12-05", "0202-12-05", "2026-12-05"). Two screens each copied the first day into an empty last day
 * on the first of those and never again, so the last day stayed in year 2, and the server stored the
 * caller's sentence. The screens now ask `followFirstDay`, and the server asks `dayYearRefusal` and
 * derives the sentence itself.
 *
 * Pure strings: calendar days, never instants, and nothing here asks what day it is.
 */

export const FIRST_YEAR = 1900;
export const LAST_YEAR = 2100;

const ISO = /^(\d{4})-\d{2}-\d{2}$/;

/**
 * The last day, after the first day moved from `prevStart` to `nextStart`.
 * It follows the first day while it is empty, was equal to the old first day (the organizer never chose
 * one of their own), or would now fall before the new first day. A last day chosen by hand stays.
 */
export function followFirstDay(prevStart: string, prevEnd: string, nextStart: string): string {
  if (!nextStart) return prevEnd;
  if (!prevEnd || prevEnd === prevStart) return nextStart;
  if (prevEnd < nextStart) return nextStart;
  return prevEnd;
}

/** The year of a day, in words if it is not one this app will keep; null when it is fine (or empty). */
export function dayYearRefusal(iso: string, which: "first" | "last" = "first"): string | null {
  const m = ISO.exec((iso ?? "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  if (year >= FIRST_YEAR && year <= LAST_YEAR) return null;
  return `The ${which} day is in the year ${year}. Choose a year between ${FIRST_YEAR} and ${LAST_YEAR}.`;
}

/** Why these two days cannot be kept, in words; null when they can. */
export function eventDaysRefusal(start: string, end: string): string | null {
  const first = dayYearRefusal(start, "first");
  if (first) return first;
  const last = dayYearRefusal(end, "last");
  if (last) return last;
  if (start && end && ISO.test(start) && ISO.test(end) && end < start) {
    return "The last day is before the first day. Choose a last day on or after the first.";
  }
  return null;
}
