import "server-only";
import type { EventState } from "./tournament";
import { playingStages } from "./tournament";
import { teamStandingsWithCards } from "./teams";
import { boardKindForRound } from "../stage-types";
import { weekBasis, type WeekBasis } from "../domain/week-basis";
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
  const rounds = playingStages(state.stages).filter((s) => boardKindForRound(s.format, s.type) === "team");
  if (rounds.length < 2) return null;
  const basis = weekBasis(rounds[0].scoringBasis, rounds[0].format);
  if (rounds.some((r) => weekBasis(r.scoringBasis, r.format) !== basis)) return null;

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
  const rows = pairTotals(perRound, basis, {
    modified: standingsUnit(rounds[0].format, rounds[0].scoringBasis) === "modified Stableford points",
    rules: boardRulesFor(state.event),
  });
  if (!rows.some((r) => r.played > 0)) return null;
  const season = state.event.standingsOver === "season" || keepsASeason(state.event);
  const played = perRound.filter((r) => r.rows.some((row) => row.memberIds.length > 0) && (!r.returned || r.rows.some((row) => row.played > 0))).map((r) => r.holes);
  const none = !rows.every((r) => r.noTotal !== null)
    ? null
    : season
      ? noPairHasASeasonTotal(pairsChanged(rows))
      : rows.some((r) => r.noTotal === DRAWN_AGAIN)
        ? noTotalDrawnAgain(played)
        : noPairHasATotal(played);
  return { basis, none, labels: rounds.map((r) => `R${roundNumber(state.stages, r.id)}`), rows };
}
