import "dotenv/config";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { pinTheLimiterClock } from "./limiter-clock";

// First hook of the file, so it runs before any hook below that counts or clears the limiter.
pinTheLimiterClock();

/**
 * THE TURN OFF ROUTE IS THE TURN OFF ACTION'S DOOR, AND NO WIDER (B47 part 4, 2026-12-05).
 *
 * Turn off moved from the `removePushSubscription` server action to `POST /api/push/turn-off`, so a
 * silent server's ask can be cancelled and asked again (React queues a client's server actions; CI run
 * 47500643893). A route is a public HTTP endpoint and the middleware does not run on `/api`, so this
 * holds the door against real rows: nobody signed in is refused and touches nothing; a post from
 * another site is refused; a caller naming somebody else's endpoint deletes nothing (the #1133 security
 * review F-3); the caller's own Turn off takes their own row on that phone, and only that phone's.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TURNOFF-ROUTE";

type Session = { eventId: string; email: string; name: string; role: string; viewRole: string };
let session: Session | null = null;

vi.mock("@/lib/auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth")>()), getSession: async () => session }));

const { POST } = await import("@/app/api/push/turn-off/route");
const { savePushSubscription } = await import("@/app/actions/push");
const { clearRateLimit } = await import("@/lib/rate-limit");
const { pushDeviceBudgetKey } = await import("@/lib/services/push");
const freshBudget = (email: string) => clearRateLimit("push-device", pushDeviceBudgetKey({ email, guest: null }));

const E1 = `https://push.example.invalid/${TAG}-e1`;
const E2 = `https://push.example.invalid/${TAG}-e2`;
const ANN = `${TAG}.ann@example.invalid`;
const BEA = `${TAG}.bea@example.invalid`;
const SITE = "tourneyhq.example.invalid";

const sess = (email: string): Session => ({ eventId: "e", email, name: "Zz", role: "player", viewRole: "player" });
const rowFor = (endpoint: string) => prisma.pushSubscription.findUnique({ where: { endpoint } });

/** The press as the browser sends it: same site, JSON with the endpoint. */
function press(body: unknown, origin = `https://${SITE}`, extra: Record<string, string> = {}) {
  return POST(
    new Request(`https://${SITE}/api/push/turn-off`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, "x-forwarded-host": SITE, ...extra },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(async () => {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: TAG } } });
  session = null;
  await freshBudget(ANN);
  await freshBudget(BEA);
  // Ann's two phones have alerts on.
  session = sess(ANN);
  expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "key1", auth: "auth1" } })).ok).toBe(true);
  expect((await savePushSubscription({ endpoint: E2, keys: { p256dh: "key2", auth: "auth2" } })).ok).toBe(true);
  session = null;
});

afterAll(async () => {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: TAG } } });
  await prisma.$disconnect();
});

describe("POST /api/push/turn-off", () => {
  it("nobody signed in is refused (401) and nothing is forgotten", async () => {
    const res = await press({ endpoint: E1 });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false, error: "Not signed in." });
    expect(await rowFor(E1)).not.toBeNull();
  });

  it("a post from another site is refused (403), even carrying the owner's session", async () => {
    session = sess(ANN);
    const res = await press({ endpoint: E1 }, "https://elsewhere.example.invalid");
    expect(res.status).toBe(403);
    expect(await rowFor(E1), "another site turned off a member's alerts").not.toBeNull();
  });

  it("Sec-Fetch-Site cross-site is refused (403) even with a matching Origin; same-origin, same-site and a missing header pass", async () => {
    session = sess(ANN);
    const cross = await press({ endpoint: E1 }, `https://${SITE}`, { "sec-fetch-site": "cross-site" });
    expect(cross.status).toBe(403);
    expect(await rowFor(E1), "a cross-site post turned off a member's alerts").not.toBeNull();
    const same = await press({ endpoint: E1 }, `https://${SITE}`, { "sec-fetch-site": "same-origin" });
    expect(same.status).toBe(200);
    expect(await rowFor(E1)).toBeNull();
    const site = await press({ endpoint: E2 }, `https://${SITE}`, { "sec-fetch-site": "same-site" });
    expect(site.status).toBe(200);
    expect(await rowFor(E2)).toBeNull();
    // No header at all (an old browser) is the existing behaviour, covered by every other test here.
  });

  it("a late Turn off leaves the row a Turn on filed after the press, and still takes the one that was there", async () => {
    session = sess(ANN);
    // The real clock, as the row's `createdAt` is stamped (Date.now() is pinned for the limiter in this file).
    const pressedAt = new Date().getTime() + 1;
    await new Promise((r) => setTimeout(r, 30));
    // The person pressed Turn on again; the browser reused the endpoint.
    expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "key1b", auth: "auth1b" } })).ok).toBe(true);
    const late = await press({ endpoint: E1, askedAt: pressedAt });
    expect(late.status).toBe(200);
    const kept = await rowFor(E1);
    expect(kept, "a late delete removed the subscription filed after the press").not.toBeNull();
    expect(kept?.p256dh).toBe("key1b");
    // Control: the same ask against the row that was there at the press takes it.
    const row = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: E2 } });
    const ok = await press({ endpoint: E2, askedAt: row.createdAt.getTime() + 5 });
    expect(await ok.json()).toEqual({ ok: true });
    expect(await rowFor(E2), "a Turn off carrying its press time no longer deletes the row that was there").toBeNull();
  });

  it("naming somebody else's endpoint deletes nothing (F-3)", async () => {
    session = sess(BEA);
    const res = await press({ endpoint: E1 });
    expect(res.status).toBe(200);
    expect(await rowFor(E1), "a viewer deleted somebody else's row through the route").not.toBeNull();
  });

  it("the owner's own Turn off takes that phone's row, and only that phone's", async () => {
    session = sess(ANN);
    const res = await press({ endpoint: E1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await rowFor(E1)).toBeNull();
    expect(await rowFor(E2)).not.toBeNull();
  });

  it("a body that is not a Turn off forgets nothing", async () => {
    session = sess(ANN);
    for (const body of ["not json", JSON.stringify({ endpoint: 7 }), JSON.stringify({ endpoint: "x".repeat(5000) })]) {
      const res = await press(body);
      expect(res.status, body.slice(0, 20)).toBe(200);
    }
    expect(await rowFor(E1)).not.toBeNull();
    expect(await rowFor(E2)).not.toBeNull();
  });
});
