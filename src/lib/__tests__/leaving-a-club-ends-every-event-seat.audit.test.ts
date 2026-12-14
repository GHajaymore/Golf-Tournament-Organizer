import "dotenv/config";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * LEAVING A CLUB'S STAFF ENDS EVERY EVENT SEAT (Golf Product Lead, 14 Dec 2026), pressed as the people who press it.
 *
 * Sam Oake is an Admin of the club who runs four of its events: the only organizer of two, an assistant on a third, and one of
 * two organizers of a fourth, which Sam also plays in. Removed, made a Member, or leaving, every one of those seats ends in
 * the same press; nobody's entry is touched; and no event is ever left with no organizer.
 *
 * Rows are all zz-marked and deleted.
 *   npx vitest run --config vitest.audit.config.ts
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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { createSession, getSession, setActiveEvent } from "@/lib/auth";
import { addOrganizationMember, leaveOrganization, removeOrganizationMember, setOrganizationMemberRole } from "@/app/actions/organization";
import { addMember } from "@/app/actions/roster";
import { effectiveAccess, endStaffAccess, organizationAccessReport } from "@/lib/services/access";
import { staffClubsOf } from "@/lib/services/staff-seen";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-SEATS";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

let clubId = "";
const userIds: Record<string, string> = {};
const memberIds: Record<string, string> = {};
/** By a short word: medal and cup are Sam's alone, league has Sam as an assistant, open has Sam as one of two organizers. */
const events: Record<string, string> = {};
let samsEntry = "";

async function signIn(who: string, event = "medal") {
  jar.clear();
  await createSession(userIds[who]);
  await setActiveEvent(events[event]);
}

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
}

const seatsOf = async (who: string) =>
  (await prisma.account.findMany({ where: { email: at(who), event: { organizationId: clubId } }, select: { role: true, event: { select: { name: true } } }, orderBy: { event: { createdAt: "asc" } } })).map(
    (a) => `${a.event.name} ${a.role}`,
  );
const organizersOf = async (event: string) =>
  (await prisma.account.findMany({ where: { eventId: events[event], role: "admin" }, select: { email: true } })).map((a) => a.email).sort();

beforeEach(async () => {
  await cleanup();
  const club = await prisma.organization.create({ data: { name: `${TAG} Hollow Pines`, kind: "club" } });
  clubId = club.id;
  const people: Array<[string, string, string]> = [
    ["boss", "Rowan Secretary", "owner"],
    ["sam", "Sam Oake", "admin"],
    ["jo", "Jo Larch", "admin"],
    ["plain", "Pat Member", "member"],
  ];
  for (const [i, [who, name, role]] of people.entries()) {
    const u = await prisma.user.create({ data: { email: at(who), name, password: "x", emailVerifiedAt: new Date() } });
    userIds[who] = u.id;
    memberIds[who] = (await prisma.organizationMember.create({ data: { organizationId: clubId, userId: u.id, role, createdAt: new Date(2026, 0, 1 + i) } })).id;
  }
  for (const [i, [key, name]] of ([["medal", "zz Medal"], ["cup", "zz Cup"], ["league", "zz League"], ["open", "zz Open"]] as const).entries()) {
    events[key] = (
      await prisma.event.create({
        data: { organizationId: clubId, name, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${key}-${Date.now()}`, createdAt: new Date(2026, 1, 1 + i) },
      })
    ).id;
  }
  const seat = (event: string, who: string, name: string, role: string) => prisma.account.create({ data: { eventId: events[event], email: at(who), name, role } });
  await seat("medal", "sam", "Sam Oake", "admin");
  await seat("cup", "sam", "Sam Oake", "admin");
  await seat("league", "sam", "Sam Oake", "assistant");
  await seat("league", "jo", "Jo Larch", "admin");
  await seat("open", "sam", "Sam Oake", "admin");
  await seat("open", "jo", "Jo Larch", "admin");
  samsEntry = (await prisma.player.create({ data: { eventId: events.open, name: "Sam Oake", email: at("sam"), seed: 1, status: "confirmed" } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("removed from the club", () => {
  it("CONTROL: before it, Sam runs all four and writes to the club's member list", async () => {
    await signIn("sam");
    expect(await seatsOf("sam")).toEqual(["zz Medal admin", "zz Cup admin", "zz League assistant", "zz Open admin"]);
    expect((await getSession())?.role).toBe("admin");
    expect((await addMember({ name: `${TAG} Written By Sam` })).ok).toBe(true);
    // And the question asked first says what will end (`seatsEndWords`).
    const asked = (await organizationAccessReport(clubId)).people.find((p) => p.email === at("sam"));
    expect(asked?.seats).toEqual({ running: 4, alone: ["zz Medal", "zz Cup"] });
  });

  it("every organizer and assistant seat ends, and the next request to any of the events, or to the member list, is refused", async () => {
    await signIn("boss");
    const res = await removeOrganizationMember(memberIds.sam);
    expect(res).toEqual({ ok: true, handedOver: ["zz Medal", "zz Cup"] });

    for (const key of ["medal", "cup", "league"]) expect(await effectiveAccess(at("sam"), events[key]), key).toBeNull();
    // Entered to play in this one: the entry is untouched, and what is left is a player's.
    expect((await effectiveAccess(at("sam"), events.open))?.role).toBe("player");
    expect((await prisma.player.findUnique({ where: { id: samsEntry } }))?.status).toBe("confirmed");

    await signIn("sam");
    const now = await getSession();
    expect(now?.eventId, "a removed organizer still opens the event they ran").toBe(events.open);
    expect(now?.role).toBe("player");
    const before = await prisma.member.count({ where: { organizationId: clubId } });
    await expect(addMember({ name: `${TAG} Written After` })).rejects.toThrow("Organizer access required");
    expect(await prisma.member.count({ where: { organizationId: clubId } })).toBe(before);
  });

  it("no event is left with nobody: the person pressing organizes the two Sam ran alone, and only those", async () => {
    await signIn("boss");
    await removeOrganizationMember(memberIds.sam);
    expect(await organizersOf("medal")).toEqual([at("boss")]);
    expect(await organizersOf("cup")).toEqual([at("boss")]);
    expect(await organizersOf("league"), "an event with its own organizer was handed over as well").toEqual([at("jo")]);
    expect(await organizersOf("open")).toEqual([at("jo")]);
  });

  it("each event's own log says who stopped, and who organizes it now", async () => {
    await signIn("boss");
    await removeOrganizationMember(memberIds.sam);
    const line = async (key: string) => prisma.auditLog.findMany({ where: { eventId: events[key], action: "staff.ended" }, select: { actor: true, detail: true } });
    expect(await line("medal")).toEqual([
      { actor: "Rowan Secretary", detail: "Sam Oake was removed from the club and no longer helps run this event. Rowan Secretary organizes it now." },
    ]);
    expect(await line("league")).toEqual([{ actor: "Rowan Secretary", detail: "Sam Oake was removed from the club and no longer helps run this event." }]);
  });

  it("a Member who was an organizer of one event loses that seat too", async () => {
    await prisma.account.create({ data: { eventId: events.open, email: at("plain"), name: "Pat Member", role: "admin" } });
    await signIn("boss");
    expect(await removeOrganizationMember(memberIds.plain)).toEqual({ ok: true });
    expect(await effectiveAccess(at("plain"), events.open)).toBeNull();
  });

  it("somebody who may not remove a Commissioner ends nothing by trying", async () => {
    await prisma.account.create({ data: { eventId: events.medal, email: at("boss"), name: "Rowan Secretary", role: "admin" } });
    await signIn("jo");
    expect((await removeOrganizationMember(memberIds.boss)).ok).toBe(false);
    expect(await organizersOf("medal")).toContain(at("boss"));
  });
});

describe("made a Member of the club", () => {
  it.each([
    ["on their own row", () => setOrganizationMemberRole(memberIds.sam, "member")],
    ["added again with the lesser role", () => addOrganizationMember(at("sam"), "", "member")],
  ])("ends the same seats, %s", async (_how, press) => {
    await signIn("boss");
    const res = await press();
    expect(res.ok, res.error).toBe(true);
    expect(res.handedOver).toEqual(["zz Medal", "zz Cup"]);
    expect(await seatsOf("sam")).toEqual(["zz Open player"]);
    for (const key of ["medal", "cup", "league", "open"]) expect((await effectiveAccess(at("sam"), events[key]))?.role, key).toBe("player");
    expect(await organizersOf("medal")).toEqual([at("boss")]);
  });

  it("CONTROL: an Admin made a Commissioner keeps every seat", async () => {
    await signIn("boss");
    expect(await setOrganizationMemberRole(memberIds.sam, "owner")).toEqual({ ok: true });
    expect(await seatsOf("sam")).toHaveLength(4);
  });

  it("somebody taking it from themselves is sent to where they choose who takes their events, and nothing is written", async () => {
    await signIn("sam");
    for (const press of [() => setOrganizationMemberRole(memberIds.sam, "member"), () => removeOrganizationMember(memberIds.sam)]) {
      const res = await press();
      expect(res.ok).toBe(false);
      expect(res.error).toContain("You are the only organizer of zz Medal and zz Cup.");
    }
    expect((await prisma.organizationMember.findUnique({ where: { id: memberIds.sam } }))?.role).toBe("admin");
    expect(await seatsOf("sam")).toHaveLength(4);
  });
});

describe("leaving", () => {
  it("is asked who takes the events nobody else organizes, and nothing is written until it is answered", async () => {
    await signIn("sam");
    const club = (await staffClubsOf(userIds.sam))[0];
    expect(club.alone).toEqual(["zz Medal", "zz Cup"]);
    // The club's own staff, and no Member.
    expect(club.takers.map((t) => t.name)).toEqual(["Rowan Secretary", "Jo Larch"]);
    for (const nobody of [undefined, "not-a-member", memberIds.plain, memberIds.sam]) {
      const res = await leaveOrganization(clubId, nobody);
      expect(res, String(nobody)).toEqual({ ok: false, error: "You are the only organizer of zz Medal and zz Cup. Choose who takes them." });
    }
    expect(await prisma.organizationMember.count({ where: { id: memberIds.sam } })).toBe(1);
    expect(await seatsOf("sam")).toHaveLength(4);
  });

  it("hands them to the one chosen, and every seat ends", async () => {
    await signIn("sam");
    expect((await leaveOrganization(clubId, memberIds.jo)).ok).toBe(true);
    expect(await organizersOf("medal")).toEqual([at("jo")]);
    expect(await organizersOf("cup")).toEqual([at("jo")]);
    expect(await seatsOf("sam")).toEqual(["zz Open player"]);
    expect(await prisma.organizationMember.count({ where: { id: memberIds.sam } })).toBe(0);
  });

  it("CONTROL: somebody who is nobody's only organizer just leaves", async () => {
    await signIn("plain");
    expect((await leaveOrganization(clubId)).ok).toBe(true);
    expect(await prisma.organizationMember.count({ where: { id: memberIds.plain } })).toBe(0);
  });
});

it("a press that forgot to name who takes an event ends nothing", async () => {
  await expect(prisma.$transaction((tx) => endStaffAccess(tx, clubId, at("sam"), { heir: null, actor: "x", because: "left the club" }))).rejects.toThrow("no organizer");
  expect(await seatsOf("sam")).toHaveLength(4);
});

it("another club's events are not this club's to take away", async () => {
  const other = await prisma.organization.create({ data: { name: `${TAG} Other Club`, kind: "club" } });
  const theirs = await prisma.event.create({
    data: { organizationId: other.id, name: "zz Elsewhere", dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-else-${Date.now()}` },
  });
  await prisma.account.create({ data: { eventId: theirs.id, email: at("sam"), name: "Sam Oake", role: "admin" } });
  await signIn("boss");
  expect((await removeOrganizationMember(memberIds.sam)).ok).toBe(true);
  expect((await effectiveAccess(at("sam"), theirs.id))?.role).toBe("admin");
});
