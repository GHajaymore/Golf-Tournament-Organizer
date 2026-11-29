import "dotenv/config";
import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { checkRateLimit, clearRateLimit, clientGuessGate, clientKeyFor } from "../rate-limit";
import { RATE_LIMITS, entryLinkBudget } from "../domain/rate-limit";
import { usePinnedLimiterClock } from "./limiter-clock";

// First hook of the file, so it runs before any hook below that counts or clears the limiter.
usePinnedLimiterClock();


/**
 * The limiter against the real database.
 *
 * The unit suite proves the rules; this proves the counting, and the counting
 * is the part that was broken. The old limiter kept a Map in process memory,
 * so on serverless hosting an attacker guessing round codes got a fresh
 * allowance on every cold start — the numbers were right and the protection
 * was nearly nil. Nothing short of a real database write demonstrates the
 * difference, which is why this lives here rather than in the fast suite.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();

/** Identifiers used here are never real codes or addresses, and every row
 *  they create is deleted in afterAll. */
const MARK = `zz-audit-rate-limit-${Date.now()}`;
const identifiers: string[] = [];

function fresh(suffix: string): string {
  const id = `${MARK}-${suffix}`;
  identifiers.push(id);
  return id;
}

afterAll(async () => {
  try {
    // Keys are hashed, so the rows can't be found by identifier — but they all
    // expire on their own and a prefix sweep of this run's own window is the
    // honest cleanup available. Delete anything already expired plus this
    // run's rows, found by re-deriving each key through the public API.
    for (const id of identifiers) {
      for (const kind of ["signin", "round-code", "password-reset", "card-photo", "register-token"] as const) {
        await clearRateLimit(kind, id);
      }
    }
    await prisma.rateLimitHit.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("attempts are counted in the database, not in this process", () => {
  it("writes a row that another instance would read", async () => {
    // The whole point of the change. If this row isn't there, every serverless
    // instance is counting on its own and the limit means nothing.
    //
    // Counted by THIS identifier's own key, not the whole table. It counted
    // every row before and after, and a parallel file pruning its own rows in
    // between (asking-to-be-let-in deletes "join-request:" hits) moved the
    // total from 25 to 4 under it — a red gate on 2026-10-04 that was never
    // about the limiter. The key holds the identifier's sha256, so this asks
    // for exactly the row the attempt should have written.
    const id = fresh("stored");
    const hash = createHash("sha256").update(id.trim().toLowerCase()).digest("hex");
    const mine = () => prisma.rateLimitHit.count({ where: { key: { contains: hash } } });
    expect(await mine()).toBe(0);
    await checkRateLimit("round-code", id);
    expect(await mine()).toBe(1);
  });

  it("refuses the attempt after the limit and keeps refusing", async () => {
    const id = fresh("exhausted");
    const { limit } = RATE_LIMITS["round-code"];
    for (let i = 1; i <= limit; i += 1) {
      const d = await checkRateLimit("round-code", id);
      expect(d.allowed, `attempt ${i} of ${limit}`).toBe(true);
    }
    expect((await checkRateLimit("round-code", id)).allowed).toBe(false);
    expect((await checkRateLimit("round-code", id)).allowed).toBe(false);
  });

  it("tells the person how long to wait", async () => {
    const id = fresh("message");
    const { limit } = RATE_LIMITS.signin;
    for (let i = 0; i <= limit; i += 1) await checkRateLimit("signin", id);
    const d = await checkRateLimit("signin", id);
    expect(d.allowed).toBe(false);
    expect(d.message).toMatch(/\d+ (second|minute|hour)/);
  });

  it("counts concurrent attempts once each", async () => {
    // The reason the increment is a single ON CONFLICT statement rather than a
    // read followed by a write: twenty simultaneous requests reading first
    // would all see zero and all be allowed, which is exactly the burst a
    // guesser wants.
    const id = fresh("concurrent");
    const { limit } = RATE_LIMITS["round-code"];
    const results = await Promise.all(
      Array.from({ length: limit + 10 }, () => checkRateLimit("round-code", id)),
    );
    expect(results.filter((r) => r.allowed).length).toBe(limit);
  });

  it("keeps one identifier's budget away from another's", async () => {
    // Otherwise anybody could lock any member out by mistyping their address.
    const victim = fresh("victim");
    const other = fresh("other");
    for (let i = 0; i <= RATE_LIMITS.signin.limit; i += 1) await checkRateLimit("signin", victim);
    expect((await checkRateLimit("signin", victim)).allowed).toBe(false);
    expect((await checkRateLimit("signin", other)).allowed).toBe(true);
  });

  it("keeps the four budgets separate", async () => {
    // Running out of reset requests must not lock somebody out of signing in
    // with the password they already know.
    const id = fresh("kinds");
    for (let i = 0; i <= RATE_LIMITS["password-reset"].limit; i += 1) {
      await checkRateLimit("password-reset", id);
    }
    expect((await checkRateLimit("password-reset", id)).allowed).toBe(false);
    expect((await checkRateLimit("signin", id)).allowed).toBe(true);
  });

  it("gives a successful caller their allowance back", async () => {
    // A fourball that fumbled the code twice on the first tee starts the round
    // with a full budget, not one wrong entry from locking themselves out.
    const id = fresh("cleared");
    const { limit } = RATE_LIMITS["round-code"];
    for (let i = 0; i <= limit; i += 1) await checkRateLimit("round-code", id);
    expect((await checkRateLimit("round-code", id)).allowed).toBe(false);
    await clearRateLimit("round-code", id);
    expect((await checkRateLimit("round-code", id)).allowed).toBe(true);
  });

  it("survives the sweep that runs alongside it", async () => {
    // The defect this pins: the counter row was written through raw SQL with a
    // JS Date, which lands in a `timestamp` column as the server's *local*
    // wall clock while every Prisma read treats it as UTC. West of Greenwich
    // that makes every row born already expired, so the housekeeping sweep —
    // which fires on a small fraction of writes — silently emptied the whole
    // table and handed everyone a fresh allowance at random. A limiter that
    // resets itself unpredictably is worse than none, because it looks like
    // one.
    const id = fresh("swept");
    await checkRateLimit("round-code", id);
    await prisma.rateLimitHit.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    const rows = await prisma.rateLimitHit.findMany({ where: { expiresAt: { gt: new Date() } } });
    expect(rows.length).toBeGreaterThan(0);
    // And the count kept counting rather than restarting.
    const { limit } = RATE_LIMITS["round-code"];
    for (let i = 1; i < limit; i += 1) await checkRateLimit("round-code", id);
    expect((await checkRateLimit("round-code", id)).allowed).toBe(false);
  });

  it("refuses an attempt that names nobody, rather than counting it", async () => {
    /**
     * The shared-bucket defect, at the sink.
     *
     * `session.accountId` is `""` for anyone whose organizer role comes from
     * their organization rather than an Account row, and the AI-spend call
     * sites keyed on it. `sha256("")` is one key, so every one of those admins,
     * at every club, drew on a single budget of forty an hour — and the first
     * card any of them scanned could be refused because a stranger had spent
     * it.
     *
     * Refusing is the safe direction and the honest one: an empty identifier is
     * not somebody with no attempts left, it is a caller that cannot say who it
     * is. Whitespace counts as empty because `keyFor` trims before hashing, so
     * " " and "" are the same bucket.
     */
    const before = await prisma.rateLimitHit.count();
    for (const nobody of ["", "   ", "\t\n"]) {
      const d = await checkRateLimit("card-photo", nobody);
      expect(d.allowed, `"${nobody.replace(/\s/g, "·")}" must not be allowed`).toBe(false);
      // Not the ordinary throttle: nothing is counting, so waiting is no remedy
      // and the message must not tell them to.
      expect(d.retryAfterSeconds).toBe(0);
    }
    // Nothing was written, so no bucket exists for the next blank caller to
    // inherit. This is the assertion that fails on the old code: hashing "" wrote
    // a row and the second caller read the first one's count.
    expect(await prisma.rateLimitHit.count()).toBe(before);
  });

  it("never tells an unidentified caller to wait out a budget that was never theirs", async () => {
    /**
     * The symptom as it was actually felt, and the reason the two refusals must
     * not look alike.
     *
     * Under the shared bucket the 41st blank call in an hour came back as an
     * ordinary throttle — "Too many card readings just now", with a real wait —
     * to an admin who had scanned nothing at all. Nothing they could do would
     * clear it and nothing they could see explained it.
     *
     * Now every blank call is refused identically, on the first one, with no
     * wait: the refusal says the caller could not be identified, which is true,
     * instead of saying they have been busy, which was not.
     */
    const { limit } = RATE_LIMITS["card-photo"];
    for (let i = 0; i < limit + 5; i += 1) {
      const d = await checkRateLimit("card-photo", "");
      expect(d.allowed, `blank call ${i + 1} was allowed`).toBe(false);
      expect(d.retryAfterSeconds, `blank call ${i + 1} was told to wait`).toBe(0);
    }
    // And a real person still holds their whole allowance, because the calls
    // above wrote nothing for them to be sharing.
    const admin = fresh("org-derived-admin");
    expect((await checkRateLimit("card-photo", admin)).allowed).toBe(true);
  });

  it("stores no readable email address or round code", async () => {
    // A table whose job is defending secrets must not be a list of them.
    const email = fresh("someone@example.test");
    await checkRateLimit("signin", email);
    const rows = await prisma.rateLimitHit.findMany({ where: { key: { contains: "@" } } });
    expect(rows).toEqual([]);
  });
});

describe("an entry link's budget, asked through the real counter (2026-11-10)", () => {
  /**
   * Round G583-1: a 64-player field's link refused members 61 to 72 as "very
   * busy". The budget now grows with the field (`entryLinkBudget`), and the
   * limiter asks it only once the stored count passes the floor of sixty — so a
   * link inside the floor costs no lookup before it is counted.
   */
  it("takes a 64-player field and eight waiting in one burst, asking the budget only past sixty", async () => {
    const id = fresh("entry-link-64");
    let asked = 0;
    const budget = async () => {
      asked += 1;
      return entryLinkBudget({ live: true, fieldLimit: 64 });
    };
    for (let i = 1; i <= 72; i += 1) {
      const d = await checkRateLimit("register-token", id, budget);
      expect(d.allowed, `sign-up ${i} of 72`).toBe(true);
    }
    expect(asked, "asked once for each of sign-ups 61 to 72").toBe(72 - RATE_LIMITS["register-token"].limit);
  });

  it("stops a link that is not taking entries at the floor, in the kind's words", async () => {
    const id = fresh("entry-link-closed");
    const floor = RATE_LIMITS["register-token"].limit;
    const budget = async () => entryLinkBudget({ live: false });
    for (let i = 1; i <= floor; i += 1) await checkRateLimit("register-token", id, budget);
    const d = await checkRateLimit("register-token", id, budget);
    expect(d.allowed).toBe(false);
    expect(d.message).toMatch(/^This entry form is very busy just now\./);
  });

  it("refuses, rather than guesses, when the budget cannot be read past the floor", async () => {
    const id = fresh("entry-link-unreadable");
    const floor = RATE_LIMITS["register-token"].limit;
    const budget = async (): Promise<number> => {
      throw new Error("zz-audit: the event could not be read");
    };
    for (let i = 1; i <= floor; i += 1) {
      expect((await checkRateLimit("register-token", id, budget)).allowed, `inside the floor, ${i}`).toBe(true);
    }
    const d = await checkRateLimit("register-token", id, budget);
    expect(d.allowed).toBe(false);
    expect(d.message).toMatch(/couldn't check that just now/);
  });
});

describe("the per-client round-code limit (clientGuessGate)", () => {
  // Invented documentation addresses; keys are HMACs of them, expiring with the window.
  const stamp = Date.now();
  const enumerator = `203.0.113.${stamp % 200}`;
  const clubhouse = `198.51.100.${stamp % 200}`;
  const racer = `192.0.2.${stamp % 200}`;
  const LIMIT = RATE_LIMITS["round-code-client"].limit;
  const lookup = (code: string) => code === "REAL-CODE"; // stands in for the accessCode lookup

  async function tryCode(address: string, code: string) {
    const gate = await clientGuessGate("round-code-client", address);
    if (!gate.decision.allowed) return "refused";
    if (lookup(code)) {
      await gate.succeeded();
      return "in";
    }
    return "wrong";
  }

  afterAll(async () => {
    // The SAME keys the gate wrote: clientKeyFor is what it keyed on.
    for (const a of [enumerator, clubhouse, racer]) {
      await prisma.rateLimitHit.deleteMany({ where: { key: clientKeyFor("round-code-client", a, Date.now()) } });
    }
  });

  it("refuses the wrong code after the limit from one client while another client's correct code still works", async () => {
    const results: string[] = [];
    for (let i = 0; i < LIMIT + 1; i++) results.push(await tryCode(enumerator, `WRONG-${i}`));
    expect(results.slice(0, LIMIT).every((r) => r === "wrong")).toBe(true);
    expect(results[LIMIT]).toBe("refused");
    expect(await tryCode(enumerator, "REAL-CODE")).toBe("refused");
    expect(await tryCode(clubhouse, "REAL-CODE")).toBe("in");
  });

  it("never counts a successful entry: a hundred players on one address all get in", async () => {
    for (let i = 0; i < 100; i++) expect(await tryCode(clubhouse, "REAL-CODE")).toBe("in");
    expect(await tryCode(clubhouse, "WRONG-X")).toBe("wrong");
  });

  it("a burst of parallel wrong guesses from one client never gets more than the limit through", async () => {
    const results = await Promise.all(Array.from({ length: LIMIT * 2 }, (_, i) => tryCode(racer, `WRONG-${i}`)));
    expect(results.filter((r) => r === "wrong").length).toBe(LIMIT);
    expect(results.filter((r) => r === "refused").length).toBe(LIMIT);
  });

  it("stores no bare address", async () => {
    const keys = (await prisma.rateLimitHit.findMany({ where: { key: { startsWith: "round-code-client:" } }, select: { key: true } })).map((r) => r.key);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) {
      expect(k).not.toContain(enumerator);
      expect(k).not.toContain(createHash("sha256").update(enumerator).digest("hex"));
    }
  });
});
