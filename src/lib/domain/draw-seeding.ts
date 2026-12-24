import { isManualFormat } from "../formats";
import { isKnockoutRound, isStraightKnockout, isStructuralStage } from "../stage-types";
import { isBracketMode, type BracketMode, type BracketView } from "./bracket";
import { inFlights, whoHasLeft, type FlightDrawn } from "./flight-of-one";
import { lowerIndexFirst } from "./lower-index";

/**
 * WHETHER ANYBODY HAS PLAYED THE ROUNDS THAT FEED THE DRAW (2026-10-16).
 * Before then a qualified draw is by handicap (`byHandicapThenEntry`), and the Bracket screen says
 * so ("by handicap for now"). A straight knockout has nothing before it and
 * is seeded from the start — on handicap, which is what a player's seed is.
 */
export function qualifyingPlayed(stages: ReadonlyArray<{ id: string; type: string }>, roundsWithResults: ReadonlySet<string>): boolean {
  const firstKnockout = stages.findIndex((s) => isKnockoutRound(s.type));
  return stages.slice(0, firstKnockout < 0 ? 0 : firstKnockout).some((s) => roundsWithResults.has(s.id));
}

/**
 * WHETHER A ROUND SCORED BY HAND IS AMONG THOSE THAT FEED THE DRAW (Golf Product Lead, 20 Dec 2026). The app never holds a
 * score for it, so `qualifyingPlayed` is false of it for good, and that is not a round nobody played: once it is closed, the
 * places taken off it are held. A single match is two players and qualifies nobody (`qualifyingRoundOf`).
 */
export function qualifiedByHand(stages: ReadonlyArray<{ type: string; format: string }>): boolean {
  const firstKnockout = stages.findIndex((s) => isKnockoutRound(s.type));
  return stages.slice(0, firstKnockout < 0 ? 0 : firstKnockout).some((s) => !isStructuralStage(s.type) && isManualFormat(s.format));
}

/**
 * THE ORDER BEFORE THERE IS A SCORE TO GO BY (ruling, 20 Dec 2026): a round scored by hand, whose scores the app never holds, or
 * one nobody has played. Lowest handicap first, to one decimal, a plus below nought; nobody's figure last; level handicaps
 * in the order they were entered. NEVER the club's tie-breakers: they part players level on a round, and there is no round here.
 * `figureOf` is `lowerIndexAfter`'s, the one figure. The ranks are dealt again, so no two share a place.
 */
export function byHandicapThenEntry<R extends { player: { id: string; seed: number }; rank: number }>(rows: readonly R[], figureOf: (playerId: string) => number): R[] {
  return [...rows]
    .sort((a, b) => lowerIndexFirst(figureOf(a.player.id), figureOf(b.player.id)) || a.player.seed - b.player.seed)
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/**
 * WHAT A FIELD DIVIDED INTO FLIGHTS IS DRAWN ON, the one sentence for every screen (golf rulings, 24 Dec 2026, batch b, row 2, and sheet
 * t, 2a). "By lot" is true only of "Evenly, at random" (`criterion`). Seeded flights stand by handicap until a round places their players
 * (G3), and the Bracket said "drawn by lot" of those. A round scored by hand never places anybody in the app, and a knockout with
 * nothing before it has nobody to place, so both are by handicap for good: neither "for now", nor "in order", which names no order.
 */
export function flightsDrawWords(
  state: {
    stages: ReadonlyArray<{ id: string; type: string }>;
    roundsWithResults: ReadonlySet<string>;
    scoredByHand?: { decides: string | null };
  },
  criterion: string,
): string {
  if (criterion === "random") return "Each flight is its own knockout, drawn by lot.";
  if (state.scoredByHand?.decides || isStraightKnockout(state.stages)) return "Each flight is its own knockout, by handicap, lowest first.";
  const placed = qualifyingPlayed(state.stages, state.roundsWithResults);
  return placed ? "Each flight is its own knockout, seeded in order." : "Each flight is its own knockout, by handicap for now, lowest first.";
}

/**
 * WHAT A QUALIFIED DRAW IS MADE ON, the one sentence over it on the Bracket and on the board (ruling, 20 Dec 2026). Not asked of a
 * straight knockout or of flights (`flightsDrawWords`), which have their own.
 */
export function qualifiedDrawWords(f: {
  /** The name of the round that decides the draw where that round is scored by hand, or "". */
  byHand: string;
  /** Anybody has a result in a round before the draw. */
  played: boolean;
  /** Anybody is in the draw. */
  anybody: boolean;
  /** A round before the draw was scored by hand, and others in the app decide it. */
  notCounted: boolean;
}): string {
  if (f.byHand) return `${f.byHand} is scored by hand, so the draw is by handicap, lowest first.`;
  if (!f.played) {
    return f.anybody
      ? "No scores are in yet for the rounds before the draw, so it is by handicap for now, lowest first."
      : "No scores are in yet for the rounds before the draw, so nobody is in it yet.";
  }
  return f.notCounted ? "Seeded from qualification. A round scored by hand does not count towards the draw." : "Seeded from qualification.";
}

/**
 * WHICH OF A TOURNAMENT'S DRAWS WERE SEEDED (the panel, 2026-10-23: "seed
 * numbers shown only when the draw was actually seeded"), one answer per draw
 * in the order handed in.
 *
 *   a qualified draw, nothing qualifying yet played   no — it is by handicap for now
 *   a plate                                           no — it is filled by who lost, in the order they lost
 *   flights divided "Evenly, at random"               no — drawn by lot; the order is the lot's, and
 *                                                      printing it as 1, 2, 3 made the first dealt read
 *                                                      as a top seed (the golf professional, 2026-10-23)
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
  const ordered = isStraightKnockout(input.stages) || qualifyingPlayed(input.stages, input.roundsWithResults);
  const byLot = input.mode === "flights" && input.criterion === "random";
  return input.draws.map((d) => ordered && !byLot && !(input.mode === "plate" && d.view.kind === "consolation"));
}

/** Each draw with its answer attached — what the member-facing boards carry. */
export function seededDraws<D extends { label: string; view: BracketView }>(
  state: {
    stages: ReadonlyArray<{ id: string; type: string }>;
    roundsWithResults: ReadonlySet<string>;
    event: { bracketMode: string };
    flights?: { plan: { criterion: string } } | null;
    players: ReadonlyArray<{ id: string; status: string }>;
  },
  draws: D[],
): Array<D & { seeded: boolean; flight?: FlightDrawn }> {
  const mode: BracketMode = isBracketMode(state.event.bracketMode) ? state.event.bracketMode : "split";
  const criterion = state.flights?.plan.criterion ?? null;
  const answers = drawsSeeded({ stages: state.stages, roundsWithResults: state.roundsWithResults, mode, criterion, draws });
  const hasLeft = whoHasLeft(draws, state.players);
  return draws.map((d, i) => ({ ...d, seeded: answers[i], ...(inFlights(mode) ? { flight: { hasLeft, staff: false } } : {}) }));
}
