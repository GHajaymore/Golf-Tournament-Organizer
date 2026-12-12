// Nassau: three matches played on one card — front nine, back nine, and the
// full eighteen. Each is worth the same, so a player who loses the front can
// still take the day by winning the back and the overall.
//
// This is not a new scoring engine so much as three views of one. The hole
// results come from the existing match engine; Nassau just slices them and
// resolves each slice independently.

import { resolveMatch, type MatchResolution } from "./match";
import { playOrderStart } from "./next-hole";
import type { HoleResult } from "./types";

export interface NassauSegment {
  key: "front" | "back" | "overall";
  label: string;
  /** Null when the segment has no completed holes yet. */
  result: MatchResolution | null;
  /** Holes belonging to this segment that have a result. */
  played: number;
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
 *
 * `startHole` (optional, 1 by default) is the position the match went off. The
 * nines keep their numbers: the front nine is holes 1-9 wherever the group
 * started. What the start changes is the ORDER the holes of each were played
 * in, and so how many are left (Rule 3.2a(3)). Off the 14th in a shotgun the
 * back nine is 14-18 and then 10-13, and the front nine, played whole in
 * between, runs 1-9.
 */
export function playNassau(holes: HoleResult[], startHole = 1): NassauOutcome {
  const start = playOrderStart(startHole, holes.length);
  const segment = (key: NassauSegment["key"], label: string, slice: HoleResult[], from = 1): NassauSegment => {
    const played = slice.filter((h) => h !== null).length;
    // Where in this slice play began: its own first hole, unless the group went off from inside it.
    return { key, label, result: played > 0 ? resolveMatch(slice, playOrderStart(start - from + 1, slice.length)) : null, played };
  };

  const segments: NassauSegment[] =
    holes.length > 9
      ? [
          segment("front", "Front nine", holes.slice(0, 9)),
          segment("back", "Back nine", holes.slice(9, 18), 10),
          segment("overall", "Overall 18", holes),
        ]
      : [segment("overall", "Overall", holes)];

  let balance = 0;
  let decided = 0;
  for (const s of segments) {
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
export function nassauIsDecided(holes: HoleResult[], startHole = 1): boolean {
  if (!holes.some((h) => h !== null)) return false;
  const n = playNassau(holes, startHole);
  return n.decided === n.segments.length;
}
