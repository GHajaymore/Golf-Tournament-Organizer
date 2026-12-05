import { afterEach, describe, expect, it, vi } from "vitest";
import { faultLine, logFault } from "../safe-log";

class PrismaClientKnownRequestError extends Error {
  code = "P2002";
}

describe("logFault: tag, class, Prisma code, masked ids, nothing else", () => {
  afterEach(() => vi.restoreAllMocks());

  it("never prints the message of what was thrown", () => {
    const err = new PrismaClientKnownRequestError(
      "Unique constraint failed on the fields: (`email`) = zz-pat@example.invalid, phone +15555550123, token abc123secret",
    );
    const line = faultLine("billing: stripe checkout failed", err);
    expect(line).toBe("[billing: stripe checkout failed] PrismaClientKnownRequestError P2002");
    for (const leak of ["zz-pat", "example.invalid", "5550123", "abc123secret", "Unique constraint"]) {
      expect(line).not.toContain(leak);
    }
  });

  it("writes one string to console.error, no object", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logFault("t", new TypeError("secret zz-code 123456"));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]).toEqual(["[t] TypeError"]);
  });

  it("keeps only a Prisma-shaped code, and a fixed word for a provider's plain object", () => {
    expect(faultLine("t", { name: "validation_error", message: "to zz@example.invalid", code: "ECONNREFUSED" })).toBe(
      "[t] validation_error",
    );
    expect(faultLine("t", { name: "free text with spaces and zz@example.invalid" })).toBe("[t] Object");
    expect(faultLine("t", "a string zz@example.invalid")).toBe("[t] string");
    expect(faultLine("t", null)).toBe("[t] null");
  });

  it("masks an email and keeps ids; drops any other key", () => {
    const line = faultLine("t", new Error("x"), {
      email: "zz-pat@example.invalid",
      eventId: "ev_123",
      status: 429,
      body: "a message body with a code 998877",
      phone: "+15555550123",
    });
    expect(line).toBe("[t] Error email=z…@example.invalid eventId=ev_123 status=429");
  });
});
