/**
 * THE ONE PLACE THE E2E SERVER IS TOLD TO KEEP A SLOW-REQUEST LOG (B112, 28 Nov 2026).
 *
 * Every place that starts the browser-test web server (`playwright.config.ts`'s webServer, which is
 * what CI's shards and `verify` use, and `scripts/qa/round.mjs`, which starts its own server and has
 * Playwright reuse it) takes its env from `slowRequestEnv()` here, so the preload and the threshold
 * cannot differ between them. A start site without it is refused by
 * `src/lib/__tests__/slow-request-log.test.ts`.
 *
 * Gate 3 of #1255 found the round's server started WITHOUT it, so the log was never on where the stalls
 * were seen, and nothing said so. So the preload also prints ONE control line when it is on
 * (`<time> [slow-request] on, threshold N ms`) and `controlLineSince()` reads it back: the round refuses
 * to run a layer against a server that never printed it (verdict INCOMPLETE), and `e2e/global-setup.ts`
 * refuses to start a CI run whose server did not.
 */

/** A request open this long (ms) is logged. */
export const SLOW_REQUEST_MS = "5000";

/** The preload, relative to the repository root, where every server is started from. */
export const SLOW_REQUEST_PRELOAD = "./scripts/ci/slow-request-log.cjs";

/**
 * Where the test server puts down the table of each read while `e2e/reads-per-draw.spec.ts` is counting
 * (`src/lib/e2e-read-count.ts`). Relative to the repository root, where every server and Playwright are started from, and
 * ignored by git. The server writes to it only while the spec keeps the file there.
 */
export const READS_LOG = ".qa/reads-per-draw.log";

/**
 * What to add to a test server's environment. `base` is the environment it would otherwise inherit.
 * @param {Record<string, string | undefined>} [base]
 */
export function slowRequestEnv(base = process.env) {
  const have = String(base.NODE_OPTIONS ?? "").trim();
  const options = have.includes(SLOW_REQUEST_PRELOAD) ? have : `${have} --require ${SLOW_REQUEST_PRELOAD}`.trim();
  return { E2E_SLOW_REQUEST_MS: SLOW_REQUEST_MS, E2E_COUNT_READS: READS_LOG, NODE_OPTIONS: options };
}

/** The line the preload prints, once, when it is on: `<ISO time> [slow-request] on, threshold 5000 ms`. */
const CONTROL = /^(\S+) \[slow-request\] on, threshold (\d+) ms$/;

/** Whether `text` (a server's log) holds the control line, stamped at or after `sinceMs` (epoch ms; 0 for any). */
export function controlLineSince(text, sinceMs = 0) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = CONTROL.exec(line.trim());
    if (!m) continue;
    const at = Date.parse(m[1]);
    if (Number.isFinite(at) && at >= sinceMs) return true;
  }
  return false;
}

/** The line the hook prints when it first times a request: `<ISO time> [slow-request] hooked: first request timed` (B135). */
const HOOKED = /^(\S+) \[slow-request\] hooked: first request timed$/;

/** Whether `text` holds the hooked line, stamped at or after `sinceMs`. Printed only by a server that listens. */
export function hookLineSince(text, sinceMs = 0) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = HOOKED.exec(line.trim());
    if (!m) continue;
    const at = Date.parse(m[1]);
    if (Number.isFinite(at) && at >= sinceMs) return true;
  }
  return false;
}

/**
 * Why a server's log shows the slow-request log was not on, or was on but its request hook never fired
 * (the control line proves only that the setting arrived; the hooked line proves a request was timed); null when both.
 */
export function slowLogRefusal(text, sinceMs = 0) {
  const off = controlLineRefusal(text, sinceMs);
  if (off) return off;
  return hookLineSince(text, sinceMs)
    ? null
    : "the test server printed the slow-request 'on' line but never '[slow-request] hooked: first request timed', so its request hook did not fire (the preload is loaded but not timing requests)";
}

/** Why a server's log shows the slow-request log was not on; null when it was. */
export function controlLineRefusal(text, sinceMs = 0) {
  return controlLineSince(text, sinceMs)
    ? null
    : "the test server never printed '[slow-request] on, threshold N ms', so its slow-request log is OFF (a start site is missing slowRequestEnv() from scripts/ci/slow-request-env.mjs)";
}
