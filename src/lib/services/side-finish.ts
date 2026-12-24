import "server-only";
import { cardsMakeTheResult, decidedBy, flightFinals, noTotalOfRounds, playingStages, resultView, roundWaitsFor, titleMatch, type EventState } from "./tournament";
import { eventPairTotals } from "./pair-totals";
import { sidesPlaced } from "./teams";
import { isMatch } from "../tournament-shape";
import { figureOnBasis, weekBasis } from "../domain/week-basis";
import { playoffNote, type FirstPlace } from "../domain/first-place";
import { finalNote } from "../domain/title-match";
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

export interface SidesFinish {
  sides: PlacedSide[];
  /** The first place any of them are level for, with the play-off where the committee recorded one. */
  firstPlace: FirstPlace | null;
}

/**
 * HOW A TOURNAMENT PLAYED BY SIDES ENDED (ruling on F5, 14 Dec 2026): a four-ball, foursomes, greensomes or scramble. The
 * honours board and the season read the players' own table, where nobody in such an event has a place, so a pairs event
 * named nobody on the one and gave its winners nothing in the other, under a board that placed every pair.
 *
 * The places are the board's and the report's own: the pairs' total over every team round where there are several
 * (`eventPairTotals`), or the one round's sides (`sidesPlaced`), countback and any play-off in them. Null where the sides do
 * not decide the event (`decidedBy`): a round that ranks players alone, a round of matches, a knockout, a league of clubs,
 * or rounds that make no total. A team cup has its own result, which is asked first (`cupResult`).
 *
 * Never read off the cached public board: the line this gives is written down for good.
 */
export async function sidesFinish(state: EventState): Promise<SidesFinish | null> {
  if (decidedBy(state) !== "sides") return null;
  const played = playingStages(state.stages).filter((s) => state.roundsWithResults.has(s.id));
  const round = played[played.length - 1] ?? state.boardStage;
  if (!round) return null;
  const totals = await eventPairTotals(state);
  // Several side rounds that make no total: the last day's best side won that day and not the tournament.
  if (!totals && played.length > 1) return null;
  // Its card gives no strokes, so its board waits and no side has a place: none is written down for good either. A total asks for itself.
  if (!totals && roundWaitsFor(state, round) !== null) return { sides: [], firstPlace: null };
  const card = state.strokeCourseFor(round.id);
  const placed =
    totals ??
    (await sidesPlaced(
      state.event.id,
      round.id,
      round.format,
      card.pars,
      card.holeDifficulty,
      round.scoringBasis,
      round.handicapAllowance,
      round.allowanceWeights,
      round.countBest,
    ));
  const basis = totals?.basis ?? weekBasis(round.scoringBasis, round.format);
  const sides = placed.rows
    .flatMap((s) => (s.place === null || s.memberIds.length === 0 ? [] : [{ name: s.name, members: s.members, memberIds: s.memberIds, place: s.place, figure: figureOnBasis(basis, s) }]))
    .sort((a, b) => a.place - b.place);
  return { sides, firstPlace: placed.firstPlace };
}

/**
 * EVERY FIRST PLACE SOMEBODY IS LEVEL FOR, players' or sides', with the play-off where one is recorded: the one list the Make
 * results final box asks about, its Save checks against, and the honours board and the report word. A tournament played by
 * sides has one; a casual round has no committee to ask.
 *
 * A final that was halved is one, for the tournament or for a flight (`titleMatch`, `flightFinals`): the two in it play off or
 * share it. Two level on the rounds before that final are not asked about for the same place: the final settled them.
 */
export async function firstPlacesOf(state: EventState): Promise<FirstPlace[]> {
  const by = decidedBy(state);
  if (by !== "sides") {
    const title = titleMatch(state);
    const finals = flightFinals(state);
    // Two level on a medal are level for nothing where the matches after it decide the event, or its rounds make no total.
    const onCards = (by !== "nothing" || title !== null) && resultView(state).boardIsStroke;
    const level = onCards ? (state.overallTable()?.firstPlaces ?? []) : [];
    // A final has settled the first place it was for. A flight without one is still the medal's, and may need its play-off.
    const ofTheRounds = level.filter((p) => (p.groupId === "" ? !title : !finals.has(p.groupId)));
    // One match for both is asked about once, for the tournament: its place in the flight's final is the tournament's (`groupId` "").
    const halved = [title?.firstPlace, ...[...finals.values()].map((f) => f.firstPlace)].flatMap((p, i) => (p && (i === 0 || p.groupId) ? [p] : []));
    const at = (p: FirstPlace) => (p.groupId === "" ? -1 : state.groups.findIndex((g) => g.id === p.groupId));
    return [...halved, ...ofTheRounds].sort((a, b) => at(a) - at(b));
  }
  if (isMatch(state.event.shape)) return [];
  const first = (await sidesFinish(state))?.firstPlace;
  return first ? [first] : [];
}

/**
 * Under a board: which rounds the total is over (`EventState.totalNote`) where it is the result, that the sides have none, that
 * a play-off decided it, or who won the final, and that nobody is first until it is over.
 */
export async function totalNoteOf(state: EventState): Promise<string> {
  const title = titleMatch(state);
  // Each flight's own final, said as the tournament's is.
  const finals = [...flightFinals(state).values()].map((f) => `${f.label}: ${finalNote(f)}`);
  // …and the play-off that settled a flight, which the final did not. One after a final is in that final's own sentence.
  if (title) return [finalNote(title), ...finals, state.event.firstPlacePlayoffs ? playoffNote((await firstPlacesOf(state)).filter((p) => !p.ofAFinal)) : ""].filter(Boolean).join(" ");
  const by = decidedBy(state);
  const sides = by === "nothing" ? noTotalOfRounds(state.event) : by === "sides" && state.event.firstPlacePlayoffs ? playoffNote(await firstPlacesOf(state)) : "";
  // A total of the cards is not the result where the matches decide it or still will, in a team cup, or where nobody won.
  const total = state.totalNote && by !== "nothing" && cardsMakeTheResult(state) && resultView(state).boardIsStroke ? state.totalNote : "";
  return [total, sides, ...finals].filter(Boolean).join(" ");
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
