import { afterEach, beforeEach, vi } from "vitest";

/**
 * THE LIMITER'S CLOCK, PINNED (B162). One place for every test that counts against a fixed-window limiter.
 *
 * The limiter counts in FIXED windows (`windowFor`: floor(now / windowMs)) and reads `Date.now()` itself, so a test
 * that makes N requests and expects request N+1 refused goes red when the run crosses a window edge (top of an
 * hour, quarter-hour): the later requests land in a fresh window and are allowed. Seen 29 Nov at 20:00:00.6Z
 * (`a-whole-field-enters-on-one-network`, "the fourth entry").
 *
 * `usePinnedLimiterClock()` freezes `Date.now()` at the instant each test starts. A frozen clock cannot cross an
 * edge, wherever it starts: 1 ms before the top of an hour it still counts every request into one window. It is
 * frozen AT the real instant, never moved, so nothing a test sets up from `Date.now()` (an expiry a second ago, a
 * code good for ten minutes) means anything different to the real clock. Only `Date.now()` is pinned: `new Date()`
 * and timers are the real ones, so a test that MEASURES elapsed time reads `performance.now()`.
 *
 * The limiter takes no `now` argument (`checkRateLimit` reads `Date.now()`), so the clock is the only lever; a pure
 * test of `decideRateLimit` / `windowFor` passes its own `now` and needs none of this. The sibling
 * `a-limiter-test-pins-the-clock.test.ts` refuses a test that counts against the real limiter without it.
 */

/**
 * Freeze `Date.now()` for each test in this file (or describe) at the moment the test starts. Call once, at the
 * top level, after the imports. Returns the instant the running test is pinned to.
 */
export function usePinnedLimiterClock(): { now: () => number } {
  let pinned = 0;
  let spy: { mockRestore: () => void } | null = null;
  beforeEach(() => {
    pinned = Date.now();
    spy = vi.spyOn(Date, "now").mockReturnValue(pinned);
  });
  afterEach(() => {
    spy?.mockRestore();
    spy = null;
  });
  return { now: () => pinned };
}
