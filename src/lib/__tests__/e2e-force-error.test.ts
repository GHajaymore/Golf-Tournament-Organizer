import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * THE CUE FOR A SCREEN THAT THROWS IS CLOSED UNLESS THE SERVER WAS GIVEN A KEY.
 * Only playwright.config.ts gives one; no deployment does.
 */
let sent: string | null = null;
let at: string | null = null;
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => (name === "x-e2e-force-error-at" ? at : sent) }),
}));

import { throwWhenTheTestAsks } from "@/lib/e2e-force-error";

describe("throwWhenTheTestAsks", () => {
  const before = process.env.E2E_FORCE_ERROR_KEY;
  beforeEach(() => {
    sent = null;
    at = null;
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

  it("throws in the layouts by default and in the segment under them only when asked 'inside'", async () => {
    process.env.E2E_FORCE_ERROR_KEY = "zz-key";
    sent = "zz-key";
    await expect(throwWhenTheTestAsks("outside")).rejects.toThrow("zz-forced-error");
    await expect(throwWhenTheTestAsks("inside")).resolves.toBeUndefined();
    at = "inside";
    await expect(throwWhenTheTestAsks("outside")).resolves.toBeUndefined();
    await expect(throwWhenTheTestAsks("inside")).rejects.toThrow("zz-forced-error");
    sent = "zz-other";
    await expect(throwWhenTheTestAsks("inside")).resolves.toBeUndefined();
  });

  it("does nothing when the key is empty and the header is empty", async () => {
    process.env.E2E_FORCE_ERROR_KEY = "";
    sent = "";
    await expect(throwWhenTheTestAsks()).resolves.toBeUndefined();
  });

  it("does nothing on any Vercel deployment, even with the key set and the header sent", async () => {
    const vercel = process.env.VERCEL;
    process.env.E2E_FORCE_ERROR_KEY = "zz-key";
    process.env.VERCEL = "1";
    sent = "zz-key";
    try {
      await expect(throwWhenTheTestAsks()).resolves.toBeUndefined();
    } finally {
      if (vercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = vercel;
    }
  });

  it("no workflow sets the cue's key", () => {
    const dir = join(process.cwd(), ".github", "workflows");
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
    expect(files.length, "no workflow files found: the sweep would pass on nothing").toBeGreaterThan(0);
    for (const f of files) {
      expect(readFileSync(join(dir, f), "utf8"), `${f} must never set the cue`).not.toContain("E2E_FORCE_ERROR_KEY");
    }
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
