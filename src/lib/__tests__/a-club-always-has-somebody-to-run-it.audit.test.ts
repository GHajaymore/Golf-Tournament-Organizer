import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A CLUB ALWAYS HAS SOMEBODY TO RUN IT (J42, 5 Dec 2026). Real sessions, real actions, zz rows deleted
 * in afterAll.
 *
 * F-1464-2 (QA gate 1 on #1464). The membership rule kept the LAST Commissioner, and nobody else: a
 * legacy club with no Commissioner, run by one Admin, lost its last runner the moment that Admin left,
 * stepped down to Member or deleted their account. Its Members and Guests were stranded, and the
 * ownerless hatch (`clubHasNoOwner`) then handed the club to every event Admin of any of its events —
 * a co-organizer of one tournament included — who could seat themselves Commissioner and delete it.
 * Now the same rule keeps the last Admin of a club with no Commissioner: refused at every door, with
 * the way out said (seat somebody else Commissioner, then go), which is proved to work (the control).
 *
 *   legacy club     an Admin, a Member, a Guest; no Commissioner. The Admin may not leave, step down,
 *                   remove themselves, re-add themselves lower, or delete their account (both the
 *                   action and the deletion's own transaction); an outsider event Admin never gets the
 *                   hatch. CONTROL: once the Admin seats the Member Commissioner, the Admin may go.
 *
 * And the two repairs of a club that is ALREADY in the ownerless state (the Security Lead's owed item
 * on #1464 at 7e13cb58):
 *
 *   by the action   stranded club (a Member who organizes its event, a Guest): that event Admin adds
 *                   themselves as Commissioner through the hatch -> exactly one Commissioner, the hatch
 *                   shuts for the club's other event Admin. CONTROL: in a club an Admin runs, an event
 *                   Admin with no seat is refused the same call and gains nothing.
 *   by the backfill stranded club with two event Admins -> exactly one Commissioner (the first by
 *                   email of the oldest event), Member and Guest kept. CONTROL: a healthy club
 *                   (Commissioner, Admin, Member) is not planned and its seats are byte-for-byte as they were.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-club-always-has-somebody-to-run-it.audit.test.ts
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
import {
  addOrganizationMember,
  setOrganizationMemberRole,
  removeOrganizationMember,
  leaveOrganization,
} from "@/app/actions/organization";
import { deleteMyAccount } from "@/app/actions/account";
import { deleteAccountAndAccess, lastAdminClubs, soleOwnedClubs } from "@/lib/services/account-deletion";
import { staffClubsOf } from "@/lib/services/staff-seen";
import { organizationAccessFor } from "@/lib/services/org-access";
import { planOwnerBackfill, applyOwnerBackfill, countAdminRunNoCommissioner } from "../../../scripts/backfill-org-owners";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-SOMEBODYRUNS";
const lower = TAG.toLowerCase();
const at = (who: string) => `${lower}.${who}@example.invalid`;

const clubs: Record<string, string> = {};
const events: Record<string, string> = {};
const users: Record<string, string> = {};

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

let n = 0;
/** A club on the Club plan (so no seat limit stands between a step and the rule), its seats, and events. */
async function club(key: string, seats: [string, string][], eventAdmins: string[][]) {
  const org = await prisma.organization.create({
    data: { name: `${TAG} ${key}`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } },
  });
  clubs[key] = org.id;
  for (const [who, role] of seats) {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: await user(who), role } });
  }
  // Oldest first: event i is made i days after the first.
  for (const [i, admins] of eventAdmins.entries()) {
    n += 1;
    const e = await prisma.event.create({
      data: {
        organizationId: org.id, name: `${TAG} ${key} medal ${i}`, dates: "", course: "", city: "", address: "",
        regDeadline: "", shareToken: `${lower}-${n}-${Date.now()}`,
        createdAt: new Date(Date.UTC(2025, 0, 1 + i, 9)),
      },
    });
    if (i === 0) events[key] = e.id;
    for (const who of admins) {
      await prisma.account.create({ data: { eventId: e.id, email: at(who), name: `${TAG} ${who}`, role: "admin" } });
    }
  }
}
async function user(who: string) {
  users[who] ??= (
    await prisma.user.create({ data: { email: at(who), name: `${TAG} ${who}`, password: "x:unusable", emailVerifiedAt: new Date() } })
  ).id;
  return users[who];
}

async function signIn(who: string, key: string) {
  jar.clear();
  expect(await createSession(users[who]), `${who} signs in`).toBe(true);
  await setActiveEvent(events[key]);
}
const seatOf = async (key: string, who: string) =>
  users[who]
    ? await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: clubs[key], userId: users[who] } },
        select: { id: true, role: true },
      })
    : null;
const seatsOf = async (key: string) =>
  (
    await prisma.organizationMember.findMany({
      where: { organizationId: clubs[key] },
      select: { id: true, role: true, invitedUnseenAt: true, user: { select: { email: true } } },
    })
  )
    .map((m) => `${m.role}:${m.user.email}:${m.id}:${m.invitedUnseenAt?.toISOString() ?? "-"}`)
    .sort();
const commissioners = (key: string) => prisma.organizationMember.count({ where: { organizationId: clubs[key], role: "owner" } });
const errorOf = (r: { ok: boolean; error?: string }) => (r.ok ? "" : (r.error ?? ""));

beforeAll(async () => {
  await cleanup();
  // F-1464-2: one Admin runs it, no Commissioner; a visitor organizes one of its events.
  await club("legacy club", [["lead", "admin"], ["mem", "member"], ["gst", "guest"]], [["visitor"]]);
  // Repair by the action: nobody runs it; its Member organizes its event, as does a co-organizer.
  await club("stranded club", [["organizer", "member"], ["s-guest", "guest"]], [["organizer", "co-organizer"]]);
  // Its control: an Admin runs it; an event Admin with no seat.
  await club("admin-run club", [["k-admin", "admin"]], [["outsider"]]);
  // Repair by the backfill: nobody runs it; the oldest event has two Admins, a later one another.
  await club("backfill club", [["b-member", "member"], ["b-guest", "guest"]], [["b-zed", "b-able"], ["b-early"]]);
  // Its control: a healthy club.
  await club("healthy club", [["h-owner", "owner"], ["h-admin", "admin"], ["h-member", "member"]], [["h-visitor"]]);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the last Admin of a club with no Commissioner is kept (F-1464-2)", () => {
  const ONLY_ADMIN = /only Admin.*no Commissioner/;

  it("is warned on Your account before pressing: not offered Leave, and named for Delete (owed item 3, #1472)", async () => {
    const legacy = clubs["legacy club"];
    const leadRow = (await staffClubsOf(users.lead)).find((c) => c.organizationId === legacy);
    expect(leadRow, "the legacy club is on the lead's list").toBeDefined();
    expect(leadRow?.onlyOwner, "the last Admin is offered a Leave the server refuses").toBe(true);
    expect(await lastAdminClubs(users.lead)).toEqual([`${TAG} legacy club`]);
    expect(await soleOwnedClubs(users.lead), "an Admin is not a Commissioner").toEqual([]);
    // CONTROLS: a Member runs nothing and may always go.
    expect((await staffClubsOf(users.mem)).find((c) => c.organizationId === legacy)?.onlyOwner).toBe(false);
    expect(await lastAdminClubs(users.mem)).toEqual([]);
  });

  it("may not leave", async () => {
    await signIn("lead", "legacy club");
    const r = await leaveOrganization(clubs["legacy club"]);
    expect(r.ok, "the last runner walked out").toBe(false);
    expect(errorOf(r)).toMatch(ONLY_ADMIN);
    expect((await seatOf("legacy club", "lead"))?.role).toBe("admin");
  });

  it("may not step down to Member or Guest, remove themselves, or re-add themselves lower", async () => {
    await signIn("lead", "legacy club");
    const seat = (await seatOf("legacy club", "lead"))!;
    for (const role of ["member", "guest"]) {
      const r = await setOrganizationMemberRole(seat.id, role);
      expect(r.ok, `stepped down to ${role}`).toBe(false);
      expect(errorOf(r)).toMatch(ONLY_ADMIN);
    }
    expect((await removeOrganizationMember(seat.id)).ok, "removed themselves").toBe(false);
    expect((await addOrganizationMember(at("lead"), "", "member")).ok, "re-added as a Member").toBe(false);
    expect((await seatOf("legacy club", "lead"))?.role).toBe("admin");
  });

  it("may not delete their account — refused by the action and by the deletion's own transaction", async () => {
    await signIn("lead", "legacy club");
    const r = await deleteMyAccount(at("lead"));
    expect(errorOf(r)).toMatch(new RegExp(`only Admin of ${TAG} legacy club, and it has no Commissioner`));
    // The transaction asks again for itself (a pre-check read outside it is not the guard).
    expect(await deleteAccountAndAccess(users.lead, at("lead"))).toEqual({ soleOwnerOf: [], lastAdminOf: [`${TAG} legacy club`] });
    expect(await prisma.user.count({ where: { id: users.lead } }), "the account is still there").toBe(1);
    expect((await seatOf("legacy club", "lead"))?.role).toBe("admin");
  });

  it("so the hatch never opens on it: an event Admin with no seat is still denied", async () => {
    expect((await organizationAccessFor(at("visitor"), clubs["legacy club"], "admin")).reason).toBe("denied");
  });

  it("CONTROL, the way out it names: seat somebody else Commissioner, then go", async () => {
    await signIn("lead", "legacy club");
    const mem = (await seatOf("legacy club", "mem"))!;
    expect(await setOrganizationMemberRole(mem.id, "owner")).toEqual({ ok: true });
    expect(await leaveOrganization(clubs["legacy club"])).toEqual({ ok: true });
    expect(await seatOf("legacy club", "lead")).toBeNull();
    expect(await commissioners("legacy club")).toBe(1);
    expect((await seatOf("legacy club", "gst"))?.role, "the Guest keeps their seat").toBe("guest");
    // And the page now warns the new Commissioner, by the same rule.
    expect((await staffClubsOf(users.mem)).find((c) => c.organizationId === clubs["legacy club"])?.onlyOwner).toBe(true);
    expect(await soleOwnedClubs(users.mem)).toEqual([`${TAG} legacy club`]);
  });
});

describe("a club nobody runs is repaired to exactly one Commissioner", () => {
  it("by the action: its event Admin seats themselves Commissioner through the hatch", async () => {
    await signIn("organizer", "stranded club");
    expect(await addOrganizationMember(at("organizer"), "", "owner")).toEqual({ ok: true });
    expect(await commissioners("stranded club")).toBe(1);
    expect((await seatOf("stranded club", "organizer"))?.role, "their Member seat became the Commissioner's").toBe("owner");
    expect((await seatOf("stranded club", "s-guest"))?.role).toBe("guest");
    expect(await prisma.organizationMember.count({ where: { organizationId: clubs["stranded club"] } })).toBe(2);
    expect((await organizationAccessFor(at("co-organizer"), clubs["stranded club"], "admin")).reason, "the hatch shut").toBe("denied");
  });

  it("CONTROL: in a club an Admin runs, an event Admin with no seat is refused the same call and gains nothing", async () => {
    await user("outsider");
    await signIn("outsider", "admin-run club");
    expect((await addOrganizationMember(at("outsider"), "", "owner")).ok).toBe(false);
    expect(await seatOf("admin-run club", "outsider")).toBeNull();
    expect(await commissioners("admin-run club")).toBe(0);
    expect((await seatOf("admin-run club", "k-admin"))?.role).toBe("admin");
  });

  it("by the backfill: exactly one Commissioner, the oldest event's first Admin by email; the healthy club untouched", async () => {
    const healthyBefore = await seatsOf("healthy club");
    const scope = { organizationIds: [clubs["backfill club"], clubs["healthy club"]] };
    const plans = await planOwnerBackfill(prisma, scope);
    expect(plans.map((p) => p.organizationId), "only the club nobody runs is planned").toEqual([clubs["backfill club"]]);
    expect(await applyOwnerBackfill(prisma, plans)).toBe(1);

    expect(await commissioners("backfill club")).toBe(1);
    const seats = (await seatsOf("backfill club")).map((s) => s.split(":").slice(0, 2).join(":"));
    expect(seats).toEqual([`guest:${at("b-guest")}`, `member:${at("b-member")}`, `owner:${at("b-able")}`].sort());
    for (const who of ["b-zed", "b-early"]) {
      expect(await prisma.user.count({ where: { email: at(who) } }), `${who} is given nothing`).toBe(0);
    }

    expect(await seatsOf("healthy club"), "the CONTROL: a club somebody runs is not touched").toEqual(healthyBefore);
    expect(await prisma.user.count({ where: { email: at("h-visitor") } })).toBe(0);
    expect(await planOwnerBackfill(prisma, scope), "idempotent").toEqual([]);
    // The dry run's separate figure (owed item 4): the admin-run club counts; the repaired and healthy ones do not.
    expect(await countAdminRunNoCommissioner(prisma, { organizationIds: [...scope.organizationIds, clubs["admin-run club"]] })).toBe(1);
  });
});
