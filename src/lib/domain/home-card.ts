/**
 * WHAT HOME'S CARD SAYS, READ FROM THE ONE ANSWER (K7, the Home design of 27 Dec 2026, sections 1 and 2).
 *
 * Home is one card: the band (which event, where it is), four facts, three totals, the job, the foot. Everything here is READ from
 * `eventNext` (`event-next.ts`): the phase word, the stops and their states, the one count rule (`groupCount`), the lock line.
 * Nothing here judges a stop, counts one by a rule of its own, or names a job. The four facts are the event's own, handed in
 * already written by the shared helpers (a date line, a tee time, a figure); this file only says which four a family shows.
 *
 * PURE: no clock, no I/O, every argument required.
 */
import { jobRefused } from "./now-press";
import { GROUP_WORDS, countWords, groupCount, type EventNext, type Stop, type StopFamily, type StopGroup } from "./event-next";

/* ------------------------------------------------------------------ the totals */

/** A progress mark, as the card's totals draw it (`CardTick`): a square is required, a circle optional. */
export interface HomeTick {
  required: boolean;
  state: "done" | "now" | "todo" | "unused" | "refused";
}

/** One of the three totals, as `CardTotals` takes it. */
export interface HomeTotal {
  key: StopGroup;
  label: string;
  figure: number;
  of: number;
  sub?: string;
  now: boolean;
  ticks: readonly HomeTick[];
  /** The cell's whole name for a reader: the count in words, and the Now stop's label where the cell is lit. */
  name: string;
}

/** A cell draws a mark for each stop up to this many; past it the figure stands alone (the design's "Many" state). */
export const MOST_TICKS = 8;

/**
 * A stop's mark. The state is the stop's own; `refused` is the job's (`job.enabled`), on the Now stop only. A required stop that
 * reads Not used is filled, as the count counts it. A locked stop is drawn empty: the count does not count it done, and the mark
 * says nothing the figure beside it does not.
 */
function tickOf(stop: Stop, refused: boolean): HomeTick {
  const required = stop.required;
  if (refused) return { required, state: "refused" };
  switch (stop.state) {
    case "done":
      return { required, state: "done" };
    case "not-used":
      return { required, state: required ? "done" : "unused" };
    case "now":
      return { required, state: "now" };
    case "optional":
      return { required, state: "unused" };
    case "todo":
    case "locked":
      return { required, state: "todo" };
  }
}

/**
 * THE ROUND THE EVENT IS ON, of the stops drawn: the Now stop when it is a round; else the first round not yet done; else the last
 * one. Null for an event with no round yet. Its label is the machine's own ("Round 1", "Week 3", "Session 2").
 */
export function roundNow(next: EventNext): { stop: Stop; at: number; of: number } | null {
  const rounds = next.stops.filter((s) => s.group === "play");
  if (rounds.length === 0) return null;
  const now = next.now === null ? null : next.stops[next.now];
  const on = now && now.group === "play" ? now : (rounds.find((s) => s.state !== "done" && s.state !== "not-used") ?? rounds[rounds.length - 1]);
  return { stop: on, at: rounds.indexOf(on) + 1, of: rounds.length };
}

/** "Week 3 of 10"; a one-round event says the round alone. */
export function roundNowWords(next: EventNext): string | null {
  const on = roundNow(next);
  if (!on) return null;
  return on.of > 1 ? `${on.stop.label} of ${on.of}` : on.stop.label;
}

/** SET UP, PLAY, FINISH: each the one count over its own stops, the Now's group lit. */
export function homeTotals(next: EventNext): readonly [HomeTotal, HomeTotal, HomeTotal] {
  const nowStop = next.now === null ? null : next.stops[next.now];
  const refused = jobRefused(next.job);
  const cell = (group: StopGroup): HomeTotal => {
    const count = groupCount(next.stops, group);
    const drawn = next.stops.filter((s) => s.group === group);
    const lit = nowStop !== null && nowStop.group === group;
    const sub = group === "play" ? roundNowWords(next) : null;
    return {
      key: group,
      label: GROUP_WORDS[group],
      figure: count.done,
      of: count.required,
      ...(sub ? { sub } : {}),
      now: lit,
      ticks: drawn.length > MOST_TICKS ? [] : drawn.map((s) => tickOf(s, refused && s === nowStop)),
      name: lit && nowStop ? `${countWords(count)} · Now · ${nowStop.label}` : countWords(count),
    };
  };
  return [cell("setup"), cell("play"), cell("finish")];
}

/* ------------------------------------------------------------------- the facts */

/** One cell of the facts row. `known` false is drawn as a muted dash in the same cell, never left out. */
export interface HomeFact {
  label: string;
  value: string;
  known: boolean;
}

export interface HomeFactsInput {
  next: EventNext;
  /** `stopFamilyOf(status.family)`: a medal-like event, a knockout, a cup or a league. */
  family: StopFamily;
  /** The event's own date line, as the app writes it everywhere (`event.dates`); "" when it has none. */
  dates: string;
  /** The first group's time on the first round's tee sheet, as this person may see it; null when there is none to show. */
  firstTee: string | null;
  /** Confirmed entries (the machine's `confirmed`). */
  field: number;
  /** The card's par for the round, or null where no card says it. */
  par: number | null;
  /** The round on the board, in cards: how many are in, of how many. Null for a round not counted in cards. */
  cards: { inNow: number; of: number } | null;
  /** The overall result in words (`overallResultLabel`). */
  format: string;
  /** A knockout's play-by day for the round it is on, written by the club's own date words; null when none is set. */
  playBy: string | null;
  /** A cup's two teams, by name; null before they are made. */
  teams: readonly [string, string] | null;
  /** A cup's matches drawn so far; null before any session has one. */
  matches: number | null;
}

/** Once the golf is done a first tee time is no use: its cell says how many cards are in. */
const PLAY_DONE: readonly EventNext["phase"][] = ["play-over", "results-final", "complete"];

const fact = (label: string, value: string | null): HomeFact => ({ label, value: value ?? "", known: value !== null && value.trim() !== "" });

/** The four facts under the band, by family (the design's table "By family"). Always four, so the row is 2 by 2 on a phone and 4 across above it. */
export function homeFacts(x: HomeFactsInput): readonly [HomeFact, HomeFact, HomeFact, HomeFact] {
  const field = fact("Field", String(x.field));
  const on = roundNow(x.next)?.stop.label ?? null;
  switch (x.family) {
    case "medal":
      return [
        fact("Date", x.dates),
        PLAY_DONE.includes(x.next.phase) && x.cards ? fact("Cards in", `${x.cards.inNow} of ${x.cards.of}`) : fact("First tee", x.firstTee),
        field,
        fact("Par", x.par === null ? null : String(x.par)),
      ];
    case "league":
      return [fact("Season dates", x.dates), fact("This week", on), field, fact("Format", x.format)];
    case "knockout":
      return [fact("Dates", x.dates), fact("Round now", on), field, fact("Play by", x.playBy)];
    case "cup":
      return [fact("Dates", x.dates), fact("Session now", on), fact("Teams", x.teams ? `${x.teams[0]} v ${x.teams[1]}` : null), fact("Matches", x.matches === null ? null : String(x.matches))];
  }
}

/* -------------------------------------------------------------------- the band */

/** The band's small caps: the club, then the course when the event names one. */
export function homeKicker(club: string, course: string): string {
  return [club.trim(), course.trim()].filter(Boolean).join(" · ");
}

/** The page's `h1`: the event's name and where it is, the same phase word the track and What's next use. */
export function homeTitle(name: string, next: EventNext): string {
  return `${name.trim() || "Untitled tournament"} · ${next.phaseWord}`;
}
