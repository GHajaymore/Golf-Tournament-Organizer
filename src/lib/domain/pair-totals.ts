import { compareTeamRows, rankedFigureKnown, sideCountbackCard, valueOnBasis, type WeekBasis } from "./week-basis";
import type { BoardRules } from "./board-rules";
import { placesOnCountback, roundsOfTheCompetition } from "./round-competition";
import { sideIdOf } from "./first-place";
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
 * round), so a pair is matched across rounds by its member ids. Rounds must
 * share a basis: net strokes and Stableford points do not add.
 *
 * THE TOTAL IS PER PAIR, NOT ALL OR NOTHING (ruling 4, 13 Dec 2026). A pair is
 * its two named players, so a pair with a new partner is a new pair: it has a
 * score in each round and no total, and the reason is said beside it
 * (`noTotal`). Every pair that played every round together keeps its total, and
 * the title is decided among those. One partner replaced on Sunday used to take
 * the total away from the whole field, and Sunday's best pair was named the
 * 36-hole champion. An event completed before that line keeps what it published.
 *
 * "EVERY ROUND" IS EVERY ROUND ANYBODY PLAYED, in a season of weeks as in a weekend (added 13 Dec): two players drawn
 * together in weeks 1 and 3 of four have no season total, and a round rained off costs nobody one, whoever was named for
 * it. A pair whose partner was taken off with nobody in his place is still that pair, and so is one whose partner was added
 * (`pairKeys`). And where half the latest round's pairs or more have changed, the pairs were drawn again and nobody has one
 * (`pairsWereDrawnAgain`).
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
  /** Its number in the tournament, for the words: "the pair changed after Round 1". */
  number: number;
  /** The cards are in: the round is closed, or the event completed. */
  returned: boolean;
}

/** What the event says about its rounds. REQUIRED: the places depend on both. */
export interface PairTotalTerms {
  /** A Modified Stableford table: no floor, so its blanks are never read as 0 (`countbackOnBoard`). */
  modified: boolean;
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
  /** Why the pair has no total, in the words every screen prints beside it; null where it played every round together. */
  noTotal: string | null;
  /** Each sum covers every round it is added over (`TeamStanding`'s flags, all rounds). */
  grossKnown: boolean;
  netKnown: boolean;
  pointsKnown: boolean;
}

/** A round this pair's total can stand on: scored, or not played yet with nothing owed. */
const countsIn = (basis: WeekBasis, r: PairRoundRow): boolean =>
  !r.noScore && (r.played === 0 || rankedFigureKnown(basis, r));

/** Ruling 4's sentence, where every pair changed: "No 36-hole total: no pair played both rounds together." */
export const noPairHasATotal = (holes: readonly number[]): string =>
  `No ${holes.reduce((s, h) => s + h, 0)}-hole total: no pair played ${holes.length === 2 ? "both" : `all ${holes.length}`} rounds together.`;

/**
 * The same over a season of weeks: "No season total: the pairs changed from week to week. Each week has its own result."
 * `changed`: somebody has had two partners. False, the same pairs, none of them there every week.
 */
export const noPairHasASeasonTotal = (changed: boolean): string =>
  `No season total: ${changed ? "the pairs changed from week to week" : "no pair played every week"}. Each week has its own result.`;

/**
 * Said on the Replace press, before it: what a new partner costs a pair that has already played a round (ruling 4).
 */
export const newPairWords = (t: { pair: string; leaves: string; played: number; round: number; holes: readonly number[]; othersKeep: boolean }): string =>
  `${t.pair} played Round ${t.played} with ${t.leaves}. With a new partner it is a new pair: it will have a Round ${t.round} score and no ${t.holes.reduce((s, h) => s + h, 0)}-hole total. ${t.othersKeep ? "The other pairs keep theirs." : "Half the pairs or more will have changed, so no pair will have one."}`;

const keyOf = sideIdOf;

/**
 * THE PAIRS WERE DRAWN AGAIN, so nobody has a total (ruling B1, 13 Dec 2026): pair totals exist only while more than half of
 * the latest round's pairs are the pairs of the rounds before. Of two weeks' redrawn pairs the one drawn together twice was
 * named first, last both weeks. A pair that missed a round has changed nobody's partner and is not counted as changed.
 */
export const DRAWN_AGAIN = "No total: the pairs were drawn again.";
export const pairsWereDrawnAgain = (changed: number, pairs: number): boolean => changed > 0 && changed * 2 >= pairs;

/** `DRAWN_AGAIN` in one sentence, where the rounds are not the weeks of a season. */
export const noTotalDrawnAgain = (holes: readonly number[]): string =>
  `No ${holes.reduce((s, h) => s + h, 0)}-hole total: the pairs changed from round to round. Each round has its own result.`;

/** The same side in another round: the same players, whatever the row is called. */
export const samePair = (a: readonly string[], b: readonly string[]): boolean => a.length > 0 && keyOf(a) === keyOf(b);

/**
 * WHICH PAIR EACH SIDE IS, round by round: its players, whatever the row is called. It is a NEW pair only when somebody came
 * in FOR somebody (rulings A3 and B2, 13 Dec 2026). One partner may play for the side for all of a round (Rule 23.4), so a
 * side of some of an earlier pair's players and nobody new is still that pair, and so is a side of all of them and a partner
 * who was not there before. Not where the missing partner, or the added one, has played for another side: they have parted,
 * and two people cannot both take the pair's total on.
 */
function pairKeys(rounds: readonly (readonly PairRoundRow[])[], rules: BoardRules): Map<PairRoundRow, string> {
  const pairs: { members: readonly string[] }[] = [];
  const of = new Map<PairRoundRow, { members: readonly string[] }>();
  for (const rows of rounds) {
    const before = [...pairs].reverse();
    const grown: [{ members: readonly string[] }, readonly string[]][] = [];
    for (const row of rows) {
      const ids = row.memberIds;
      const has = (xs: readonly string[], id: string) => xs.includes(id);
      const playsElsewhere = (id: string) => rows.some((r) => r !== row && has(r.memberIds, id));
      const pair =
        before.find((k) => keyOf(k.members) === keyOf(ids)) ??
        (rules === "as-published"
          ? undefined
          : (before.find((k) => ids.every((id) => has(k.members, id)) && !k.members.some(playsElsewhere)) ??
            before.find(
              (k) => k.members.every((id) => has(ids, id)) && ids.every((id) => has(k.members, id) || !before.some((o) => has(o.members, id))),
            )));
      const mine = pair ?? { members: ids };
      if (!pair) pairs.push(mine);
      else if (ids.length > mine.members.length) grown.push([mine, ids]);
      of.set(row, mine);
    }
    // After the round is read: every side of it is compared with the pairs as they were before it.
    for (const [pair, ids] of grown) pair.members = ids;
  }
  return new Map([...of].map(([row, pair]) => [row, keyOf(pair.members)]));
}

/** Whether anybody has had two partners: some player is in two of the pairs. */
export function pairsChanged(rows: readonly { key: string }[]): boolean {
  const ids = rows.flatMap((r) => r.key.split("|"));
  return new Set(ids).size < ids.length;
}

export function pairTotals(rounds: readonly PairRound[], basis: WeekBasis, terms: PairTotalTerms): PairTotal[] {
  if (rounds.length < 2) return [];
  const keyed = rounds.map((r) => r.rows.filter((row) => row.memberIds.length > 0));
  const pairOf = pairKeys(keyed, terms.rules);
  const keys = keyed.map((rows) => new Set(rows.map((r) => pairOf.get(r)!)));
  // A round over with no card on it is no round of the competition: who was named for it costs nobody a total.
  const off = rounds.map((r, i) => terms.rules === "corrected" && r.returned && !keyed[i].some((row) => row.played > 0));
  // The rounds whose sides are drawn: a Sunday not drawn yet costs nobody the total so far.
  const drawn = keys.flatMap((k, i) => (k.size > 0 ? [i] : []));
  const asked = drawn.some((i) => !off[i]) ? drawn.filter((i) => !off[i]) : drawn;
  if (terms.rules === "as-published") {
    // As it was published: the same pairs in every round, or no total at all.
    const first = keys[0];
    if (first.size === 0 || !keys.every((k) => k.size === first.size && [...k].every((x) => first.has(x)))) return [];
  } else if (drawn.length < 2) return [];

  // A round nobody played has no cards to be in, whatever the event's status.
  const isIn = rounds.map((r, i) => r.returned && keyed[i].some((row) => row.played > 0));
  // The holes a round owes before its side has a total: all of them on strokes (Rule 3.3c), any at all on Stableford.
  const owed = (i: number) => (basis !== "stableford" ? rounds[i].holes : 1);

  /** Whether any of the pair played a round with, or for, somebody else. */
  const brokeUpIn = (key: string, i: number) => !keys[i].has(key) && keyed[i].some((row) => row.memberIds.some((id) => key.split("|").includes(id)));
  const latest = [...keys[asked[asked.length - 1]]];
  const drawnAgain =
    terms.rules === "corrected" && pairsWereDrawnAgain(latest.filter((key) => asked.some((i) => brokeUpIn(key, i))).length, latest.length);

  /** Why this pair has no total, or null: the first played round it is not in, and whether one of the two was in it with somebody else. */
  const missing = (key: string): string | null => {
    const memberIds = key.split("|");
    const inRound = (i: number) => keys[i].has(key);
    for (const [at, i] of asked.entries()) {
      if (inRound(i)) {
        // In the draw of a Stableford round and never out in it. On strokes the round's own card says so (`noScore`).
        const row = keyed[i].find((r) => pairOf.get(r) === key)!;
        if (basis === "stableford" && isIn[i] && row.played === 0) return `No total: did not play Round ${rounds[i].number}.`;
        continue;
      }
      const own = asked.findIndex(inRound);
      if (brokeUpIn(key, i)) {
        // The change is after the last round BEFORE it: the one this pair played, or the one it was not yet a pair in.
        const before = own < at ? asked[at - 1] : asked[own - 1];
        return `No total: the ${memberIds.length > 2 ? "side" : "pair"} changed after Round ${rounds[before].number}.`;
      }
      // Not in the draw of a round nobody has played yet.
      if (isIn[i] || keyed[i].some((row) => row.played > 0)) return `No total: did not play Round ${rounds[i].number}.`;
    }
    return drawnAgain ? DRAWN_AGAIN : null;
  };

  // Names and players as the last round that had the WHOLE pair drew them: a partner who missed the last day is still one of
  // it (Rule 23.4), and the title and the points are his too. The countback reads the last round that COUNTED (a Sunday
  // rained off is not a round of the competition, `roundsOfTheCompetition`).
  const sides = new Map<string, PairRoundRow>();
  for (const whole of [true, false])
    for (const i of [...asked].reverse())
      for (const row of keyed[i]) {
        const key = pairOf.get(row)!;
        if (!sides.has(key) && (!whole || keyOf(row.memberIds) === key)) sides.set(key, row);
      }
  const counted = roundsOfTheCompetition(
    rounds.map((r, i) => ({ i, over: r.returned, played: keyed[i].some((row) => row.played > 0) })),
    terms.rules,
  );
  const lastCounted = counted[counted.length - 1].i;
  const lastHoles = rounds[lastCounted].holes;
  const returnedAll = new Set<string>();
  const cards = new Map(
    keyed[lastCounted].map((side) => {
      const key = pairOf.get(side)!;
      return [key, side.holes.length > 0 ? sideCountbackCard(basis, key, side.holes, side.countbackHandicap ?? null) : noCardToCountBack(key, lastHoles)] as const;
    }),
  );
  const totals = [...sides].map(([key, side]): Omit<PairTotal, "place"> => {
    const each = keyed.map((rows) => rows.find((r) => pairOf.get(r) === key) ?? null);
    const own = each.filter((r): r is PairRoundRow => r !== null);
    const noTotal = terms.rules === "as-published" ? null : missing(key);
    const whole = noTotal === null;
    if (terms.rules === "as-published" || (whole && each.every((r, i) => !isIn[i] || (r?.played ?? 0) >= owed(i)))) returnedAll.add(key);
    return {
      key,
      name: side.name,
      members: side.members,
      memberIds: side.memberIds,
      noTotal,
      rounds: each.map((r) => (r && r.played > 0 && rankedFigureKnown(basis, r) ? valueOnBasis(basis, r) : null)),
      gross: own.reduce((s, r) => s + r.gross, 0),
      net: own.reduce((s, r) => s + r.net, 0),
      points: own.reduce((s, r) => s + r.points, 0),
      played: own.reduce((s, r) => s + r.played, 0),
      toPar: own.reduce((s, r) => s + (r.played > 0 ? r.toPar : 0), 0),
      ranked: whole && own.every((r) => countsIn(basis, r)),
      grossKnown: whole && own.every((r) => !r.noScore && r.grossKnown !== false),
      netKnown: whole && own.every((r) => !r.noScore && r.netKnown !== false),
      pointsKnown: whole && own.every((r) => r.pointsKnown !== false),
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
