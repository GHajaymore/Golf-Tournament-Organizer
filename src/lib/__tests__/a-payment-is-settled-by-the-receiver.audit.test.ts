import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PAYMENT IS SETTLED BY THE PERSON WHO GOT IT (R1 of the record-only money design; Ajay, 8 Dec 2026).
 *
 * Against real rows, through the one writer `applyPaymentAct`, asking the figures the money screen reads
 * (`moneyFor`) before and after:
 *
 *   rule 1  the receiver's Got it settles at once: the figure moves, one `Settlement` row exists;
 *   rule 2  a payer's record waits: the figure is unchanged TO THE CENT and no `Settlement` row exists, until Got it;
 *   rule 4  Not received settles nothing; an organizer resolves it either way; a player cannot;
 *           every change is a history row;
 *   rule 5  (no auto-confirm) is the sweep `nothing-confirms-a-payment-by-itself.test.ts`; here, the payer cannot
 *           confirm their own record and an organizer who owes is a payer like anybody.
 *
 * And the doors: a third player, a player of another tournament, a record of another tournament, the demo club
 * (refused, nothing written; its CONTROL is every landing press above), two Got its at once (one settles), more
 * than is owed (refused), a correction and an undo (the `Settlement` follows), and a `Settlement` written before
 * this work (still counted, as today).
 *
 * Fixture: a `zz-` club and tournament, invented names, `@example.invalid`, deleted in `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-payment-is-settled-by-the-receiver.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-pay-receiver";

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { applyPaymentAct, PAYMENT_DEMO_REFUSAL } = await import("@/lib/services/payment-records");
const { moneyFor } = await import("@/lib/services/expenses");
const { clubToday } = await import("@/lib/domain/club-clock");

let orgId = "";
let eventId = "";
let otherEventId = "";
let demoEventId = "";
let ann = "";
let bob = "";
let cat = "";
let zed = "";
let demoAnn = "";
let demoBob = "";

const mail = (who: string) => `${TAG}.${who}@example.invalid`;
const AS = {
  ann: { email: mail("ann"), name: "Ann Example", isStaff: false },
  bob: { email: mail("bob"), name: "Bob Example", isStaff: false },
  cat: { email: mail("cat"), name: "Cat Example", isStaff: false },
  staff: { email: mail("treasurer"), name: "Treasurer Example", isStaff: true },
  annAsStaff: { email: mail("ann"), name: "Ann Example", isStaff: true },
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function mkEvent(organizationId: string, label: string) {
  return prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${label}`,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${label}-${process.pid}`,
    },
  });
}

async function mkPlayer(event: string, who: string, seed: number) {
  return (
    await prisma.player.create({
      data: { eventId: event, name: `${TAG} ${who}`, email: mail(who), seed, status: "confirmed" },
    })
  ).id;
}

let today = "";

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  orgId = org.id;
  today = clubToday(org.timeZone);
  eventId = (await mkEvent(orgId, "outing")).id;
  ann = await mkPlayer(eventId, "ann", 1);
  bob = await mkPlayer(eventId, "bob", 2);
  cat = await mkPlayer(eventId, "cat", 3);

  otherEventId = (await mkEvent(orgId, "elsewhere")).id;
  zed = await mkPlayer(otherEventId, "zed", 1);

  const demoOrg = await prisma.organization.create({ data: { name: `${TAG} demo club`, kind: "club", isDemo: true } });
  demoEventId = (await mkEvent(demoOrg.id, "demo outing")).id;
  demoAnn = await mkPlayer(demoEventId, "ann", 1);
  demoBob = await mkPlayer(demoEventId, "bob", 2);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Bob paid 50.00 that he and Ann share, so Ann owes Bob 25.00. */
beforeEach(async () => {
  for (const e of [eventId, otherEventId, demoEventId]) {
    await prisma.paymentRecord.deleteMany({ where: { eventId: e } });
    await prisma.settlement.deleteMany({ where: { eventId: e } });
    await prisma.expense.deleteMany({ where: { eventId: e } });
  }
  await prisma.expense.create({
    data: {
      eventId,
      description: `${TAG} dinner`,
      amountCents: 5000,
      paidBy: bob,
      shares: { create: [{ playerId: ann, weight: 1 }, { playerId: bob, weight: 1 }] },
    },
  });
});

const payload = (cents: number, extra: Record<string, unknown> = {}) => ({
  from: { kind: "player", playerId: ann },
  to: { kind: "player", playerId: bob },
  cents,
  method: "bank",
  paidOn: today,
  ...extra,
});

/** Ann's and Bob's standing as the money screen reads it. */
async function figures() {
  const view = await moneyFor(eventId, "");
  const of = (id: string) => view.standing.find((s) => s.playerId === id)?.netCents ?? 0;
  return { ann: of(ann), bob: of(bob) };
}

const settlements = () => prisma.settlement.findMany({ where: { eventId } });
const history = (recordId: string) =>
  prisma.paymentRecordChange.findMany({ where: { recordId }, orderBy: { createdAt: "asc" } });

async function recorded(actor: typeof AS.ann, cents = 2500) {
  const r = await applyPaymentAct(eventId, actor, { act: "record", payload: payload(cents) });
  if (!r.ok) throw new Error(`the record was refused: ${r.error}`);
  return r;
}

describe("rule 1: the receiver's Got it settles at once", () => {
  it("the figure moves by the amount and exactly one Settlement row exists", async () => {
    expect(await figures()).toEqual({ ann: -2500, bob: 2500 });
    const r = await recorded(AS.bob, 1000);
    expect(r.status).toBe("settled");
    expect(await figures()).toEqual({ ann: -1500, bob: 1500 });
    const rows = await settlements();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ fromPlayerId: ann, toPlayerId: bob, cents: 1000, owedCents: 2500 });
    const rec = await prisma.paymentRecord.findUniqueOrThrow({ where: { id: r.recordId } });
    expect(rec).toMatchObject({ status: "settled", recordedAs: "receiver", settlementId: rows[0].id, method: "bank", paidOn: today });
    expect(rec.settledByEmail).toBe(mail("bob"));
    expect((await history(r.recordId)).map((h) => [h.act, h.fromStatus, h.toStatus])).toEqual([["record", "new", "settled"]]);
  });

  it("an organizer's record settles too (rule 3)", async () => {
    const r = await recorded(AS.staff, 2500);
    expect(r.status).toBe("settled");
    expect(await figures()).toEqual({ ann: 0, bob: 0 });
  });
});

describe("rule 2: a payer's record waits for the receiver", () => {
  it("waiting changes nothing to the cent and writes no Settlement; Got it then settles it", async () => {
    const before = await figures();
    const r = await recorded(AS.ann, 2500);
    expect(r.status).toBe("waiting");
    expect(await figures()).toEqual(before);
    expect(await settlements()).toHaveLength(0);

    const own = await applyPaymentAct(eventId, AS.ann, { act: "got-it", recordId: r.recordId });
    expect(own).toEqual({ ok: false, error: "Only the person who was paid can say it arrived." });
    expect(await settlements()).toHaveLength(0);

    const got = await applyPaymentAct(eventId, AS.bob, { act: "got-it", recordId: r.recordId });
    expect(got).toMatchObject({ ok: true, status: "settled" });
    expect(await figures()).toEqual({ ann: 0, bob: 0 });
    expect(await settlements()).toHaveLength(1);
    expect((await history(r.recordId)).map((h) => h.toStatus)).toEqual(["waiting", "settled"]);
  });

  it("an organizer who owes is the payer: their own record waits like anybody's", async () => {
    const r = await recorded(AS.annAsStaff, 2500);
    expect(r.status).toBe("waiting");
    expect(await settlements()).toHaveLength(0);
    const resolve = await applyPaymentAct(eventId, AS.annAsStaff, { act: "got-it", recordId: r.recordId });
    expect(resolve.ok).toBe(false);
  });

  it("the payer can change or withdraw it while it waits, and nothing is settled", async () => {
    const r = await recorded(AS.ann, 2500);
    const edit = await applyPaymentAct(eventId, AS.ann, { act: "edit", recordId: r.recordId, payload: { cents: 2000, note: "half at the bar" } });
    expect(edit).toMatchObject({ ok: true, status: "waiting" });
    const w = await applyPaymentAct(eventId, AS.ann, { act: "withdraw", recordId: r.recordId });
    expect(w).toMatchObject({ ok: true, status: "withdrawn" });
    expect(await settlements()).toHaveLength(0);
    const h = await history(r.recordId);
    expect(h.map((x) => x.act)).toEqual(["record", "edit", "withdraw"]);
    expect(JSON.parse(h[1].before)).toMatchObject({ cents: 2500, note: "" });
    expect(JSON.parse(h[1].after)).toMatchObject({ cents: 2000, note: "half at the bar" });
  });
});

describe("rule 4: Not received settles nothing, and an organizer resolves it", () => {
  it("not received leaves the figures alone; a player cannot resolve; an organizer's paid settles", async () => {
    const before = await figures();
    const r = await recorded(AS.ann, 2500);
    const nr = await applyPaymentAct(eventId, AS.bob, { act: "not-received", recordId: r.recordId });
    expect(nr).toMatchObject({ ok: true, status: "not-received" });
    expect(await figures()).toEqual(before);
    expect(await settlements()).toHaveLength(0);

    for (const who of [AS.ann, AS.bob, AS.cat]) {
      const refused = await applyPaymentAct(eventId, who, { act: "resolve-paid", recordId: r.recordId });
      expect(refused.ok, `${who.name} resolved it`).toBe(false);
    }
    const paid = await applyPaymentAct(eventId, AS.staff, { act: "resolve-paid", recordId: r.recordId });
    expect(paid).toMatchObject({ ok: true, status: "settled" });
    expect(await figures()).toEqual({ ann: 0, bob: 0 });
    expect((await history(r.recordId)).map((h) => h.toStatus)).toEqual(["waiting", "not-received", "settled"]);
  });

  it("an organizer's not paid leaves the debt standing", async () => {
    const r = await recorded(AS.ann, 2500);
    await applyPaymentAct(eventId, AS.bob, { act: "not-received", recordId: r.recordId });
    const np = await applyPaymentAct(eventId, AS.staff, { act: "resolve-not-paid", recordId: r.recordId });
    expect(np).toMatchObject({ ok: true, status: "not-paid" });
    expect(await figures()).toEqual({ ann: -2500, bob: 2500 });
    expect(await settlements()).toHaveLength(0);
  });
});

describe("who may not", () => {
  it("a third player can neither record between two others nor confirm for them", async () => {
    const rec = await applyPaymentAct(eventId, AS.cat, { act: "record", payload: payload(1000) });
    expect(rec).toEqual({ ok: false, error: "Only the two people involved, or an organizer, can record a payment." });
    const r = await recorded(AS.ann, 1000);
    const got = await applyPaymentAct(eventId, AS.cat, { act: "got-it", recordId: r.recordId });
    expect(got.ok).toBe(false);
    expect(await prisma.paymentRecord.count({ where: { eventId } })).toBe(1);
    expect(await settlements()).toHaveLength(0);
  });

  it("a player of another tournament is refused, and so is a record of another tournament", async () => {
    const stranger = await applyPaymentAct(eventId, AS.staff, {
      act: "record",
      payload: { ...payload(1000), to: { kind: "player", playerId: zed } },
    });
    expect(stranger).toEqual({ ok: false, error: "Choose two people in this tournament." });

    const r = await recorded(AS.ann, 1000);
    // The record's id, pressed from the other tournament: matches nothing there.
    const across = await applyPaymentAct(otherEventId, AS.staff, { act: "undo", recordId: r.recordId });
    expect(across).toEqual({ ok: false, error: "That payment isn't in this tournament." });
    expect((await prisma.paymentRecord.findUniqueOrThrow({ where: { id: r.recordId } })).status).toBe("waiting");
  });

  it("a payload cannot say what the session says", async () => {
    const r = await applyPaymentAct(eventId, AS.ann, { act: "record", payload: payload(1000, { status: "settled" }) });
    expect(r.ok).toBe(false);
    const s = await applyPaymentAct(eventId, AS.ann, { act: "record", payload: payload(1000, { recordedAs: "receiver" }) });
    expect(s.ok).toBe(false);
    expect(await prisma.paymentRecord.count({ where: { eventId } })).toBe(0);
  });

  it("the demo club refuses every act and writes nothing (CONTROL: the same press lands on a real club, above)", async () => {
    const before = await prisma.paymentRecord.count({ where: { eventId: demoEventId } });
    for (const actor of [AS.staff, AS.ann, AS.bob]) {
      const r = await applyPaymentAct(demoEventId, actor, {
        act: "record",
        payload: { ...payload(1000), from: { kind: "player", playerId: demoAnn }, to: { kind: "player", playerId: demoBob } },
      });
      expect(r).toEqual({ ok: false, error: PAYMENT_DEMO_REFUSAL });
    }
    const other = await applyPaymentAct(demoEventId, AS.staff, { act: "got-it", recordId: "anything" });
    expect(other).toEqual({ ok: false, error: PAYMENT_DEMO_REFUSAL });
    expect(await prisma.paymentRecord.count({ where: { eventId: demoEventId } })).toBe(before);
    expect(await prisma.settlement.count({ where: { eventId: demoEventId } })).toBe(0);
  });
});

describe("never more than is owed, and the Settlement follows the record", () => {
  it("settling more than is owed is refused; nothing owed is nothing to settle", async () => {
    const over = await applyPaymentAct(eventId, AS.bob, { act: "record", payload: payload(2501) });
    expect(over.ok).toBe(false);
    expect(over.ok ? "" : over.error).toMatch(/^That is more than is still owed\. At most .*25\.00 can be settled\.$/);
    // Cat owes nobody and is owed by nobody.
    const none = await applyPaymentAct(eventId, AS.staff, {
      act: "record",
      payload: { ...payload(100), from: { kind: "player", playerId: cat } },
    });
    expect(none).toEqual({ ok: false, error: "Nothing final is owed between them, so there is nothing to settle." });
    expect(await settlements()).toHaveLength(0);
    expect(await prisma.paymentRecord.count({ where: { eventId } })).toBe(0);
  });

  it("a correction moves the Settlement's amount and keeps before and after; past what is owed it is refused", async () => {
    const r = await recorded(AS.bob, 1000);
    const up = await applyPaymentAct(eventId, AS.bob, { act: "correct", recordId: r.recordId, payload: { cents: 1500, method: "cash" } });
    expect(up).toMatchObject({ ok: true, status: "settled" });
    const rows = await settlements();
    expect(rows).toHaveLength(1);
    expect(rows[0].cents).toBe(1500);
    expect(await figures()).toEqual({ ann: -1000, bob: 1000 });
    const h = await history(r.recordId);
    expect(h.map((x) => x.act)).toEqual(["record", "correct"]);
    expect(JSON.parse(h[1].before)).toMatchObject({ cents: 1000, method: "bank" });
    expect(JSON.parse(h[1].after)).toMatchObject({ cents: 1500, method: "cash" });

    const tooFar = await applyPaymentAct(eventId, AS.bob, { act: "correct", recordId: r.recordId, payload: { cents: 2600 } });
    expect(tooFar.ok).toBe(false);
    expect((await settlements())[0].cents).toBe(1500);
    const payer = await applyPaymentAct(eventId, AS.ann, { act: "correct", recordId: r.recordId, payload: { cents: 100 } });
    expect(payer.ok).toBe(false);
  });

  it("undo deletes the Settlement row, keeps the record and its history, and the debt is back", async () => {
    const r = await recorded(AS.bob, 2500);
    expect(await figures()).toEqual({ ann: 0, bob: 0 });
    const undo = await applyPaymentAct(eventId, AS.staff, { act: "undo", recordId: r.recordId });
    expect(undo).toMatchObject({ ok: true, status: "undone" });
    expect(await settlements()).toHaveLength(0);
    expect(await figures()).toEqual({ ann: -2500, bob: 2500 });
    const rec = await prisma.paymentRecord.findUniqueOrThrow({ where: { id: r.recordId } });
    expect(rec).toMatchObject({ status: "undone", settlementId: "" });
    expect((await history(r.recordId)).map((h) => h.act)).toEqual(["record", "undo"]);
    const again = await applyPaymentAct(eventId, AS.staff, { act: "undo", recordId: r.recordId });
    expect(again.ok).toBe(false);
  });
});

describe("the database's own CHECK (A056)", () => {
  const row = (over: Record<string, unknown>) => ({
    eventId,
    fromKind: "player",
    fromPlayerId: ann,
    toKind: "player",
    toPlayerId: bob,
    cents: 100,
    currency: "USD",
    method: "cash",
    paidOn: today,
    status: "waiting",
    recordedAs: "payer",
    recordedByEmail: mail("ann"),
    ...over,
  });

  it("CONTROL: a well-formed row is stored", async () => {
    await expect(prisma.paymentRecord.create({ data: row({}) })).resolves.toBeTruthy();
  });

  it.each([
    ["club to club", { fromKind: "club", fromPlayerId: "", toKind: "club", toPlayerId: "" }],
    ["a player party with no player", { toPlayerId: "" }],
    ["a club party with a player", { toKind: "club" }],
    ["a player paying themselves", { toPlayerId: ann }],
    ["nothing paid", { cents: 0 }],
    ["a status the app does not know", { status: "auto-confirmed" }],
    ["a method the app does not know", { method: "crypto" }],
    ["a side that is not a person", { recordedAs: "system" }],
  ])("refuses %s", async (_what, over) => {
    await expect(prisma.paymentRecord.create({ data: row(over) as never })).rejects.toThrow(/PaymentRecord_parties|check constraint/i);
  });
});

describe("two presses at once, and the rows written before this", () => {
  it("two Got its at once settle once", async () => {
    const r = await recorded(AS.ann, 2500);
    const both = await Promise.all([
      applyPaymentAct(eventId, AS.bob, { act: "got-it", recordId: r.recordId }),
      applyPaymentAct(eventId, AS.bob, { act: "got-it", recordId: r.recordId }),
    ]);
    expect(both.filter((x) => x.ok)).toHaveLength(1);
    expect(await settlements()).toHaveLength(1);
    expect(await figures()).toEqual({ ann: 0, bob: 0 });
    expect(await prisma.paymentRecordChange.count({ where: { recordId: r.recordId } })).toBe(2);
  });

  it("a Settlement with no record still counts, as today, and the cap sees it", async () => {
    await prisma.settlement.create({ data: { eventId, fromPlayerId: ann, toPlayerId: bob, cents: 2000, recordedBy: "Before" } });
    expect(await figures()).toEqual({ ann: -500, bob: 500 });
    const over = await applyPaymentAct(eventId, AS.bob, { act: "record", payload: payload(600) });
    expect(over.ok).toBe(false);
    const fits = await applyPaymentAct(eventId, AS.bob, { act: "record", payload: payload(500) });
    expect(fits).toMatchObject({ ok: true, status: "settled" });
    expect(await settlements()).toHaveLength(2);
  });
});
