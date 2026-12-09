/**
 * THE ONE FIGURE A FIELD IS ORDERED ON BY HANDICAP (the Golf Pro's ruling 3, 8 Dec 2026).
 *
 * "ONE figure for the draw, the cut and every other place a field is ordered by handicap: the EXACT
 * (unrounded) Course Handicap for the tee each player plays in the first playing round. Never the
 * whole-stroke figure, never the Index on one screen and the Course Handicap on another. Playing
 * Handicap is not used."
 *
 * Why each word, from the ruling's reasons:
 *
 *   COURSE HANDICAP   a division is a prize band of players receiving about the same strokes that
 *                     day. Index 10.4 off 74.5/145 receives 16; index 12.0 off 69.5/105 receives 9.
 *                     By Index they are the wrong way round. On ONE set of tees the Course Handicap
 *                     is the Index times a constant plus a constant, so a single-tee club still
 *                     gets the Index order it expects.
 *   EXACT             rounding makes 8.650 and 9.400 both 9, and the seed then decides a band edge:
 *                     the higher handicap can land in the lower division at any club, on one tee.
 *   FIRST PLAYING ROUND   the tees, the course and the nine or eighteen of the round the field
 *                     starts with. A division, once drawn, stays as drawn.
 *   NOT PLAYING HANDICAP   one allowance for a whole event gives the same order and adds a figure
 *                     nobody recognises on a division list.
 *   NOT A ROUND'S PRICE   `resolveRoundHandicap` reads a committee's per-round figure and the
 *                     freeze; a committee giving a visitor two shots for an afternoon does not
 *                     move them into another division. This is the roster's figure on the first
 *                     round's tees, nothing else.
 *
 * Pure rule here; the loader is `divisionHandicaps(eventId)` in `services/division-handicap.ts`,
 * which builds the `CourseHandicaps` through the existing chain (`roundCourseHandicaps`: `teeForPlay`,
 * `teeIdFor` at all three levels and the ladies' default, the card's par, a nine halved).
 */
import { isPlayingRound } from "../stage-types";
import { wholeStrokes, type CourseHandicaps } from "./handicap";

/**
 * The first playing round by position: the round whose tees, course and hole count the figure is
 * worked from. Null with none. The rounds may arrive in any order; they are not reordered in place.
 */
export function firstPlayingRound<S extends { type: string; position: number }>(rounds: readonly S[]): S | null {
  let first: S | null = null;
  for (const r of rounds) {
    if (!isPlayingRound(r.type)) continue;
    if (first === null || r.position < first.position) first = r;
  }
  return first;
}

/**
 * THE figure a field is ordered on: the player's exact Course Handicap from `figures` (built for the
 * first playing round), else their Index (a player the map does not hold). A player on no rated set
 * is already their Index inside the map: `courseHandicapExact` converts nothing without a slope.
 *
 * `.exact`, never `.get`: the whole number is what a player is told on the tee, and ordering on it
 * hands a band edge to the seed (8.650 and 9.400 are both 9).
 */
export function divisionFigure(figures: CourseHandicaps, player: { id: string; handicap: number }): number {
  return figures.exact(player.id) ?? player.handicap;
}

/**
 * "8.7 (9)", "+2.4 (+2)": the figure the order was made on, to one decimal, with the whole Course
 * Handicap played in brackets. A list ordered on a figure nobody can see is a list the committee
 * cannot defend (the ruling's case 11). Both roundings are `wholeStrokes`, the one rounding: 33.9 off
 * an 85 slope is 25.5 exactly and arrives as 25.499999999999996. A plus figure is written with a plus.
 */
export function divisionFigureLabel(exact: number): string {
  const tenths = wholeStrokes(exact * 10);
  const whole = wholeStrokes(exact);
  const figure = tenths < 0 ? `+${(-tenths / 10).toFixed(1)}` : (tenths / 10).toFixed(1);
  const played = whole < 0 ? `+${-whole}` : `${whole}`;
  return `${figure} (${played})`;
}
