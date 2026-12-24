import "server-only";
import type { EventState } from "./tournament";
import { playingStages, roundWaitsFor } from "./tournament";
import { teamStandingsWithCards } from "./teams";
import { boardKindForRound } from "../stage-types";
import { compareTeamRows, figureOnBasis, weekBasis, type WeekBasis } from "../domain/week-basis";
import { readPlayoffs, settleSides, type FirstPlace } from "../domain/first-place";
import { DRAWN_AGAIN, noPairHasASeasonTotal, noPairHasATotal, noTotalDrawnAgain, pairTotals, pairsChanged, type PairTotal } from "../domain/pair-totals";
import { roundNumber } from "../domain/round-label";
import { standingsUnit } from "../format-chain";
import { holesPlayed } from "../domain/handicap";
import { keepsASeason } from "../domain/league-of";
import { boardRulesFor } from "../domain/board-rules";

export interface EventPairTotals {
  basis: WeekBasis;
  /** "R1", "R2" … one per team round, numbered as the tournament numbers it (`roundNumber`). */
  labels: string[];
  rows: PairTotal[];
  /** The sentence shown in place of a total, where no pair has one: nobody is then named champion (ruling 4). Null otherwise. */
  none: string | null;
  /** The first place any pairs are level for on the total; a play-off recorded for it is already in the places. */
  firstPlace: FirstPlace | null;
}

/**
 * The pairs' total over every team round of the event — see `pairTotals`.
 *
 * Each round is read by `teamStandingsWithCards` on `strokeCourseFor`, the same reader
 * and the same card the round's own board uses, so a round's figure in the
 * total is the figure on that round's board. Null when there is no total to
 * show: fewer than two team rounds drawn, rounds on different bases, or no card
 * returned anywhere. Where every pair changed a partner there is a total to ask
 * after and nobody who has one: `none` says so.
 */
export async function eventPairTotals(state: EventState): Promise<EventPairTotals | null> {
  const all = playingStages(state.stages).filter((s) => boardKindForRound(s.format, s.type) === "team");
  if (all.length < 2) return null;
  const rules = boardRulesFor(state.event);
  const wayOf = (s: (typeof all)[number]) => weekBasis(s.scoringBasis, s.format);
  // One rained off is no round of the competition, so being set up another way it stops no total of the others.
  const off = (s: (typeof all)[number]) =>
    rules === "corrected" && (s.closedAt != null || state.event.status === "completed") && !state.roundsWithResults.has(s.id);
  const basis = wayOf(all.find((s) => !off(s)) ?? all[0]);
  const rounds = all.filter((s) => wayOf(s) === basis || !off(s));
  if (rounds.length < 2 || rounds.some((r) => wayOf(r) !== basis)) return null;

  const perRound = await Promise.all(
    rounds.map(async (r) => {
      const card = state.strokeCourseFor(r.id);
      const sides = await teamStandingsWithCards(
        state.event.id,
        r.id,
        r.format,
        card.pars,
        card.holeDifficulty,
        r.scoringBasis,
        r.handicapAllowance,
        r.allowanceWeights,
        r.countBest,
      );
      return { rows: sides, holes: holesPlayed(card.pars.length), number: roundNumber(state.stages, r.id), returned: r.closedAt != null || state.event.status === "completed" };
    }),
  );
  const { rows, firstPlace } = settleSides({
    rows: pairTotals(perRound, basis, { modified: standingsUnit(rounds[0].format, rounds[0].scoringBasis) === "modified Stableford points", rules }),
    idOf: (r) => r.key,
    level: (a, b) => compareTeamRows(basis, a, b, rules) === 0,
    score: (r) => figureOnBasis(basis, r),
    roundIds: rounds.filter((r) => state.roundsWithResults.has(r.id)).map((r) => r.id),
    facts: readPlayoffs(state.event.firstPlacePlayoffs),
  });
  if (!rows.some((r) => r.played > 0)) return null;
  // A total holds no round whose scores cannot be worked out: its own words, and nobody placed.
  const waits = rounds.map((r) => roundWaitsFor(state, r)).find((words) => words !== null);
  const labels = rounds.map((r) => `R${roundNumber(state.stages, r.id)}`);
  if (waits) return { basis, none: waits, firstPlace: null, labels, rows: rows.map((r) => ({ ...r, place: null })) };
  const season = state.event.standingsOver === "season" || keepsASeason(state.event);
  const played = perRound.filter((r) => r.rows.some((row) => row.memberIds.length > 0) && (!r.returned || r.rows.some((row) => row.played > 0))).map((r) => r.holes);
  const none = !rows.every((r) => r.noTotal !== null)
    ? null
    : season
      ? noPairHasASeasonTotal(pairsChanged(rows))
      : rows.some((r) => r.noTotal === DRAWN_AGAIN)
        ? noTotalDrawnAgain(played)
        : noPairHasATotal(played);
  return { basis, none, firstPlace, labels, rows };
}
