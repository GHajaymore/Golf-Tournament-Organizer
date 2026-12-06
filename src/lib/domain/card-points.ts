import { stablefordPointsForHole, modifiedStablefordForHole, allocationHoles, holeStrokesReceived } from "./stroke";
import { holeOnCard } from "./hole-on-card";

/** Which Stableford table a round is scored on, or none. */
export type PointsTable = "standard" | "modified";

/**
 * A card's Stableford points, as the board counts them.
 *
 * The player's card showed gross, to par and net — and on a Stableford round
 * no points at all, although points are the only thing that round is decided
 * on. Walked as a member of the seeded Twilight Nine on 2026-09-26: the card
 * said "Net 37" and nothing else, while Today said 13 points.
 *
 * Per hole through the SAME functions the engine totals with
 * (`aggregateStroke` via `stablefordTableFor`), from the same par and the same
 * shots on each hole, so the card and the board cannot disagree. A hole with
 * no score adds nothing, as on the board.
 *
 * A hole with no par on the card adds nothing either (P44-B1): a point is
 * counted against par (Rule 21.1b), so without one there is no point to count,
 * never a point against par 0. `holeOnCard` is the one answer to "is there a
 * par". The strokes are the caller's allocation, already worked off the index
 * (`shotsOnCard`), and empty for a round given no strokes, so an absent entry
 * there is "no strokes given", not a figure read off the card.
 */
export function cardPoints(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  shotsPerHole: readonly number[],
  table: PointsTable,
): number {
  const perHole = table === "modified" ? modifiedStablefordForHole : stablefordPointsForHole;
  let points = 0;
  strokes.forEach((s, i) => {
    if (typeof s !== "number" || s <= 0) return;
    const { par } = holeOnCard({ pars, strokeIndex: [] }, i, strokes.length);
    if (par === null) return;
    points += perHole(s, par, shotsPerHole[i] ?? 0);
  });
  return points;
}

/**
 * THE SCORE A STABLEFORD PICK-UP IS RECORDED AS (2026-10-08).
 *
 * Rule 21.1b: in Stableford a player who cannot score a point on a hole may
 * pick up; the hole scores zero points and the player is not penalised. For
 * handicap purposes (World Handicap System) a hole not completed is recorded
 * as net double bogey — par, plus two, plus the strokes received there — and
 * net double bogey is exactly the score that earns zero Stableford points. So
 * recording a pick-up as net double bogey is right twice over: the points are
 * zero, and the card holds the figure a handicap record would put there. The
 * card is then complete, which a blank hole never let it be.
 *
 * Standard Stableford only. Modified Stableford pays a NEGATIVE score for a
 * double bogey, so there is no "cannot score" to pick up from.
 */
export function stablefordPickUp(par: number, strokesReceived: number): number {
  return par + 2 + Math.max(0, Math.round(strokesReceived));
}

/**
 * Which holes of a STANDARD Stableford card were picked up — a hole AT the
 * pick-up figure, off the strokes this player receives there, exactly as the
 * card itself reads it back (`PlayerCard`, "a hole already at that figure
 * reads as picked up"). For the server's readers, which hold the playing
 * handicap and the stroke index rather than the card's own shots.
 *
 * A hole the card has no par or no index for is never "picked up" (P44-B1):
 * the pick-up figure is par + 2 + the strokes received there, and with either
 * missing there is no such figure. It used to be worked off an invented par 4
 * and index 18, so a 6 on a hole with no par read as a pick-up on the report.
 */
export function pickedUpHoles(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  playingHandicap: number,
  holes: number,
): boolean[] {
  const alloc = allocationHoles(holes);
  return strokes.map((v, i) => {
    if (v == null) return false;
    const hole = holeOnCard({ pars, strokeIndex }, i, holes);
    if (hole.par === null || hole.strokeIndex === null) return false;
    return v === stablefordPickUp(hole.par, holeStrokesReceived(playingHandicap, hole.strokeIndex, alloc));
  });
}
