import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readSource } from "./source";

/**
 * THE CUE FOR A SCREEN THAT THROWS IS CLOSED UNLESS THE SERVER WAS GIVEN A KEY.
 * Only playwright.config.ts gives one; no deployment does.
 */
let sent: string | null = null;
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => sent }) }));

import { throwWhenTheTestAsks } from "@/lib/e2e-force-error";

describe("throwWhenTheTestAsks", () => {
  const before = process.env.E2E_FORCE_ERROR_KEY;
  beforeEach(() => {
    sent = null;
  });
  afterEach(() => {
    if (before === undefined) delete process.env.E2E_FORCE_ERROR_KEY;
    else process.env.E2E_FORCE_ERROR_KEY = before;
  });

  it("does nothing on a server with no key, whatever the request sends", async () => {
    delete process.env.E2E_FORCE_ERROR_KEY;
    sent = "anything";
    await expect(throwWhenTheTestAsks()).resolves.toBeUndefined();
    sent = "";
    await expect(throwWhenTheTestAsks()).resolves.toBeUndefined();
  });

  it("does nothing when the key is set and the request does not carry it", async () => {
    process.env.E2E_FORCE_ERROR_KEY = "zz-key";
    sent = null;
    await expect(throwWhenTheTestAsks()).resolves.toBeUndefined();
    sent = "zz-other";
    await expect(throwWhenTheTestAsks()).resolves.toBeUndefined();
  });

  it("throws only when the key is set and the request carries it", async () => {
    process.env.E2E_FORCE_ERROR_KEY = "zz-key";
    sent = "zz-key";
    await expect(throwWhenTheTestAsks()).rejects.toThrow("zz-forced-error");
  });

  it("only the Playwright config hands a server the key", () => {
    const config = readSource("playwright.config.ts");
    expect(config).toContain("E2E_FORCE_ERROR_KEY");
    for (const f of ["next.config.mjs", "vercel.json"]) {
      let text = "";
      try {
        text = readSource(f);
      } catch {
        /* the file may not exist */
      }
      expect(text, `${f} must never set the cue`).not.toContain("E2E_FORCE_ERROR_KEY");
    }
  });
});
