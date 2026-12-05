import "dotenv/config";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { pinTheLimiterClock } from "./limiter-clock";

// First hook of the file, so it runs before any hook below that counts or clears the limiter.
pinTheLimiterClock();


/**
 * A push subscription belongs to the member who made it, and to no one else.
 *
 * The endpoint is a device's own URL, and the whole point of the table is to
 * reach a member on every device they turned alerts on. So the two things that
 * matter are: a save stamps the row with the CALLER's email (lowercased, the
 * identity a send looks up by), and a remove takes the CALLER's own row only
 * (the #1133 security review F-3; it was every row on the endpoint, SEC-2): the
 * browser's unsubscribe then stops the phone, and a 410 deletes anybody else's
 * row at the next send. Both presses are budgeted per person (`push-device`,
 * F-1). Against real rows, because both are decisions made from a session and a
 * column together.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-PUSH";

type Session = { eventId: string; email: string; name: string; role: string; viewRole: string };
let session: Session | null = null;

// The rest of the module kept: since J39/J40 PR 2 the push actions ask the player viewer, which also
// reads the guest cookie (none here, outside a request) through `verify`.
vi.mock("@/lib/auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth")>()), getSession: async () => session }));

const { savePushSubscription, removePushSubscription } = await import("@/app/actions/push");
const { clearRateLimit } = await import("@/lib/rate-limit");
const { pushDeviceBudgetKey, ACCOUNT_PUSH_ROWS, dropAccountRowsAsRead } = await import("@/lib/services/push");
/** Each test starts with a full budget (the counters outlive a run); the budget test spends it on purpose. */
const freshBudget = (email: string) => clearRateLimit("push-device", pushDeviceBudgetKey({ email, guest: null }));

const E1 = `https://push.example.invalid/${TAG}-e1`;
const E2 = `https://push.example.invalid/${TAG}-e2`;
const ANN = `${TAG}.Ann@Example.Invalid`; // mixed case on purpose
const BEA = `${TAG}.bea@example.invalid`;

const sess = (email: string): Session => ({ eventId: "e", email, name: "Zz", role: "player", viewRole: "player" });
const rowFor = (endpoint: string) => prisma.pushSubscription.findUnique({ where: { endpoint } });

beforeEach(async () => {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: TAG } } });
  session = null;
  await freshBudget(ANN);
  await freshBudget(BEA);
});

afterAll(async () => {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: TAG } } });
  await prisma.$disconnect();
});

describe("a member's push subscription", () => {
  it("stores the row under the caller's email, lowercased", async () => {
    session = sess(ANN);
    const res = await savePushSubscription({ endpoint: E1, keys: { p256dh: "key1", auth: "auth1" } });
    expect(res.ok).toBe(true);
    const row = await rowFor(E1);
    expect(row?.email).toBe(ANN.toLowerCase());
    expect(row?.p256dh).toBe("key1");
    expect(row?.auth).toBe("auth1");
  });

  it("upserts on the endpoint — the same device does not pile up rows", async () => {
    session = sess(ANN);
    await savePushSubscription({ endpoint: E1, keys: { p256dh: "key1", auth: "auth1" } });
    await savePushSubscription({ endpoint: E1, keys: { p256dh: "key2", auth: "auth2" } });
    const rows = await prisma.pushSubscription.findMany({ where: { endpoint: E1 } });
    expect(rows).toHaveLength(1);
    expect(rows[0].p256dh).toBe("key2");
  });

  it("refuses a payload that isn't a subscription", async () => {
    session = sess(ANN);
    const res = await savePushSubscription({ endpoint: "", keys: { p256dh: "", auth: "" } });
    expect(res.ok).toBe(false);
    expect(await rowFor(E1)).toBeNull();
  });

  it("Turn off removes the caller's OWN row only: naming somebody else's endpoint deletes nothing (F-3)", async () => {
    // Ann's phone has alerts on; Bea, signed in elsewhere, names its endpoint.
    session = sess(ANN);
    await savePushSubscription({ endpoint: E1, keys: { p256dh: "key1", auth: "auth1" } });
    await savePushSubscription({ endpoint: E2, keys: { p256dh: "key1", auth: "auth1" } });
    session = sess(BEA);
    expect((await removePushSubscription(E1)).ok).toBe(true);
    expect(await rowFor(E1), "a viewer deleted somebody else's row by naming its endpoint").not.toBeNull();
    // Ann's own Turn off takes her row on that phone, and only that phone's.
    session = sess(ANN);
    expect((await removePushSubscription(E1)).ok).toBe(true);
    expect(await rowFor(E1)).toBeNull();
    expect(await rowFor(E2)).not.toBeNull();
  });

  it("saving and turning off are budgeted per person: the eleventh press in the window is refused (F-1)", async () => {
    session = sess(ANN);
    for (let i = 0; i < 10; i += 1) {
      const res = i % 2 === 0 ? await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "a" } }) : await removePushSubscription(E1);
      expect(res.ok, `press ${i + 1} of 10 was refused`).toBe(true);
    }
    const refused = await savePushSubscription({ endpoint: E2, keys: { p256dh: "k", auth: "a" } });
    expect(refused.ok, "unlimited saves: one holder could file row after row").toBe(false);
    expect(refused.error).toMatch(/Too many alert changes/);
    expect(await rowFor(E2)).toBeNull();
    expect((await removePushSubscription(E1)).ok, "unlimited Turn offs").toBe(false);
    // Another person's budget is their own.
    session = sess(BEA);
    expect((await savePushSubscription({ endpoint: E2, keys: { p256dh: "k", auth: "a" } })).ok).toBe(true);
    await freshBudget(ANN);
  });

  it("an account holds at most ACCOUNT_PUSH_ROWS phones: the oldest goes, a refreshed phone is the newest (B58 R-1)", async () => {
    // Bea's own phone first: one address's cap never reaches another's rows.
    session = sess(BEA);
    expect((await savePushSubscription({ endpoint: E2, keys: { p256dh: "k", auth: "a" } })).ok).toBe(true);
    session = sess(ANN);
    const phone = (n: number) => `https://push.example.invalid/${TAG}-cap-${n}`;
    // A fresh budget before each press: the cap is what is pressed here, not the budget (pressed above).
    const save = async (n: number) => {
      await freshBudget(ANN);
      return (await savePushSubscription({ endpoint: phone(n), keys: { p256dh: "k", auth: "a" } })).ok;
    };
    for (let n = 1; n <= ACCOUNT_PUSH_ROWS; n += 1) expect(await save(n), `phone ${n} was refused`).toBe(true);
    // Phone 1 turns alerts on again (a refresh): it is now the newest, so phone 2 is the oldest.
    expect(await save(1)).toBe(true);
    expect(await save(ACCOUNT_PUSH_ROWS + 1)).toBe(true);
    const held = (await prisma.pushSubscription.findMany({ where: { email: ANN.toLowerCase() }, select: { endpoint: true } })).map((r) => r.endpoint);
    expect(held, "an account filed phone after phone without end").toHaveLength(ACCOUNT_PUSH_ROWS);
    expect(held, "the oldest phone was kept").not.toContain(phone(2));
    expect(held, "the phone in use was dropped").toContain(phone(1));
    expect(held, "the newest phone was refused").toContain(phone(ACCOUNT_PUSH_ROWS + 1));
    expect(ACCOUNT_PUSH_ROWS).toBeLessThanOrEqual(10);
    expect(await rowFor(E2), "another address's phone was trimmed").not.toBeNull();
    expect((await rowFor(E2))?.email).toBe(BEA.toLowerCase());
  });

  it("the handed-on phone: another account's save from the SAME browser (the row's own keys) takes the row over (G-4)", async () => {
    session = sess(ANN);
    await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "a" } });
    session = sess(BEA);
    // The browser's subscription is the same one, so it presents the same keys: Turn on on a phone handed on.
    expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "a" } })).ok).toBe(true);
    expect(await prisma.pushSubscription.count({ where: { endpoint: E1 } }), "one device, one row").toBe(1);
    expect((await rowFor(E1))?.email, "the phone's new holder does not get its alerts").toBe(BEA.toLowerCase());
    // Ann's Turn off on that phone now takes nothing: the row is Bea's (F-3 still holds for Turn off alone).
    session = sess(ANN);
    expect((await removePushSubscription(E1)).ok).toBe(true);
    expect((await rowFor(E1))?.email).toBe(BEA.toLowerCase());
  });

  it("an account that knows another's endpoint but not its keys is refused, and the row is untouched (B47 part 3, was B58 R-2)", async () => {
    session = sess(ANN);
    await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "a" } });
    session = sess(BEA);
    // Bea names Ann's endpoint with keys of her own: the takeover that silenced Ann's phone.
    const taken = await savePushSubscription({ endpoint: E1, keys: { p256dh: "bea-k", auth: "bea-a" } });
    expect(taken.ok, "one account filed another's phone under its own address").toBe(false);
    expect(taken.error).toBe("Couldn't turn on alerts.");
    const row = await rowFor(E1);
    expect({ email: row?.email, p256dh: row?.p256dh, auth: row?.auth }, "the refused save still changed Ann's row").toEqual({
      email: ANN.toLowerCase(),
      p256dh: "k",
      auth: "a",
    });
    // Half the keys is not the browser's subscription either.
    expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "bea-a" } })).ok).toBe(false);
    expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "bea-k", auth: "a" } })).ok).toBe(false);
    // And so Bea's two presses (take over, then Turn off) leave Ann's phone on.
    expect((await removePushSubscription(E1)).ok).toBe(true);
    expect((await rowFor(E1))?.email, "Bea silenced Ann's phone by naming its endpoint").toBe(ANN.toLowerCase());
    // CONTROL: Ann's own save with new keys is still hers to make.
    session = sess(ANN);
    expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "k3", auth: "a3" } })).ok).toBe(true);
    expect((await rowFor(E1))?.p256dh).toBe("k3");
  });

  it("the trim deletes only what it read: never a row another account took over, never a phone just turned on again (#1404 gate C1)", async () => {
    const asRead = async (endpoint: string) => {
      const r = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint }, select: { id: true, createdAt: true } });
      return [{ id: r.id, createdAt: r.createdAt }];
    };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    // (b) Bea's trim read her row on E1 as past her cap; before its delete, Ann took the phone over (R-2).
    session = sess(BEA);
    await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "a" } });
    const staleBea = await asRead(E1);
    await tick();
    session = sess(ANN);
    // The handed-on phone: the same browser's subscription, so the same keys (B47 part 3).
    expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "a" } })).ok).toBe(true);
    await dropAccountRowsAsRead(BEA, staleBea);
    expect((await rowFor(E1))?.email, "one address's trim deleted the row another account took over").toBe(ANN.toLowerCase());
    // (a) Ann's trim read her row on E2 as her oldest; before its delete, she turned that phone on again.
    await savePushSubscription({ endpoint: E2, keys: { p256dh: "k", auth: "a" } });
    const staleAnn = await asRead(E2);
    await tick();
    await freshBudget(ANN);
    await savePushSubscription({ endpoint: E2, keys: { p256dh: "k", auth: "a" } });
    await dropAccountRowsAsRead(ANN, staleAnn);
    expect(await rowFor(E2), "the trim deleted the phone just turned on again").not.toBeNull();
    // CONTROL: a row unchanged since the read, still this address's, does go.
    await dropAccountRowsAsRead(ANN, await asRead(E2));
    expect(await rowFor(E2)).toBeNull();
  });

  it("refuses save and remove when nobody is signed in", async () => {
    session = null;
    expect((await savePushSubscription({ endpoint: E1, keys: { p256dh: "k", auth: "a" } })).ok).toBe(false);
    expect((await removePushSubscription(E1)).ok).toBe(false);
    expect(await rowFor(E1)).toBeNull();
  });
});
