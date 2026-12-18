import { describe, it, expect } from "vitest";
import type { BrowserContext, Page } from "@playwright/test";
import { recordCoverage } from "../../../e2e/coverage";

/**
 * The reload retry of e2e/coverage.ts (#1702) is NARROW: only the two navigation-abort errors are
 * repeated, and at most twice. A test that only reads the source for the helper's name cannot tell
 * a narrow retry from a retry-everything one, so this drives the real wrapper with a fake page whose
 * reload fails as told, and counts the calls.
 */
function wrappedPage(reload: () => Promise<unknown>) {
  const handlers: Record<string, (...a: unknown[]) => void> = {};
  const page = {
    reload,
    goto: async () => null,
    on: (event: string, fn: (...a: unknown[]) => void) => {
      handlers[event] = fn;
    },
    off: () => undefined,
    url: () => "http://localhost:3000/zz-reload",
    isClosed: () => true, // the watchdog's failure look is skipped; it only logs
    mainFrame: () => ({}),
    waitForLoadState: async () => undefined,
  };
  const context = { pages: () => [page], on: () => undefined } as unknown as BrowserContext;
  recordCoverage(context);
  return page as unknown as Page;
}

const ABORT = "page.reload: Navigation to http://localhost:3000/zz is interrupted by another navigation to http://localhost:3000/zz2";

describe("page.reload retries a navigation abort, and nothing else", () => {
  it("a reload error that is not the abort fails at once, with no second attempt", async () => {
    for (const message of ["page.reload: Timeout 30000ms exceeded.", "page.reload: net::ERR_CONNECTION_REFUSED", "page.reload: net::ERR_ABORTED; maybe frame was detached?"]) {
      let calls = 0;
      const page = wrappedPage(async () => {
        calls += 1;
        throw new Error(message);
      });
      await expect(page.reload()).rejects.toThrow(message);
      expect(calls, message).toBe(1);
    }
  });

  it("an abort is retried, and one that outlasts the bound (two retries, three tries) still fails", async () => {
    let calls = 0;
    const alwaysAborted = wrappedPage(async () => {
      calls += 1;
      throw new Error(ABORT);
    });
    await expect(alwaysAborted.reload()).rejects.toThrow("is interrupted by another navigation");
    expect(calls).toBe(3);
  });

  it("control: an abort that clears on the second try succeeds", async () => {
    let calls = 0;
    const page = wrappedPage(async () => {
      calls += 1;
      if (calls === 1) throw new Error(ABORT);
      return "reloaded";
    });
    await expect(page.reload()).resolves.toBe("reloaded");
    expect(calls).toBe(2);
  });
});
