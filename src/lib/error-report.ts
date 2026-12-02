/**
 * THE ONE WAY A CAUGHT FAULT IS REPORTED FROM SERVER CODE (B164).
 *
 * A failure the code catches (a limiter that cannot count, say) never reaches `onRequestError`, so it is sent by
 * hand. On Vercel a server action may return, and the function be frozen, before a fire-and-forget capture has left
 * the process: the report is lost exactly when the database is down. So the capture is followed by an AWAITED
 * `Sentry.flush`, capped at `FLUSH_TIMEOUT_MS`.
 *
 * Why `flush` and not `after()`: this runs from library code (also from tests and scripts) where `after()` throws
 * outside a request, and the report is rare (one a window per kind), so a 2 s ceiling on the refusal path costs
 * nobody anything on the happy path. Off without `SENTRY_DSN`; never throws.
 */
export const FLUSH_TIMEOUT_MS = 2000;

export async function reportFault(
  message: string,
  context: { tags: Record<string, string>; extra?: Record<string, unknown> },
): Promise<void> {
  if (!process.env.SENTRY_DSN?.trim()) return;
  try {
    const Sentry = await import("@sentry/nextjs");
    Sentry.captureMessage(message, { level: "error", ...context });
    await Sentry.flush(FLUSH_TIMEOUT_MS);
  } catch {
    // Reporting must never refuse or break the request it is about.
  }
}
