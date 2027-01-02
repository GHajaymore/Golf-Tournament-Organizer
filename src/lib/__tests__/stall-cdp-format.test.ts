import { describe, expect, it } from "vitest";
import { busiestRendererPct, stallVerdict, formatCdpFailure, formatFrames, formatMetricsDelta, formatNavigationState, formatProcessCpu, isRetryableGotoError, navigationTimeoutMs, noQuery, NAVIGATION_TIMEOUT_DEFAULT_MS, probeReason, STALL_CDP_PREFIX } from "../../../e2e/stall-cdp-format";
import { readSource } from "./source";

describe("goto hang probe (30 Nov 2026)", () => {
  it("bounds a navigation at 30 s unless told otherwise, and ignores a nonsense override", () => {
    expect(NAVIGATION_TIMEOUT_DEFAULT_MS).toBe(30_000);
    expect(navigationTimeoutMs(undefined)).toBe(30_000);
    expect(navigationTimeoutMs("45000")).toBe(45_000);
    for (const bad of ["", "0", "-5", "abc", "NaN"]) expect(navigationTimeoutMs(bad)).toBe(30_000);
  });

  it("probes once past the threshold, and on failure, never twice for the same reason", () => {
    const base = { thresholdMs: 10_000, failed: false, alreadyProbed: false };
    expect(probeReason({ ...base, waitedMs: 9_999 })).toBeNull();
    expect(probeReason({ ...base, waitedMs: 10_000 })).toBe("threshold");
    expect(probeReason({ ...base, waitedMs: 300, failed: true })).toBe("failed");
    expect(probeReason({ ...base, waitedMs: 20_000, alreadyProbed: true })).toBeNull();
    expect(probeReason({ ...base, waitedMs: 20_000, failed: true, alreadyProbed: true })).toBeNull();
  });

  it("says a frozen old document, the oldest pending request first, and the worker", () => {
    const out = formatNavigationState(
      {
        mainFrameUrl: "http://localhost:3000/stages",
        evaluate: null,
        evaluateMs: 2000,
        pending: [{ url: "http://x/new", method: "GET", ageMs: 5 }, { url: "http://x/old", method: "POST", ageMs: 9000 }],
        workers: [{ url: "http://x/sw.js", status: "activated", runningStatus: "running" }],
      },
      "failed",
    ).join("\n");
    expect(out).toContain("the navigation failed or timed out");
    expect(out).toContain("main frame: http://localhost:3000/stages");
    expect(out).toContain("old document: NOT alive");
    expect(out.indexOf("POST http://x/old open 9000 ms")).toBeLessThan(out.indexOf("GET http://x/new"));
    expect(out).toContain("service worker: http://x/sw.js status=activated running=running");
  });

  it("says alive, no pending requests and no worker when that is so", () => {
    const out = formatNavigationState({ mainFrameUrl: null, evaluate: "http://x/ complete", evaluateMs: 12, pending: [], workers: [] }, "threshold").join("\n");
    expect(out).toContain("main frame: not readable");
    expect(out).toContain("old document: alive, Runtime.evaluate answered in 12 ms");
    expect(out).toContain("pending requests: none");
    expect(out).toContain("service worker: none registered");
    expect(formatNavigationState({ mainFrameUrl: "u", evaluate: "x", evaluateMs: 1, pending: [], workers: null }, "threshold").join("\n")).toContain("service worker: not readable");
  });

  it("prints no query string or fragment from any URL, keeps the path, and leaves frame numbers alone", () => {
    expect(noQuery("goto http://localhost:3000/verify?code=482913&email=a@example.invalid#top | 200")).toBe("goto http://localhost:3000/verify | 200");
    expect(noQuery("page at http://x/dashboard?bust=1")).toBe("page at http://x/dashboard");
    expect(noQuery("stall-cdp:   #0 spin http://x/a.js:1:5")).toBe("stall-cdp:   #0 spin http://x/a.js:1:5");
    const out = noQuery(formatNavigationState({ mainFrameUrl: "http://x/stages?token=SECRET", unreachableUrl: "http://x/u?t=SECRET", evaluate: "http://x/s?c=SECRET complete", evaluateMs: 3, pending: [{ url: "http://x/api?k=SECRET", method: "GET", ageMs: 1 }], workers: [] }, "failed").join("\n"));
    expect(out).not.toContain("SECRET");
    expect(out).toContain("http://x/stages");
  });

  it("retries only an interrupted navigation: a timeout and ERR_ABORTED are findings, never retried", () => {
    expect(isRetryableGotoError(new Error("page.goto: Navigation to x is interrupted by another navigation to y"))).toBe(true);
    expect(isRetryableGotoError(new Error("page.goto: NS_BINDING_ABORTED"))).toBe(true);
    expect(isRetryableGotoError(new Error("page.goto: Timeout 30000ms exceeded."))).toBe(false);
    expect(isRetryableGotoError(new Error("page.goto: net::ERR_ABORTED; maybe frame was detached?"))).toBe(false);
    expect(isRetryableGotoError(new Error("page.goto: net::ERR_CONNECTION_REFUSED"))).toBe(false);
    expect(readSource("e2e/coverage.ts")).toContain("isRetryableGotoError(e)");
    // reload gets the same narrow retry (Firefox NS_BINDING_ABORTED, team-cup.spec.ts, nightly 48358925027)
    expect(readSource("e2e/coverage.ts")).toContain("retryingAbort(() => watchNavigation(page, `reload ");
    expect(readSource("e2e/coverage.ts")).toContain("retryingAbort(() => watchNavigation(page, `goto ");
    expect(readSource("e2e/goto-watchdog.ts")).toContain("noQuery(");
  });

  it("the config sets the bound from that one function, and the watchdog calls the one #1268 probe", () => {
    expect(readSource("playwright.config.ts")).toContain("navigationTimeout: navigationTimeoutMs(");
    const watchdog = readSource("e2e/goto-watchdog.ts");
    expect(watchdog).toContain("stallCdp(page)");
    expect(watchdog).toContain("probe(true)");
  });

  it("every failed test looks once at the pages it still has open, whichever context they are in", () => {
    const fixture = readSource("e2e/coverage.ts");
    expect(fixture).toContain("if (testInfo.status !== testInfo.expectedStatus) await lookAfterFailure(");
    expect(fixture).toContain("context.browser()?.contexts()");
    expect(fixture.indexOf("await use(context);"), "the look comes after the test, not before it").toBeLessThan(fixture.indexOf("await lookAfterFailure("));
  });
});

describe("stall-cdp formatting (B112)", () => {
  it("names the top frames, 1-based, and caps the list", () => {
    const frames = Array.from({ length: 10 }, (_, i) => ({ functionName: i === 0 ? "spin" : "", url: "http://x/app.js", lineNumber: i, columnNumber: 4 }));
    const out = formatFrames(frames, 3);
    expect(out[0]).toContain("10 frame(s)");
    expect(out[1]).toBe(`${STALL_CDP_PREFIX}   #0 spin http://x/app.js:1:5`);
    expect(out[2]).toContain("(anonymous)");
    expect(out.at(-1)).toContain("7 more frame(s)");
    expect(out.every((l) => l.startsWith(STALL_CDP_PREFIX))).toBe(true);
  });

  it("says so when paused with no frames", () => {
    expect(formatFrames([])[0]).toContain("no call frames");
  });

  it("shows climbing counts as a delta and flags a missing metric", () => {
    const a = [{ name: "LayoutCount", value: 100 }, { name: "ScriptDuration", value: 1.5 }, { name: "Other", value: 9 }];
    const b = [{ name: "LayoutCount", value: 4100 }, { name: "ScriptDuration", value: 1.5 }];
    const out = formatMetricsDelta(a, b, 1000);
    expect(out).toContain(`${STALL_CDP_PREFIX}   LayoutCount: 100 -> 4100 (+4000)`);
    expect(out).toContain(`${STALL_CDP_PREFIX}   ScriptDuration: 1.5 -> 1.5 (+0)`);
    expect(out).toContain(`${STALL_CDP_PREFIX}   TaskDuration: not reported`);
    expect(out.join("\n")).not.toContain("Other");
  });

  it("turns cumulative renderer CPU into a rate and ignores other processes", () => {
    const out = formatProcessCpu(
      [{ type: "renderer", id: 7, cpuTime: 10 }, { type: "browser", id: 1, cpuTime: 5 }],
      [{ type: "renderer", id: 7, cpuTime: 10.98 }, { type: "browser", id: 1, cpuTime: 6 }],
      1000,
    );
    expect(out.join("\n")).toContain("renderer pid 7: 0.98 s CPU in 1000 ms (98% of one core");
    expect(out.join("\n")).not.toContain("browser");
    expect(formatProcessCpu([], [], 1000)[0]).toContain("no renderer rows");
  });

  it("reports a second sample that never answered as data, not as missing", () => {
    const out = formatMetricsDelta([{ name: "LayoutCount", value: 5 }], [], 1000);
    expect(out).toContain(`${STALL_CDP_PREFIX}   LayoutCount: 5 -> no answer (the page was blocked again after resuming)`);
  });

  it("gives the verdict matrix: frames name JS, otherwise CPU separates a native loop from a hang", () => {
    const frames = [{ functionName: "spin", url: "http://x/a.js", lineNumber: 2 }];
    expect(stallVerdict({ frames, busiestRendererPct: 3 })).toContain("JS spin");
    expect(stallVerdict({ frames, busiestRendererPct: 3 })).toContain("spin http://x/a.js:3");
    expect(stallVerdict({ frames: null, busiestRendererPct: 98 })).toContain("native loop");
    expect(stallVerdict({ frames: null, busiestRendererPct: 1 })).toContain("blocked or frozen");
    expect(stallVerdict({ frames: null, busiestRendererPct: 30 })).toContain("inconclusive");
    expect(stallVerdict({ frames: null, busiestRendererPct: null })).toContain("inconclusive");
  });

  it("takes the busiest renderer's percentage", () => {
    const a = [{ type: "renderer", id: 1, cpuTime: 1 }, { type: "renderer", id: 2, cpuTime: 1 }];
    const b = [{ type: "renderer", id: 1, cpuTime: 1.1 }, { type: "renderer", id: 2, cpuTime: 1.95 }];
    expect(busiestRendererPct(a, b, 1000)).toBe(95);
    expect(busiestRendererPct([], [], 1000)).toBeNull();
  });

  it("keeps a failure on one prefixed line", () => {
    const l = formatCdpFailure("Debugger.pause", "boom\n  at x");
    expect(l).toBe(`${STALL_CDP_PREFIX} Debugger.pause: boom at x`);
  });
});
