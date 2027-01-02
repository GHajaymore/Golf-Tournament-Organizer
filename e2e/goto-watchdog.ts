import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { stallCdp } from "./stalled-click";
import { formatNavigationState, noQuery, probeReason, STALL_CDP_PREFIX, type PendingRequest, type WorkerVersion } from "./stall-cdp-format";

/**
 * A NAVIGATION THAT STALLS SAYS WHERE (B112, 27 Nov 2026).
 *
 * `page.goto("/stages?bust=…")` got its headers (200, 297 ms) and the body never finished, for
 * about 30 s, with no event anywhere (5 Nov, 14 Nov, 27 Nov). The artifacts could not tell a server
 * that was slow to finish rendering from a runner that stalled. `coverage.ts` wraps every page's
 * `goto` and `reload`; each now runs under `watchNavigation`, which, when one is still pending after
 * `E2E_GOTO_WATCHDOG_MS` (default 10 s; a healthy goto is well under 2 s), LOOKS ONCE and writes:
 *
 *   - the URL and the time of each document response's headers, with its status;
 *   - whether the page's main thread answers (`page.evaluate`, bounded);
 *   - on Chromium, the bytes the browser receives for the next 2 s (a body trickling in is a server
 *     streaming; none at all is a server waiting or a browser that is not reading);
 *   - the server's own lines from the window, from the slow-request log the test server writes
 *     (`scripts/ci/slow-request-log.cjs`): "no line for this request" and "OPEN, headers sent, bytes
 *     not moving" name different causes.
 *
 * IT LOGS ONLY. It never throws, never cancels, never changes a timeout or what the goto waits for;
 * the goto's own result (or its own error) is returned exactly as it was. A goto that returns in time
 * costs one timer and one `response` listener.
 */
const nodeRequire = createRequire(`${process.cwd()}/package.json`);
const slowLog = nodeRequire("./scripts/ci/slow-request-log.cjs") as { logFile: () => string };

const after = () => {
  const n = Number(process.env.E2E_GOTO_WATCHDOG_MS);
  return Number.isFinite(n) && n > 0 ? n : 10_000;
};

const bounded = <T,>(p: Promise<T>, ms: number): Promise<T | "no answer"> =>
  Promise.race([p, new Promise<"no answer">((r) => setTimeout(() => r("no answer"), ms))]).catch(() => "no answer" as const);

/** The server's lines (ISO-stamped) from `sinceMs` on. Never throws. */
export function serverLinesSince(sinceMs: number, file: string = slowLog.logFile()): string[] {
  try {
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => {
        const t = Date.parse(line.slice(0, 24));
        return Number.isFinite(t) && t >= sinceMs;
      })
      .slice(-30);
  } catch {
    return [];
  }
}

async function bytesForTwoSeconds(page: Page): Promise<string> {
  if (page.context().browser()?.browserType().name() !== "chromium") return "bytes: only measured on Chromium";
  let session: Awaited<ReturnType<ReturnType<Page["context"]>["newCDPSession"]>> | undefined;
  try {
    session = await page.context().newCDPSession(page);
    let got = 0;
    let chunks = 0;
    session.on("Network.dataReceived", (e: { dataLength: number }) => {
      got += e.dataLength;
      chunks += 1;
    });
    await session.send("Network.enable");
    await new Promise((r) => setTimeout(r, 2_000));
    return `bytes the browser received in the next 2 s: ${got} in ${chunks} chunks`;
  } catch (e) {
    return `bytes: not measured (${String(e).slice(0, 80)})`;
  } finally {
    await session?.detach().catch(() => undefined);
  }
}

/**
 * The page's state from OUTSIDE its main thread (30 Nov 2026: two gotos hung a whole test timeout with an
 * unresponsive old document). Page.getFrameTree and ServiceWorker are answered by the browser process, so
 * they still answer on a frozen renderer; Runtime.evaluate is the one that does not, and is bounded at 2 s.
 * Every step is bounded and wrapped: it can never hang or fail the test.
 */
async function navigationState(page: Page, pending: Map<unknown, PendingRequest & { startedAt: number }>): Promise<Parameters<typeof formatNavigationState>[0]> {
  const now = Date.now();
  const state: Parameters<typeof formatNavigationState>[0] = {
    mainFrameUrl: null,
    evaluate: null,
    evaluateMs: 2_000,
    pending: [...pending.values()].map((r) => ({ url: r.url, method: r.method, ageMs: now - r.startedAt })),
    workers: null,
  };
  const chromium = page.context().browser()?.browserType().name() === "chromium";
  let session: Awaited<ReturnType<ReturnType<Page["context"]>["newCDPSession"]>> | undefined;
  try {
    if (chromium) session = await bounded(page.context().newCDPSession(page), 3_000).then((s) => (s === "no answer" ? undefined : s));
    if (session) {
      const tree = await bounded(session.send("Page.getFrameTree") as Promise<{ frameTree: { frame: { url: string; unreachableUrl?: string } } }>, 3_000);
      if (tree !== "no answer") {
        state.mainFrameUrl = tree.frameTree.frame.url;
        state.unreachableUrl = tree.frameTree.frame.unreachableUrl;
      }
      const versions: WorkerVersion[] = [];
      session.on("ServiceWorker.workerVersionUpdated", (e: { versions: Array<{ scriptURL?: string; status?: string; runningStatus?: string }> }) => {
        for (const v of e.versions) versions.push({ url: v.scriptURL, status: v.status, runningStatus: v.runningStatus });
      });
      if ((await bounded(session.send("ServiceWorker.enable"), 2_000)) !== "no answer") {
        await new Promise((r) => setTimeout(r, 500));
        state.workers = versions;
      }
    } else state.mainFrameUrl = page.url();
    const t = Date.now();
    let value: string | null = null;
    if (session) {
      const answer = await bounded(session.send("Runtime.evaluate", { expression: "`${location.href} ${document.readyState}`", returnByValue: true }) as Promise<{ result?: { value?: string } }>, 2_000);
      value = answer === "no answer" ? null : (answer.result?.value ?? null);
    } else {
      const answer = await bounded(page.evaluate(() => `${location.href} ${document.readyState}`), 2_000);
      value = answer === "no answer" ? null : answer;
    }
    state.evaluateMs = Date.now() - t;
    state.evaluate = value;
  } catch {
    /* observe only */
  } finally {
    await Promise.race([session?.detach().catch(() => undefined), new Promise((r) => setTimeout(r, 2_000))]);
  }
  return state;
}

/**
 * A TEST THAT FAILED ON A PAGE THAT HAD STOPPED (1 Jan 2027). A press waited 420 s on a page that drew nothing and asked for
 * nothing (organizer-scramble, "Net"), and only a press wrapped in `clickAndExplain` would have said why. So every failed
 * test looks once at the pages it still has open: a page that answers costs one question, one that does not is asked from
 * outside what it is doing (`stallCdp`). It logs only, is bounded, and runs after the test is already red.
 */
export async function lookAfterFailure(pages: readonly Page[], title: string): Promise<void> {
  for (const page of pages) {
    if (page.isClosed()) continue;
    const alive = await bounded(page.evaluate(() => performance.now()), 5_000);
    if (alive !== "no answer") continue;
    const lines = await bounded(stallCdp(page), 15_000);
    const said = lines === "no answer" ? [`${STALL_CDP_PREFIX} stall probe: no answer in 15 s`] : lines;
    console.log(noQuery([`${new Date().toISOString()} [frozen page] "${title}" failed and its page does not answer, at ${page.url()}`, ...said].join("\n")));
  }
}

/**
 * Run `run` (a `goto` or a `reload`) and, if it is still pending after the threshold, say what is
 * going on. Returns whatever `run` returns; rethrows whatever it throws.
 *
 * Since 30 Nov 2026 the same look, plus the CDP probe (`navigationState`, and `stallCdp` when the
 * old document does not answer), is taken once at the threshold and once more if the navigation FAILS
 * (the config's `navigationTimeout`, `e2e/stall-cdp-format.ts`), then the error is rethrown unchanged.
 */
export async function watchNavigation<T>(page: Page, what: string, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const pending = new Map<unknown, PendingRequest & { startedAt: number }>();
  const onRequest = (r: { url(): string; method(): string }) => pending.set(r, { url: r.url(), method: r.method(), ageMs: 0, startedAt: Date.now() });
  const onDone = (r: unknown) => void pending.delete(r);
  page.on("request", onRequest);
  page.on("requestfinished", onDone);
  page.on("requestfailed", onDone);
  const probed = { threshold: false, failed: false };
  async function probe(failed: boolean): Promise<void> {
    const reason = probeReason({ waitedMs: Date.now() - started, thresholdMs: after(), failed, alreadyProbed: failed ? probed.failed : probed.threshold });
    if (!reason || page.isClosed()) return;
    probed[reason] = true;
    const state = await navigationState(page, pending);
    const lines = formatNavigationState(state, reason);
    if (state.evaluate === null) lines.push(...(await bounded(stallCdp(page), 15_000).then((l) => (l === "no answer" ? [`${STALL_CDP_PREFIX} stall probe: no answer in 15 s`] : l))));
    console.log(noQuery(`${new Date().toISOString()} [goto-watchdog] ${what}\n${lines.join("\n")}`));
  }
  const headers: string[] = [];
  const onResponse = (r: { url(): string; status(): number; request(): { isNavigationRequest(): boolean; frame(): unknown } }) => {
    try {
      if (r.request().isNavigationRequest() && r.request().frame() === page.mainFrame()) headers.push(`+${Date.now() - started} ms ${r.status()} ${r.url().slice(0, 140)}`);
    } catch {
      /* observe only */
    }
  };
  page.on("response", onResponse);
  const timer = setTimeout(() => {
    void look().catch(() => undefined);
  }, after());

  async function look(): Promise<void> {
    const waited = Date.now() - started;
    const lines = [`${new Date().toISOString()} [goto-watchdog] ${what} still pending after ${waited} ms (started ${new Date(started).toISOString()}), page at ${page.isClosed() ? "(closed)" : page.url()}`];
    lines.push(headers.length ? `  document responses: ${headers.join(" | ")}` : "  document responses: none yet (no headers from the server)");
    if (!page.isClosed()) {
      const alive = await bounded(page.evaluate(() => `${document.readyState} at page clock ${Math.round(performance.now())} ms`), 3_000);
      lines.push(alive === "no answer" ? "  page.evaluate: no answer in 3 s (the old document is not answering: busy, mid-navigation or hung)" : `  page.evaluate answers: ${alive}`);
      lines.push(`  ${await bounded(bytesForTwoSeconds(page), 5_000)}`);
    }
    const server = serverLinesSince(started - 1_000);
    lines.push(server.length ? `  server's own lines since ${new Date(started - 1_000).toISOString()}:\n    ${server.join("\n    ")}` : "  server's own lines in this window: none (a request this slow would have an OPEN line after the server's threshold; none means it was not open there, or the log is off)");
    console.log(noQuery(lines.join("\n")));
    await probe(false);
  }

  try {
    return await run();
  } catch (e) {
    // The navigation failed (the config's navigationTimeout, a hang cut short): say what the page is doing, then rethrow it untouched.
    await bounded(probe(true), 20_000);
    throw e;
  } finally {
    clearTimeout(timer);
    page.off("response", onResponse);
    page.off("request", onRequest);
    page.off("requestfinished", onDone);
    page.off("requestfailed", onDone);
    const took = Date.now() - started;
    if (took >= after()) console.log(`${new Date().toISOString()} [goto-watchdog] ${noQuery(what)} finished after ${took} ms`);
  }
}
