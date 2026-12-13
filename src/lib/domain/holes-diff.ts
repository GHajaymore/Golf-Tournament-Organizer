import type { PlayerStats } from "./types";

/**
 * Holes won less holes lost, whatever came in as a card and whatever as a Final
 * result. The ONE reading of it, for the "holes won less lost" step and the
 * table's column: at the finish won less lost IS the lead, so 2&1 is +2 on any
 * card, and the margin of a phoned-in result is exactly what a card would give.
 *
 * In a file of its own because `format.ts` reads it and comes down with the
 * code page: from `standings.ts` it brought the scoring arithmetic with it.
 */
export function holesDiffOf(s: PlayerStats): number {
  return s.holesWon - s.holesLost + (s.resultOnlyLead ?? 0);
}
