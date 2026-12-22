import { prisma } from "@/lib/db";
import { expiryFrom } from "@/lib/domain/round-expiry";

/**
 * A CASUAL ROUND'S DAY RUNS FROM ITS LAST SCORE (P2; Golf Product Lead, 22 Dec 2026).
 *
 * A casual round's `expiresAt` was written once, when it was set up, so a round set up the evening before, or one that
 * ran long, was deleted by the next sweep with its last card still being scored — and on the free plan nobody can keep
 * it. The day now runs from the later of set-up and the last score that REACHED the club: every door into scoring calls
 * this as the score arrives, and the round has a full day ahead of it from that moment.
 *
 * What it may touch is held as tightly as the sweep's own condition (`round-sweep.ts`):
 *   - only a row that ALREADY carries an expiry. A tournament (null) and a round somebody kept (null again) are never
 *     given one: this only ever moves an expiry that exists, and only LATER (`lt` the new one), so two saves that land
 *     out of order cannot shorten the day, and a round is never kept a moment less than before.
 *   - one statement, so it is atomic with the sweep's re-check (`deleteIfStillDue`): a sweep that listed the round a
 *     moment ago finds it no longer due and leaves it.
 * Called BEFORE the score is written, so the round cannot be taken between the write and the day it buys.
 */
export async function scoreReachedTheRound(eventId: string, now: Date): Promise<void> {
  const until = expiryFrom(now);
  await prisma.event.updateMany({ where: { id: eventId, expiresAt: { not: null, lt: until } }, data: { expiresAt: until } });
}
