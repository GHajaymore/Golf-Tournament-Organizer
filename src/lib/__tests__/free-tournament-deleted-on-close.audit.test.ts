import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE FREE PLAN'S TERMS, FOR NEW CLUBS ONLY (Ajay, 2026-09-29):
 *
 *   - ten players a tournament, one tournament at a time, one organizer;
 *   - a completed tournament is kept, read-only, for fifteen days and then
 *     deleted (it was deleted the moment it was completed until 2026-10-21) —
 *     after a confirmation, never without one;
 *   - every club that existed before is grandfathered: nothing capped, nothing
 *     deleted.
 *
 * Driven through the real actions against real rows, because this is the one
 * change in the app whose failure is somebody's results gone. Every deleting
 * assertion has a keeping CONTROL beside it — grandfathered, paid, held,
 * unconfirmed — so a rule that deletes everything cannot pass, and neither can
 * one that deletes nothing.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-FREE-TERMS";
const session = { email: "", name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const { createEvent, setEventStatus, applyManualCount } = await import("@/app/actions/tournament");
const { createOrganizationWithOwner } = await import("@/lib/services/organization");
const { organizationAllows } = await import("@/lib/services/entitlements");

const emailFor = (who: string) => `zz-audit-free-terms-${who}@example.invalid`;
const WHO = ["new", "old", "paid", "held", "cap", "fresh", "honours-new", "honours-old", "honours-birdie"];

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { in: WHO.map(emailFor) } } });
}

/** Sign in as `who`, with a club on `plan`, held to the terms or grandfathered. */
async function organizer(who: string, plan: string, termsApply: boolean) {
  session.email = emailFor(who);
  const user = await prisma.user.create({ data: { email: session.email, name: `${TAG} ${who}` } });
  const org = await prisma.organization.create({
    data: {
      name: `${TAG} ${who}`,
      kind: "personal",
      subscription: { create: { plan, planTermsApply: termsApply } },
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  return org.id;
}

/** Create a tournament as the signed-in organizer and make it the session's one. */
async function tournament(name: string) {
  const res = await createEvent(`${TAG} ${name}`, "custom", "single");
  const ev = await prisma.event.findFirst({ where: { name: `${TAG} ${name}` } });
  return { res, ev };
}

const exists = async (id: string) => (await prisma.event.count({ where: { id } })) === 1;

/**
 * As launching leaves it. Only a launched tournament can be completed — the
 * dashboard never offered Complete on one setting up, and since the state
 * machine's PR 4 the action refuses it too ("there is nothing to complete").
 * These tests are about what completing KEEPS, so they complete a launched one.
 */
async function launched(id: string) {
  await prisma.event.update({ where: { id }, data: { status: "live", launchedAt: new Date() } });
}

/** Complete it, confirmed, and report whether the action deleted and redirected. */
async function completeConfirmed() {
  await launched(session.eventId);
  try {
    const res = await setEventStatus(session.eventId, "completed", true);
    return { redirected: false, res };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.startsWith("REDIRECT")) throw e;
    return { redirected: true, res: null };
  }
}

beforeAll(scrub);
afterAll(async () => {
  await scrub();
  await prisma.$disconnect();
});

describe("a club created from now on is on the published terms", () => {
  it("is marked so at birth", async () => {
    session.email = emailFor("fresh");
    const orgId = await createOrganizationWithOwner({
      email: session.email,
      displayName: `${TAG} fresh`,
      orgName: `${TAG} fresh`,
    });
    const sub = await prisma.subscription.findUnique({ where: { organizationId: orgId } });
    expect(sub?.planTermsApply).toBe(true);
    expect(sub?.plan).toBe("free");
  });
});

describe("a new Free club", () => {
  let eventId = "";

  it("starts its tournament at ten places, not an open field", async () => {
    await organizer("new", "free", true);
    const { res, ev } = await tournament("new one");
    expect(res?.ok).toBe(true);
    eventId = ev!.id;
    // The FIELD holds ten — the capacity every intake path reads. The column
    // itself is the organizer's (open, 0) since 2026-10-09: storing Par's ten
    // in it kept a club at ten after it moved up a tier. See
    // `a-downgraded-field-holds-its-cap` for the upgrade direction.
    const { fieldLimitFor } = await import("@/lib/services/waitlist");
    expect(await fieldLimitFor(ev!)).toBe(10);
    session.eventId = eventId;
  });

  it("cannot run a second tournament at the same time", async () => {
    const { res, ev } = await tournament("new two");
    expect(res?.ok).toBe(false);
    // Says the rule and the way out (reworded 2026-09-30 from "includes 1
    // active tournaments. Upgrade to add more.").
    expect(res?.error).toMatch(/one tournament at a time/);
    expect(res?.error).toMatch(/Complete or delete the one you have/);
    expect(ev).toBeNull();
  });

  it("cannot pad the field past ten", async () => {
    const res = await applyManualCount(12, true);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/up to 10 players/);
  });

  it("is ASKED before completing, and is told it is kept fifteen days and then deleted; asking changes nothing", async () => {
    await launched(eventId);
    const res = await setEventStatus(session.eventId, "completed");
    expect(res.ok).toBe(false);
    expect(res.needsDeleteConfirm).toBe(true);
    expect(res.error).toMatch(/read-only, for 15 days/);
    expect(res.error).toMatch(/deleted for good/);
    expect(await exists(eventId), "an unconfirmed completion deleted the tournament").toBe(true);
    const ev = await prisma.event.findUnique({ where: { id: eventId } });
    expect(ev?.status, "an unconfirmed completion still completed it").not.toBe("completed");
  });

  /**
   * 2026-10-21 (Ajay: "keep it for 15 days"): completing used to delete the tournament on the
   * spot — at prize-giving, with the link the members had just been sent. It is now kept,
   * read-only, for fifteen days, cannot be reopened, and is deleted by the daily sweep after.
   */
  it("once confirmed it is COMPLETED and KEPT, closing fifteen days on — and everything under it stays", async () => {
    await prisma.player.create({ data: { eventId, name: `${TAG} Ann`, handicap: 10, seed: 1, status: "confirmed" } });
    const before = Date.now();
    const { redirected, res } = await completeConfirmed();
    expect(redirected, "completing still navigated away as if it had deleted").toBe(false);
    expect(res?.ok).toBe(true);
    expect(await exists(eventId), "completing deleted the tournament on the spot").toBe(true);
    expect(await prisma.player.count({ where: { eventId } })).toBe(1);
    const ev = await prisma.event.findUnique({ where: { id: eventId } });
    expect(ev?.status).toBe("completed");
    // Fifteen WHOLE days of the club's after the day it was completed (Golf Product Lead, 22 Dec 2026): it goes at the
    // midnight that begins the sixteenth, so more than fifteen times 24 hours from the press and at most sixteen.
    const days = (ev!.closesAt!.getTime() - before) / (24 * 3600 * 1000);
    expect(days, "the close is not after the whole of the fifteenth day").toBeGreaterThan(15);
    expect(days, "the close is later than the sixteenth day begins").toBeLessThanOrEqual(16.05);
  });

  it("cannot be reopened in those fifteen days — that would be a way round them", async () => {
    const res = await setEventStatus(session.eventId, "live");
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/completed and read-only, and is deleted on .+\. Move to a paid plan/);
    expect((await prisma.event.findUnique({ where: { id: eventId } }))?.status).toBe("completed");
  });

  it("the daily sweep keeps it before the fifteen days are up, and deletes it — everything under it too — after", async () => {
    const { sweepClosedPar } = await import("@/lib/services/par-sweep");
    const DAY = 24 * 3600 * 1000;
    await sweepClosedPar(new Date(Date.now() + 14 * DAY));
    expect(await exists(eventId), "the sweep deleted it before the fifteen days were up").toBe(true);
    await sweepClosedPar(new Date(Date.now() + 16 * DAY));
    expect(await exists(eventId), "the sweep kept it after the fifteen days").toBe(false);
    expect(await prisma.player.count({ where: { eventId } })).toBe(0);
  });
});

describe("the honours board is Birdie and up — for new clubs", () => {
  it("a new Par club does not have it; a club that predates the terms keeps it", async () => {
    // Every club in production is on the free plan, so this is the half that
    // stops the ladder emptying every real club's board at once.
    const newPar = await organizer("honours-new", "free", true);
    const oldPar = await organizer("honours-old", "free", false);
    const birdie = await organizer("honours-birdie", "society", true);
    expect(await organizationAllows(newPar, "honours")).toBe(false);
    expect(await organizationAllows(oldPar, "honours"), "a grandfathered club lost its honours board").toBe(true);
    expect(await organizationAllows(birdie, "honours")).toBe(true);
  });
});

describe("the controls — every one keeps the tournament", () => {
  it("a club that predates the terms keeps its completed tournament, open field and all", async () => {
    await organizer("old", "free", false);
    const { ev } = await tournament("old one");
    expect(ev!.capacity, "a grandfathered club was capped").toBe(0);
    session.eventId = ev!.id;
    // And its second tournament is not refused.
    const second = await tournament("old two");
    expect(second.res?.ok, "a grandfathered club was refused a second tournament").toBe(true);

    session.eventId = ev!.id;
    const { redirected, res } = await completeConfirmed();
    expect(redirected).toBe(false);
    expect(res?.ok).toBe(true);
    const after = await prisma.event.findUnique({ where: { id: ev!.id } });
    expect(after?.status).toBe("completed");
  });

  it("a new club on a paid plan keeps it", async () => {
    await organizer("paid", "club", true);
    const { ev } = await tournament("paid one");
    expect(ev!.capacity, "the Club plan has no field cap").toBe(0);
    session.eventId = ev!.id;
    const { redirected } = await completeConfirmed();
    expect(redirected).toBe(false);
    expect(await exists(ev!.id)).toBe(true);
  });

  it("a tournament somebody has put a hold on is kept", async () => {
    await organizer("held", "free", true);
    const { ev } = await tournament("held one");
    await prisma.event.update({
      where: { id: ev!.id },
      data: { retainUntil: new Date(Date.now() + 30 * 24 * 3600e3) },
    });
    session.eventId = ev!.id;
    const { redirected } = await completeConfirmed();
    expect(redirected).toBe(false);
    expect(await exists(ev!.id)).toBe(true);
  });
});
