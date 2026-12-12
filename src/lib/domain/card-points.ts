import { stablefordPointsForHole, modifiedStablefordForHole, allocationHoles, holeStrokesReceived } from "./stroke";
import { holeOnCard, strokesOnCardHole } from "./hole-on-card";
import { netDoubleBogey } from "./handicap-record";
import { isStablefordRound } from "./week-basis";
import { pickUpsOf, type PickUpMark } from "./pick-up-mark";
import { boardKind } from "../formats";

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
 * A hole the card cannot score adds nothing either (P44-B1, the ruling's "adds
 * nothing to points"): a point is counted against par and net of the strokes
 * received there (Rule 21.1b). So a hole with no par scores nothing, never a
 * point against par 0, and on a round that gives strokes a hole with no stroke
 * index scores nothing, never a point at 0 strokes. `holeOnCard` /
 * `strokesOnCardHole` are the one answer. `playingHandicap` null is a card
 * priced by nobody (gross): par alone decides.
 */
export function cardPoints(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  shotsPerHole: readonly number[],
  playingHandicap: number | null,
  holes: number,
  table: PointsTable,
): number {
  const perHole = table === "modified" ? modifiedStablefordForHole : stablefordPointsForHole;
  const card = { pars, strokeIndex };
  let points = 0;
  strokes.forEach((s, i) => {
    if (typeof s !== "number" || s <= 0 || i >= holes) return;
    const { par } = holeOnCard(card, i, holes);
    const shots = strokesOnCardHole(card, i, holes, playingHandicap, shotsPerHole);
    if (par === null || shots === null) return;
    points += perHole(s, par, shots);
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
 *
 * The figure IS `netDoubleBogey`, never a copy of it (S9, 8 Dec 2026). The copy
 * that stood here floored the strokes at nought, so a plus 2 picking up on a
 * par 4 it gives a stroke back on was recorded 6 where the Rule's net double
 * bogey is 5 (Rule 3.1b: "minus any handicap stroke(s) that a plus handicap
 * player gives back"). Every writer of a pick-up (the three cards) and every
 * reader of one (`pickedUpHoles`: skins, the report, the club handicap record)
 * asks this one function.
 *
 * THE CARD AND THE CLUB HANDICAP RECORD PRICE THE SAME PICK-UP OFF DIFFERENT
 * HANDICAPS, AND BOTH ARE RIGHT (9 Dec 2026). The card writes it off the
 * PLAYING handicap, the strokes the competition gives (after the allowance),
 * because that is the figure worth zero points. The record must use the
 * COURSE handicap (Rule 3.1b), which is higher wherever the allowance took
 * strokes off: index 18.0 off 71.0 / 125 at 95% is course 19 and playing 18,
 * so a pick-up on stroke index 1 is written 7 and the record counts 8. So the
 * record never takes a recorded pick-up at face value: it reads the hole back
 * with `pickedUpHoles` (only on a round that offers one, `offersPickUp`) and
 * counts it as a hole picked up: net double bogey off the course handicap, a
 * hole played and so never one of the empty boxes a card may hold
 * (`adjustedGrossScore`'s `pickedUp`). The points are zero either way.
 *
 * The figure alone cannot say whether the hole was picked up or HOLED in that
 * figure, so the card stores a mark beside it (A063, `pick-up-mark.ts`) and
 * the mark decides. Only a hole nothing was said about is still read from the
 * figure; see "A RECORDED PICK-UP" in `handicap-record.ts`.
 */
export function stablefordPickUp(par: number, strokesReceived: number): number {
  return netDoubleBogey(par, strokesReceived);
}

/**
 * Whether a round's card offers a Stableford pick-up: a round the board scores
 * on points (`isStablefordRound`, so a legacy Stroke Play round stored on a
 * "stableford" basis too) on the STANDARD table. Modified Stableford pays a
 * negative score for a double bogey, so there is nothing to pick up from. The
 * same reading the player's card offers the button by.
 */
export function offersPickUp(scoringBasis: string | null | undefined, format: string | null | undefined): boolean {
  return isStablefordRound(scoringBasis, format) && boardKind(format) !== "modified-stableford";
}

/**
 * Which holes of a STANDARD Stableford card were picked up, for the server's
 * readers, which hold the playing handicap and the stroke index rather than
 * the card's own shots. `holePickedUp` decides: what the scorer said
 * (`marks`, from `storedPickUpMarks`; REQUIRED, all null for a card that
 * carries none), and only where nothing was said a hole AT the pick-up figure
 * off the strokes this player receives there.
 *
 * A hole the card has no par or no index for is never read as "picked up" from
 * its figure (P44-B1): the pick-up figure is par + 2 + the strokes received
 * there, and with either missing there is no such figure. It used to be worked off an invented par 4
 * and index 18, so a 6 on a hole with no par read as a pick-up on the report.
 */
export function pickedUpHoles(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  playingHandicap: number,
  holes: number,
  marks: readonly PickUpMark[],
): boolean[] {
  const alloc = allocationHoles(holes);
  const pickUpFigureAt = (i: number): number | null => {
    const hole = holeOnCard({ pars, strokeIndex }, i, holes);
    if (hole.par === null || hole.strokeIndex === null) return null;
    return stablefordPickUp(hole.par, holeStrokesReceived(playingHandicap, hole.strokeIndex, alloc));
  };
  return pickUpsOf(strokes, marks, pickUpFigureAt, true).pickedUp;
}
