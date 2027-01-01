import {
  stablefordPointsForHole, modifiedStablefordForHole, allocationHoles, holeStrokesReceived, blankHolePoints, pickedUpPoints,
} from "./stroke";
import { needsStrokeIndex } from "./no-stroke-index";
import { holeOnCard, strokesOnCardHole } from "./hole-on-card";
import { netDoubleBogey } from "./handicap-record";
import { pickUpsOf, type PickUpMark } from "./pick-up-mark";
import { figuresOf, marksOf, type KeptHole } from "./phone-card";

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
 * `unholed` is REQUIRED, so every caller says which holes were picked up and
 * whether the round is over: a pick-up is worth `pickedUpPoints` whatever its
 * figure, and a blank on a round that is over what `blankHolePoints` says (-3
 * on the Modified table, Golf Pro, 8 Dec 2026; nothing on the standard one).
 *
 * NULL WHERE NOBODY CAN SAY (golf ruling of 24 Dec 2026, no. 7). A card with no stroke index at all gave a player who
 * receives strokes nothing on every hole, and the total read "0 points" after a good round. There is no figure to give: the
 * answer is null, and the screen shows its dash and says why (`noPointsYet`). Somebody who plays off 0 needs no index, and a
 * card priced by nobody is scored on par alone: both keep their points. A card short of an index on SOME holes is counted
 * over the holes it can score, as before.
 */
export function cardPoints(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  shotsPerHole: readonly number[],
  playingHandicap: number | null,
  holes: number,
  table: PointsTable,
  unholed: CardUnholed,
): number | null {
  if (nobodyCanSay(strokeIndex, playingHandicap)) return null;
  return walkCard(strokes, pars, strokeIndex, shotsPerHole, playingHandicap, holes, table, unholed).points;
}

/** The card holds no stroke index, and this player receives strokes (or gives them back): where they fall is not known. */
function nobodyCanSay(strokeIndex: readonly number[], playingHandicap: number | null): boolean {
  return playingHandicap !== null && Math.round(playingHandicap) !== 0 && needsStrokeIndex(strokeIndex);
}

/** The holes of one card not holed out: those picked up (`cardPickUps`), and whether its blanks are holes still to come. */
export interface CardUnholed {
  pickedUp: readonly boolean[];
  over: boolean;
}

/**
 * How many BLANK holes `cardPoints`' total charged (`blankHolePoints`), off the
 * same walk: what the card's working sentence needs to say what its total holds.
 * None where there is no total (`cardPoints` null).
 */
export function cardBlanksCharged(...card: Parameters<typeof cardPoints>): number {
  return nobodyCanSay(card[2], card[4]) ? 0 : walkCard(...card).blanks;
}

/** The one walk of a card's holes both of the above read. */
function walkCard(...[strokes, pars, strokeIndex, shotsPerHole, playingHandicap, holes, table, unholed]: Parameters<typeof cardPoints>): {
  points: number;
  blanks: number;
} {
  const perHole = table === "modified" ? modifiedStablefordForHole : stablefordPointsForHole;
  const card = { pars, strokeIndex };
  const scored = (s: number | null | undefined): s is number => typeof s === "number" && s > 0;
  const blank = blankHolePoints(table, unholed.over, strokes.slice(0, holes).some(scored));
  let points = 0;
  let blanks = 0;
  for (let i = 0; i < holes; i += 1) {
    const s = strokes[i];
    const { par } = holeOnCard(card, i, holes);
    const shots = strokesOnCardHole(card, i, holes, playingHandicap, shotsPerHole);
    if (par === null || shots === null) continue;
    if (scored(s)) points += unholed.pickedUp[i] ? pickedUpPoints(table) : perHole(s, par, shots);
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
 * once a player stands at net double bogey nothing worse can happen to them,
 * which is the position Rule 21.1b lets them pick up from. The hole scores -3
 * there, the worst result, never 0 (`pickedUpPoints`).
 *
 * The figure IS `netDoubleBogey`, never a copy of it (S9, 8 Dec 2026). The copy
 * that stood here floored the strokes at nought, so a plus 2 picking up on a
 * par 4 it gives a stroke back on was recorded 6 where the Rule's net double
 * bogey is 5 (Rule 3.1b: "minus any handicap stroke(s) that a plus handicap
 * player gives back"). Every writer of a pick-up (the three cards) and every
 * reader of one (`pickedUpHoles`: skins, the club handicap record) asks this one
 * function.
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
 * the mark decides. Only skins and the handicap record still read a hole
 * nothing was said about from the figure; see "A RECORDED PICK-UP" in `handicap-record.ts`.
 */
export function stablefordPickUp(par: number, strokesReceived: number): number {
  return netDoubleBogey(par, strokesReceived);
}

/**
 * The figure Picked up records on a card screen, off the shots the server gave
 * this player, or null where the card has no par for the hole (P44-B1): nothing
 * is then recorded, never a figure off a par of 4 put in.
 */
export function pickUpFigure(pars: readonly number[], shots: readonly number[], hole: number, holes: number): number | null {
  const { par } = holeOnCard({ pars, strokeIndex: [] }, hole, holes);
  return par === null ? null : stablefordPickUp(par, shots[hole] ?? 0);
}

/**
 * THE HOLES OF A CARD SOMEBODY SAID WERE PICKED UP, and no other: the one answer for everything a card PUBLISHES (12 Dec
 * 2026). The card on a screen, the board's gross, the report, best gross and best net, and the low gross and low net
 * pots all ask it.
 *
 * A card from before the mark says nothing (`null`), and nobody can tell from it whether a 7 was holed or was a pick-up
 * recorded as 7. The smaller harm is to read the 7 as a score. Read as a pick-up, the player who holed it loses the
 * gross total they played: on the seeded club that was 30 of the Stableford rows, since almost every handicap player has
 * a net double bogey somewhere. Read as a score, a true old pick-up stands in the gross at net double bogey, as it was
 * published on the day, and an X typed on the hole puts it right. Points are the same either way.
 *
 * Skins and the club handicap record keep the reading of an unsaid figure those cards were settled on (`pickedUpHoles`).
 * `table` null is a round with no pick-up.
 */
export function saidPickedUp(strokes: readonly (number | null)[], marks: readonly PickUpMark[], table: PointsTable | null): boolean[] {
  return pickUpsOf(strokes, marks, () => null, table !== null).pickedUp;
}

/** `saidPickedUp`, of the card a screen holds. */
export function cardPickUps(card: readonly KeptHole[], table: PointsTable | null): boolean[] {
  return saidPickedUp(figuresOf(card), marksOf(card), table);
}

/**
 * Which holes of a Stableford card were picked up, for SKINS and the CLUB
 * HANDICAP RECORD only, which read an old card as it was settled. Anything that
 * shows or ranks a gross total asks `saidPickedUp`. `holePickedUp` decides: what the scorer said
 * (`marks`, from `storedPickUpMarks`; REQUIRED, all null for a card that
 * carries none), and only where nothing was said a hole AT the pick-up figure
 * off the strokes this player receives there. `table` is `pointsTableOf` the
 * round: the Modified table is read from its marks alone (its cards offered no
 * pick-up before the mark), and a round not won on points has none.
 *
 * A hole the card has no par or no index for is never read as "picked up" from
 * its figure (P44-B1): the pick-up figure is par + 2 + the strokes received
 * there, and with either missing there is no such figure.
 */
export function pickedUpHoles(
  strokes: readonly (number | null)[],
  pars: readonly number[],
  strokeIndex: readonly number[],
  playingHandicap: number,
  holes: number,
  marks: readonly PickUpMark[],
  table: PointsTable | null,
): boolean[] {
  const alloc = allocationHoles(holes);
  const pickUpFigureAt = (i: number): number | null => {
    if (table !== "standard") return null;
    const hole = holeOnCard({ pars, strokeIndex }, i, holes);
    if (hole.par === null || hole.strokeIndex === null) return null;
    return stablefordPickUp(hole.par, holeStrokesReceived(playingHandicap, hole.strokeIndex, alloc));
  };
  return pickUpsOf(strokes, marks, pickUpFigureAt, table !== null).pickedUp;
}
