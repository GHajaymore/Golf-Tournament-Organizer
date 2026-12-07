import type { Family, Step, TournamentFacts } from "./tournament-status";

/**
 * A PRIZE IS AWARDED ONCE PLAY IS OVER (walk A, WA-1; the Golf Pro's ruling of 6 Dec: no exceptions, skill and per-round
 * lines included).
 *
 * An award is a RECORDED result: it is shown to every entrant on their board and written to the audit log. While a round
 * is live the standing can still change, so an award made then names somebody who may not have won. The money rule is
 * "final only, never live" (`money-layout.ts`); `gameNets` holds it for computed money, and this holds it for a recorded
 * award, at the same kind of sink (`setPrizeWinner` asks it, and the screens draw the same answer).
 *
 * Allowed at `play-over` (every round closed, results not yet released: the committee awards, then completes) and at
 * `completed` (the ledger never locks, 19 Nov ruling: awarding stays open after completion). CLEARING a winner is never
 * refused: it only takes a mistaken award back.
 *
 * A CUP is "over" once it is decided, while sessions are still open and an individual line (top points scorer) can still
 * move in a dead rubber, so a cup waits until every playing session is closed (`sessionsClosed`) or it is completed.
 *
 * A casual round has no "play over" (it is kept, or ends when its time is up: `playIsOver`) and holds no prize list of its
 * own, so it is never held to this and cannot be stranded by it.
 */
export const PRIZE_AWARD_WAITS = "Award prizes once play is over: close every round first.";
export const PRIZE_AWARD_WAITS_FOR_CUP = "Award prizes once play is over: close every session first.";

export interface PrizeAwardWhen {
  step: Step;
  family?: Family;
  /** Every playing round (a cup's session) is closed. Asked of a cup only. */
  sessionsClosed?: boolean;
}

export function prizeAwardRefusal({ step, family, sessionsClosed }: PrizeAwardWhen): string | null {
  if (family === "casual" || step === "completed") return null;
  if (step !== "play-over") return family === "teamCup" ? PRIZE_AWARD_WAITS_FOR_CUP : PRIZE_AWARD_WAITS;
  if (family === "teamCup" && sessionsClosed !== true) return PRIZE_AWARD_WAITS_FOR_CUP;
  return null;
}

/** What `prizeAwardRefusal` asks, read off the machine's answer (the one place it is read). */
export function prizeAwardWhenOf(told: { facts: Pick<TournamentFacts, "rounds">; status: { step: Step; family: Family } }): PrizeAwardWhen {
  const playing = told.facts.rounds.filter((r) => r.playing);
  return { step: told.status.step, family: told.status.family, sessionsClosed: playing.length > 0 && playing.every((r) => r.closed) };
}
