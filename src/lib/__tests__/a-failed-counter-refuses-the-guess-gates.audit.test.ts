import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A GUESS GATE WHOSE COUNTER FAILS REFUSES (B163, Security Lead's ruling of 29 Nov 2026).
 *
 * `clientGuessGate` used to answer "allowed" when its counter could not be written. For the guest's player link
 * (`player-link-*`) and the device mint (`guest-mint-*`) it is the ONLY limit, so a counter an attacker could make
 * fail was no limit at all. Now every one of them refuses with the limiter's ONE sentence for thirty seconds, writes
 * nothing, and is reported (Sentry) at most once a window per kind.
 *
 * The failure is forced the way the rest of the audit suite does it: the app's own `prisma.$queryRaw` (the counter's
 * single statement) is made to throw, for every key or for one lane's key. The clock is PINNED mid-window, because the
 * limiter uses fixed windows and a test that crosses an hour edge goes red for no reason of its own.
 *
 * Break-its (seen red): `clientGuessGate` returns `none` again in its catch; the guess gate stops asking
 * `alarm.decision.unavailable`; the mint stops asking it; the reporter loses its once-a-window check.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-failed-counter-refuses-the-guess-gates.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const head = vi.hoisted(() => new Map<string, string>());
const sentry = vi.hoisted(() => ({ captureMessage: vi.fn(), flush: vi.fn(async () => true) }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => ({ get: (name: string) => head.get(name.toLowerCase()) ?? null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@sentry/nextjs", () => sentry);

import { prisma as appPrisma } from "@/lib/db";
import { clientGuessGate, clientKeyFor, checkRateLimit } from "@/lib/rate-limit";
import { RATE_LIMITS, unavailableDecision, type RateLimitKind } from "@/lib/domain/rate-limit";
import { pinTheLimiterClock } from "./limiter-clock";
import { guessGate, openAnyCode } from "@/lib/services/code-door";
import { mintDevice } from "@/lib/services/known-device";

const db = new PrismaClient();
const SENTENCE = "We couldn't check that just now. Wait 30 seconds and try again.";
/** The limiter's clock, frozen for each test by the one helper (B162); later windows are reached by moving `Date.now` itself. */
const pin = pinTheLimiterClock();
const touched = new Set<string>();

/** Documentation-range addresses, never real; the gates key on their HMAC. */
const CLIENT = "203.0.113.77";
const TWELVE = "K7QM-2XRA-9DTP";

let realQueryRaw: typeof appPrisma.$queryRaw;
/** Keys the forced failure applies to; null = every counter write fails. */
let failing: Set<string> | null = null;

function breakCounter(only?: string[]): void {
  failing = only ? new Set(only) : null;
  vi.spyOn(appPrisma, "$queryRaw").mockImplementation(((strings: TemplateStringsArray, ...values: unknown[]) => {
    if (failing && !values.some((v) => typeof v === "string" && failing!.has(v))) {
      return (realQueryRaw as unknown as (s: TemplateStringsArray, ...v: unknown[]) => unknown)(strings, ...values);
    }
    return Promise.reject(new Error("zz-b163: the counter could not be written"));
  }) as typeof appPrisma.$queryRaw);
}

const rowsFor = (keys: string[]) => db.rateLimitHit.count({ where: { key: { in: keys } } });
const key = (kind: RateLimitKind, who: string) => {
  const k = clientKeyFor(kind, who, pin.now());
  touched.add(k);
  return k;
};

beforeAll(() => {
  realQueryRaw = appPrisma.$queryRaw.bind(appPrisma) as typeof appPrisma.$queryRaw;
});
beforeEach(() => {
  process.env.SENTRY_DSN = "https://zz@example.invalid/1";
  sentry.captureMessage.mockClear();
  jar.clear();
  head.clear();
  head.set("x-forwarded-for", CLIENT);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.SENTRY_DSN;
});
afterAll(async () => {
  // Nothing is written by a failing counter; a stray row for this run's keys (should one exist) is removed.
  try {
    // The rows the gates did count (a client's own, handed back) are removed by the keys this run touched.
    await db.rateLimitHit.deleteMany({ where: { key: { in: [...touched] } } });
  } finally {
    await db.$disconnect();
  }
});

describe("clientGuessGate with a counter that throws", () => {
  it.each(["player-link-client", "guest-mint-alarm", "signin-client", "code-send-client", "round-code-client"] as const)(
    "%s is refused in the one sentence for 30 seconds, and writes no row",
    async (kind) => {
      breakCounter();
      const before = await rowsFor([key(kind, CLIENT)]);
      const gate = await clientGuessGate(kind, CLIENT);
      expect(gate.decision.allowed).toBe(false);
      expect(gate.decision.message).toBe(SENTENCE);
      expect(gate.decision.retryAfterSeconds).toBe(30);
      expect(gate.decision.unavailable).toBe(true);
      expect(await rowsFor([key(kind, CLIENT)])).toBe(before);
    },
  );

  it("no client address still allows: that is not a failed read (the per-address limit holds)", async () => {
    breakCounter();
    const gate = await clientGuessGate("signin-client", null);
    expect(gate.decision.allowed).toBe(true);
  });
});

describe("the player link door (the ONLY limit on a twelve)", () => {
  it("refuses at once, with the sentence, and never looks the pass up", async () => {
    breakCounter();
    const lookup = vi.spyOn(appPrisma.playerPass, "findUnique");
    const opened = await openAnyCode(TWELVE, CLIENT);
    expect(opened).toEqual({ ok: false, error: SENTENCE });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("guessGate('twelve') refuses with the sentence when the client's own counter fails", async () => {
    breakCounter();
    const gate = await guessGate("twelve", CLIENT);
    expect(gate.refused).toBe(SENTENCE);
  });
});

describe("the platform alarms: a counter that cannot be read is not 'over the threshold'", () => {
  it.each([
    ["eight", "eight-char-alarm", "round-code-client"],
    ["twelve", "player-link-alarm", "player-link-client"],
  ] as const)("guessGate(%s) refuses with the sentence, logs no alarm line, asks no slow lane", async (shape, alarm, client) => {
    // Only the alarm's own bucket fails: the client's own count worked, so the gate got as far as the alarm.
    breakCounter([key(alarm, shape === "eight" ? "eight-char-platform" : "player-link-platform")]);
    const countOf = async () => (await db.rateLimitHit.findUnique({ where: { key: key(client, CLIENT) } }))?.count ?? 0;
    const spent = await countOf();
    const slowRows = await rowsFor([key(shape === "eight" ? "eight-char-slow" : "player-link-slow", CLIENT)]);
    const gate = await guessGate(shape, CLIENT);
    expect(gate.refused).toBe(SENTENCE);
    const lines = vi.mocked(console.error).mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => /platform alarm/.test(l)), "no alarm line for an unreadable alarm").toBe(false);
    expect(await rowsFor([key(shape === "eight" ? "eight-char-slow" : "player-link-slow", CLIENT)])).toBe(slowRows);
    // The attempt the client's own gate counted is handed back exactly: the count is where it started.
    expect(await countOf(), "the client's own attempt is given back").toBe(spent);
  });
});

describe("the device mint", () => {
  it("is refused with the sentence and sets no cookie when the alarm cannot be counted", async () => {
    breakCounter();
    const made = await mintDevice();
    expect(made).toEqual({ ok: false, error: SENTENCE });
    expect(jar.size, "no Set-Cookie").toBe(0);
  });

  it("is refused too when only the alarm's own bucket fails", async () => {
    breakCounter([key("guest-mint-alarm", "guest-mint-platform")]);
    const made = await mintDevice();
    expect(made).toEqual({ ok: false, error: SENTENCE });
    expect(jar.size).toBe(0);
  });
});

describe("checkRateLimit over every kind (one place: a kind added later cannot be open)", () => {
  it("a throwing counter refuses every kind in the one sentence", async () => {
    breakCounter();
    for (const kind of Object.keys(RATE_LIMITS) as RateLimitKind[]) {
      const d = await (checkRateLimit as (k: RateLimitKind, id: string, b?: () => Promise<number>) => ReturnType<typeof checkRateLimit>)(
        kind,
        "zz-b163-identifier",
        async () => 100,
      );
      expect(d.allowed, kind).toBe(false);
      expect(d.message, kind).toBe(unavailableDecision().message);
      expect(d.retryAfterSeconds, kind).toBe(30);
    }
  });
});

describe("the report: at most once a window per kind, and never an identifier", () => {
  it("one report for a hundred refusals in a window, a second when the next hour begins", async () => {
    // A window of its own (six hours on): earlier cases in this file have already reported this kind in NOW's.
    const start = pin.now() + 6 * 60 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(start);
    breakCounter();
    for (let i = 0; i < 100; i += 1) await clientGuessGate("signin-client", CLIENT);
    const reports = () => sentry.captureMessage.mock.calls.filter((c) => (c[1] as { tags: { kind: string } }).tags.kind === "signin-client");
    expect(reports()).toHaveLength(1);
    const [message, context] = reports()[0] as [string, { level: string; tags: Record<string, string>; extra: Record<string, string> }];
    expect(context.level).toBe("error");
    expect(context.tags.fault).toBe("rate-limit-unavailable");
    expect(context.extra).toEqual({ kind: "signin-client", errorClass: "Error" });
    // Nothing that names a person, an address, a code or a key.
    const everything = JSON.stringify([message, context]);
    expect(everything).not.toContain(CLIENT);
    expect(everything).not.toContain("zz-b163");
    expect(everything).not.toContain(clientKeyFor("signin-client", CLIENT, start));

    vi.spyOn(Date, "now").mockReturnValue(start + 60 * 60 * 1000);
    await clientGuessGate("signin-client", CLIENT);
    expect(reports()).toHaveLength(2);
  });

  it("sends nothing when error reporting is off", async () => {
    delete process.env.SENTRY_DSN;
    vi.spyOn(Date, "now").mockReturnValue(pin.now() + 12 * 60 * 60 * 1000); // a fresh window, so only the DSN check can stop the report
    breakCounter();
    await clientGuessGate("code-send-client", CLIENT);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });
});
