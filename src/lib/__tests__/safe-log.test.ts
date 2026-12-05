import { afterEach, describe, expect, it, vi } from "vitest";
import { faultLine, logFault, providerIds } from "../safe-log";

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

  it("shows the error's own name when it differs from the class (a timeout is not an abort)", () => {
    const timeout = new DOMException("The operation timed out for zz@example.invalid", "TimeoutError");
    expect(faultLine("t", timeout)).toBe("[t] DOMException TimeoutError");
    expect(faultLine("t", new DOMException("aborted", "AbortError"))).toBe("[t] DOMException AbortError");
    // A name that is free text is not printed.
    const odd = new Error("x");
    odd.name = "zz pat at example.invalid";
    expect(faultLine("t", odd)).toBe("[t] Error");
  });

  it("shows a network code from the error or its cause, and nothing else of the cause", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432 user zz@example.invalid"), {
      code: "ECONNREFUSED",
    });
    expect(faultLine("t", refused)).toBe("[t] Error ECONNREFUSED");
    const fetchFailed = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect to zz-host.example.invalid"), { code: "UND_ERR_CONNECT_TIMEOUT" }),
    });
    expect(faultLine("t", fetchFailed)).toBe("[t] TypeError UND_ERR_CONNECT_TIMEOUT");
    expect(faultLine("t", Object.assign(new Error("x"), { code: "zz-free-text-code-123456" }))).toBe("[t] Error");
    expect(faultLine("t", Object.assign(new Error("x"), { errorCode: "P1001" }))).toBe("[t] Error P1001");
  });

  it("never reads the stack or a Prisma meta", () => {
    const err = Object.assign(new PrismaClientKnownRequestError("m"), { meta: { target: ["email"], value: "zz@example.invalid" } });
    err.stack = "Error: zz@example.invalid\n at secret.ts";
    const line = faultLine("t", err);
    expect(line).toBe("[t] PrismaClientKnownRequestError P2002");
    expect(line).not.toMatch(/zz@|secret|email/);
  });

  it("carries Stripe's statusCode and requestId, and the webhook's event id and type, and nothing else", () => {
    const stripeError = Object.assign(new Error("No such customer: cus_zz, email zz@example.invalid"), {
      statusCode: 404,
      requestId: "req_zzABC123",
      code: "resource_missing",
      raw: { message: "zz@example.invalid" },
    });
    expect(faultLine("billing: stripe portal failed", stripeError, providerIds(stripeError))).toBe(
      "[billing: stripe portal failed] Error statusCode=404 requestId=req_zzABC123",
    );
    expect(faultLine("w", stripeError, { eventId: "evt_zz1", eventType: "invoice.paid", ...providerIds(stripeError) })).toBe(
      "[w] Error eventId=evt_zz1 eventType=invoice.paid statusCode=404 requestId=req_zzABC123",
    );
    expect(providerIds({ statusCode: "404", requestId: 7 })).toEqual({ statusCode: undefined, requestId: undefined });
    expect(providerIds(null)).toEqual({ statusCode: undefined, requestId: undefined });
  });

  it("keeps only a Prisma-shaped code, and a fixed word for a provider's plain object", () => {
    expect(faultLine("t", { name: "validation_error", message: "to zz@example.invalid", code: "ECONNREFUSED" })).toBe(
      "[t] validation_error ECONNREFUSED",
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
