/**
 * Working out when each week of a league is played.
 *
 * All calendar days, never instants. A league night is "Tuesday 19 May", not a
 * moment in time, and the moment you involve a timezone somebody sees Monday
 * for a round the whole club played on Tuesday.
 *
 * That is also why the arithmetic here is done on the date parts rather than
 * by adding milliseconds: adding 7 × 24 × 60 × 60 × 1000 across a daylight
 * saving change lands an hour out, and eventually a day out — so a season
 * generated in March quietly slips to Mondays in November.
 */

import { formatMonth, DEFAULT_LOCALE } from "./locale";
import { dateWordsFor, fieldsOfDay, writeDate } from "./date-words";
/** "2026-05-19" — the only shape this module accepts or returns. */
export type IsoDate = string;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** THE year bound for any day this app accepts: a year 0002 is a typo, not a tournament. Defined once, here. */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2100;

export function isYearInRange(year: number): boolean {
  return Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR;
}

/** The year of a "yyyy-…" string, held to the same bound (for callers that check only the shape). */
export function isoYearInRange(v: string): boolean {
  const [y] = v.split("-").map(Number);
  return isYearInRange(y);
}

export function isIsoDate(v: string): v is IsoDate {
  if (!ISO_DATE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  if (!isYearInRange(y)) return false;
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

/** Empty for anything unparseable, so a bad value never becomes a wrong date. */
export function cleanIsoDate(v: string | null | undefined): IsoDate | "" {
  const s = (v ?? "").trim();
  return isIsoDate(s) ? s : "";
}

function daysInMonth(year: number, month: number): number {
  // Month is 1-based here; day 0 of the next month is the last of this one.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * THE DAY A ROUND IS PLAYED: its own `playedOn`, else the tournament's first
 * day (`startOn`) for a round never dated on its own, else "". The one answer
 * to "what day is this round" — `docs/one-rule-one-place.md`.
 */
export function roundDayOf(playedOn: string | null | undefined, startOn: string | null | undefined): IsoDate | "" {
  return cleanIsoDate(playedOn) || cleanIsoDate(startOn);
}

/**
 * EVERY PLAYING ROUND'S DAY, by id: `roundDayOf`, with the event's first day lent to the FIRST playing round only. The organizer
 * dates the event in Event details and a one-round event's round is never dated on its own, so its day is the event's; a later
 * round nobody dated has no day, never a borrowed one. `playing` is the stages that are playing rounds (`isPlayingRound`), in play order.
 */
export function playingRoundDays(
  playing: readonly { id: string; playedOn: string | null }[],
  startOn: string | null | undefined,
): Map<string, IsoDate | ""> {
  return new Map(playing.map((r, i) => [r.id, roundDayOf(r.playedOn, i === 0 ? startOn : "")]));
}

/**
 * Add whole days to a calendar date.
 *
 * Goes through UTC purely as a calendar, never as a clock — midday guards
 * against any residual rounding.
 */
export function addDays(date: IsoDate, days: number): IsoDate {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, 12));
  t.setUTCDate(t.getUTCDate() + days);
  const yy = t.getUTCFullYear();
  const mm = String(t.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(t.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * The dates for a run of rounds: a start, then every `intervalDays` after it.
 *
 * Returns as many dates as rounds asked for. An interval of 0 or less gives
 * every round the same date, which is what a two-round weekend played on one
 * day would want, and is never an error.
 */
export function roundDates(start: IsoDate, count: number, intervalDays: number): IsoDate[] {
  const n = Math.max(0, Math.round(count));
  const step = Math.max(0, Math.round(intervalDays));
  const out: IsoDate[] = [];
  for (let i = 0; i < n; i += 1) out.push(addDays(start, step * i));
  return out;
}

/**
 * DATING A SEASON THAT WAS SET UP WITHOUT DATES (2026-09-19).
 *
 * A league created without a start date has rounds with no `playedOn`, and a
 * player's availability then has no calendar to draw — they get a list,
 * which is what the club saw on its Thursday league. Dating eighteen weeks
 * one field at a time is how that never gets fixed.
 *
 * So: the undated rounds, in running order, take `start` and every
 * `intervalDays` after it. A round that already has a date is left alone —
 * that is a rain-out somebody moved on purpose — and does not shift the
 * sequence either. Pure, so the rule is tested without a database.
 */
export function planSeasonDates(
  rounds: readonly { id: string; playedOn: string }[],
  start: IsoDate,
  intervalDays: number,
): { id: string; playedOn: IsoDate }[] {
  const undated = rounds.filter((r) => !cleanIsoDate(r.playedOn));
  const dates = roundDates(start, undated.length, intervalDays);
  return undated.map((r, i) => ({ id: r.id, playedOn: dates[i] }));
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Which weekday a date falls on, so the UI can say "every Tuesday". */
export function weekdayOf(date: IsoDate): string {
  const [y, m, d] = date.split("-").map(Number);
  return DAY_NAMES[new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()];
}

/**
 * "Tue 19 May" in Britain, "Tue, May 19" in the US — short, and never shows a
 * year the reader already knows.
 *
 * THE ORDER IS THE LOCALE'S. This used to hand-build day-before-month for
 * every club and let the locale change only the month NAME, so a club in
 * Indiana with its locale set to en-US read "Sun 20 Sep" across its league
 * week, beside a public board and player screens that said "Sep 27, 2026".
 * Found 2026-09-27 on the seeded club set up as a US one.
 *
 * `locale` IS REQUIRED, deliberately. It defaulted to en-US, and half the
 * callers never passed one — harmless only while the shape ignored the
 * locale; with the order fixed, every one of them would have turned a British
 * club's dates American. A missing club locale is now a type error rather
 * than a quiet wrong date.
 */
export function shortDate(date: IsoDate, locale: string): string {
  if (!isIsoDate(date)) return "";
  // The app's own words where it holds this club's conventions. This line is on the Rounds screen, drawn
  // by the server and again by the browser: Safari wrote a British one "Tue, 13 Oct" against the server's
  // "Tue 13 Oct" and the whole screen was drawn twice on every load (found 2026-10-13, `date-words.ts`).
  const words = dateWordsFor(locale || DEFAULT_LOCALE);
  const day = fieldsOfDay(date);
  if (words && day) return writeDate(words, "weekdayDay", day);
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, 12));
  try {
    return new Intl.DateTimeFormat(locale || DEFAULT_LOCALE, {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    })
      .format(t)
      .replace(/ | /g, " ");
  } catch {
    // A tag Intl refuses — checked on the way in, but never break a screen.
    return `${DAY_NAMES[t.getUTCDay()].slice(0, 3)} ${d} ${formatMonth(date, DEFAULT_LOCALE)}`;
  }
}

/**
 * Whole days from one calendar date to another; negative when `to` is earlier.
 *
 * Through UTC noon like everything else here, so a date range spanning a
 * daylight-saving change doesn't come back an hour — and therefore, after
 * rounding, a day — short.
 */
export function daysBetween(from: IsoDate, to: IsoDate): number | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return null;
  const at = (d: IsoDate) => {
    const [y, m, dd] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, dd, 12);
  };
  return Math.round((at(to) - at(from)) / 86_400_000);
}

/**
 * "Today" / "Tomorrow" / "in 5 days" — the part of a date a player actually
 * acts on.
 *
 * Empty beyond a fortnight, and empty for anything past: "in 34 days" is worse
 * than the date itself, and how long ago a round was is not what the reader
 * needs. Empty is a real answer here, not a failure.
 */
export function relativeDay(date: IsoDate, today: IsoDate): string {
  const n = daysBetween(today, date);
  if (n === null || n < 0 || n >= 14) return "";
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  return `in ${n} days`;
}

/**
 * A day as a golfer says it: "today", "tomorrow", "Friday" inside the week,
 * and the club's short date beyond it ("Tue 19 May") — never two dates to
 * reconcile (Ajay, 2026-10-06, the In/Out redesign). "" for no date.
 *
 * Six days, not seven: a weekday name a full week out is the same name as
 * this week's, and "Friday" would then mean two different days.
 */
export function dayInWords(date: IsoDate | "", today: IsoDate, locale: string): string {
  if (!date || !isIsoDate(date)) return "";
  const n = daysBetween(today, date);
  if (n === null) return "";
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n > 1 && n < 7) return weekdayOf(date);
  return shortDate(date, locale);
}

/** Common cadences, in the words a club uses. */
export const INTERVAL_OPTIONS = [
  { days: 7, label: "Every week" },
  { days: 14, label: "Every fortnight" },
  { days: 1, label: "Consecutive days" },
  { days: 0, label: "All on the same day" },
] as const;

/**
 * What a secretary is told once the undated rounds are dated, `firstDay` already in the club's
 * words. Worded by the UI/UX designer and the golf professional (2026-10-21).
 */
export function datedSaid(count: number, firstDay: string): string {
  return count === 1
    ? `1 round dated, on ${firstDay}. Players now see it on their calendar.`
    : `${count} rounds dated, the first on ${firstDay}. Players now see them on their calendar.`;
}

/**
 * A ROUND IS NOT DUE BEFORE IT IS PLAYED (2026-10-30).
 *
 * Ajay's Round 2, played Fri 6 Nov, read "Due Fri, Oct 23" on Rounds &
 * formats. The deadline was saved with no look at the round's own day, and a
 * round moved later (a rain-out, a reschedule) left its old deadline behind it,
 * so a date that can never be met sat on the screen with nothing said.
 *
 * True only when both are real dates and the deadline is the earlier: an
 * undated round, or an older free-text deadline, is not judged. The same day
 * is fine: a medal's cards are in on the day it is played.
 */
export function dueBeforePlayed(deadline: string, playedOn: string): boolean {
  return isIsoDate(deadline) && isIsoDate(playedOn) && deadline < playedOn;
}

/**
 * THE DAYS A NEW EVENT'S ROUNDS START ON (R4): round 1 is the first day, then a round a day, and when the days run out the
 * rest are played on the last one (three rounds over a two-day event: day 1, day 2, day 2). With no first day there is no
 * proposal. `everyDays` is a league's "how often" (7 for weekly): round i is then i x everyDays after the first day, and the
 * event's last day does not cap it, because a season is longer than its entry window. The app PROPOSES these (the Default
 * mark on Rounds & formats); a day is only stored when it is written at create or add, never at read.
 */
export function defaultRoundDays(startOn: string | null | undefined, endOn: string | null | undefined, rounds: number, everyDays = 0): IsoDate[] {
  const start = cleanIsoDate(startOn);
  const n = Math.max(0, Math.round(rounds));
  if (!start || n === 0) return [];
  if (everyDays > 0) return roundDates(start, n, everyDays);
  const end = cleanIsoDate(endOn);
  const span = end ? Math.max(0, daysBetween(start, end) ?? 0) : 0;
  const out: IsoDate[] = [];
  for (let i = 0; i < n; i += 1) out.push(addDays(start, Math.min(i, span)));
  return out;
}

/**
 * THE DAYS THE ROUNDS SCREEN PROPOSES (R4): `defaultRoundDays`, told whether the event is a weekly league. A league is made
 * with its `endOn` at the entry window's last day, so it must be asked for a round a WEEK apart, or week 2 is proposed as the
 * next day and "Use the default" writes it. Pure on calendar days: it is handed the event's days and reads no clock, so the
 * club's zone and the hour cannot move it (`docs/claude/club-clock.md`).
 */
export function proposedRoundDays(startOn: string | null | undefined, endOn: string | null | undefined, rounds: number, weekly: boolean): IsoDate[] {
  return defaultRoundDays(startOn, endOn, rounds, weekly ? 7 : 0);
}

/** The words beside a proposed day (the Default mark and the field's citation): ONE place, said the league's way for a league. */
export function proposedDayWords(weekly: boolean): string {
  return weekly ? "The league's first week, one round a week" : "The event's first day, one round a day";
}
