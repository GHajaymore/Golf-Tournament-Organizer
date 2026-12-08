/**
 * THE DEMO'S CATCH-UP, AS RULES (2026-12-08; docs/claude/demo-club.md).
 *
 * The demo club's replay was played only by schedulers: GitHub's quarter-hourly
 * schedule, which GitHub in practice ran every 6 to 14 hours, and Vercel's
 * once-a-day morning cron. On 7 Dec the public board sat on a fresh day with
 * nobody off all evening. So viewing a demo page now catches the replay up to
 * the club's present minute — at most once every `DEMO_CATCH_UP_EVERY_MINUTES`,
 * however many people are looking.
 *
 * The once-every is a claim stored as a `RateLimitHit` row that expires at the
 * end of the interval, taken in ONE statement (`services/demo-catch-up.ts`):
 * the claim is won only when there is no row or the stored one has expired, so
 * two views at the same moment cannot both win. These are the rules that
 * statement keeps, written once so a unit test can hold them without a
 * database.
 */

/** A hole is fourteen minutes and the groups go off thirty apart, so two minutes keeps the board within a hole. */
export const DEMO_CATCH_UP_EVERY_MINUTES = 2;

/** The claim's key: one per demo, so a test's demo (its own `zz-` mark) never shares the one visitors watch. */
export function demoCatchUpKey(mark: string): string {
  return mark ? `demo-replay-catch-up:${mark}` : "demo-replay-catch-up";
}

/** What a claim at `at` stores, and the bounds a stored claim is judged by. ISO strings, which sort as instants. */
export interface DemoCatchUpWindow {
  /** The instant of the view. A stored claim expiring at or before it is spent. */
  now: string;
  /** What this claim stores: when the next one may be taken. */
  expiresAt: string;
  /**
   * A stored claim expiring after this was never written by a claim (a clock
   * far ahead, a hand edit) and is taken over, so one bad row cannot shut the
   * catch-up for good.
   */
  impossiblyAfter: string;
}

export function demoCatchUpWindow(at: Date, everyMinutes: number = DEMO_CATCH_UP_EVERY_MINUTES): DemoCatchUpWindow {
  const every = everyMinutes * 60_000;
  return {
    now: at.toISOString(),
    expiresAt: new Date(at.getTime() + every).toISOString(),
    impossiblyAfter: new Date(at.getTime() + 2 * every).toISOString(),
  };
}

/**
 * May a view in this window take the claim, given when the stored one expires
 * (null: there is none)? The SQL in `claimDemoCatchUp` asks exactly this in its
 * `WHERE`, and the unit test holds the two to the same cases.
 */
export function mayClaimDemoCatchUp(storedExpiresAt: string | null, window: DemoCatchUpWindow): boolean {
  if (storedExpiresAt === null) return true;
  return storedExpiresAt <= window.now || storedExpiresAt > window.impossiblyAfter;
}
