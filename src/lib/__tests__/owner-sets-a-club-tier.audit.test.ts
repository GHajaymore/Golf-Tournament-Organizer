import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * The owner puts a club on a tier — the only way a plan changes, since nothing
 * in the app could before (2026-09-29). Owner only; one club by exact name or
 * nothing; and the club's standing under the terms is never touched by it.
 *
 * AND MOVING A PAID CLUB TO PAR ENDS ITS PLAN (H17 F1, 12 Dec 2026): the terms promise its tournaments are kept,
 * read-only, for twelve months. The form wrote the plan alone, and the Par sweep deleted a running league that night.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-OWNER-TIER";
const OWNER = "zz-audit-owner-tier-owner@example.invalid";
const session = { email: OWNER, name: `${TAG} owner`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("@/lib/owner", () => ({ isOwner: (email: string) => email === OWNER }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { setClubPlan } = await import("@/app/actions/owner");
const { stampParClocks, sweepClosedPar } = await import("@/lib/services/par-sweep");
const { archiveRefusalFor } = await import("@/lib/services/club-archive");

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const planOf = async (orgId: string) => prisma.subscription.findUnique({ where: { organizationId: orgId } });

beforeAll(scrub);
afterAll(async () => {
  await scrub();
  await prisma.$disconnect();
});

describe("the owner puts a club on a tier", () => {
  it("moves the one club of that name, and leaves its standing under the terms alone", async () => {
    const old = await prisma.organization.create({
      data: { name: `${TAG} Old Links`, subscription: { create: { plan: "free", planTermsApply: false } } },
    });
    const res = await setClubPlan(`${TAG} old links`, "enterprise");
    expect(res.ok).toBe(true);
    const sub = await planOf(old.id);
    expect(sub?.plan).toBe("enterprise");
    expect(sub?.planTermsApply, "moving a grandfathered club put it on the new terms").toBe(false);
  });

  it("gives a club with no subscription row one, still grandfathered", async () => {
    const bare = await prisma.organization.create({ data: { name: `${TAG} Bare Club` } });
    expect((await setClubPlan(`${TAG} Bare Club`, "club")).ok).toBe(true);
    const sub = await planOf(bare.id);
    expect(sub?.plan).toBe("club");
    expect(sub?.planTermsApply).toBe(false);
  });

  /** A club with a league whose first round was sixty days ago, still running. */
  async function withLeague(name: string, sub: { plan: string; planTermsApply: boolean; provider?: string; providerSubscriptionId?: string }) {
    const org = await prisma.organization.create({ data: { name: `${TAG} ${name}`, timeZone: "UTC", locale: "en-GB", subscription: { create: sub } } });
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const event = await prisma.event.create({
      data: {
        organizationId: org.id, name: `${TAG} ${name} league`, dates: "", course: "", city: "", address: "", regDeadline: "",
        status: "live", shape: "series", shareToken: `${TAG}-${name}-${process.pid}`,
        stages: { create: [{ position: 0, type: "Stroke Play Round", format: "Stroke Play", playedOn: day(-60) }, { position: 1, type: "Stroke Play Round", format: "Stroke Play", playedOn: day(9) }] },
      },
    });
    return { orgId: org.id, eventId: event.id };
  }
  async function tonight() {
    const at = new Date(Date.now() + 86_400_000);
    await stampParClocks(at);
    await sweepClosedPar(at);
  }
  const exists = async (id: string) => (await prisma.event.count({ where: { id } })) === 1;

  it("moving a paid club to Par archives its running league; tonight's sweep leaves it, and takes a Par club's (control)", async () => {
    const paid = await withLeague("Paid", { plan: "society", planTermsApply: true });
    const par = await withLeague("Par", { plan: "free", planTermsApply: true });
    const res = await setClubPlan(`${TAG} Paid`, "free");
    expect(res).toMatchObject({ ok: true, kept: { tournaments: 1 } });
    const sub = await planOf(paid.orgId);
    expect(sub).toMatchObject({ plan: "free", planTermsApply: true });
    expect((await prisma.event.findUnique({ where: { id: paid.eventId } }))?.archivedAt).toEqual(sub!.lapsedAt);
    expect(await archiveRefusalFor(paid.eventId)).toContain(`kept read-only until ${res.kept!.until}`);
    await tonight();
    expect(await exists(paid.eventId), "the paid club's league was deleted the same night").toBe(true);
    expect(await exists(par.eventId), "CONTROL: the sweep took nothing, so this proves nothing").toBe(false);

    expect((await setClubPlan(`${TAG} Paid`, "society")).ok).toBe(true);
    expect(await archiveRefusalFor(paid.eventId), "a paid plan again did not bring it back").toBeNull();
  });

  it("a club that predates the terms, moved to Par, keeps its league as it was", async () => {
    const old = await withLeague("Predates", { plan: "society", planTermsApply: false });
    expect(await setClubPlan(`${TAG} Predates`, "free")).toEqual({ ok: true, club: `${TAG} Predates` });
    expect(await planOf(old.orgId)).toMatchObject({ plan: "free", planTermsApply: false, lapsedAt: null });
    await tonight();
    expect(await exists(old.eventId)).toBe(true);
    expect(await archiveRefusalFor(old.eventId)).toBeNull();
  });

  it("refuses a club that pays online, and moves nothing", async () => {
    const online = await withLeague("Online", { plan: "society", planTermsApply: true, provider: "stripe", providerSubscriptionId: "sub_zz_owner_tier" });
    const res = await setClubPlan(`${TAG} Online`, "free");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("pays for its plan online");
    expect(await planOf(online.orgId)).toMatchObject({ plan: "society", lapsedAt: null });
    expect(await archiveRefusalFor(online.eventId)).toBeNull();
  });

  it("changes nothing when two clubs share the name", async () => {
    const a = await prisma.organization.create({ data: { name: `${TAG} Twin`, subscription: { create: { plan: "free" } } } });
    await prisma.organization.create({ data: { name: `${TAG} Twin`, subscription: { create: { plan: "free" } } } });
    const res = await setClubPlan(`${TAG} Twin`, "club");
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/More than one club/);
    expect((await planOf(a.id))?.plan).toBe("free");
  });

  it("refuses a tier that does not exist, and anybody who is not the owner", async () => {
    const c = await prisma.organization.create({ data: { name: `${TAG} Gate`, subscription: { create: { plan: "free" } } } });
    expect((await setClubPlan(`${TAG} Gate`, "platinum")).ok).toBe(false);
    session.email = "zz-audit-owner-tier-stranger@example.invalid";
    try {
      const res = await setClubPlan(`${TAG} Gate`, "club");
      expect(res.ok).toBe(false);
      expect(res.error).toBe("Not found.");
    } finally {
      session.email = OWNER;
    }
    expect((await planOf(c.id))?.plan).toBe("free");
  });
});
