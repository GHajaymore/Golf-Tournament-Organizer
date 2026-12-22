import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-LAST-ADMIN, THE CONTROLS: green on main (ba8eab5c9) and green after the cure.
 *
 * The red rows and the rule are in `a-club-keeps-somebody-to-run-it.audit.test.ts`. These hold what the cure
 * must NOT take away, and the two races main already wins:
 *
 *   G1  two Admins, no Commissioner: one moves themselves to Member — allowed, the other still runs it
 *   G2  two Admins, no Commissioner: one leaves — allowed
 *   G3  two Admins, no Commissioner: one deletes their account — allowed
 *   G4  the only Admin of a club with no Commissioner makes a Member its Commissioner, THEN leaves — the way out
 *   G5  a Commissioner and one Admin: the Admin moves themselves to Member — allowed, the Commissioner runs it
 *   G6  two Commissioners each make the OTHER an Admin at the same moment — the club keeps a Commissioner
 *   G7  two Admins, no Commissioner, each make the OTHER a Member at the same moment — the club keeps an Admin
 *   G8  a Commissioner and one Admin: the Admin leaves; set up again, the Admin deletes their account — both allowed
 *       (the Golf Product Lead, 22 Dec 2026: nobody left to run it means no Commissioner AND no Admin)
 *
 * G6 and G7 are held on main whichever way the two presses fall: when they overlap, each change has read the
 * club's seats inside a Serializable transaction (`serially`) and Postgres refuses one; when they do not, the
 * second caller is no longer allowed (G6: an Admin may not touch a Commissioner; G7: a Member is not staff).
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const als = await vi.hoisted(async () => new (await import("node:async_hooks")).AsyncLocalStorage<Map<string, string>>());
vi.mock("next/headers", () => ({
  cookies: async () => {
    const jar = als.getStore()!;
    return {
      get: (name: string) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { name, value };
      },
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string) => void jar.delete(name),
    };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { setOrganizationMemberRole, leaveOrganization } from "@/app/actions/organization";
import { deleteMyAccount } from "@/app/actions/account";

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-d19c";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
const NAMES: Record<string, string> = { a: "Ada Quennell", b: "Bram Oxley-Hart", m: "Mina Strand" };
let clubId = "";
let eventId = "";
const ids: Record<string, string> = {};
const jars: Record<string, Map<string, string>> = {};
const as = <T>(who: string, f: () => Promise<T>) => als.run(jars[who], f);

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

async function ensure(who: string) {
  const user = await prisma.user.findUnique({ where: { email: at(who) }, select: { id: true } });
  ids[who] = user?.id ?? (await prisma.user.create({ data: { email: at(who), name: `${TAG} ${NAMES[who]}`, password: "x", emailVerifiedAt: new Date() } })).id;
  jars[who] = jars[who] ?? new Map();
  await as(who, async () => {
    await createSession(ids[who]);
    await setActiveEvent(eventId);
  });
}

async function seats(roles: Record<string, string>) {
  await prisma.organizationMember.deleteMany({ where: { organizationId: clubId } });
  for (const [who, role] of Object.entries(roles)) {
    await prisma.organizationMember.create({ data: { organizationId: clubId, userId: ids[who], role } });
  }
}

const seatOf = (who: string) => prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: clubId, userId: ids[who] } } });
const seatId = async (who: string) => (await seatOf(who))!.id;
const runners = () => prisma.organizationMember.count({ where: { organizationId: clubId, role: { in: ["owner", "admin"] } } });
const commissioners = () => prisma.organizationMember.count({ where: { organizationId: clubId, role: "owner" } });

beforeAll(async () => {
  await cleanup();
  const club = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: false } } } });
  clubId = club.id;
  const ev = await prisma.event.create({
    data: { organizationId: club.id, name: `${TAG} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${Date.now()}` },
  });
  eventId = ev.id;
});

beforeEach(async () => {
  for (const who of ["a", "b", "m"]) await ensure(who);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("D19-LAST-ADMIN controls: what is allowed stays allowed, and the races main wins stay won", () => {
  it("G1 two Admins, no Commissioner: one moves themselves to Member, and may", async () => {
    await seats({ a: "admin", b: "admin", m: "member" });
    const r = await as("a", async () => setOrganizationMemberRole(await seatId("a"), "member"));
    expect(r, "an Admin with another Admin beside them was kept from moving down").toEqual({ ok: true });
    expect((await seatOf("a"))?.role).toBe("member");
    expect(await runners()).toBe(1);
  });

  it("G2 two Admins, no Commissioner: one leaves, and may", async () => {
    await seats({ a: "admin", b: "admin", m: "member" });
    const r = await as("a", () => leaveOrganization(clubId));
    expect(r, "an Admin with another Admin beside them was kept from leaving").toEqual({ ok: true });
    expect(await seatOf("a")).toBeNull();
  });

  it("G3 two Admins, no Commissioner: one deletes their account, and may", async () => {
    await seats({ a: "admin", b: "admin", m: "member" });
    const outcome = await as("a", () => deleteMyAccount(at("a"))).then(
      (r) => `refused: ${r.error}`,
      (e: unknown) => (/REDIRECT/.test(String(e)) ? "deleted" : `threw: ${String(e)}`),
    );
    expect(outcome, "an Admin with another Admin beside them was kept from deleting their account").toBe("deleted");
    expect(await runners()).toBe(1);
  });

  it("G4 the only Admin of a club with no Commissioner makes a Member its Commissioner, then leaves: both allowed", async () => {
    await seats({ a: "admin", m: "member" });
    const made = await as("a", async () => setOrganizationMemberRole(await seatId("m"), "owner"));
    expect(made, "the only Admin could not appoint a Commissioner, the one way out of a club with none").toEqual({ ok: true });
    const left = await as("a", () => leaveOrganization(clubId));
    expect(left, "the Admin was kept after the club had a Commissioner").toEqual({ ok: true });
    expect(await commissioners()).toBe(1);
  });

  it("G5 a Commissioner and one Admin: the Admin moves themselves to Member, and may", async () => {
    await seats({ b: "owner", a: "admin", m: "member" });
    const r = await as("a", async () => setOrganizationMemberRole(await seatId("a"), "member"));
    expect(r, "an Admin in a club with a Commissioner was kept from moving down").toEqual({ ok: true });
    expect(await commissioners()).toBe(1);
  });

  it("G6 two Commissioners each make the other an Admin at the same moment: the club keeps a Commissioner (10 races)", async () => {
    for (let i = 0; i < 10; i++) {
      await seats({ a: "owner", b: "owner", m: "member" });
      const [sa, sb] = [await seatId("a"), await seatId("b")];
      const results = await Promise.all([as("a", () => setOrganizationMemberRole(sb, "admin")), as("b", () => setOrganizationMemberRole(sa, "admin"))]);
      expect(await commissioners(), `race ${i}: the club was left with no Commissioner`).toBeGreaterThanOrEqual(1);
      expect(results.filter((r) => r.ok).length, `race ${i}: exactly one change goes through`).toBe(1);
    }
  });

  it("G8 a Commissioner and one Admin: the Admin leaves, and may; and in a club set up the same again, its Admin deletes their account, and may", async () => {
    // The Golf Product Lead, 22 Dec 2026 (question 4): "nobody left to run the club" is no Commissioner AND no Admin.
    await seats({ b: "owner", a: "admin", m: "member" });
    const left = await as("a", () => leaveOrganization(clubId));
    expect(left, "the only Admin of a club WITH a Commissioner was kept from leaving").toEqual({ ok: true });
    expect(await seatOf("a")).toBeNull();
    expect(await commissioners()).toBe(1);

    await seats({ b: "owner", a: "admin", m: "member" });
    const outcome = await as("a", () => deleteMyAccount(at("a"))).then(
      (r) => `refused: ${r.error}`,
      (e: unknown) => (/REDIRECT/.test(String(e)) ? "deleted" : `threw: ${String(e)}`),
    );
    expect(outcome, "the only Admin of a club WITH a Commissioner was kept from deleting their account").toBe("deleted");
    expect(await prisma.user.count({ where: { email: at("a") } }), "the account is still there").toBe(0);
    expect(await commissioners()).toBe(1);
  });

  it("G7 two Admins, no Commissioner, each make the other a Member at the same moment: the club keeps an Admin (10 races)", async () => {
    for (let i = 0; i < 10; i++) {
      await seats({ a: "admin", b: "admin", m: "member" });
      const [sa, sb] = [await seatId("a"), await seatId("b")];
      const results = await Promise.all([as("a", () => setOrganizationMemberRole(sb, "member")), as("b", () => setOrganizationMemberRole(sa, "member"))]);
      expect(await runners(), `race ${i}: both Admins were moved down and nobody can run the club`).toBeGreaterThanOrEqual(1);
      expect(results.filter((r) => r.ok).length, `race ${i}: exactly one change goes through`).toBe(1);
    }
  });
});
