import { needsStrokeIndex } from "./card-trust";

/**
 * A RESULT IS NOT WORKED OUT OFF A CARD WITH NO STROKE INDEX (the Golf Product Lead, 24 Dec 2026, thirteenth and fifteenth sheets).
 *
 * Handicap strokes fall on holes by the stroke index (Rules of Handicapping, Appendix E), so on a card that holds none nobody is given
 * any, and three players who are due 18, 25 and 36 points read 18, 17 and 18: a wrong result shown as an ordinary one. The words stand
 * where the table would, live and once the tournament is completed. A gross table needs par only and is not asked. A tournament completed
 * before `BOARDS_NEED_AN_INDEX_FROM` stays as it was published, and being in a lapsed club's archive has nothing to do with it.
 *
 * Every sentence said about it is here, so that no two screens say it in two ways.
 */

interface Card {
  pars: readonly number[];
  strokeIndex: readonly number[];
}

/** Has this card its pars and no stroke index? A card that holds neither is no card, and other words are said of that. */
export function givesNoStrokes(card: Card): boolean {
  return card.pars.length > 0 && card.strokeIndex.length > 0 && needsStrokeIndex(card.strokeIndex);
}

/** The course, as these sentences name it. "" where the tournament's own course has no name. */
const atCourse = (course: string) => course || "the tournament's own course";
const noIndex = (course: string) => `${atCourse(course)} has no stroke index on its card`;

/** What stands in place of the table. `over`: the tournament is completed, so there is no "yet". */
export function boardWaitsWords({ round, course, points, over }: { round: string; course: string; points: boolean; over: boolean }): string {
  return `${cannotBeWorkedOut({ round, course, points }, over)} The scores entered are kept.`;
}

const cannotBeWorkedOut = ({ round, course, points }: WaitingRound, over: boolean) =>
  `${round}'s ${points ? "points" : "net scores"} can't be worked out${over ? "" : " yet"}: ${noIndex(course)}.`;

/** A round with scores in it that cannot be worked out: what it is called, where it is played, and what it is scored in. */
export interface WaitingRound {
  round: string;
  course: string;
  points: boolean;
}

/** What Complete asks about. Nothing in either list: nothing to ask. */
export interface NotWorkedOut {
  rounds: readonly WaitingRound[];
  /** The places of the tournament are read off one of those rounds. In a knockout or a cup they are not, and somebody has won it. */
  nobodyIsPlaced: boolean;
}

/** The question Make results final asks while a round waits, or "" where none does. */
export function completingWithoutAnIndex({ rounds, nobodyIsPlaced }: NotWorkedOut): string {
  if (rounds.length === 0) return "";
  return [
    ...rounds.map((r) => cannotBeWorkedOut(r, true)),
    nobodyIsPlaced ? "Completing now gives nobody a place." : "",
    "The scores entered are kept.",
    "To have a result, add the stroke index in the course library on Event details first.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Under the list of players a prize is given from, once play is over: why nobody in it has a place. */
export const nobodyPlacedWords = (course: string) =>
  `Nobody has a place: ${noIndex(course)}. Choose a winner only if the committee has worked the result out by hand.`;

/** Beside a prize for the best net score on a board that is ranked on gross. */
export const noNetOrderWords = (course: string) =>
  `No net order yet: ${noIndex(course)}. Work it out by hand (gross less the playing handicap) and choose the winner.`;
