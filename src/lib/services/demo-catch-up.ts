import "server-only";
import { after } from "next/server";
import { prisma } from "@/lib/db";
import { advanceDemoReplay, demoMark, type DemoReplayResult } from "@/lib/services/demo-club";
import { demoCatchUpKey, demoCatchUpWindow } from "@/lib/domain/demo-catch-up";

/**
 * VIEWING A DEMO PAGE CATCHES THE DEMO'S DAY UP (2026-12-08; docs/claude/demo-club.md).
 *
 * GitHub ran the quarter-hourly replay schedule every 6 to 14 hours, so on 7 Dec
 * the demo club's board sat on "Live" with nobody off from breakfast to night.
 * Now `/demo`, the `/demo/<door>` addresses the landing points at, and the
 * medal's own board `/live/<the demo's today token>` ask for a catch-up as
 * they answer, and the replay is played up to the club's present minute — the
 * schedulers stay, as the backstop for a day nobody looks.
 *
 * WHAT KEEPS A PUBLIC GET THAT WRITES SAFE, each here or at the writer:
 *
 *  - THE DEMO ONLY, ASKED AT THE WRITER. This calls `advanceDemoReplay`, the
 *    replay cron's own writer, which finds the club by `isDemo: true` and reads
 *    every tournament it writes under back with the mark. Nothing here builds,
 *    refreshes or removes the demo.
 *  - NOTHING FROM THE REQUEST. `catchUpDemoAfterResponse` takes no argument:
 *    the demo is `demoMark()` (the server's environment, and "" whatever it
 *    says in production) and the instant is the server's clock. No query
 *    string, header, cookie or path segment reaches the writer (the board page
 *    only compares its address with the demo's token to decide whether to ask).
 *  - AT MOST ONCE EVERY FEW MINUTES, whoever is looking: a claim taken in one
 *    statement (`claimDemoCatchUp`), so concurrent views cannot both write.
 *  - IDEMPOTENT besides: the replay writes only what the clock has made due
 *    that the cards do not already say (`demoReplayWrites`), so a second run
 *    at the same minute writes nothing even if the claim were lost.
 *  - NO NEW DOOR. There is no route for it: it runs only inside the answers of
 *    `/demo`, `/demo/<door>` and the demo medal's board, after them (`after`),
 *    so a visitor never waits on it.
 */

/**
 * TAKE THE CATCH-UP'S CLAIM, or say it is not yours. One statement, so two
 * instances arriving together cannot both read "free" and both win: Postgres
 * serialises the conflicting insert on the key, and the loser's `WHERE` sees
 * the winner's fresh expiry and updates nothing, so it gets no row back.
 *
 * The claim is a `RateLimitHit` row (the platform's counter table, pruned of
 * expired rows by `rate-limit.ts`) that expires at the end of the interval.
 * Instants go in as ISO strings with an explicit cast, as `rate-limit.ts` does
 * and for its reason: a JS Date bound into a `timestamp` column is written as
 * the server's local wall clock.
 *
 * The claim is won when there is no row, when the stored one has expired
 * (`expiresAt <= now`), or when it expires further ahead than any claim could
 * have set (`impossiblyAfter`: a clock far ahead or a hand edit must not shut
 * the catch-up for good). The bounds are `demoCatchUpWindow`.
 *
 * Deliberately no memory in the server process on top: every view asks the
 * statement, so the database row is the one answer, and a test (or the owner)
 * that clears the row gets a fresh claim at once.
 */
export async function claimDemoCatchUp(mark: string, at: Date): Promise<boolean> {
  const key = demoCatchUpKey(mark);
  const w = demoCatchUpWindow(at);
  const rows = await prisma.$queryRaw<Array<{ key: string }>>`
    INSERT INTO "RateLimitHit" ("key", "count", "expiresAt")
    VALUES (${key}, 1, ${w.expiresAt}::timestamp)
    ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimitHit"."count" + 1, "expiresAt" = EXCLUDED."expiresAt"
    WHERE "RateLimitHit"."expiresAt" <= ${w.now}::timestamp OR "RateLimitHit"."expiresAt" > ${w.impossiblyAfter}::timestamp
    RETURNING "key"
  `;
  return rows.length === 1;
}

export type DemoCatchUpResult = { ran: true; replay: DemoReplayResult } | { ran: false; why: "claimed recently" | "failed" };

/**
 * Catch the demo's replay up to `at`, if nobody has in the last few minutes.
 * Never throws: it runs after a page has been sent, where a throw would help
 * nobody. A claim taken by a run that then fails is not given back, so a
 * broken database is asked once every interval, not once a view.
 */
export async function catchUpDemoReplay(input: { mark: string; at?: Date }): Promise<DemoCatchUpResult> {
  const at = input.at ?? new Date();
  try {
    if (!(await claimDemoCatchUp(input.mark, at))) return { ran: false, why: "claimed recently" };
    return { ran: true, replay: await advanceDemoReplay({ mark: input.mark, at }) };
  } catch (err) {
    // The kind of failure only: this reaches the host's logs.
    console.error("[demo catch-up] the replay did not run:", err instanceof Error ? err.name : "unknown");
    return { ran: false, why: "failed" };
  }
}

/**
 * For a demo page or door: catch the demo up AFTER the answer has been sent
 * (`after`, which the host keeps alive with `waitUntil`). Takes nothing from
 * the request, by design; see the file's head.
 */
export function catchUpDemoAfterResponse(): void {
  after(async () => {
    await catchUpDemoReplay({ mark: demoMark() });
  });
}
