import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * APPROVING A REQUEST TO JOIN NEVER CHANGES A SEAT (F-1464-1, 5 Dec 2026). Run as the attack, with the
 * real session and the real actions, on zz rows deleted in afterAll.
 *
 * `approveJoinRequest` upserted `{ role: granted }` with no membership rule, and a request stayed pending
 * after its person was added another way. So:
 *
 *   1. U asks to join. The Commissioner adds U on Staff instead of answering, later makes U Commissioner,
 *      then leaves (allowed: there are two).
 *   2. An Admin presses Approve on U's old request, as a Member. U's Commissioner seat is overwritten and
 *      the club has NO Commissioner — the Admin may then seat themselves and delete the club (the 12 Nov
 *      takeover, by another door).
 *
 * Now: adding somebody answers their pending request; and a request whose person already holds a seat
 * is refused, never approved over it, and nothing is written (a pending row from before this fix is the
 * case the second guard is for). A newcomer's request is still approved as before (the control).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-request-never-reseats-staff.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<typeof import("@/lib/email")>()),
  sendStaffInviteEmail: async () => {},
  sendJoinRequestEmail: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addOrganizationMember, setOrganizationMemberRole, leaveOrganization } from "@/app/actions/organization";
import { approveJoinRequest } from "@/app/actions/join";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-REQRESEAT";
const lower = TAG.toLowerCase();
const at = (who: string) => `${lower}.${who}@example.invalid`;

let clubId = "";
let eventId = "";
const userIds: Record<string, string> = {};

async function signIn(who: string) {
  jar.clear();
  await createSession(userIds[who]);
  await setActiveEvent(eventId);
}
const seatOf = async (who: string) =>
  (await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: clubId, userId: userIds[who] } },
    select: { id: true, role: true },
  })) ?? null;
const requestOf = (who: string) =>
  prisma.joinRequest.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: clubId, userId: userIds[who] } } });
const commissioners = () => prisma.organizationMember.count({ where: { organizationId: clubId, role: "owner" } });

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  if (ids.length) {
    await prisma.joinRequest.deleteMany({ where: { organizationId: { in: ids } } });
    await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
    await prisma.organizationMember.deleteMany({ where: { organizationId: { in: ids } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: lower } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  // On the Club plan (ten staff seats), so no seat limit stands between the steps and the rule under test.
  const club = await prisma.organization.create({
    data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } },
  });
  clubId = club.id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: club.id, name: `${TAG} medal`, dates: "", course: "", city: "", address: "",
        regDeadline: "", shareToken: `${lower}-${Date.now()}`,
      },
    })
  ).id;
  for (const who of ["boss", "admin", "asker", "newcomer"]) {
    userIds[who] = (
      await prisma.user.create({ data: { email: at(who), name: `${TAG} ${who}`, password: "x", emailVerifiedAt: new Date() } })
    ).id;
  }
  await prisma.organizationMember.create({ data: { organizationId: clubId, userId: userIds.boss, role: "owner" } });
  await prisma.organizationMember.create({ data: { organizationId: clubId, userId: userIds.admin, role: "admin" } });
  for (const who of ["asker", "newcomer"]) {
    await prisma.joinRequest.create({ data: { organizationId: clubId, userId: userIds[who], note: `${TAG} let me in` } });
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a request to join never re-seats somebody on the staff", () => {
  it("adding somebody on Staff answers their pending request", async () => {
    await signIn("boss");
    expect((await addOrganizationMember(at("asker"), "", "admin")).ok).toBe(true);
    const r = await requestOf("asker");
    expect(r.status, "the request is answered by the seat").toBe("approved");
    expect(r.decidedRole).toBe("admin");
  });

  it("the asker becomes Commissioner and the first Commissioner leaves: one Commissioner, the asker", async () => {
    const seat = await seatOf("asker");
    expect((await setOrganizationMemberRole(seat!.id, "owner")).ok).toBe(true);
    expect((await leaveOrganization(clubId)).ok).toBe(true);
    expect(await commissioners()).toBe(1);
    expect((await seatOf("asker"))?.role).toBe("owner");
  });

  it("an Admin approving the sole Commissioner's stale request as a Member is refused, and the seat stands", async () => {
    // A request left pending from before this fix, exactly as the rows in production are.
    await prisma.joinRequest.update({
      where: { organizationId_userId: { organizationId: clubId, userId: userIds.asker } },
      data: { status: "pending", decidedAt: null, decidedBy: "", decidedRole: "" },
    });
    await signIn("admin");
    const { id } = await requestOf("asker");
    const answer = await approveJoinRequest(id, "member");
    expect(answer.ok, "the takeover's first step").toBe(false);
    expect(answer.ok ? "" : answer.error).toMatch(/already on the staff/);

    expect((await seatOf("asker"))?.role, "the Commissioner is still the Commissioner").toBe("owner");
    expect(await commissioners()).toBe(1);
    expect((await requestOf("asker")).status, "a refusal writes nothing; Decline clears it").toBe("pending");

    // Nor as an Admin or a Guest: a request never changes a seat, up or down.
    for (const role of ["admin", "guest"]) {
      expect((await approveJoinRequest(id, role)).ok, role).toBe(false);
      expect((await seatOf("asker"))?.role, role).toBe("owner");
    }
  });

  it("CONTROL: a newcomer's request is approved as before", async () => {
    const { id } = await requestOf("newcomer");
    expect(await approveJoinRequest(id, "member")).toEqual({ ok: true });
    expect((await seatOf("newcomer"))?.role).toBe("member");
    const r = await requestOf("newcomer");
    expect(r.status).toBe("approved");
    expect(r.decidedRole).toBe("member");
  });
});
