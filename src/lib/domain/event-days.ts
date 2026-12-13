import { formatDayRange } from "./locale";
import { addDays, cleanIsoDate, daysBetween, shortDate, type IsoDate } from "./round-dates";

/**
 * THE EVENT'S FIRST AND LAST DAY: what the two boxes do as they are picked, what is kept, what the sentence says, and which rounds
 * move with them. One module for both screens that ask it (Event, Event details) and for the server that keeps it, so what is said
 * after a Save is what was kept (12 Dec 2026, the break hunt's group A; `docs/one-rule-one-place.md`).
 *
 * Every day is a calendar day in the club's own place, "2026-12-28", never an instant (`docs/claude/club-clock.md`).
 */

/** The two boxes as the person has them, and what a change is measured from. */
export interface DaysPicked {
  start: string;
  end: string;
  /** The person (or what is stored) settled the first day: the last day no longer fills it in. */
  startOwn: boolean;
  /** The last day is its own: stored as a different day, or picked by the person. Until then it follows the first. */
  endOwn: boolean;
  /**
   * The days the event had before the first day was touched. A change is worked out from THESE, never from what the box held a moment
   * ago: a keyboard sends the years 0002, 0020 and 0202 on the way to 2026, and an iPhone's wheel sends today the moment it opens.
   */
  base: { start: string; end: string };
}

export function daysFromStored(startOn: string, endOn: string): DaysPicked {
  return { start: startOn, end: endOn, startOwn: startOn !== "", endOwn: endOn !== "" && endOn !== startOn, base: { start: startOn, end: endOn } };
}

/** Whole days from one real day to another. */
const gap = (from: IsoDate, to: IsoDate): number => daysBetween(from, to) ?? 0;

/** The first day was changed. The last day follows until the person has set it; one they set is kept, and pushed on only when it would fall before. */
export function pickFirst(d: DaysPicked, v: string): DaysPicked {
  // Emptied: the event has no day, so it has no last day either. `base` stays, so a day typed next is measured as before.
  if (!v) return { ...d, start: "", end: "", startOwn: false };
  const next = { ...d, start: v, startOwn: true };
  if (!d.endOwn) return { ...next, end: v };
  const first = cleanIsoDate(v);
  if (!first || v <= d.base.end) return { ...next, end: d.base.end };
  // Past its last day: the event keeps its length. A length it never had (a last day before the first) is one day.
  const length = cleanIsoDate(d.base.start) && cleanIsoDate(d.base.end) ? Math.max(0, gap(d.base.start, d.base.end)) : 0;
  return { ...next, end: addDays(first, length) };
}

/** The last day was changed: it is the person's own from now on. Emptied, it follows the first again. */
export function pickLast(d: DaysPicked, v: string): DaysPicked {
  if (!v) return { ...d, end: "", endOwn: false };
  // Nobody has said a first day yet: an event with only a last day is one day. Not `startOwn`, so it follows until they say.
  const start = d.startOwn ? d.start : v;
  return { ...d, start, end: v, endOwn: true, base: { start, end: v } };
}

/**
 * THE SENTENCE FOR THE DAYS, from the days: never typed, never taken from a browser. An event kept since before it held its days has a
 * sentence and no days ("Spring meeting, first week"), the only record of when it was played, so that one is left; a day that WAS
 * kept and is taken away takes its sentence with it.
 */
export function daysInWords(start: string, end: string, locale: string, had: { startOn: string; dates: string }): string {
  const first = cleanIsoDate(start);
  if (first) return formatDayRange(first, cleanIsoDate(end) || first, locale);
  return start || cleanIsoDate(had.startOn) ? "" : had.dates;
}

export const LAST_BEFORE_FIRST = "The last day is before the first day. Change one of them, then save.";
export const DAY_NOT_READ = "That is not a day on the calendar. Check the year, then save.";
export const LAUNCHED_NEEDS_A_DAY = "This event is published, so it needs a first day. Pick one, then save.";

/** The days to keep, or why they are not kept. A blank last day is a one-day event, kept as such so every reader finds two days. */
export function daysToKeep(input: { startOn: unknown; endOn: unknown; launched: boolean; hadFirst: boolean }):
  | { ok: true; startOn: IsoDate | ""; endOn: IsoDate | "" }
  | { ok: false; error: string } {
  const typed = [input.startOn, input.endOn].map((v) => (typeof v === "string" ? v.trim() : ""));
  const [first, last] = typed.map(cleanIsoDate);
  if ((typed[0] && !first) || (typed[1] && !last)) return { ok: false, error: DAY_NOT_READ };
  if (!first && input.launched && input.hadFirst) return { ok: false, error: LAUNCHED_NEEDS_A_DAY };
  if (!first) return { ok: true, startOn: "", endOn: "" };
  if (last && last < first) return { ok: false, error: LAST_BEFORE_FIRST };
  return { ok: true, startOn: first, endOn: last || first };
}

export interface DatedRound {
  id: string;
  /** "Round 1", "Week 3", "Session 2": the event's own word. */
  label: string;
  playedOn: string;
  /** The day its results are due, "" for none. */
  deadline: string;
}

export interface RoundMoves {
  /** The rounds that move with the event, and to when. */
  moves: Array<{ id: string; label: string; from: IsoDate; to: IsoDate; deadline: string }>;
  /** Rounds left where they are that were inside the event's days and are outside them now. */
  left: Array<{ label: string; on: IsoDate }>;
}

/**
 * WHICH ROUNDS MOVE WITH THE EVENT. A one-day medal moved a week on is played a week on: its round left on the old day told every
 * player's phone the wrong day. So when the WHOLE event moves (both its days, by the same number) and its rounds were all inside it,
 * they move by that number of days, each keeping its place. Nothing moves when it cannot be known to be meant:
 *
 *   `movable` false        a round has a result or is closed (played golf has its day), or it is a league, whose weeks have their own
 *   a round outside        the rounds run on past the event's days; each has its own day
 *   one day changed alone  a first day put right, or the event made longer or shorter: the rounds are where the club put them
 *
 * A round then left outside the event's days is named, so the screen can say where to change it.
 */
export function roundsWithTheEvent(
  was: { startOn: string; endOn: string },
  now: { startOn: string; endOn: string },
  rounds: readonly DatedRound[],
  movable: boolean,
): RoundMoves {
  const none: RoundMoves = { moves: [], left: [] };
  const [a, b] = [cleanIsoDate(was.startOn), cleanIsoDate(was.endOn) || cleanIsoDate(was.startOn)];
  const [c, d] = [cleanIsoDate(now.startOn), cleanIsoDate(now.endOn) || cleanIsoDate(now.startOn)];
  if (!a || !b || !c || !d || (a === c && b === d)) return none;
  const dated = rounds.map((r) => ({ ...r, playedOn: cleanIsoDate(r.playedOn) })).filter((r) => r.playedOn !== "");
  const inside = (day: string, from: string, to: string) => day >= from && day <= to;
  const outNow = dated.filter((r) => inside(r.playedOn, a, b) && !inside(r.playedOn, c, d));
  const by = gap(a, c);
  const whole = by !== 0 && gap(a, b) === gap(c, d);
  const together = movable && by !== 0 && dated.every((r) => inside(r.playedOn, a, b) && inside(addDays(r.playedOn, by), c, d));
  if (together && whole) {
    return {
      moves: dated.map((r) => {
        const due = cleanIsoDate(r.deadline);
        return { id: r.id, label: r.label, from: r.playedOn, to: addDays(r.playedOn, by), deadline: due ? addDays(due, by) : r.deadline };
      }),
      left: [],
    };
  }
  return { moves: [], left: outNow.map((r) => ({ label: r.label, on: r.playedOn })) };
}

/** "a, b and c". */
export const listed = (items: string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** What is said beside the press about the rounds, or "". */
export function roundMovesInWords(m: RoundMoves, locale: string): string {
  if (m.moves.length > 0) {
    const to = m.moves.map((r) => `${r.label} is now on ${shortDate(r.to, locale)}`);
    return `${m.moves.length === 1 ? "The round" : "The rounds"} moved with the event: ${listed(to)}.`;
  }
  if (m.left.length > 0) {
    const still = m.left.map((r) => `${r.label} is still on ${shortDate(r.on, locale)}`);
    return `${listed(still)}. Change ${m.left.length === 1 ? "its day" : "their days"} on Rounds & formats.`;
  }
  return "";
}
