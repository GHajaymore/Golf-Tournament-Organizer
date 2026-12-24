import { needsStrokeIndex } from "./card-trust";
import { HAS_NO_CARD } from "./round-card-status";
import type { CourselessReader } from "./round-without-a-course";

/**
 * A RESULT IS NOT WORKED OUT OFF A CARD WITH NO STROKE INDEX (the Golf Product Lead, 24 Dec 2026, thirteenth and fifteenth sheets).
 *
 * Handicap strokes fall on holes by the stroke index (Rules of Handicapping, Appendix E), so on a card that holds none nobody is given
 * any, and three players who are due 18, 25 and 36 points read 18, 17 and 18: a wrong result shown as an ordinary one. The words stand
 * where the table would, live and once the tournament is completed. A gross table needs par only and is not asked. NET SKINS are the same:
 * a skin is won on a hole, so they are not worked there either, nor where there is no card at all. A net TOTAL needs no index: low net is
 * the gross less the whole playing handicap (Rule 3.3), and is worked. A tournament completed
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

/** Why a card gives nobody a stroke: it has its pars and no stroke index, or there is no card. */
export type WhyNoStrokes = "no-index" | "no-card";

/** Why no stroke can be given on this card, or null where they can. Net skins ask this one: they need an index, whatever else is missing. */
export function whyNoStrokes(card: Card): WhyNoStrokes | null {
  if (card.pars.length === 0 || card.strokeIndex.length === 0) return "no-card";
  return givesNoStrokes(card) ? "no-index" : null;
}

/** The course, as these sentences name it. "" where the tournament's own course has no name. */
export const atCourse = (course: string) => course || "the tournament's own course";
const noIndex = (course: string) => `${atCourse(course)} has no stroke index on its card`;
const lacks = (course: string, why: WhyNoStrokes) => (why === "no-index" ? noIndex(course) : `${atCourse(course)} ${HAS_NO_CARD}`);
const MISSING: Record<WhyNoStrokes, string> = { "no-index": "the stroke index", "no-card": "the card" };

const cannotBeWorkedOut = ({ round, course, points }: WaitingRound, over: boolean) =>
  `${round}'s ${points ? "points" : "net scores"} can't be worked out${over ? "" : " yet"}: ${noIndex(course)}.`;

/** What stands in place of the table. `over`: the tournament is completed, so there is no "yet". */
export function boardWaitsWords({ round, course, points, over }: { round: string; course: string; points: boolean; over: boolean }): string {
  return `${cannotBeWorkedOut({ round, course, points }, over)} The scores entered are kept.`;
}

/**
 * On the Bracket, where the draw is made from cards with no stroke index (golf rulings, 24 Dec 2026): the board's own sentence for that
 * round (`boardWaitsWords`), and what the draw does meanwhile. "Nobody who made the cut can still be drawn" sent her to undo the cut, and
 * "Nobody can be drawn" stood over eight names. `drawStands`: the draw holds players already, so it is kept until the index is there.
 */
export const nobodyDrawnWords = (boardWaits: string, drawStands: boolean): string =>
  `${boardWaits} ${drawStands ? "The draw already made stays as it is" : "Nobody can be drawn"} until the stroke index is added.`;

/** A round with scores in it that cannot be worked out: what it is called, where it is played, and what it is scored in. */
export interface WaitingRound {
  round: string;
  course: string;
  points: boolean;
}

/** The boards that cannot be worked out. */
export interface BoardsNotWorkedOut {
  rounds: readonly WaitingRound[];
  /** The places of the tournament are read off one of those rounds. In a knockout or a cup they are not, and somebody has won it. */
  nobodyIsPlaced: boolean;
}

/** A round with net skins on it, something to play for and somebody in it, that cannot be worked out. */
export interface NetSkinsNotWorkedOut {
  round: string;
  course: string;
  why: WhyNoStrokes;
  /** The round's own board waits for the same card and says why, so the game's reason is not said a second time. */
  itsBoardWaits: boolean;
}

/** What Complete asks about. Nothing in either list: nothing to ask. */
export interface NotWorkedOut extends BoardsNotWorkedOut {
  netSkins: readonly NetSkinsNotWorkedOut[];
}

/** Nothing waits. */
export const ALL_WORKED_OUT: NotWorkedOut = { rounds: [], nobodyIsPlaced: false, netSkins: [] };

/** The question Make results final asks while a round or its net skins wait, or "" where none does. Stakes never go back unsaid. */
export function completingWithoutAnIndex({ rounds, nobodyIsPlaced, netSkins }: NotWorkedOut): string {
  if (rounds.length === 0 && netSkins.length === 0) return "";
  const lacking = new Set([...rounds.map(() => MISSING["no-index"]), ...netSkins.map((g) => MISSING[g.why])]);
  return [
    ...rounds.map((r) => cannotBeWorkedOut(r, true)),
    ...netSkins.filter((g) => !g.itsBoardWaits).map((g) => `Net skins on ${g.round} can't be worked out: ${lacks(g.course, g.why)}.`),
    nobodyIsPlaced ? "Completing now gives nobody a place." : "",
    rounds.length > 0 ? "The scores entered are kept." : "",
    rounds.length > 0 && netSkins.length > 0 ? "Stakes in net skins go back to whoever put them in." : "",
    rounds.length === 0
      ? `Completing now leaves the ${netSkins.length > 1 ? "games" : "game"} with no winner, and everyone takes back what they put in.`
      : "",
    // One course lacks its index and another its card: "add the stroke index and the card" asked for both of each (B3, 24 Dec 2026).
    `To have a result, add ${lacking.size > 1 ? "what each course is missing" : [...lacking].join("")} in the course library on Event details first.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Who puts it right, to each reader: the end of every sentence about net skins. `orElse`: what may be done instead. */
function wayOut(why: WhyNoStrokes, reader: CourselessReader, orElse = ""): string {
  if (reader === "player") return `Ask the organizer to add it${orElse}.`;
  return reader === "assistant"
    ? `Ask an Organizer to add it in Event details → Courses${orElse}.`
    : `Add ${MISSING[why]} in the course library on Event details${orElse}.`;
}

/** Said where net skins would be started, or given something to play for, on a round whose card has no stroke index. */
export const netSkinsRefusedWords = ({ round, course, reader }: { round: string; course: string; reader: CourselessReader }) =>
  `Net skins can't be played on ${round}: ${noIndex(course)}, so nobody can say where the strokes fall. ${wayOut("no-index", reader, ", or play gross skins")}`;

/** A net skins game that cannot be worked out. `over`: the tournament is completed, so the wait has ended with every stake going back. */
export interface GameNotWorkedOut {
  course: string;
  why: WhyNoStrokes;
  over: boolean;
}

/** In place of the game's skins and its money. `reader`: null leaves out what to do about it, as a print does. */
export function netSkinsWords({ course, why, over }: GameNotWorkedOut, reader: CourselessReader | null): string {
  if (over) return `Net skins can't be worked out: ${lacks(course, why)}. Everyone takes back what they put in.`;
  const says = `Net skins can't be worked out yet: ${lacks(course, why)}. Stakes are kept, and nobody owes anything on this game.`;
  return reader ? `${says} ${wayOut(why, reader)}` : says;
}

/** Over a list of payments, while a round's net skins wait. */
export const listCanStillChange = (round: string) => `${round}'s net skins are not worked out yet, so this list can still change.`;

/** Under the list of players a prize is given from, once play is over: why nobody in it has a place. */
export const nobodyPlacedWords = (course: string) =>
  `Nobody has a place: ${noIndex(course)}. Choose a winner only if the committee has worked the result out by hand.`;

/** Beside a prize for the best net score on a board that is not ranked on net. No card, or a card with no stroke index: it says which. */
export const noNetOrderWords = ({ course, why }: { course: string; why: WhyNoStrokes }) =>
  `No net order yet: ${lacks(course, why)}. Work it out by hand (gross less the playing handicap) and choose the winner.`;
