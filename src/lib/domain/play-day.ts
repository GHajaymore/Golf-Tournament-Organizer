/**
 * WHAT AN EVENT AND A ROUND ARE CALLED TODAY (N-LIVE and N-NOTCLOSED; the Golf Product Lead, 11 Dec 2026).
 *
 * The ONE place that says whether golf is being played today. "Live" is said only on a day of play for a round the committee has not
 * closed: the round's set day, or a club day on which a score went onto one of its cards. From the club's midnight after that day a
 * round nobody closed is not Live any more: the event reads Between rounds while there is golf to come, and Play over with
 * "Round 2 is still open" when there is none, and What's next offers Close Round N.
 *
 * Worked from the golf, not from the rows: a round is on the day the Committee set for it (Rule 5.3a, Committee Procedures 5A), and its
 * result is the Committee's once every card is in and the round is closed (Rule 3.3b, Committee Procedures 5E). Whether somebody
 * remembered to press Close says nothing about whether anybody is on the course.
 *
 * `tournamentStatus` asks it once and carries the answer (`status.play`, `rounds[i].today`), so the Events list, the status card, the
 * track, the event bar, the public board, the clubhouse screen, the season list and the phone all read one answer. None of them may
 * compare a day with today for itself (`one-answer-in-every-state.test.ts`).
 *
 * Pure: no directive, no clock, no I/O. Every day is the CLUB's (`clubToday(zone)`), told, never read (docs/claude/club-clock.md).
 */

export type RoundToday =
  /** The committee has closed it. */
  | "finished"
  /** Today is its set day, or a score went onto one of its cards today. */
  | "live"
  /** Its golf is still to come. */
  | "upcoming"
  /** Some of it is played, none of it today, and the rest is still to come: a knockout between ties, a suspended round. */
  | "part-played"
  /** Its day has gone by, scores are in, and nobody has closed it. */
  | "to-close"
  /** Its day has gone by and no score is in. */
  | "no-scores";

export interface PlayDayRound {
  id: string;
  label: string;
  closed: boolean;
  hasResult: boolean;
  /** Its own set day, "" for none. */
  playedOn: string;
  /** The last club day a score went onto one of its cards, "" for none recorded. */
  scoredOn: string;
  /** The day it must be finished by (`roundDueDay`), "" for none. */
  playBy: string;
  /** A knockout is one round of many ties: it is over when its Final is, which the machine says, never when a day goes by. */
  knockout: boolean;
  /** Fixtures drawn, and how many are over. Both 0 for a round of cards. */
  matches: number;
  matchesOver: number;
}

export interface PlayDayInput {
  /** The playing rounds, in play order. */
  rounds: readonly PlayDayRound[];
  /** The event's first and last day. The first is lent to the first round; both to the round of an event with only one. */
  startOn: string;
  endOn: string;
  /** A league's last day is the end of its season, never the last day of a round. */
  league: boolean;
  /** The committee has suspended play and not resumed it (Rule 5.7): the round is not over, whatever day it is. */
  suspended: boolean;
  /** The club's day. */
  today: string;
}

export type PlayPhase = "upcoming" | "live" | "between-rounds" | "play-over";

/** The event's word for each, for everybody (`PHASE_WORDS` in event-next.ts says these same words). */
export const PLAY_WORDS: Record<PlayPhase, string> = {
  upcoming: "Upcoming",
  live: "Live",
  "between-rounds": "Between rounds",
  "play-over": "Play over",
};

export interface PlayDay {
  phase: PlayPhase;
  /** "Round 2 is still open": the line under Play over while a round is not closed. "" otherwise. */
  stillOpen: string;
  /** Each round's own answer, by id. */
  rounds: ReadonlyMap<string, RoundToday>;
}

const iso = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "");

/** One round, today. `first` and `last` are its days of play: the same day, unless the event lends it two. */
function roundToday(r: PlayDayRound, first: string, last: string, suspended: boolean, today: string): RoundToday {
  if (r.closed) return "finished";
  if (first && first <= today && today <= last) return "live";
  if (r.scoredOn !== "" && r.scoredOn === today) return "live";
  if (first && first > today) return "upcoming";
  // Play is suspended and its day has gone by: the round will be resumed, so it is neither over nor waiting to be closed (Rule 5.7).
  if (suspended && (first || r.hasResult)) return "part-played";
  const due = iso(r.playBy);
  const dueAhead = due !== "" && due >= today;
  if (!r.hasResult) return !first || r.knockout || dueAhead ? "upcoming" : "no-scores";
  // Scores are in, and none of them today.
  if (r.knockout) return "part-played";
  const everyMatchOver = r.matches > 0 && r.matchesOver >= r.matches;
  if (everyMatchOver) return "to-close";
  if (dueAhead) return "part-played";
  // A round of matches nobody dated waits for its last match; a dated one was played on its day.
  if (!first && due === "" && r.matches > 0) return "part-played";
  return "to-close";
}

/** "Round 2 is still open", "Rounds 1 and 2 are still open": the rounds' own labels, so a named round keeps its name. */
export function stillOpenWords(labels: readonly string[]): string {
  const names = labels.map((l) => l || "A round");
  if (names.length === 0) return "";
  if (names.length === 1) return `${names[0]} is still open`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are still open`;
}

export function playDayOf(input: PlayDayInput): PlayDay {
  const { rounds, league, suspended, today } = input;
  const startOn = iso(input.startOn);
  const endOn = iso(input.endOn);
  const states = new Map<string, RoundToday>();
  rounds.forEach((r, i) => {
    const own = iso(r.playedOn);
    const first = own || (i === 0 ? startOn : "");
    // An event of one round played over its own two days: the round has no day of its own, so it is lent both.
    const lentEnd = !own && rounds.length === 1 && !league && !r.knockout && first !== "" && endOn > first;
    states.set(r.id, roundToday(r, first, lentEnd ? endOn : first, suspended, today));
  });

  const is = (...want: RoundToday[]) => rounds.filter((r) => want.includes(states.get(r.id)!));
  const open = rounds.filter((r) => states.get(r.id) !== "finished");
  let phase: PlayPhase;
  if (rounds.length === 0) phase = "upcoming";
  else if (is("live").length > 0) phase = "live";
  // Every round closed is the machine's to call over; where it has not (a knockout closed before its Final), there is golf to come.
  else if (open.length === 0) phase = "between-rounds";
  else if (is("upcoming", "part-played").length > 0) phase = open.length < rounds.length || is("part-played", "to-close", "no-scores").length > 0 ? "between-rounds" : "upcoming";
  else phase = "play-over";
  return { phase, stillOpen: phase === "play-over" ? stillOpenWords(open.map((r) => r.label)) : "", rounds: states };
}

/** A round's chip. One set of words, so a round is called the same on the timeline, on Rounds & formats and on Tee times & draw. */
export const ROUND_TODAY_WORDS: Record<RoundToday, string> = {
  finished: "Played",
  live: "In play",
  upcoming: "Upcoming",
  "part-played": "Part played",
  "to-close": "Not closed yet",
  "no-scores": "No scores yet",
};
