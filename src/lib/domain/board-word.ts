/**
 * THE BOARD'S WORD, for everybody who is not running the event (the Golf Product Lead, 11 Dec 2026): the public board's chip, the member's
 * season list and the kicker on the public event page. ONE function, three readers.
 *
 * "Live" is said only on a day of play. A member who opens the board on a Wednesday and reads "Live" over an empty table thinks it is
 * broken, so every place asks the event's ONE phase (`eventNext(...).phase`, the answer the status card already reads) and never tests a
 * date or a stored status of its own. The organizer's places say `cardTagOf`'s words instead (`next-press.ts`); this is the other audience.
 *
 * First true line wins:
 *   1. the committee has closed it, or the event is completed       Final           grey
 *   2. before the first day                                          Upcoming        grey
 *   3. between days of play                                          Between rounds  grey
 *   4. the last day of play gone by, not closed, a card missing      Unofficial      grey
 *   5. a day of play (or the last one gone by), every card in        All in          accent
 *   6. a day of play, cards still out                                Live            accent
 *
 * Pure: no directive, no clock, no I/O. `phase` is told, never worked out here; `null` is a round with no event answer (a casual round),
 * which keeps the board's own chip as it was.
 */
import type { EventPhase } from "./event-next";
import type { PlayPhase } from "./play-day";

export interface BoardWord {
  /** The chip: "Final", "Upcoming", "Between rounds", "Unofficial", "All in" or "Live". */
  word: string;
  /** The dot: the accent for a day of play, grey for everything else. */
  dot: "accent" | "grey";
  /** The event page's section kicker: "Live now" on a day of play with cards out, "Leaderboard" otherwise. */
  kicker: "Live now" | "Leaderboard";
  /** The event page's sentence under the kicker. */
  sentence: string;
}

export const BOARD_WORDS = {
  final: "Final",
  upcoming: "Upcoming",
  between: "Between rounds",
  allIn: "All in",
  unofficial: "Unofficial",
  live: "Live",
} as const;

const SENTENCE = {
  final: "The final standings.",
  upcoming: "Scores appear here once play begins, and update on their own.",
  soFar: "The scores so far.",
  live: "Follow the scores as they come in. The board updates on its own.",
} as const;

export function boardWordOf(input: {
  /** The committee has closed the round, or declared the event final (`LiveBoardView.official`). */
  official: boolean;
  /** Every card is complete (`LiveBoardView.allIn`). */
  allIn: boolean;
  /** The event's one phase, or null where there is no event answer (a casual round). */
  phase: EventPhase | null;
}): BoardWord {
  const { official, allIn, phase } = input;
  const eventOver = phase === "complete" || phase === "results-final";
  if (official || eventOver) {
    // `official` is the ROUND on the board. The sentence is about the EVENT, so with golf still to play it is the scores so far.
    const moreToPlay = !eventOver && (phase === "upcoming" || phase === "live" || phase === "between-rounds");
    return { word: BOARD_WORDS.final, dot: "grey", kicker: "Leaderboard", sentence: moreToPlay ? SENTENCE.soFar : SENTENCE.final };
  }
  if (phase === "setting-up" || phase === "ready" || phase === "upcoming") {
    return { word: BOARD_WORDS.upcoming, dot: "grey", kicker: "Leaderboard", sentence: SENTENCE.upcoming };
  }
  if (phase === "between-rounds") {
    return { word: BOARD_WORDS.between, dot: "grey", kicker: "Leaderboard", sentence: SENTENCE.soFar };
  }
  // The last day of play has gone by and the committee has not closed the round: the scores so far stand, and nobody is on the course.
  if (phase === "play-over" && !allIn) return { word: BOARD_WORDS.unofficial, dot: "grey", kicker: "Leaderboard", sentence: SENTENCE.soFar };
  // A day of play (or the last one gone by, or no event answer at all): every card in, or cards still out.
  if (allIn) return { word: BOARD_WORDS.allIn, dot: "accent", kicker: "Leaderboard", sentence: SENTENCE.soFar };
  return { word: BOARD_WORDS.live, dot: "accent", kicker: "Live now", sentence: SENTENCE.live };
}

/**
 * THE PHASE THE BOARD READS. An event nobody launched can still be played ("Setting up · results in"): with scores on the board it is not
 * "Upcoming": it is whatever `playDayOf` says of its rounds today (`eventNext(...).play`), the same answer a launched event is given.
 */
export function boardPhaseOf(next: { phase: EventPhase; play: PlayPhase } | null, anyResult: boolean): EventPhase | null {
  if (!next) return null;
  return (next.phase === "setting-up" || next.phase === "ready") && anyResult ? next.play : next.phase;
}

/**
 * THE MEMBER'S SEASON LIST (GPL ruling, 11 Dec 2026): about the EVENT, so "Final" only when the event is over; otherwise the phase word
 * ("Between rounds", "Live", "All in"). The board chip keeps "Final" beside the round's name. A round with no event answer (casual) keeps the chip's.
 */
export function seasonWordOf(input: { official: boolean; allIn: boolean; phase: EventPhase | null }): string {
  if (input.phase === null) return boardWordOf(input).word;
  // A closed round on the board while the event is live is an EARLIER round: its cards being in says nothing of today's.
  const allIn = input.allIn && !(input.official && input.phase === "live");
  return boardWordOf({ official: false, allIn, phase: input.phase }).word;
}
