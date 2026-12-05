import "dotenv/config";
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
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
const { turnOffThisBrowser } = await import("@/lib/push-client");
const freshBudget = (email: string) => clearRateLimit("push-device", pushDeviceBudgetKey({ email, guest: null }));

const E1 = `https://push.example.invalid/${TAG}-e1`;
const E2 = `https://push.example.invalid/${TAG}-e2`;
const E3 = `https://push.example.invalid/${TAG}-e3`;
const K1 = { p256dh: "key1", auth: "auth1" };
const K1B = { p256dh: "key1b", auth: "auth1b" };
const K3 = { p256dh: "key3", auth: "auth3" };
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

/** A phone holding the subscription with these keys, as the browser hands it to Turn off. */
function phoneOn(endpoint: string, keys: { p256dh: string; auth: string }) {
  return { endpoint, toJSON: () => ({ endpoint, keys }), unsubscribe: async () => true } as unknown as PushSubscription;
}

/** The browser's fetch, delivered to the route as the same-site post it is; `first` runs before it lands (a late ask). */
function routeFetch(first?: () => Promise<void>) {
  return vi.fn(async (url: string, init: RequestInit) => {
    await first?.();
    return POST(
      new Request(`https://${SITE}${url}`, {
        method: init.method,
        body: init.body,
        headers: { ...(init.headers as Record<string, string>), origin: `https://${SITE}`, "x-forwarded-host": SITE, "sec-fetch-site": "same-origin" },
      }),
    );
  });
}

beforeEach(async () => {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: TAG } } });
  session = null;
  await freshBudget(ANN);
  await freshBudget(BEA);
  // Ann's two phones have alerts on.
  session = sess(ANN);
  expect((await savePushSubscription({ endpoint: E1, keys: K1 })).ok).toBe(true);
  expect((await savePushSubscription({ endpoint: E2, keys: { p256dh: "key2", auth: "auth2" } })).ok).toBe(true);
  session = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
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

  /*
   * WHICH SUBSCRIPTION A TURN OFF TAKES (B47 part 4 follow-up, the #1424 gate's F1). The phone sends the keys of the
   * subscription it was pressed on, never its clock, and the delete takes that subscription's row only. These go
   * through the REAL client (`turnOffThisBrowser` and `forgetThroughRoute`), with the browser's fetch delivered here.
   */

  it("(a) a phone whose clock runs 10 minutes behind the server still turns its alerts off: the row goes", async () => {
    session = sess(ANN);
    // The phone's clock. The server's stamps read `new Date()`, which this does not move.
    vi.spyOn(Date, "now").mockReturnValue(new Date().getTime() - 10 * 60_000);
    vi.stubGlobal("fetch", routeFetch());
    expect(await turnOffThisBrowser(phoneOn(E1, K1))).toEqual({ stopped: true, error: "" });
    expect(await rowFor(E1), "a phone running behind was told Off while the server kept its subscription").toBeNull();
    expect(await rowFor(E2), "Turn off on one phone took the other's row").not.toBeNull();
  });

  it("(b) a late Turn off leaves the subscription a Turn on made after the press", async () => {
    session = sess(ANN);
    // The first ask lands only after the person pressed Turn on again, and the browser reused the endpoint
    // with the fresh keys every new subscription gets.
    vi.stubGlobal(
      "fetch",
      routeFetch(async () => {
        expect((await savePushSubscription({ endpoint: E1, keys: K1B })).ok).toBe(true);
      }),
    );
    expect(await turnOffThisBrowser(phoneOn(E1, K1))).toEqual({ stopped: true, error: "" });
    const kept = await rowFor(E1);
    expect(kept, "a late delete removed the subscription made after the press").not.toBeNull();
    expect(kept?.p256dh).toBe(K1B.p256dh);
    expect(await rowFor(E2)).not.toBeNull();
  });

  it("(c) another player's row is never touched, even by a caller naming its endpoint AND its keys", async () => {
    session = sess(BEA);
    expect((await savePushSubscription({ endpoint: E3, keys: K3 })).ok).toBe(true);
    const res = await press({ endpoint: E1, keys: K1 });
    expect(await res.json()).toEqual({ ok: true });
    expect(await rowFor(E1), "a caller's keys widened the delete to somebody else's row").not.toBeNull();
    // Control: the same caller's own Turn off, with her own keys, takes her own row.
    await press({ endpoint: E3, keys: K3 });
    expect(await rowFor(E3), "CONTROL: the caller's own Turn off with its keys deleted nothing").toBeNull();
  });

  it("keys that are not the browser's shape are not keys: the press is the old rule, the caller's own row on that endpoint", async () => {
    session = sess(ANN);
    await press({ endpoint: E1, keys: { p256dh: 7, auth: "auth1" } });
    expect(await rowFor(E1)).toBeNull();
    await press({ endpoint: E2, keys: { p256dh: "x".repeat(300), auth: "auth2" } });
    expect(await rowFor(E2)).toBeNull();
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
