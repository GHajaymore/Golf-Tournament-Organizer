import { describe, it, expect, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource, stripComments } from "./source";
import { RATE_LIMITS, windowFor } from "@/lib/domain/rate-limit";
import { usePinnedLimiterClock } from "./limiter-clock";

/**
 * A TEST THAT COUNTS AGAINST A FIXED-WINDOW LIMITER PINS THE CLOCK (B162).
 *
 * The limiter counts in fixed windows and reads `Date.now()` itself. A test that makes N requests and expects the
 * N+1th refused goes red when its run crosses a window edge (29 Nov, 20:00:00.6Z, CI run 46302802792). The one
 * fix is `usePinnedLimiterClock()` in `limiter-clock.ts`; this guard refuses a test file that counts against the
 * REAL limiter (a real database, the limiter not mocked) and asserts a refusal without it. A pure test that passes
 * its own `now` to `decideRateLimit` / `windowFor` touches no database and is not asked for it.
 */

const ROOT = join("src", "lib", "__tests__");

/** A source, read with its comments out, that counts against the real limiter and asserts a refusal. */
function countsAgainstTheRealLimiter(code: string): boolean {
  const realDatabase = /new PrismaClient\(|from "@\/lib\/db"/.test(code);
  const limiterMocked = /vi\.mock\(\s*"[^"]*rate-limit"/.test(code);
  const asksForARefusal =
    /Too many [a-z -]*(attempts|requests|messages|changes|sign-ins)|GUEST_WORDS\.limit|very busy|couldn't check that just now|clientGuessGate\(|checkRateLimit\(/.test(code);
  return realDatabase && !limiterMocked && asksForARefusal;
}

function pinsTheLimiterClock(code: string): boolean {
  return /from "\.\/limiter-clock"/.test(code) && /usePinnedLimiterClock\(\)/.test(code);
}


const FILES = readdirSync(ROOT).filter((f) => f.endsWith(".test.ts") && f !== "a-limiter-test-pins-the-clock.test.ts");

describe("a limiter test pins the clock", () => {
  it("every test file that counts against the real limiter pins it, through the one helper", () => {
    const offenders = FILES.filter((f) => {
      const code = readSource(join(ROOT, f));
      return countsAgainstTheRealLimiter(code) && !pinsTheLimiterClock(code);
    });
    expect(
      offenders,
      "these count against the fixed-window limiter without usePinnedLimiterClock() from ./limiter-clock",
    ).toEqual([]);
  });

  it("finds the files it is meant to find (a sweep that finds nothing needs a control)", () => {
    const found = FILES.filter((f) => countsAgainstTheRealLimiter(readSource(join(ROOT, f))));
    expect(found).toContain("a-whole-field-enters-on-one-network.audit.test.ts");
    expect(found).toContain("rate-limit.audit.test.ts");
    expect(found.length).toBeGreaterThanOrEqual(10);
  });


  it("CONTROL: a new limiter test without the helper is refused; with it, accepted", () => {
    const bare = [
      'import { PrismaClient } from "@prisma/client";',
      'import { registerAsGuest } from "@/app/actions/guest-entry";',
      "const prisma = new PrismaClient();",
      "it('the fourth is refused', async () => {",
      "  for (let i = 0; i < 4; i += 1) r = await registerAsGuest(t);",
      "  expect(r).toEqual({ ok: false, error: GUEST_WORDS.limit });",
      "});",
    ].join("\n");
    expect(countsAgainstTheRealLimiter(bare)).toBe(true);
    expect(pinsTheLimiterClock(bare)).toBe(false);
    const pinned = `import { usePinnedLimiterClock } from "./limiter-clock";\nusePinnedLimiterClock();\n${bare}`;
    expect(pinsTheLimiterClock(pinned)).toBe(true);
    // a comment that names the helper does not count: the guard reads code, not prose
    expect(pinsTheLimiterClock(stripComments(`// usePinnedLimiterClock() from "./limiter-clock"\n${bare}`))).toBe(false);
    // a pure test of the policy, with no database, is not asked for it
    expect(countsAgainstTheRealLimiter("expect(decideRateLimit('signin', 6, now).allowed).toBe(false); // Too many")).toBe(false);
  });
});

describe("a pinned clock cannot cross a window edge", () => {
  const HOUR = 3_600_000;
  const pin = usePinnedLimiterClock();

  it("the clock stands still for the whole test, wherever it started", async () => {
    const first = Date.now();
    await new Promise((r) => setTimeout(r, 15));
    expect(Date.now()).toBe(first);
    expect(first).toBe(pin.now());
  });

  it("one millisecond before the top of an hour: every policy keeps one bucket across a burst; a running clock does not", () => {
    const edge = Math.ceil(Date.now() / HOUR) * HOUR + HOUR;
    vi.spyOn(Date, "now").mockReturnValue(edge - 1);
    const burst = Array.from({ length: 5 }, () => Date.now());
    for (const policy of Object.values(RATE_LIMITS)) {
      expect(new Set(burst.map((at) => windowFor(policy, at).bucket)).size).toBe(1);
    }
    // The same five requests on a clock that runs on one millisecond apiece: the second is in a fresh window for
    // EVERY policy, which is the failure this guards against.
    const running = Array.from({ length: 5 }, (_, i) => edge - 1 + i);
    for (const policy of Object.values(RATE_LIMITS)) {
      expect(new Set(running.map((at) => windowFor(policy, at).bucket)).size).toBe(2);
    }
  });
});
