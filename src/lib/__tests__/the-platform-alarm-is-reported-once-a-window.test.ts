import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { RATE_LIMITS } from "@/lib/domain/rate-limit";

/**
 * B78: when the platform alarm trips, `guessGate` says so to the error reporter ONCE per window
 * (`reportRateLimitFault("rate-limit-alarm", <lane's alarm kind>)`), not once per request, and says
 * nothing while the alarm has not tripped. The console line is pinned in
 * `eight-character-codes-share-one-bucket.test.ts`; the "rate-limit-unavailable" report in
 * `a-fault-report-is-flushed.test.ts`; this file pins the report itself.
 */
const limiter = vi.hoisted(() => ({
  alarmAllowed: true,
  report: vi.fn(async () => {}),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("@/lib/guest-auth", () => ({ choosePlayerViewCookie: async () => {}, setGuestCookie: async () => {} }));
vi.mock("@/lib/services/tournament", () => ({ settingsOf: () => ({}) }));
vi.mock("@/lib/services/group-keeping", () => ({ roundTeeSheet: async () => null, otherRoundsTeeGroups: async () => [] }));
vi.mock("@/lib/services/player-link", () => ({ passForCode: async () => null, recordOpen: async () => ({ newBrowser: false }) }));
vi.mock("@/lib/services/registration", () => ({ entryLinkIsOpen: async () => false }));
vi.mock("@/lib/services/known-device", () => ({ deviceValueHere: async () => "" }));
vi.mock("@/lib/services/action-shared", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
  clearRateLimit: async () => {},
  reportRateLimitFault: limiter.report,
  // The client's own budget and the slow pace always let through; only the alarm is steered.
  clientGuessGate: async (kind: string) => ({
    decision: { allowed: kind.endsWith("-alarm") ? limiter.alarmAllowed : true, unavailable: false, message: "zz-refused" },
    succeeded: async () => {},
  }),
}));

import { guessGate } from "@/lib/services/code-door";

const HOUR = RATE_LIMITS["eight-char-alarm"].windowMs;
// Mid-window, so a few minutes later is still the same hourly bucket.
const T0 = Math.floor(Date.UTC(2026, 11, 5, 10, 0, 0) / HOUR) * HOUR + 10 * 60_000;

describe("the platform alarm is reported once a window, per shape", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    limiter.report.mockClear();
    limiter.alarmAllowed = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("CONTROL: under the threshold, nothing is reported", async () => {
    vi.setSystemTime(T0);
    for (let i = 0; i < 3; i++) await guessGate("eight", "zz-client");
    expect(limiter.report).not.toHaveBeenCalled();
  });

  it("a tripped alarm reports 'rate-limit-alarm' with the lane's kind once, not again inside the same window", async () => {
    vi.setSystemTime(T0);
    limiter.alarmAllowed = false;
    await guessGate("eight", "zz-client");
    expect(limiter.report).toHaveBeenCalledTimes(1);
    expect(limiter.report).toHaveBeenCalledWith("rate-limit-alarm", "eight-char-alarm");

    vi.setSystemTime(T0 + 20 * 60_000);
    await guessGate("eight", "zz-client");
    await guessGate("eight", "zz-other");
    expect(limiter.report).toHaveBeenCalledTimes(1);
  });

  it("the next window reports again", async () => {
    // Its own hours: the door remembers the last window it reported, across tests in this file.
    vi.setSystemTime(T0 + 10 * HOUR);
    limiter.alarmAllowed = false;
    await guessGate("eight", "zz-client");
    vi.setSystemTime(T0 + 11 * HOUR);
    await guessGate("eight", "zz-client");
    expect(limiter.report).toHaveBeenCalledTimes(2);
  });

  it("each shape is reported on its own, under its own kind", async () => {
    vi.setSystemTime(T0 + 3 * HOUR);
    limiter.alarmAllowed = false;
    await guessGate("twelve", "zz-client");
    await guessGate("twelve", "zz-client");
    expect(limiter.report.mock.calls).toEqual([["rate-limit-alarm", "player-link-alarm"]]);
    await guessGate("eight", "zz-client");
    expect(limiter.report).toHaveBeenCalledTimes(2);
    expect(limiter.report).toHaveBeenLastCalledWith("rate-limit-alarm", "eight-char-alarm");
  });
});
