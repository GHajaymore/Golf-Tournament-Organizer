// Nassau: three matches played on one card — front nine, back nine, and the
// full eighteen. Each is worth the same, so a player who loses the front can
// still take the day by winning the back and the overall.
//
// This is not a new scoring engine so much as three views of one. The hole
// results come from the existing match engine; Nassau just slices them and
// resolves each slice independently.

import { resolveMatch, type MatchResolution } from "./match";
import type { HoleResult } from "./types";
import type { NineResult, ResultOnly } from "./result-only";

export interface NassauSegment {
  key: "front" | "back" | "overall";
  label: string;
  /** Null when the segment has no completed holes yet. */
  result: MatchResolution | null;
  /** Holes belonging to this segment that have a result. */
  played: number;
  /**
   * Where this segment's answer comes from (QS2, 8 Dec 2026):
   *   card     the holes as tapped
   *   given    a match phoned in as a Final result, and its caller said who won this nine
   *   waiting  phoned in, and nobody has said: held, never paid, shown as waiting
   *   level    phoned in HALVED with no nines given: the two nines were both halved
   *            or one each, and net to nothing either way. Settled, nobody to name
   */
  source: "card" | "given" | "waiting" | "level";
}

export interface NassauOutcome {
  segments: NassauSegment[];
  /** Net points: +1 per segment A leads or has won, -1 per segment for B. */
  balance: number;
  /** Segments decided so far, out of three. */
  decided: number;
}

/**
 * Resolve a Nassau from the full hole-by-hole result of one match.
 *
 * A nine-hole round yields a single segment. Slicing nine holes into "front"
 * and "overall" would report the same match twice under two names, and there
 * is no back nine to report — a Nassau needs eighteen holes to be three bets.
 */
export function playNassau(
  holes: HoleResult[],
  /**
   * The match came in as a Final result (`readResultOnly`): its holes are a
   * margin written out as a card, so the nines are the ones its caller GAVE, or
   * they wait. Never read off the invented card: "2 UP" is sixteen halves and
   * two wins on 17 and 18, which paid a back nine and halved a front nobody
   * reported. The overall is the result itself and is read as before.
   */
  resultOnly: ResultOnly | null = null,
): NassauOutcome {
  const segment = (key: NassauSegment["key"], label: string, slice: HoleResult[]): NassauSegment => {
    const played = slice.filter((h) => h !== null).length;
    return { key, label, result: played > 0 ? resolveMatch(slice) : null, played, source: "card" };
  };

  const overall = segment("overall", "Overall 18", holes);
  const phoned = resultOnly && overall.result?.complete ? overall.result.winner : null;
  const nine = (key: "front" | "back", label: string, slice: HoleResult[]): NassauSegment => {
    if (!resultOnly || phoned === null) return segment(key, label, slice);
    // A halved match with no nines given: both halved or one each, and either
    // way the two nines net to nothing. Settled, with nobody to name.
    if (phoned === "H" && resultOnly.front === null && resultOnly.back === null) {
      return { key, label, result: null, played: 0, source: "level" };
    }
    const given = resultOnly[key];
    if (given === null) return { key, label, result: null, played: 0, source: "waiting" };
    return { key, label, result: givenNine(given), played: 0, source: "given" };
  };

  const segments: NassauSegment[] =
    holes.length > 9
      ? [nine("front", "Front nine", holes.slice(0, 9)), nine("back", "Back nine", holes.slice(9, 18)), overall]
      : [segment("overall", "Overall", holes)];

  let balance = 0;
  let decided = 0;
  for (const s of segments) {
    if (s.source === "level") decided += 1;
    if (!s.result) continue;
    if (s.result.complete) decided += 1;
    // Counts a lead, not only a finished segment, so the running state of the
    // bet is visible mid-round — which is the whole appeal of a Nassau.
    if (s.result.lead > 0) balance += 1;
    else if (s.result.lead < 0) balance -= 1;
  }

  return { segments, balance, decided };
}

/**
 * EVERY BET IN THE NASSAU IS DECIDED — not just the match (2026-10-07).
 *
 * The overall match can be over long before the back nine is: Ann 5 up at
 * the turn and winning the 10th, 11th and 12th closes the match 8&6 with the
 * back-nine bet still live, and the players walk on to the 13th to play for
 * it. Read as "the match is over", the round's money was called final on the
 * 12th green and showed "Bea pays Ann $20.00" — then $10.00 after Bea won
 * the back. Measured on a casual round's screen.
 *
 * An untouched card is not decided, the same guard `matchIsOver` keeps.
 */
export function nassauIsDecided(holes: HoleResult[], resultOnly: ResultOnly | null = null): boolean {
  if (!holes.some((h) => h !== null)) return false;
  const n = playNassau(holes, resultOnly);
  return n.decided === n.segments.length;
}

/**
 * A nine its caller gave, as a decided segment. No holes: `played` is nought
 * and nothing is counted, only who won it. A nine pays the same at 1 up or
 * 5&4, so the margin is never asked.
 */
function givenNine(winner: NineResult): MatchResolution {
  const lead = winner === "A" ? 1 : winner === "B" ? -1 : 0;
  return { played: 0, remaining: 0, lead, holesWonA: 0, holesWonB: 0, complete: true, winner, resultText: winner === "H" ? "AS" : "" };
}

/** The nines a Final result is still waiting on, for the words and the "Add the nines" job. */
export function ninesWaiting(outcome: NassauOutcome): { front: boolean; back: boolean } {
  const waits = (key: "front" | "back") => outcome.segments.some((s) => s.key === key && s.source === "waiting");
  return { front: waits("front"), back: waits("back") };
}
