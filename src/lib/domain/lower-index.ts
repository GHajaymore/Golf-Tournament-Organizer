import { eighteenHoleFigure } from "./stored-index";
import { hasIndex } from "./handicap-label";
import { wholeStrokes } from "./handicap";

/**
 * "LOWER HANDICAP INDEX", WHERE A CLUB PARTS LEVEL PLAYERS ON IT: THE ONE FIGURE AND THE ONE ORDER (Golf Product Lead's ruling 9,
 * 14 Dec 2026).
 *
 * The board compared rounded Course Handicaps and the cut compared the index, so 10.1 and 10.4 were level on the board and
 * parted at the cut. It is the Handicap Index, to one decimal, everywhere: the index is the measure of the player (Rules of
 * Handicapping, Rule 5.2), while a Course Handicap belongs to the tees he played and is rounded, so it parts two players of
 * one ability by their tees and makes ties that are not there.
 *
 *   NINE HOLES   an older nine-hole index is the half already taken: 6.8 over nine is 13.6, as everywhere (`eighteenHoleFigure`).
 *   A PLUS       is held below nought, so +1.2 is lower than 0.4.
 *   NO INDEX     the strokes the committee gave him (`RoundHandicap.override`), doubled where they were given for nine holes.
 *                Given none, he comes after everybody who has a figure, and is level with the others who have none. Never nought.
 *   IT STAYS     a round keeps the index each player held when its first card came in (`RoundHandicap.frozenIndex`), and a cut
 *                taken on a table keeps it too (`generateCutRound`). Asked of such a round, that is the figure: an index changed
 *                on the Tuesday does not change who Sunday's cut sent through. Until then it is the entry's.
 *
 * Asked by `chainRoundStandings` for every table of match points, so the board, the cut, the play-off seeds, the week sheet, the
 * report, the prizes and the phone part two players the same way. `lower-handicap-index-is-asked-one-way.test.ts` refuses a
 * second answer. Dividing a field into flights is another question, on another figure (`divisionFigure`).
 */

/** He has no figure: after everybody who has one. */
export const NO_FIGURE = Number.POSITIVE_INFINITY;

/** An entry's columns, all three: the figure, whether it is over nine holes, and whether anybody gave it. */
export interface EntryIndex {
  handicap: number;
  handicapType: string | null;
  handicapSource: string | null;
}

const toOneDecimal = (figure: number): number => wholeStrokes(figure * 10) / 10;

/** The Handicap Index on an entry, over eighteen holes and to one decimal; null with none. */
export function entryIndex(entry: EntryIndex): number | null {
  return hasIndex(entry) && Number.isFinite(entry.handicap) ? toOneDecimal(eighteenHoleFigure(entry)) : null;
}

/** Which of two comes first: the lower figure, and one with none last. Nought where neither does. */
export function lowerIndexFirst(a: number | null, b: number | null): number {
  const [x, y] = [a ?? NO_FIGURE, b ?? NO_FIGURE];
  return x === y ? 0 : x < y ? -1 : 1;
}

/** One round, as far as this asks it. */
interface RoundAsked {
  id: string;
  position: number;
  holes: number;
}

/** What a round says of one player: the committee's strokes, and the index it kept. */
interface RoundSays {
  stageId: string;
  playerId: string;
  override: number | null;
  frozenIndex: number | null;
}

/** THE FIGURE a player is put in order by on the table a round left; `NO_FIGURE` for none. */
export type LowerIndexAfter = (playerId: string, round: { id: string; position: number }) => number;

export function lowerIndexAfter(
  rounds: readonly RoundAsked[],
  says: readonly RoundSays[],
  entries: readonly ({ id: string } & EntryIndex)[],
): LowerIndexAfter {
  const rowOf = new Map(says.map((r) => [`${r.stageId} ${r.playerId}`, r]));
  const latestFirst = [...rounds].sort((a, b) => b.position - a.position);
  const entryOf = new Map(entries.map((e) => [e.id, e]));
  return (playerId, round) => {
    const entry = entryOf.get(playerId);
    const own = entry ? entryIndex(entry) : null;
    const kept = rowOf.get(`${round.id} ${playerId}`)?.frozenIndex ?? null;
    // A round keeps nought for a player with no index, as it would for a scratch golfer: a kept nought is asked of the entry.
    if (kept !== null && kept !== 0) return toOneDecimal(kept);
    if (own !== null) return own;
    for (const r of latestFirst) {
      const given = r.position <= round.position ? (rowOf.get(`${r.id} ${playerId}`)?.override ?? null) : null;
      if (given !== null) return toOneDecimal(eighteenHoleFigure({ handicap: given, handicapType: r.holes === 9 ? "9" : "18" }));
    }
    return NO_FIGURE;
  };
}
