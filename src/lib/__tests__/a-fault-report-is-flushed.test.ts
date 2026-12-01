import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, stripComments } from "./source";

/**
 * B164: a report of a caught fault must be FLUSHED before the serverless function can be frozen.
 * `reportFault` (src/lib/error-report.ts) is the one way; the limiter's report goes through it.
 */
const sentry = vi.hoisted(() => ({
  order: [] as string[],
  captureMessage: vi.fn(),
  flush: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => ({
  captureMessage: (...a: unknown[]) => {
    sentry.order.push("capture");
    sentry.captureMessage(...a);
  },
  flush: async (...a: unknown[]) => {
    sentry.order.push("flush");
    sentry.flush(...a);
    return true;
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ fingerprint: (s: string) => s }));

import { reportFault, FLUSH_TIMEOUT_MS } from "@/lib/error-report";
import { reportRateLimitFault } from "@/lib/rate-limit";

describe("a fault report is flushed before the function can end", () => {
  beforeEach(() => {
    sentry.order.length = 0;
    sentry.captureMessage.mockClear();
    sentry.flush.mockClear();
    process.env.SENTRY_DSN = "https://key@example.invalid/1";
  });
  afterEach(() => {
    delete process.env.SENTRY_DSN;
  });

  it("reportFault captures, then awaits a flush of 2 s or less", async () => {
    await reportFault("zz-test", { tags: { fault: "zz" } });
    expect(sentry.order).toEqual(["capture", "flush"]);
    const t = sentry.flush.mock.calls[0][0] as number;
    expect(t).toBe(FLUSH_TIMEOUT_MS);
    expect(t).toBeLessThanOrEqual(2000);
  });

  it("the limiter's report goes through the flushing route", async () => {
    await reportRateLimitFault("rate-limit-unavailable", "signin", new Error("down"));
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    expect(sentry.flush).toHaveBeenCalledTimes(1);
    expect(sentry.order).toEqual(["capture", "flush"]);
  });

  it("a flush that throws never breaks the caller", async () => {
    sentry.flush.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    await expect(reportFault("zz-test", { tags: {} })).resolves.toBeUndefined();
  });

  it("nothing else in src captures a report by hand without the helper", () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        if (n === "__tests__" || n === "node_modules") return [];
        return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
      });
    const offenders = walk(join(process.cwd(), "src"))
      .filter((p) => !/error-report\.ts$/.test(p))
      .filter((p) => /\.captureMessage\(|\.captureException\(/.test(stripComments(readFileSync(p, "utf8"))))
      .map((p) => p.replace(process.cwd(), ""));
    expect(offenders, "capture a fault through reportFault (src/lib/error-report.ts): it flushes").toEqual([]);
    // control: the helper itself does capture and flush
    expect(readSource("src", "lib", "error-report.ts")).toMatch(/captureMessage[\s\S]*await Sentry\.flush/);
  });
});
