import { compareTeamRows, rankedFigureKnown, teamPlaceValue, valueOnBasis, type WeekBasis } from "./week-basis";
import { placesByValue } from "./flight-places";

/**
 * A PAIRS EVENT OVER MORE THAN ONE ROUND IS WON ON THE TOTAL (2026-10-10).
 *
 * A 36-hole better-ball championship — the club foursomes over two days, a
 * society's four-ball weekend — is decided on the pair's aggregate, exactly as
 * a 36-hole medal is decided on the player's. The team board showed one round
 * at a time and nothing added them, so the champion pair could be read off no
 * screen at all.
 *
 * A side is the same side when it has the same PLAYERS, not the same row id:
 * each round draws its own sides (`autoDrawTeams` fills every same-format
 * round), so a pair is matched across rounds by its member ids. Totals are
 * only offered when every round holds the same pairs — if the partners were
 * changed between rounds there is no pair to total, and inventing one would be
 * a result nobody played for. Rounds must share a basis for the same reason:
 * net strokes and Stableford points do not add.
 *
 * Ranked as the round boards are (`compareTeamRows`): relative to par while
 * anybody is still out, points for Stableford.
 */

export interface PairRoundRow {
  teamId: string;
  name: string;
  members: string[];
  memberIds: string[];
  playingHandicap: number;
  gross: number;
  net: number;
  points: number;
  played: number;
  toPar: number;
  /** The par-for-holes-played term of a points total: a closed round charges every hole, an open one the holes played. */
  levelPoints: number;
  /** `TeamStanding`'s flags: what the round's card could not work. Absent is known. */
  parKnown?: boolean;
  pointsKnown?: boolean;
}

export interface PairTotal {
  key: string;
  name: string;
  members: string[];
  memberIds: string[];
  /** The round's ranked figure, one per round in order; null where the pair has no card. */
  rounds: (number | null)[];
  gross: number;
  net: number;
  points: number;
  /** Holes with a counting score, across every round. */
  played: number;
  toPar: number;
  /** The sum of each round's own level figure (a closed round in full, the round in flight by the holes played), so a side furthest through the last round does not lead on raw points (`compareTeamRows`). */
  levelPoints: number;
  /**
   * Every round with play has a ranked figure that can be trusted (`rankedFigureKnown`), AND the pair has a card for
   * every CLOSED round. False: the total is a partial sum, so it is placed nowhere, follows the sides that are known,
   * and a screen shows "—" for it.
   */
  ranked: boolean;
}

const keyOf = (memberIds: readonly string[]) => [...memberIds].sort().join("|");

/**
 * THE PLACES OF A SEASON'S PAIR TOTALS — the one numbering of them, read by
 * the board's totals table (`PairTotalsTable`) and the final report alike.
 * The figure alone, ties shared: a total over several rounds has no single
 * card to count back on. Rows in board order; null for a pair with no card.
 */
export function pairTotalPlaces(rows: readonly PairTotal[], basis: WeekBasis): (number | null)[] {
  return placesByValue(rows, (r) => teamPlaceValue(basis, r), (r) => r.played > 0 && r.ranked);
}

/**
 * `closed`: one entry per round, in the same order — true where the organizer has CLOSED that round (`Stage.closedAt`),
 * so no more cards are coming for it. Absent reads every round as open (no round is a missed one). The one production
 * caller, `eventPairTotals`, always passes it, and `matrix-pairs-total-missed-round.test.ts` holds it to that.
 */
export function pairTotals(
  rounds: readonly (readonly PairRoundRow[])[],
  basis: WeekBasis,
  closed: readonly boolean[] = rounds.map(() => false),
): PairTotal[] {
  if (closed.length !== rounds.length) {
    throw new Error(`pairTotals: ${rounds.length} rounds but ${closed.length} closed flags`);
  }
  if (rounds.length < 2) return [];
  /**
   * A PAIR WITH NO CARD FOR A CLOSED ROUND HOLDS NO TOTAL AND NO PLACE (FA3, 8 Dec 2026) — the pairs twin of the
   * individual ruling (B152-c; `noReturnRound`). The total added nought for a round the pair never played, so a pair
   * with no Round 1 card and +3 in Round 2 read +3 and was placed above a pair that went +4 and +4: a 36-hole result
   * won on 18 holes. Counted against what there SHOULD be — a card for every round the organizer has closed — never
   * against the rows that happen to exist. An OPEN round is different: a pair not yet out in it keeps its total and
   * its place, exactly as a player not yet out does. Stroke, net and Stableford alike: a Stableford one-competition
   * total asks every round too (Rule 21.1, as the individual cell records).
   */
  const closedRounds = closed.filter(Boolean).length;
  const keyed = rounds.map((rows) => rows.filter((r) => r.memberIds.length > 0));
  const keys = keyed.map((rows) => new Set(rows.map((r) => keyOf(r.memberIds))));
  const first = keys[0];
  if (first.size === 0) return [];
  // The same pairs in every round, or there is nothing to total.
  if (!keys.every((k) => k.size === first.size && [...k].every((x) => first.has(x)))) return [];

  const last = keyed[keyed.length - 1];
  const totals = last.map((side): PairTotal => {
    const key = keyOf(side.memberIds);
    const own = keyed.map((rows) => rows.find((r) => keyOf(r.memberIds) === key)!);
    const cardsInClosedRounds = own.filter((r, i) => closed[i] && r.played > 0).length;
    return {
      key,
      name: side.name,
      members: side.members,
      memberIds: side.memberIds,
      rounds: own.map((r) => (r.played > 0 && rankedFigureKnown(basis, r) ? valueOnBasis(basis, r) : null)),
      gross: own.reduce((s, r) => s + r.gross, 0),
      net: own.reduce((s, r) => s + r.net, 0),
      points: own.reduce((s, r) => s + r.points, 0),
      played: own.reduce((s, r) => s + r.played, 0),
      toPar: own.reduce((s, r) => s + (r.played > 0 ? r.toPar : 0), 0),
      levelPoints: own.reduce((s, r) => s + r.levelPoints, 0),
      ranked: own.every((r) => r.played === 0 || rankedFigureKnown(basis, r)) && cardsInClosedRounds === closedRounds,
    };
  });
  return totals.sort((a, b) => {
    if (a.played === 0 !== (b.played === 0)) return a.played === 0 ? 1 : -1;
    if (a.ranked !== b.ranked) return a.ranked ? -1 : 1;
    if (!a.ranked) return a.name.localeCompare(b.name);
    return compareTeamRows(basis, a, b) || a.name.localeCompare(b.name);
  });
}
