import { stablefordPointsForHole, modifiedStablefordForHole, allocationHoles, holeStrokesReceived, blankHolePoints } from "./stroke";
import { holeOnCard, strokesOnCardHole } from "./hole-on-card";
import { netDoubleBogey } from "./handicap-record";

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
 *
 * A BLANK hole on a card no more holes are coming for (`over`: the round is
 * closed or the card finished) is worth what `blankHolePoints` says, as on the
 * board: -3 on the Modified table (Golf Pro, 8 Dec 2026), nothing on the
 * standard one. REQUIRED, so a caller says whether the round is over.
 */
export function cardPoints(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  shotsPerHole: readonly number[],
  playingHandicap: number | null,
  holes: number,
  table: PointsTable,
  over: boolean,
): number {
  return walkCard(strokes, pars, strokeIndex, shotsPerHole, playingHandicap, holes, table, over).points;
}

/**
 * How many BLANK holes `cardPoints`' total charged (`blankHolePoints`), off the
 * same walk: what the card's working sentence needs to say what its total holds.
 */
export function cardBlanksCharged(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  shotsPerHole: readonly number[],
  playingHandicap: number | null,
  holes: number,
  table: PointsTable,
  over: boolean,
): number {
  return walkCard(strokes, pars, strokeIndex, shotsPerHole, playingHandicap, holes, table, over).blanks;
}

/** The one walk of a card's holes both of the above read. */
function walkCard(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  shotsPerHole: readonly number[],
  playingHandicap: number | null,
  holes: number,
  table: PointsTable,
  over: boolean,
): { points: number; blanks: number } {
  const perHole = table === "modified" ? modifiedStablefordForHole : stablefordPointsForHole;
  const card = { pars, strokeIndex };
  const scored = (s: number | null | undefined): s is number => typeof s === "number" && s > 0;
  const blank = blankHolePoints(table, over, strokes.slice(0, holes).some(scored));
  let points = 0;
  let blanks = 0;
  for (let i = 0; i < holes; i += 1) {
    const s = strokes[i];
    const { par } = holeOnCard(card, i, holes);
    const shots = strokesOnCardHole(card, i, holes, playingHandicap, shotsPerHole);
    if (par === null || shots === null) continue;
    if (scored(s)) points += perHole(s, par, shots);
    else if (blank !== null) {
      points += blank;
      blanks += 1;
    }
  }
  return { points, blanks };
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
 * BOTH TABLES (Golf Pro, 8 Dec 2026). On the Modified table -3 is the floor:
 * once a player stands at net double bogey nothing worse can happen to him,
 * which is the position Rule 21.1b lets him pick up from. The same figure
 * scores -3 there (`modifiedStablefordForHole`), the worst result, never 0.
 *
 * The figure IS `netDoubleBogey`, never a copy of it (S9, 8 Dec 2026). The copy
 * that stood here floored the strokes at nought, so a plus 3 picking up on a
 * par 4 of stroke index 18 was recorded 6 where the Rule's net double bogey is
 * 5 (Rule 3.1b: "minus any handicap stroke(s) that a plus handicap player gives
 * back"). Every writer of a pick-up (the three cards) and every reader of one
 * (`pickedUpHoles`: skins, the report) asks this one function, so they agree.
 */
export function stablefordPickUp(par: number, strokesReceived: number): number {
  return netDoubleBogey(par, strokesReceived);
}

/**
 * Which holes of a Stableford card (either table) were picked up — a hole AT the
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
