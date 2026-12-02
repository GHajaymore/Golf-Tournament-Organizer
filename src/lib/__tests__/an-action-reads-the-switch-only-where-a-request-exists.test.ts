import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * AN ACTION READS "IS THIS SCREEN SHOWN" ONLY WHERE A REQUEST EXISTS (R4c, QA gate d).
 *
 * `screensShownForAction` answers "none shown" when `headers()` says there is no request (an audit or a script calling the
 * action directly), and lets every OTHER error out, so a real session or database fault can never quietly turn a redesigned
 * screen off for somebody.
 */

const asked = vi.hoisted(() => ({ headers: async (): Promise<Headers> => new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: () => asked.headers() }));

import { screensShownForAction, outsideARequest } from "@/lib/services/screens-shown";

beforeEach(() => {
  asked.headers = async () => new Headers();
});

describe("screensShownForAction", () => {
  it("outside a request: none is shown", async () => {
    asked.headers = async () => {
      throw new Error("`headers` was called outside a request scope. Read more: https://nextjs.org/docs");
    };
    expect([...(await screensShownForAction({ email: "a@example.invalid" }))]).toEqual([]);
  });

  it("in a build preview request: the redesigned Rounds is shown", async () => {
    asked.headers = async () => new Headers({ "x-search": "?stepper=1&build=1" });
    expect((await screensShownForAction({ email: "a@example.invalid" })).has("rounds")).toBe(true);
  });

  it("any other error propagates, and is not read as the switch being off", async () => {
    asked.headers = async () => {
      throw new Error("the session store is unreachable");
    };
    await expect(screensShownForAction({ email: "a@example.invalid" })).rejects.toThrow("the session store is unreachable");
  });

  it("names only the no-request errors", () => {
    expect(outsideARequest(new Error("`headers` was called outside a request scope."))).toBe(true);
    expect(outsideARequest(new Error("connection refused"))).toBe(false);
    expect(outsideARequest("not an error")).toBe(false);
  });
});
