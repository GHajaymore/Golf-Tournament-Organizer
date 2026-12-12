import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./source";

/**
 * A PLAN THAT STARTS, MOVES OR ENDS, BY EVERY WAY IT CAN (hunt H17, 12 Dec 2026).
 *
 * The real services and the real owner action on stand-in rows; real rows are in the audits
 * (`owner-sets-a-club-tier`, `a-lapsed-club-keeps-a-read-only-archive`, `a-downgraded-field-holds-its-cap`).
 * Worked by hand from the terms and the price page first:
 *
 *   F1  the terms: every tournament a club has on the day its plan ends is kept read-only for twelve months.
 *       So a paid club the owner moves to Par is archived, and tonight's Par sweep deletes nothing.
 *   F2  a checkout whose first payment never came bought nothing, so it ends nothing.
 *   F3  Birdie is $49 a month and holds 64; Eagle is $175 and holds any field. The charge decides.
 *   F6  Par holds 10. Fifteen entered, so five wait; Birdie holds 64, so all five are in, first come first.
 */
const fake = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  const db = { sub: null as Row | null, events: [] as Row[], players: [] as Row[], purged: [] as string[], faults: [] as string[] };
  /** The few filters these services use, honoured: a stand-in that ignores `where` proves nothing. */
  const holds = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([k, w]) => {
      if (k === "organization") return (w as { subscription: Row }).subscription && !!db.sub && holds(db.sub, (w as { subscription: Row }).subscription);
      if (k === "OR") return (w as Row[]).some((o) => holds(row, o));
      const v = row[k] ?? null;
      if (w === null || typeof w !== "object" || w instanceof Date) return v === w;
      const op = w as { not?: unknown; in?: unknown[]; notIn?: unknown[]; lte?: Date };
      if ("not" in op && v === op.not) return false;
      if (op.in && !op.in.includes(v)) return false;
      if (op.notIn && op.notIn.includes(v)) return false;
      if (op.lte && !(v instanceof Date && v <= op.lte)) return false;
      return true;
    });
  const table = (rows: () => Row[]) => ({
    count: async (a: { where: Row }) => rows().filter((r) => holds(r, a.where)).length,
    findMany: async (a: { where: Row; take?: number }) => rows().filter((r) => holds(r, a.where)).slice(0, a.take).map((r) => ({ ...r })),
    findUnique: async (a: { where: Row }) => rows().find((r) => holds(r, a.where)) ?? null,
    updateMany: async (a: { where: Row; data: Row }) => {
      const hit = rows().filter((r) => holds(r, a.where));
      for (const r of hit) Object.assign(r, a.data);
      return { count: hit.length };
    },
  });
  const org = { id: "org", isDemo: false, name: "zz Club", timeZone: "UTC", locale: "en-GB" };
  const none = { findMany: async () => [], count: async () => 0 };
  const prisma: Record<string, unknown> = {
    organization: { findUnique: async () => ({ ...org, subscription: db.sub }), findMany: async () => [org] },
    platformSetting: { findUnique: async () => null },
    subscription: {
      ...table(() => (db.sub ? [db.sub] : [])),
      upsert: async (a: { create: Row; update: Row }) => (db.sub = db.sub ? Object.assign(db.sub, a.update) : { plan: "free", planTermsApply: false, lapsedAt: null, ...a.create }),
    },
    event: table(() => db.events),
    player: table(() => db.players),
    scorecard: none, teamScorecard: none, match: none, bracketWinner: none, bracketReport: none,
  };
  prisma.$transaction = async (f: (tx: unknown) => unknown) => f(prisma);
  return { db, prisma };
});
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/error-report", () => ({ reportFault: async (m: string) => void fake.db.faults.push(m) }));
vi.mock("@/lib/services/field-notify", () => ({ notifyFieldChange: async () => {} }));
vi.mock("@/lib/services/action-shared", () => ({ logAudit: async () => {} }));
vi.mock("@/lib/services/field-change", () => ({ fieldRefusal: async () => null }));
vi.mock("@/lib/services/purge", () => ({ purgeEvents: async (w: { id: string }) => { fake.db.purged.push(w.id); return 1; } }));
vi.mock("@/lib/auth", async (orig) => ({ ...((await orig()) as object), getSession: async () => ({ userId: "u", email: "zz-owner@example.invalid", eventId: "", role: "admin" }) }));
vi.mock("@/lib/owner", async (orig) => ({ ...((await orig()) as object), isOwner: () => true }));

const { applySubscriptionWrite, handleStripeEvent } = await import("@/lib/services/billing");
const { fieldCapFor } = await import("@/lib/services/limits");
const { stampParClocks, sweepClosedPar } = await import("@/lib/services/par-sweep");
const { parsePricingOverrides } = await import("@/lib/plans");
const { setClubPlan } = await import("@/app/actions/owner");

const ENDED = Date.UTC(2026, 11, 1) / 1000;
/** What Stripe holds after our checkout sold `plan`: its metadata never changes again, the price may. */
const stripeSub = (over: Record<string, unknown> = {}, plan = "society", amount = plan === "club" ? 17500 : 4900) => ({
  id: "sub_zz", status: "active", customer: "cus_zz",
  metadata: { organizationId: "org", plan, price: plan === "club" ? "usd:17500:month" : "usd:4900:month" },
  items: { data: [{ current_period_end: ENDED, price: { unit_amount: amount, currency: "usd", recurring: { interval: "month", interval_count: 1 } } }] },
  ...over,
});
const hears = (s: ReturnType<typeof stripeSub>, prices = parsePricingOverrides(undefined)) =>
  handleStripeEvent(
    { type: "customer.subscription.updated", data: { object: { id: s.id } } },
    { retrieveSubscription: async () => s, prices: async () => prices, apply: applySubscriptionWrite },
  );
/** A league whose first round was sixty days before the night of 11 Dec. */
const league = (over: Record<string, unknown> = {}) => ({
  id: "ev", organizationId: "org", shape: "series", status: "live", archivedAt: null, closesAt: null, retainUntil: null,
  capacity: 0, playerCountMode: "auto", manualPlayerCount: 32, stages: [{ playedOn: "2026-10-12" }, { playedOn: "2026-12-20" }], ...over,
});
const club = (over: Record<string, unknown>) => ({
  organizationId: "org", plan: "free", status: "active", provider: "", providerCustomerId: null, providerSubscriptionId: null, planTermsApply: true, lapsedAt: null, ...over,
});
const NIGHT = new Date("2026-12-12T03:00:00Z");
async function tonight() {
  await stampParClocks(NIGHT);
  return (await sweepClosedPar(NIGHT)).deleted;
}

beforeEach(() => Object.assign(fake.db, { sub: club({}), events: [league()], players: [], purged: [], faults: [] }));

describe("a paid plan that ends (F1)", () => {
  it("by the owner's form: archived, on Par's terms, and not deleted that night", async () => {
    fake.db.sub = club({ plan: "society" });
    fake.db.events = [league(), league({ id: "done", status: "completed" })];
    const res = await setClubPlan("zz Club", "free");
    expect(res).toMatchObject({ ok: true, club: "zz Club", kept: { tournaments: 2 } });
    expect(fake.db.sub).toMatchObject({ plan: "free", planTermsApply: true });
    expect(fake.db.sub!.lapsedAt).toBeInstanceOf(Date);
    expect(fake.db.events.map((e) => e.archivedAt)).toEqual([fake.db.sub!.lapsedAt, fake.db.sub!.lapsedAt]);
    expect(await tonight()).toBe(0);
  });

  it("CONTROL: the sweep does delete a Par club's league of the same age", async () => {
    expect(await tonight()).toBe(1);
    expect(fake.db.purged).toEqual(["ev"]);
  });

  it("at Stripe: the same, from Stripe's own end date, and a replay moves nothing", async () => {
    fake.db.sub = club({ plan: "society", provider: "stripe", providerSubscriptionId: "sub_zz" });
    await hears(stripeSub({ status: "canceled", ended_at: ENDED }));
    expect(fake.db.sub).toMatchObject({ plan: "free", status: "canceled", planTermsApply: true, lapsedAt: new Date(ENDED * 1000) });
    fake.db.events.push(league({ id: "par-since" }));
    await hears(stripeSub({ status: "canceled", ended_at: ENDED + 86_400 }));
    expect(fake.db.sub!.lapsedAt).toEqual(new Date(ENDED * 1000));
    expect(fake.db.events.map((e) => e.archivedAt)).toEqual([new Date(ENDED * 1000), null]);
  });

  it("a club already on Par ends nothing by being set to Par", async () => {
    await setClubPlan("zz Club", "free");
    expect(fake.db.sub!.lapsedAt).toBeNull();
    expect(fake.db.events[0].archivedAt).toBeNull();
  });

  it("a club that predates the terms keeps its tournaments as they are: not archived, not swept", async () => {
    fake.db.sub = club({ plan: "society", planTermsApply: false });
    expect(await setClubPlan("zz Club", "free")).toEqual({ ok: true, club: "zz Club" });
    expect(fake.db.sub).toMatchObject({ plan: "free", planTermsApply: false, lapsedAt: null });
    expect(fake.db.events[0].archivedAt).toBeNull();
    expect(await tonight()).toBe(0);
  });

  it("a paid plan set again brings everything back", async () => {
    fake.db.sub = club({ plan: "society" });
    await setClubPlan("zz Club", "free");
    await setClubPlan("zz Club", "club");
    expect(fake.db.sub).toMatchObject({ plan: "club", lapsedAt: null });
    expect(fake.db.events[0].archivedAt).toBeNull();
  });

  it("the owner's form is refused for a club that pays online, whichever tier, and nothing moves", async () => {
    fake.db.sub = club({ plan: "society", provider: "stripe", providerSubscriptionId: "sub_zz" });
    for (const tier of ["free", "enterprise"]) {
      const res = await setClubPlan("zz Club", tier);
      expect(res.ok).toBe(false);
      expect(res.error).toContain("pays for its plan online");
    }
    expect(fake.db.sub).toMatchObject({ plan: "society", lapsedAt: null });
    expect(fake.db.events[0].archivedAt).toBeNull();
  });
});

describe("a payment that ends nothing (F2)", () => {
  it("a first payment that never goes through leaves the club on the plan it had", async () => {
    fake.db.sub = club({ plan: "society" });
    expect(await hears(stripeSub({ status: "incomplete_expired", ended_at: ENDED }, "club"))).toBe("unrecognised");
    expect(fake.db.sub).toMatchObject({ plan: "society", status: "active", providerSubscriptionId: null });
    expect(fake.db.events[0].archivedAt).toBeNull();
    expect(await tonight()).toBe(0);
  });

  it("a Par club's checkout that was never paid and is then cancelled freezes none of its tournaments", async () => {
    for (const before of [club({ plan: "free", planTermsApply: false }), null]) {
      fake.db.sub = before && { ...before };
      await hears(stripeSub({ status: "canceled", ended_at: ENDED }, "club"));
      expect(fake.db.sub).toEqual(before);
      expect(fake.db.events[0].archivedAt).toBeNull();
    }
  });

  it("the old subscription's cancellation, heard late, does not end a plan the owner has arranged since", async () => {
    fake.db.sub = club({ plan: "free", status: "canceled", provider: "stripe", providerSubscriptionId: "sub_zz", lapsedAt: new Date(ENDED * 1000) });
    await setClubPlan("zz Club", "society");
    await hears(stripeSub({ status: "canceled", ended_at: ENDED }));
    expect(fake.db.sub).toMatchObject({ plan: "society", lapsedAt: null });
    expect(fake.db.events[0].archivedAt).toBeNull();
  });
});

describe("the plan follows the price charged (F3)", () => {
  it("Birdie to Eagle in Manage billing: $175, so any size of field; and back: $49, so 64", async () => {
    await hears(stripeSub());
    expect([fake.db.sub!.plan, await fieldCapFor("org")]).toEqual(["society", 64]);
    await hears(stripeSub({}, "society", 17500));
    expect([fake.db.sub!.plan, await fieldCapFor("org")]).toEqual(["club", null]);
    await hears(stripeSub({}, "society", 4900));
    expect([fake.db.sub!.plan, await fieldCapFor("org")]).toEqual(["society", 64]);
    expect(fake.db.faults).toEqual([]);
  });

  it("a price no plan has changes no plan and is reported, whoever is paying it", async () => {
    await hears(stripeSub());
    expect(await hears(stripeSub({ status: "past_due" }, "society", 12300))).toBe("unknown-price");
    expect(fake.db.sub, "the plan stays, and a failed card is still said").toMatchObject({ plan: "society", status: "past_due" });
    fake.db.sub = club({});
    expect(await hears(stripeSub({}, "society", 12300))).toBe("unknown-price");
    expect(fake.db.sub, "never guessed from what the checkout sold").toEqual(club({}));
    expect(fake.db.faults).toHaveLength(2);
  });

  it("an unknown price still ends when it is cancelled", async () => {
    fake.db.sub = club({ plan: "society", provider: "stripe", providerSubscriptionId: "sub_zz" });
    await hears(stripeSub({ status: "canceled", ended_at: ENDED }, "society", 12300));
    expect(fake.db.sub).toMatchObject({ plan: "free" });
    expect(fake.db.events[0].archivedAt).toEqual(new Date(ENDED * 1000));
  });

  it("our prices going up takes no plan from a club still charged what it bought at", async () => {
    const dearer = parsePricingOverrides(JSON.stringify({ plans: { society: { monthly: 59 }, club: { monthly: 199 } } }));
    await hears(stripeSub(), dearer);
    expect(fake.db.sub).toMatchObject({ plan: "society" });
    expect(fake.db.faults).toEqual([]);
  });
});

describe("paying lets the waiting list in (F6)", () => {
  const field = (confirmed: number, of: number) =>
    Array.from({ length: of }, (_, i) => ({ id: `p${i + 1}`, eventId: "ev", name: `zz ${i + 1}`, email: "", seed: i + 1, status: i < confirmed ? "confirmed" : "waitlisted" }));
  const waiting = () => fake.db.players.filter((p) => p.status === "waitlisted").map((p) => p.id);

  it("ten in and five waiting on Par; the club pays for Birdie; all fifteen are in", async () => {
    fake.db.players = field(10, 15);
    await hears(stripeSub());
    expect(waiting()).toEqual([]);
  });

  it("in the order they queued, up to the number the organizer set", async () => {
    fake.db.events = [league({ capacity: 12 })];
    fake.db.players = field(10, 15);
    await hears(stripeSub());
    expect(waiting()).toEqual(["p13", "p14", "p15"]);
  });

  it("a renewal of the same plan moves nobody: a place the organizer is holding stays held", async () => {
    await hears(stripeSub());
    fake.db.players = field(10, 11);
    await hears(stripeSub());
    expect(waiting()).toEqual(["p11"]);
  });

  it("a completed or archived tournament is never added to", async () => {
    fake.db.events = [league({ status: "completed" })];
    fake.db.players = field(10, 11);
    await hears(stripeSub());
    expect(waiting()).toEqual(["p11"]);
  });
});

/** Every place the app writes a Subscription row. A new one must be read against the rules above before it is added here. */
it("no other file writes a club's plan, and only endPaidPlan archives a club", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const full = join(dir, f);
      if (statSync(full).isDirectory()) { if (f !== "__tests__") walk(full); } else if (/\.tsx?$/.test(f)) files.push(full);
    }
  };
  walk(join(process.cwd(), "src"));
  const src = files.map((f) => ({ f: f.slice(process.cwd().length + 1).split("\\").join("/"), text: stripComments(readFileSync(f, "utf8")) }));
  const named = (re: RegExp) => src.filter((s) => re.test(s.text)).map((s) => s.f).sort();
  expect(named(/\bsubscription\s*\.\s*(create|createMany|update|updateMany|upsert)\(/)).toEqual([
    "src/app/actions/owner.ts",
    "src/lib/services/billing.ts",
    "src/lib/services/club-archive.ts",
  ]);
  expect(named(/data:\s*\{\s*archivedAt:(?!\s*null)/)).toEqual(["src/lib/services/club-archive.ts"]);
});
