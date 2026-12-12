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
  /** `TeamStanding`'s flags: what the round's card could not work. Absent is known. */
  parKnown?: boolean;
  pointsKnown?: boolean;
  grossKnown?: boolean;
  netKnown?: boolean;
  /** The pair has no score for the round (`sideHasNoScore`): a hole short in it, or it never went out. */
  noScore?: boolean;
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
  /**
   * Every round with play has a ranked figure that can be trusted (`rankedFigureKnown`). False: the total is a partial
   * sum, so it is placed nowhere, follows the sides that are known, and a screen shows "—" for it.
   *
   * FALSE TOO WHERE THE PAIR HAS NO SCORE FOR A ROUND (12 Dec 2026, N-SHORTCARD): the winner completes ALL the rounds
   * (Rule 3.3a), so a pair a hole short in a closed round, or with no card in one, has no total. It was added up over
   * the holes it had, and a pair that picked up on the first day led the pair that holed out on both.
   */
  ranked: boolean;
  /** Each sum covers every round it is added over (`TeamStanding`'s flags, all rounds). */
  grossKnown: boolean;
  netKnown: boolean;
  pointsKnown: boolean;
}

/** A round this pair's total can stand on: scored, or not played yet with nothing owed. */
const countsIn = (basis: WeekBasis, r: PairRoundRow): boolean =>
  !r.noScore && (r.played === 0 || rankedFigureKnown(basis, r));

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

export function pairTotals(rounds: readonly (readonly PairRoundRow[])[], basis: WeekBasis): PairTotal[] {
  if (rounds.length < 2) return [];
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
      ranked: own.every((r) => countsIn(basis, r)),
      grossKnown: own.every((r) => !r.noScore && r.grossKnown !== false),
      netKnown: own.every((r) => !r.noScore && r.netKnown !== false),
      pointsKnown: own.every((r) => r.pointsKnown !== false),
    };
  });
  return totals.sort((a, b) => {
    if (a.played === 0 !== (b.played === 0)) return a.played === 0 ? 1 : -1;
    if (a.ranked !== b.ranked) return a.ranked ? -1 : 1;
    if (!a.ranked) return a.name.localeCompare(b.name);
    return compareTeamRows(basis, a, b) || a.name.localeCompare(b.name);
  });
}
