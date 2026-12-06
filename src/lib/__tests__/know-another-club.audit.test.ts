import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * "KNOW ANOTHER CLUB?" NEVER COMES BACK ONCE DISMISSED (2026-12-06), on real rows.
 * The dismissal is the PERSON's: a second event, a second club and a second session all read the same column.
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/know-another-club.audit.test.ts
 */
const prisma = new PrismaClient();
const lower = "zz-audit-knowclub";
const session = { userId: "", email: "", name: "", eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => (session.userId ? session : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { dismissKnowAnotherClub } = await import("@/app/actions/know-another-club");
const { knowAnotherClubFor } = await import("@/lib/services/know-another-club");

const orgs: Record<string, string> = {};
let userId = "";
let otherUserId = "";

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: "ZZ-AUDIT-KNOWCLUB" } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: lower } } });
}

beforeAll(async () => {
  await scrub();
  userId = (await prisma.user.create({ data: { email: `${lower}-a@example.invalid`, name: "Zz A", password: "x:unusable" } })).id;
  otherUserId = (await prisma.user.create({ data: { email: `${lower}-b@example.invalid`, name: "Zz B", password: "x:unusable" } })).id;
  for (const plan of ["society", "enterprise"]) {
    const o = await prisma.organization.create({ data: { name: `ZZ-AUDIT-KNOWCLUB ${plan}`, kind: "club" } });
    await prisma.subscription.create({ data: { organizationId: o.id, plan } });
    orgs[plan] = o.id;
  }
});
afterAll(async () => {
  await scrub();
  await prisma.$disconnect();
});

const ask = (u: string, plan: string, over: { status?: string; isStaff?: boolean } = {}) =>
  knowAnotherClubFor({ userId: u, organizationId: orgs[plan], status: "completed", isStaff: true, ...over });

describe("Know another club?", () => {
  it("is offered, then never again once the person dismisses it", async () => {
    expect(await ask(userId, "society")).toBe(true);
    session.userId = userId;
    expect((await dismissKnowAnotherClub()).ok).toBe(true);
    expect(await ask(userId, "society")).toBe(false);
    // Another club's event, same person: still gone (it is the person's, not the event's).
    expect(await ask(userId, "society", { status: "completed" })).toBe(false);
    // Another person is not affected.
    expect(await ask(otherUserId, "society")).toBe(true);
  });
  it("keeps the first moment when pressed twice", async () => {
    const first = (await prisma.user.findUnique({ where: { id: userId } }))!.knowAnotherClubDismissedAt;
    await dismissKnowAnotherClub();
    expect((await prisma.user.findUnique({ where: { id: userId } }))!.knowAnotherClubDismissedAt).toEqual(first);
  });
  it("is refused with no session, and never offered on Albatross, to a player, or before completion", async () => {
    session.userId = "";
    expect((await dismissKnowAnotherClub()).ok).toBe(false);
    expect(await ask(otherUserId, "enterprise")).toBe(false);
    expect(await ask(otherUserId, "society", { isStaff: false })).toBe(false);
    expect(await ask(otherUserId, "society", { status: "live" })).toBe(false);
  });
});
