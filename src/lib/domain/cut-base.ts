import type { CutCandidate } from "./cut";
import { startedTheRound, type StartCard } from "./started";

/**
 * WHO A STROKE CUT IS SIZED ON (FV5, the Golf Pro's rulings of 8 Dec 2026).
 *
 * A cut's base is the players in the field of the first round of its PHASE who
 * STARTED that round (`startedTheRound`: a hole entered, or marked NR). The
 * phase begins at the first round these standings count, or, once a cut has
 * been made, at the round it was made into. So a cut after 36 holes is sized on
 * who started round 1, and a second cut after 54 on who made the first and
 * started round 3 — never on the cards that came back, never on the original
 * field. A no-return started; so did a player withdrawn or disqualified after
 * starting; a player whose card for that round is blank and unmarked, or who
 * withdrew before teeing off, did not.
 *
 * This is the rule `loadEventState` computed inline as `cutStarters` on #1631,
 * moved here unchanged except that "started" now also hears the NR mark: one
 * rule, one place, and a pure function the cells can work by hand.
 */

/** A stroke round as the phase reads it, in order of play. */
export interface PhaseRound {
  id: string;
  /** A cut has been MADE into this round (`cutHasBeenMade` against its feeder). */
  cutMadeInto: boolean;
}

/** The first round of the current phase: the last round a cut was made into, else the first. */
export function cutBaseRound<R extends PhaseRound>(rounds: readonly R[]): R | undefined {
  return [...rounds].reverse().find((r) => r.cutMadeInto) ?? rounds[0];
}

export function cutStartersOf(input: {
  /** The stroke rounds these standings count, in order of play. */
  rounds: readonly PhaseRound[];
  /** Who could be in the base: the confirmed field, then those who have left it (withdrawn, disqualified). */
  candidates: ReadonlyArray<CutCandidate>;
  /** Every card that can show a start (stroke cards, and a match's stroke cards with no mark). */
  cards: ReadonlyArray<StartCard & { stageId: string; playerId: string }>;
  /**
   * The rows a cut writes: holding a `Scorecard` for a round a cut was made into
   * is having made that cut (`applyStrokeCut` gives every survivor one).
   */
  fieldCards: ReadonlyArray<{ stageId: string; playerId: string }>;
  /** Players an earlier cut left out (`cutAfter`). */
  cutOut: { has(playerId: string): boolean };
}): CutCandidate[] {
  const base = cutBaseRound(input.rounds);
  if (!base) return [];
  const madeCutFields = input.rounds
    .filter((r) => r.cutMadeInto)
    .map((r) => new Set(input.fieldCards.filter((c) => c.stageId === r.id).map((c) => c.playerId)));
  const started = new Set(input.cards.filter((c) => c.stageId === base.id && startedTheRound(c)).map((c) => c.playerId));
  const seen = new Set<string>();
  const out: CutCandidate[] = [];
  for (const p of input.candidates) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    if (!started.has(p.id) || input.cutOut.has(p.id) || !madeCutFields.every((f) => f.has(p.id))) continue;
    out.push({ id: p.id, groupId: p.groupId ?? null });
  }
  return out;
}
