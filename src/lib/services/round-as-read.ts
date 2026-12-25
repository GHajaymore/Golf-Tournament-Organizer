import "server-only";
import type { LockDb } from "./tournament-facts";

/**
 * IS THE ROUND STILL WHAT THIS PRESS READ? (24 Dec 2026)
 *
 * Changing a round's format, or its Net or Gross, reads the round, works out from that reading what to write (`roundAsFormat`: the
 * allowance, the split, Net or Gross), and only then waits for the event's lock. Another desk saving the same round meanwhile was
 * written over with figures worked out on a round that was no longer there: a net medal at 95 was being made Stableford while the
 * committee set its allowance to 80, and the 95 went back on with no word.
 *
 * So the round's own terms are read again under the lock and compared with what the press was worked out on, and where they differ
 * nothing is written. The secretary reloads and presses again on the round as it is. Nothing is worked out afresh here for them: what
 * they were shown, and may have been asked about, was the other round.
 *
 * NOT compared: the course, which the round's course card answers for itself under the same lock (`cardStopsTheChange`) and in words
 * that say more; and the day, which nothing here is worked out from.
 */

/** What such a press reads of the round, and what is compared. */
export const ROUND_TERMS = { format: true, scoringBasis: true, handicapAllowance: true, allowanceWeights: true } as const;

export interface RoundTerms {
  format: string;
  scoringBasis: string;
  handicapAllowance: number;
  allowanceWeights: readonly number[];
}

export const ROUND_CHANGED_MEANWHILE =
  "This round was changed on another screen while you were saving, so nothing was saved. Reload the page to see the round as it is now, then make your change again.";

/** Asked straight after `lockEventFirst`, before anything is written: the words to refuse with, or null where the round stands as read. */
export async function roundChangedMeanwhile(tx: LockDb, { eventId, stageId }: { eventId: string; stageId: string }, read: RoundTerms): Promise<string | null> {
  const now: RoundTerms | null = await tx.stage.findFirst({ where: { id: stageId, eventId }, select: ROUND_TERMS });
  const asRead =
    now !== null &&
    now.format === read.format &&
    now.scoringBasis === read.scoringBasis &&
    now.handicapAllowance === read.handicapAllowance &&
    now.allowanceWeights.length === read.allowanceWeights.length &&
    now.allowanceWeights.every((share, i) => share === read.allowanceWeights[i]);
  return asRead ? null : ROUND_CHANGED_MEANWHILE;
}
