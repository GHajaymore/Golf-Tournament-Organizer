import { compareTeamRows, rankedFigureKnown, sideCountbackCard, valueOnBasis, type WeekBasis } from "./week-basis";
import type { BoardRules } from "./board-rules";
import { placesOnCountback, roundsOfTheCompetition } from "./round-competition";
import { countbackBetween, countbackOnBoard, countbackRoundsOver, noCardToCountBack } from "./stroke-countback";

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
 *
 * AND A LEVEL TOTAL IS COUNTED BACK, AS A PLAYER'S IS (11 Dec 2026): the last
 * round's score first, then its last nine, six, three and the last hole
 * (Committee Procedures 5A(6)). It was shared, on the grounds that a total has
 * no single card; the Procedures say which card, the last round's, and the
 * player's 36-hole board reads exactly that.
 */

/** One team round, as its own board has it. */
export interface PairRound {
  rows: readonly PairRoundRow[];
  /** The round's holes. */
  holes: number;
  /** The cards are in: the round is closed, or the event completed. */
  returned: boolean;
}

/** What the event says about its rounds. REQUIRED: the places depend on all three. */
export interface PairTotalTerms {
  /** A Modified Stableford table: no floor, so its blanks are never read as 0 (`countbackOnBoard`). */
  modified: boolean;
  /** `everyRoundCounts(event)`: in one competition a Stableford pair with no card for a round has no total. */
  everyRoundCounts: boolean;
  /**
   * `boardRulesFor(event)`. Completed before the line, a total keeps the places it was published on: the figure alone,
   * ties shared, and a pair with a round missing placed on the rounds it has.
   */
  rules: BoardRules;
}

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
  /** The side's card as the round counted it, hole by hole, for the countback. */
  holes: readonly { gross: number | null; net: number | null; points: number }[];
  /** `TeamStanding.countbackHandicap`; absent reads the net hole by hole. */
  countbackHandicap?: number | null;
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
  /**
   * THE PAIR'S PLACE, decided here and printed as it is by the board's totals table (`PairTotalsTable`) and the final
   * report: level on the total AND on the countback shares it. Null for a pair with no card, with a figure not known,
   * or that did not return a round whose cards are in (the winner completes ALL the rounds, Rule 3.3a): one round of
   * -6 was placed above another pair's two rounds of -3.
   */
  place: number | null;
  /** Each sum covers every round it is added over (`TeamStanding`'s flags, all rounds). */
  grossKnown: boolean;
  netKnown: boolean;
  pointsKnown: boolean;
}

/** A round this pair's total can stand on: scored, or not played yet with nothing owed. */
const countsIn = (basis: WeekBasis, r: PairRoundRow): boolean =>
  !r.noScore && (r.played === 0 || rankedFigureKnown(basis, r));

const keyOf = (memberIds: readonly string[]) => [...memberIds].sort().join("|");

export function pairTotals(rounds: readonly PairRound[], basis: WeekBasis, terms: PairTotalTerms): PairTotal[] {
  if (rounds.length < 2) return [];
  const keyed = rounds.map((r) => r.rows.filter((row) => row.memberIds.length > 0));
  const keys = keyed.map((rows) => new Set(rows.map((r) => keyOf(r.memberIds))));
  const first = keys[0];
  if (first.size === 0) return [];
  // The same pairs in every round, or there is nothing to total.
  if (!keys.every((k) => k.size === first.size && [...k].every((x) => first.has(x)))) return [];

  // A round nobody played has no cards to be in, whatever the event's status.
  const isIn = rounds.map((r, i) => r.returned && keyed[i].some((row) => row.played > 0));
  // The holes a round owes before its side has a total: all of them on strokes (Rule 3.3c); any at all on a Stableford
  // that is one competition; none in a Stableford season, where a round missed costs its points (`noReturnRound`).
  const owed = (i: number) => (basis !== "stableford" ? rounds[i].holes : terms.everyRoundCounts ? 1 : 0);

  // Names and sides as the last round drew them; the countback reads the last round that COUNTED (a Sunday rained off
  // is not a round of the competition, `roundsOfTheCompetition`).
  const last = keyed[keyed.length - 1];
  const counted = roundsOfTheCompetition(
    rounds.map((r, i) => ({ i, over: r.returned, played: keyed[i].some((row) => row.played > 0) })),
    terms.rules,
  );
  const lastCounted = counted[counted.length - 1].i;
  const lastHoles = rounds[lastCounted].holes;
  const returnedAll = new Set<string>();
  const cards = new Map(
    keyed[lastCounted].map((side) => {
      const key = keyOf(side.memberIds);
      return [key, side.holes.length > 0 ? sideCountbackCard(basis, key, side.holes, side.countbackHandicap ?? null) : noCardToCountBack(key, lastHoles)] as const;
    }),
  );
  const totals = last.map((side): Omit<PairTotal, "place"> => {
    const key = keyOf(side.memberIds);
    const own = keyed.map((rows) => rows.find((r) => keyOf(r.memberIds) === key)!);
    if (terms.rules === "as-published" || own.every((r, i) => !isIn[i] || r.played >= owed(i))) returnedAll.add(key);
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
  const holdsPlace = (r: (typeof totals)[number]) => r.played > 0 && r.ranked && returnedAll.has(r.key);
  // Placed pairs, then those with a total and no place, then a partial figure, then no card at all.
  const order = (r: (typeof totals)[number]) => (holdsPlace(r) ? 0 : r.played === 0 ? 3 : r.ranked ? 1 : 2);
  const sorted = totals.sort(
    (a, b) => order(a) - order(b) || (order(a) < 2 ? compareTeamRows(basis, a, b, terms.rules) : 0) || a.name.localeCompare(b.name),
  );
  const on = countbackOnBoard({ basis, modified: terms.modified, cardsReturned: isIn[lastCounted], rules: terms.rules });
  const steps = countbackRoundsOver(counted.length, terms.rules);
  const countback = (a: (typeof totals)[number], b: (typeof totals)[number]) =>
    terms.rules === "as-published" ? 0 : countbackBetween(cards.get(a.key)!, cards.get(b.key)!, lastHoles, steps, on).order;
  return [
    ...placesOnCountback(
      sorted.filter(holdsPlace),
      (a, b) => compareTeamRows(basis, a, b, terms.rules) === 0,
      countback,
      terms.rules,
    ),
    ...sorted.filter((r) => !holdsPlace(r)).map((row) => ({ row, place: null })),
  ].map(({ row, place }) => ({ ...row, place }));
}
