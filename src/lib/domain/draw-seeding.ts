import { isKnockoutRound, isStraightKnockout } from "../stage-types";
import { isBracketMode, type BracketMode, type BracketView } from "./bracket";

/**
 * WHETHER ANYBODY HAS PLAYED THE ROUNDS THAT FEED THE DRAW (2026-10-16).
 * Before then a qualified draw is the entry order, and the Bracket screen says
 * so ("in entry order for now"). A straight knockout has nothing before it and
 * is seeded from the start — on handicap, which is what a player's seed is.
 */
export function qualifyingPlayed(stages: ReadonlyArray<{ id: string; type: string }>, roundsWithResults: ReadonlySet<string>): boolean {
  const firstKnockout = stages.findIndex((s) => isKnockoutRound(s.type));
  return stages.slice(0, firstKnockout < 0 ? 0 : firstKnockout).some((s) => roundsWithResults.has(s.id));
}

/**
 * WHICH OF A TOURNAMENT'S DRAWS WERE SEEDED (the panel, 2026-10-23: "seed
 * numbers shown only when the draw was actually seeded"), one answer per draw
 * in the order handed in.
 *
 *   a qualified draw, nothing qualifying yet played   no — it is the entry order for now
 *   a plate                                           no — it is filled by who lost, in the order they lost
 *   flights divided "Evenly, at random"               no — drawn by lot; the order is the lot's, and
 *                                                      printing it as 1, 2, 3 made the first dealt read
 *                                                      as a top seed (the golf professional, 2026-10-23)
 *   flights divided any other way                     yes, FROM THE MOMENT THEY ARE DIVIDED (B150-G7, the Golf
 *                                                      Pro, 5 Dec; Committee Procedures 5G(1)): a draw by handicap
 *                                                      or by qualifying is seeded when it is made, the stored order
 *                                                      never moves, and whether a qualifying card is in changes
 *                                                      nothing. "Entry order for now" is a live draw's, not a plan's.
 *   everything else                                    yes — on qualifying, or on handicap
 *
 * The one answer the Bracket screen, the player's Board and the public board
 * all ask, so a seed number cannot be on one and not another. Asked of each
 * draw's own kind rather than its place in a list, because the member-facing
 * lists leave out a draw nobody is in yet and the places move.
 */
export function drawsSeeded(input: {
  stages: ReadonlyArray<{ id: string; type: string }>;
  roundsWithResults: ReadonlySet<string>;
  mode: BracketMode;
  /** How a field in flights was divided (`FlightPlan.criterion`), or null when it is not in flights. */
  criterion: string | null;
  draws: ReadonlyArray<{ view: Pick<BracketView, "kind"> }>;
}): boolean[] {
  // In flights the answer is asked of how they were divided alone (G7); never of whether qualifying has been played.
  if (input.mode === "flights") return input.draws.map(() => !drawnByLot(input.mode, input.criterion));
  const ordered = isStraightKnockout(input.stages) || qualifyingPlayed(input.stages, input.roundsWithResults);
  return input.draws.map((d) => ordered && !(input.mode === "plate" && d.view.kind === "consolation"));
}

/** Said, where the field would be divided, while a knockout's qualifying is still being played (B150-G8). One constant: the panel and the action. */
export const FLIGHT_DIVISION_WAITS =
  "Qualifying is still being played, so nobody knows yet who is in the draw. You can divide the field once every qualifying round is finished.";

/**
 * WHETHER THE FIELD MAY BE DIVIDED INTO FLIGHTS YET (B150-G8, the Golf Pro, 5 Dec; Committee Procedures 5A(2), 5A(3), 5G(1)): "" when
 * it may, the reason when it may not.
 *
 * In a knockout after a qualifying round the field to divide is the players who QUALIFIED, and until the qualifying is over nobody
 * knows who they are. Divided early (by ANY criterion: handicap, the club's flights, at random, or qualifying score), the live list
 * was stored as the draw and a player who then failed to qualify stayed in a flight and was drawn. A straight knockout never waits:
 * its field is every entrant. "Over" is `EventState.qualifyingSettled` (every feeder round closed, or a tie decided). A tie for the
 * last qualifying place does not hold the division: the Committee settles it by a play-off, which can follow the draw (5G(1)).
 *
 * Both facts REQUIRED, so a caller cannot ask it of half the question. Asked by the flights panel (`bracketFlightsPropsOf`) and owed
 * by `divideIntoFlights` (the action), which must refuse with the same sentence and store nothing. "Start again" never asks it: an
 * organizer must be able to clear a plan made too early.
 */
export function flightDivisionWaits(facts: { straight: boolean; qualifyingSettled: boolean }): string {
  return facts.straight || facts.qualifyingSettled ? "" : FLIGHT_DIVISION_WAITS;
}

/**
 * WHETHER THE FLIGHTS WERE DRAWN BY LOT: divided "Evenly, at random". The order inside each flight is the lot's, so are the byes
 * (the golf professional, 2026-10-23), and nothing about them may be called seeded. The one answer `drawsSeeded` and the
 * Bracket's words both ask.
 */
export function drawnByLot(mode: BracketMode, criterion: string | null): boolean {
  return mode === "flights" && criterion === "random";
}

/** Each draw with its answer attached — what the member-facing boards carry. */
export function seededDraws<D extends { label: string; view: BracketView }>(
  state: {
    stages: ReadonlyArray<{ id: string; type: string }>;
    roundsWithResults: ReadonlySet<string>;
    event: { bracketMode: string };
    flights?: { plan: { criterion: string } } | null;
  },
  draws: D[],
): Array<D & { seeded: boolean }> {
  const mode: BracketMode = isBracketMode(state.event.bracketMode) ? state.event.bracketMode : "split";
  const criterion = state.flights?.plan.criterion ?? null;
  const answers = drawsSeeded({ stages: state.stages, roundsWithResults: state.roundsWithResults, mode, criterion, draws });
  return draws.map((d, i) => ({ ...d, seeded: answers[i] }));
}
