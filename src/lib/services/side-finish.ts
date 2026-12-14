import "server-only";
import { boardKindOf, overallView, playingStages, type EventState } from "./tournament";
import { eventPairTotals } from "./pair-totals";
import { teamStandings } from "./teams";
import { boardKindForRound, hasKnockoutStage } from "../stage-types";
import { isLeaguePointsSystem } from "../domain/league-meeting";
import { weekBasis, valueOnBasis, type WeekBasis } from "../domain/week-basis";
import type { FinishingPosition } from "../domain/honours";

/** A side that holds a place, in the board's order. */
export interface PlacedSide {
  name: string;
  members: string[];
  memberIds: string[];
  place: number;
  /** "70 gross", "41 points": what it was placed on. */
  figure: string;
}

/**
 * HOW A TOURNAMENT PLAYED BY SIDES ENDED (ruling on F5, 14 Dec 2026): a four-ball, foursomes, greensomes or scramble. The
 * honours board and the season read the players' own table, where nobody in such an event has a place, so a pairs event
 * named nobody on the one and gave its winners nothing in the other, under a board that placed every pair.
 *
 * The places are the board's and the report's own: the pairs' total over every team round where there are several
 * (`eventPairTotals`), or the one round's sides (`teamStandings`), countback and all. Null where the event is decided
 * another way: a round that ranks players alone makes the overall, a round of matches its own table, a knockout its draw,
 * a league of clubs its table, and a team cup its own result, which is asked first (`cupResult`). Null too where several
 * side rounds make no total (scored two ways): nobody won the tournament, and the last day's winners are not put up for it.
 *
 * Never read off the cached public board: the line this gives is written down for good.
 */
export async function sidesFinish(loaded: EventState): Promise<PlacedSide[] | null> {
  if (loaded.overallRounds?.lead || hasKnockoutStage(loaded.stages) || isLeaguePointsSystem(loaded.event.leaguePoints)) return null;
  const state = overallView(loaded);
  const round = state.boardStage;
  if (!round || boardKindOf(state) !== "team") return null;
  const played = playingStages(state.stages).filter((s) => state.roundsWithResults.has(s.id));
  const bySides = played.filter((s) => boardKindForRound(s.format, s.type) === "team");
  // A round of matches, or one scored by the player, is part of the tournament too: its sides alone did not decide it.
  if (bySides.length < played.length) return null;
  const totals = await eventPairTotals(state);
  // Several side rounds that make no total: the last day's best side won that day and not the tournament.
  if (!totals && bySides.length > 1) return null;
  const card = state.strokeCourseFor(round.id);
  const sides = totals
    ? totals.rows
    : await teamStandings(
        state.event.id,
        round.id,
        round.format,
        card.pars,
        card.holeDifficulty,
        round.scoringBasis,
        round.handicapAllowance,
        round.allowanceWeights,
        round.countBest,
      );
  const basis = totals?.basis ?? weekBasis(round.scoringBasis, round.format);
  return sides
    .flatMap((s) => (s.place === null || s.memberIds.length === 0 ? [] : [{ name: s.name, members: s.members, memberIds: s.memberIds, place: s.place, figure: figureOf(s, basis) }]))
    .sort((a, b) => a.place - b.place);
}

function figureOf(side: { gross: number; net: number; points: number }, basis: WeekBasis): string {
  const value = valueOnBasis(basis, side);
  return basis === "stableford" ? `${value} ${value === 1 ? "point" : "points"}` : `${value} ${basis}`;
}

/**
 * THE PLAYERS' PLACES IN IT, as the team cup's are (`cupFinishingPositions`): partners hold the side's place together, and
 * the next side comes after both of them. Two pairs finish 1, 1, 3, 3, so the winners share what 1st and 2nd are worth and
 * the second pair what 3rd and 4th are.
 */
export function partnersPlaces(sides: readonly PlacedSide[]): FinishingPosition[] {
  return sides.flatMap((side) => {
    const ahead = sides.filter((s) => s.place < side.place).reduce((n, s) => n + s.memberIds.length, 0);
    return side.memberIds.map((playerId, i) => ({ playerId, name: side.members[i] ?? "", rank: ahead + 1 }));
  });
}
