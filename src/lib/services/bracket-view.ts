import "server-only";
import { prisma } from "@/lib/db";
import type { EventState } from "@/lib/services/tournament";
import { isBracketMode, drawBrackets, type BracketMode } from "@/lib/domain";
import { plateEntrants } from "@/lib/domain/bracket";
import { isStraightKnockout, isKnockoutRound } from "@/lib/stage-types";
import { bracketDraws } from "@/lib/domain/my-tie";
import { flightLabel } from "@/lib/domain/flight-label";
import { cutTieDecisionsOf, qualifyingCutoffText } from "@/lib/domain/cut";
import { toParText } from "@/lib/domain/stroke";
import { pts } from "@/lib/format";
import { playsOffForThird, resolveThirdPlace } from "@/lib/domain/third-place";
import { drawsSeeded, qualifiedDrawWords, qualifyingPlayed as qualifyingWasPlayed } from "@/lib/domain/draw-seeding";
import { roundKicker, roundLabel } from "@/lib/domain/round-label";
import { parsePlayBy, roundPlayBy } from "@/lib/domain/knockout-play-by";
import { formattingForEvent } from "@/lib/services/organization";
import { thirdPlaceCard } from "@/lib/domain/knockout-ties";
import { levelAtTheLine } from "@/lib/domain/bracket-board-words";
import { cutTieRuleOf } from "@/lib/domain/cut-ready";
import { throughOnePlayOff, throughOnePlayOffWords } from "@/lib/domain/who-may-be-drawn";
import { whoHasLeft } from "@/lib/domain/flight-of-one";
import { isFinished } from "@/lib/domain/lifecycle-state";
import { loneFlightsOf } from "@/lib/services/lone-flights";

/**
 * WHAT A QUALIFIED DRAW IS MADE ON, in the one sentence (`qualifiedDrawWords`): under the Bracket's heading, and on the Draw line of the
 * redesigned Rounds & formats (QA, 20 Dec 2026: that line said "seeded from the standings" where a round scored by hand puts the
 * players in by handicap). One function, so the two screens cannot say different things about one draw.
 */
export function drawMadeOn(state: EventState): string {
  return qualifiedDrawWords({
    byHand: state.scoredByHand?.decides ? roundInTheDrawsWords(state, state.scoredByHand.decides) : "",
    played: qualifyingWasPlayed(state.stages, state.roundsWithResults),
    anybody: state.qualifiers.length > 0,
    notCounted: !!state.scoredByHand?.notCounted,
  });
}

/** A round as the draw's own sentences name it: what the organizer called it, or "Round 1" where its description is no name (`roundKicker`). */
export function roundInTheDrawsWords(state: EventState, stageId: string): string {
  return roundKicker(state.stages.find((s) => s.id === stageId)?.description, roundLabel(state.stages, stageId));
}

/**
 * Who is level for the last qualifying place, a list per line, while the draw can still move. Nobody where a round scored by hand
 * decides: level handicaps go in the order they were entered, so there is nothing to settle.
 */
export function levelForTheLastPlace(state: EventState): string[][] {
  const level = levelIdsForTheLastPlace(state);
  if (level.length === 0) return [];
  // Named off the very rows the line was read from, so a name is never looked up somewhere else.
  const names = new Map<string, string>();
  for (const s of state.qualifyingStandings ?? []) names.set(s.player.id, s.player.name);
  for (const rp of [...(state.qualifyingOverall ?? []), ...(state.qualifyingGroups ?? []).flatMap((gs) => gs.ranked)]) names.set(rp.player.id, rp.player.name);
  return level.map((g) => g.map((id) => names.get(id) ?? "A player"));
}

/**
 * Staff's sentence where two or more level for the knockout's last place all came through one play-off at the cut (the Golf
 * Professional's ruling G1, 22 Dec 2026): it settled the cut, not the order between them. The decisions are kept on the round
 * the cut is into (`settleCutTie`), and only a round whose ties are settled by play-off is asked.
 */
export function playOffAtTheCutWords(state: EventState): string[] {
  const level = levelIdsForTheLastPlace(state).filter((g) => g.length > 1);
  if (level.length === 0) return [];
  const firstKnockout = state.stages.findIndex((s) => isKnockoutRound(s.type));
  const rounds = state.stages
    .slice(0, firstKnockout < 0 ? 0 : firstKnockout)
    .map((s) => ({ cutTies: cutTieRuleOf(s.cutTies), decisions: cutTieDecisionsOf(s.cutTieDecisions) }));
  const named = levelForTheLastPlace(state).filter((g) => g.length > 1);
  return level.flatMap((g, i) => (throughOnePlayOff(g, rounds) ? [throughOnePlayOffWords(named[i])] : []));
}

/** The same lines as `levelForTheLastPlace`, by player id: who is level is asked once, and named after. */
function levelIdsForTheLastPlace(state: EventState): string[][] {
  if (state.scoredByHand?.decides) return [];
  if (isStraightKnockout(state.stages) || state.drawFrozen || !qualifyingWasPlayed(state.stages, state.roundsWithResults)) return [];
  const named = (s: { player: { id: string }; rank: number | null }) => ({ name: s.player.id, rank: s.rank });
  if (state.event.qualifyMode === "overall") {
    const rows = state.qualifiesOnCards ? state.qualifyingStandings.map(named) : state.qualifyingOverall.map(named);
    return [levelAtTheLine(rows, state.event.qualifyOverall)];
  }
  return state.groups.map((g) => {
    const rows = state.qualifiesOnCards
      ? state.qualifyingStandings.filter((s) => s.player.groupId === g.id).map(named)
      : (state.qualifyingGroups.find((gs) => gs.group.id === g.id)?.ranked ?? []).map(named);
    return levelAtTheLine(rows, state.event.qualifyPerGroup);
  });
}

/**
 * WHAT THE BRACKET'S READ HALF DRAWS (R11), loaded once for the two places that draw it: the Bracket screen
 * (`/bracket`, which keeps the staff's writes) and the board's Bracket view (`/leaderboard?view=bracket`, read-only).
 *
 * The loader reads through the existing services and the state the page already holds; it changes nothing of
 * `services/tournament.ts` and does no arithmetic of its own (the draw, the seeding and the cut are `domain/`'s).
 * It was lifted whole from `bracket/page.tsx`, so what a screen shows did not change when it moved.
 */
export async function bracketViewFor(state: EventState, who: { isStaff: boolean }) {
  const eventId = state.event.id;
  const results: Record<string, string> = {};
  for (const w of await prisma.bracketWinner.findMany({ where: { eventId } })) if (w.result) results[w.key] = w.result;

  const draws = bracketDraws(state.brackets);
  const mode: BracketMode = isBracketMode(state.event.bracketMode) ? state.event.bracketMode : "split";
  const { mainLabel, secondLabel } = drawBrackets([], mode);
  /**
   * A STRAIGHT KNOCKOUT: the bracket is the first round, so there is no
   * qualification to audit — `loadEventState` puts every entrant in the draw.
   * Said once, plainly, instead of a qualification panel reading "Top 2/flight"
   * over "8 players qualify" with no round anybody qualified in.
   */
  const straight = isStraightKnockout(state.stages);
  /**
   * WHETHER ANYBODY HAS PLAYED THE ROUNDS THAT FEED THE DRAW (2026-10-16).
   * Before then the draw is by handicap for now, and the screen said "Seeded from
   * qualification" over a cutoff of 0 points — read as the qualifying being
   * over. Walked on a two-round-robin championship with nothing played.
   */
  const firstKnockout = state.stages.findIndex((s) => isKnockoutRound(s.type));
  const qualifyingPlayed = qualifyingWasPlayed(state.stages, state.roundsWithResults);
  /**
   * THE PLAY-OFF FOR THIRD, ON THE SCREEN THAT SHOWS THE DRAW (2026-10-16).
   * It is switched on and made on the knockout's own card on Rounds & formats,
   * and played as a match; the draw said nothing about it at all.
   */
  const koStage = firstKnockout >= 0 ? state.stages[firstKnockout] : null;
  const third =
    koStage && playsOffForThird(koStage.thirdPlace, !!state.brackets.draws)
      ? {
          ...resolveThirdPlace(state.brackets.winners),
          made: (await prisma.match.count({ where: { eventId, stageId: koStage.id, round: 0 } })) > 0,
          /** The play-off as a match, once made: its state and, once decided, who won (so the board can say who finished third). */
          card: (() => {
            const nameOf = (id: string) => state.players.find((p) => p.id === id)?.name ?? "A player no longer in the field";
            const c = thirdPlaceCard(state.matches, nameOf, !!state.brackets.draws);
            if (!c) return null;
            const other = c.winnerId === c.a.id ? c.b : c.a;
            return { state: c.state, winnerName: c.winnerId ? nameOf(c.winnerId) : "", loserName: c.winnerId ? other.name : "" };
          })(),
        }
      : null;
  /**
   * WHILE QUALIFYING IS STILL BEING PLAYED the draw is made from part of it: real names and pairings that change with the next card
   * (the Golf Pro, B150-GP G1). A straight knockout has nothing before it, and a settled qualifying race is not provisional.
   */
  const provisional = !isStraightKnockout(state.stages) && qualifyingWasPlayed(state.stages, state.roundsWithResults) && !state.qualifyingSettled;
  /**
   * LEVEL FOR THE LAST QUALIFYING PLACE (G2): the knockout's line is the first N of the standings, and two who share the last place
   * are not decided by it. Named, one list per line (the one overall line, or each flight's), and only while the draw can still move.
   */
  const levelAtLine = levelForTheLastPlace(state);
  /**
   * THE PLAY-BY DATES (the panel, 2026-10-23): each round's date from the knockout's own round, worded the club's way and
   * judged "Overdue" against the club's day.
   */
  const { locale } = await formattingForEvent(eventId);
  const playByDates = parsePlayBy(koStage?.knockoutPlayBy);
  const playBy = Object.fromEntries(draws.map((d) => [d.view.kind, roundPlayBy(d.view, playByDates, state.today, locale)]));
  /** Every qualifier's place in the qualifying order — the seed a player keeps in any draw. */
  const seeds = Object.fromEntries(state.qualifiers.map((q, i) => [q.id, i + 1]));
  const seeded = drawsSeeded({
    stages: state.stages,
    roundsWithResults: state.roundsWithResults,
    mode,
    criterion: state.flights?.plan.criterion ?? null,
    draws,
  });

  /**
   * The qualification audit, which used to be its own screen.
   *
   * Staff only, because that is what it already was: `roles.ts` grants
   * `qualification` to admin and assistant and `bracket` to players as well.
   * Merging must not hand a player the preview — including the per-flight
   * "Eliminated" tag beside their own name — that they could not reach before.
   *
   * The numbers come from `drawBrackets`, the same function the real draw
   * uses. The old screen hardcoded a half-and-half split and never read
   * `bracketMode`, so it described a draw the tournament was not going to
   * make; that fix is kept rather than re-derived.
   */
  const qualification =
    who.isStaff && !straight
      ? (() => {
          const draw = drawBrackets(state.qualifiers, mode);
          const flightOf = new Map(
            state.groups.flatMap((g, i) =>
              state.confirmed.filter((p) => p.groupId === g.id).map((p) => [p.id, flightLabel(g.name, i)] as const),
            ),
          );
          const common = {
            rule:
              state.event.qualifyMode === "overall"
                ? `Top ${state.event.qualifyOverall} overall`
                : `Top ${state.event.qualifyPerGroup}/flight`,
            // The knockout's line (`qualifierIds`), which this panel's rule
            // names — not the board's lit rows, which show a pending cut first
            // (J31 review: round robin → round robin with a cut → this draw).
            advancingCount: state.qualifierIds.size,
            fieldSize: state.confirmed.length,
            toWinners: draw.main.length,
            mainLabel: draw.mainLabel,
            secondLabel: draw.secondLabel,
            /**
             * A PLATE IS FILLED BY THE FIRST ROUND, not at the draw — so its count
             * was 0 over a draw of sixteen whose eight losers go into it. The losers
             * are the first-round ties actually played: the field less the byes.
             */
            toSecond: mode === "plate" ? plateEntrants(draw.main.length) : draw.second.length,
            secondNote: mode === "plate" ? "who lose in the first round" : "",
            cutoff: qualifyingPlayed ? state.overallCutoff : null,
          };
          /**
           * QUALIFIED ON CARDS, SHOWN ON CARDS (2026-10-10). The rows below are
           * match-play standings, which a medal or a Stableford qualifier never
           * fills: a 120-player qualifier into a 64-man knockout listed the field
           * in handicap order on 0 points each, beside a draw correctly seeded off
           * the cards. On cards, the rows are the stroke standings in the order
           * that seeded the draw, with the score that decided it.
           */
          if (state.qualifiesOnCards) {
            const stableford = state.qualifyingCutoff?.kind === "stableford";
            const figure = (s: (typeof state.qualifyingStandings)[number]) => (stableford ? s.points : s.toParShown);
            const shown = (s: (typeof state.qualifyingStandings)[number]) =>
              !s.ranked ? "—" : stableford ? `${s.points} pts` : toParText(s.toParShown);
            return {
              ...common,
              cutoffText: qualifyingPlayed ? qualifyingCutoffText(state.qualifyingCutoff, pts) : "—",
              qualifiers: state.qualifyingStandings
                .filter((s) => state.qualifierIds.has(s.player.id))
                .map((s) => ({
                  id: s.player.id,
                  name: s.player.name,
                  points: figure(s),
                  shown: shown(s),
                  advancing: true,
                  flight: flightOf.get(s.player.id) ?? null,
                })),
              flights: state.groups.map((g, gi) => ({
                id: g.id,
                label: flightLabel(g.name, gi),
                rows: state.qualifyingStandings
                  .filter((s) => s.player.groupId === g.id)
                  .map((s) => ({
                    id: s.player.id,
                    rank: s.rank,
                    name: s.player.name,
                    points: figure(s),
                    shown: shown(s),
                    advancing: state.qualifierIds.has(s.player.id),
                  })),
              })),
            };
          }
          return {
            ...common,
            qualifiers: state.qualifyingOverall
              .filter((r) => state.qualifierIds.has(r.player.id))
              .map((r) => ({
                id: r.player.id,
                name: r.player.name,
                points: r.stats.totalPoints,
                advancing: true,
                flight: flightOf.get(r.player.id) ?? null,
              })),
            flights: state.qualifyingGroups.map((gs, gi) => ({
              id: gs.group.id,
              label: flightLabel(gs.group.name, gi),
              rows: gs.ranked.map((r) => ({
                id: r.player.id,
                rank: r.rank,
                name: r.player.name,
                points: r.stats.totalPoints,
                advancing: state.qualifierIds.has(r.player.id),
              })),
            })),
          };
        })()
      : null;

  return {
    results,
    /** The knockout as ties (`bracketDraws`): what the To play list and the play-by form read. */
    ties: draws,
    mode,
    mainLabel,
    secondLabel,
    straight,
    /** What a qualified draw is made on, in a sentence: the one under the draw's heading. */
    madeOn: drawMadeOn(state),
    koStage,
    third,
    provisional,
    levelAtLine,
    /** Staff only: why the draw holds fewer than the number, where players were cut (`drawIsShortWords`). */
    drawIsShort: who.isStaff ? (state.drawIsShort ?? []) : [],
    /** Staff only: two level for the last place both came through one play-off at the cut, which did not order them (G1). */
    playOffAtTheCut: who.isStaff ? playOffAtTheCutWords(state) : [],
    locale,
    playByDates,
    playBy,
    seeds,
    seeded,
    qualification,
    /** How many players are in the draw, for the sentence under a straight knockout. */
    entrants: state.qualifiers.length,
    printTitle: state.event.name,
    winners: state.brackets.winners,
    consolation: state.brackets.consolation,
    draws: state.brackets.draws,
    /** The only players of a flight who have left the tournament, for the words its draw says. */
    hasLeft: whoHasLeft(draws, state.players),
    /** Staff only, in Two flights by number: a flight of one, and what the committee may do. A division into flights has its panel. */
    lone: who.isStaff && mode === "split" ? loneFlightsOf(state) : [],
    finished: isFinished(state.event.status),
    awaitingFlights: mode === "flights" && !state.flights,
    hasFlights: !!state.flights,
  };
}

export type BracketViewData = Awaited<ReturnType<typeof bracketViewFor>>;
