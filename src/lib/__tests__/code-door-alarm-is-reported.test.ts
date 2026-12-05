import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

/**
 * B78: when the eight-character code door's platform alarm stands (300 failed opens an hour, `eight-char-alarm`),
 * the alarm is REPORTED: `guessGate` calls `reportRateLimitFault("rate-limit-alarm", ...)`, which goes through
 * `reportFault` to Sentry and is flushed. (Sentry only: no /owner screen shows it.) Nothing else pinned that call (the limiter's own "rate-limit-unavailable"
 * report is pinned in a-fault-report-is-flushed.test.ts; the figures in eight-character-codes-share-one-bucket).
 *
 * Driven through the REAL `guessGate` and the REAL limiter; only the counter row (what the database would answer),
 * Sentry and the modules the door's other doors need are replaced. The count each lane answers is the test's to set.
 * Worked from the design (Security Lead: alarm at 300 an hour, one error line a window), not from the door's code.
 */
const sentry = vi.hoisted(() => ({ captureMessage: vi.fn(), flush: vi.fn() }));
const counts = vi.hoisted(() => ({ byKey: new Map<string, number>() }));

vi.mock("@sentry/nextjs", () => ({
  captureMessage: (...a: unknown[]) => sentry.captureMessage(...a),
  flush: async (...a: unknown[]) => {
    sentry.flush(...a);
    return true;
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth", () => ({ fingerprint: (s: string) => s, getSession: async () => null }));
vi.mock("@/lib/db", () => ({
  prisma: {
    // The counter statement: its second argument is the key; the answer is the count the test set for that key.
    $queryRaw: async (_strings: unknown, key: string) => [{ count: counts.byKey.get(key) ?? 1 }],
    $executeRaw: async () => 0,
    rateLimitHit: { deleteMany: async () => ({ count: 0 }) },
  },
}));
vi.mock("@/lib/services/tournament", () => ({ settingsOf: () => ({}) }));
vi.mock("@/lib/services/group-keeping", () => ({ roundTeeSheet: async () => null, otherRoundsTeeGroups: async () => [] }));
vi.mock("@/lib/services/player-link", () => ({ passForCode: async () => null, recordOpen: async () => ({ newBrowser: false }) }));
vi.mock("@/lib/services/registration", () => ({ entryLinkIsOpen: async () => false }));
vi.mock("@/lib/guest-auth", () => ({ choosePlayerViewCookie: async () => {}, setGuestCookie: async () => {} }));
vi.mock("@/lib/services/known-device", () => ({ deviceValueHere: async () => "" }));
vi.mock("@/lib/services/action-shared", () => ({ logAudit: async () => {} }));

const HOUR = 60 * 60 * 1000;
// An hour boundary plus five minutes: inside one alarm window, and exactly one hour from the next.
const T0 = Date.UTC(2026, 11, 5, 14, 5, 0, 0);

async function load() {
  vi.resetModules();
  const door = await import("@/lib/services/code-door");
  const limiter = await import("@/lib/rate-limit");
  return { guessGate: door.guessGate, clientKeyFor: limiter.clientKeyFor };
}

/** The alarm lane's counter for `kind`'s platform bucket, set to `n` for the window `now` falls in. */
function setAlarm(clientKeyFor: (k: never, a: string, n: number) => string, kind: string, platform: string, n: number, now: number) {
  counts.byKey.set(clientKeyFor(kind as never, platform, now), n);
}

describe("the code door's platform alarm is reported to Sentry (B78)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    counts.byKey.clear();
    sentry.captureMessage.mockClear();
    sentry.flush.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.SENTRY_DSN = "https://key@example.invalid/1";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete process.env.SENTRY_DSN;
  });

  it("is NOT reported while the alarm lane allows (300 or fewer failed opens an hour)", async () => {
    const { guessGate, clientKeyFor } = await load();
    setAlarm(clientKeyFor, "eight-char-alarm", "eight-char-platform", 300, T0); // the limit itself is still allowed
    const gate = await guessGate("eight", "zz-client-a");
    expect(gate.refused).toBeNull();
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it("is reported, flushed, when the alarm lane refuses (the 301st failed open in the hour)", async () => {
    const { guessGate, clientKeyFor } = await load();
    setAlarm(clientKeyFor, "eight-char-alarm", "eight-char-platform", 301, T0);
    await guessGate("eight", "zz-client-a");
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    const [message, context] = sentry.captureMessage.mock.calls[0] as [string, { tags: Record<string, string>; level: string }];
    expect(message).toBe("[rate-limit] rate-limit-alarm: eight-char-alarm");
    expect(context.tags).toEqual({ fault: "rate-limit-alarm", kind: "eight-char-alarm" });
    expect(context.level).toBe("error");
    expect(sentry.flush).toHaveBeenCalledTimes(1);
  });

  it("is reported ONCE a window: more refusals in the same hour say nothing more, the next hour says it again", async () => {
    const { guessGate, clientKeyFor } = await load();
    setAlarm(clientKeyFor, "eight-char-alarm", "eight-char-platform", 301, T0);
    await guessGate("eight", "zz-client-a");
    await guessGate("eight", "zz-client-b");
    vi.setSystemTime(T0 + 30 * 60 * 1000); // still the same hour
    setAlarm(clientKeyFor, "eight-char-alarm", "eight-char-platform", 400, T0 + 30 * 60 * 1000);
    await guessGate("eight", "zz-client-c");
    expect(sentry.captureMessage, "three refusals in one hour is one report").toHaveBeenCalledTimes(1);

    vi.setSystemTime(T0 + HOUR); // the next window
    setAlarm(clientKeyFor, "eight-char-alarm", "eight-char-platform", 301, T0 + HOUR);
    await guessGate("eight", "zz-client-a");
    expect(sentry.captureMessage, "a new hour with the alarm standing is a new report").toHaveBeenCalledTimes(2);
  });

  it("the twelve-character lane reports under its own name, not the eight's", async () => {
    const { guessGate, clientKeyFor } = await load();
    setAlarm(clientKeyFor, "eight-char-alarm", "eight-char-platform", 301, T0);
    setAlarm(clientKeyFor, "player-link-alarm", "player-link-platform", 301, T0);
    await guessGate("eight", "zz-client-a");
    await guessGate("twelve", "zz-client-a");
    const kinds = sentry.captureMessage.mock.calls.map((c) => (c[1] as { tags: { kind: string } }).tags.kind).sort();
    expect(kinds).toEqual(["eight-char-alarm", "player-link-alarm"]);
  });

  it("never names the client, the code or a key in what it sends", async () => {
    const { guessGate, clientKeyFor } = await load();
    setAlarm(clientKeyFor, "eight-char-alarm", "eight-char-platform", 301, T0);
    await guessGate("eight", "zz-client-secret-address");
    expect(JSON.stringify(sentry.captureMessage.mock.calls)).not.toContain("zz-client-secret-address");
  });
});
