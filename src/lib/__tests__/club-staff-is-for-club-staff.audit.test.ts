import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { clubStaffView } from "@/lib/services/club-staff-view";
import { loadEventState } from "@/lib/services/tournament";

/**
 * A ONE-EVENT ADMIN WHO IS NOT CLUB STAFF READS NONE OF THE CLUB'S PEOPLE (B185, S-O1 of 4 Dec 2026).
 *
 * Club settings opens for an event Admin. It used to read the club's staff list, the "Who can access what"
 * table (every person on every tournament, with emails), the join requests (name, email, note) and the
 * namesake notices for anybody, and hand them to a client component. `clubStaffView` is the one sink and it
 * answers null unless the viewer is club staff. Run on real rows, as the person who would look:
 *
 *   club staff (Commissioner, club Admin)  all three, whole (the CONTROLS: the absences below prove nothing without them)
 *   a guest Admin of ONE event             null; and the serialised answer holds none of the club's people
 *   a plain `member` who is Admin of one   null
 *   an ownerless club's event Admin        the report (the hatch is kept)
 *   what the guest still needs             that event's own helpers, from the event, not from the club view
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/club-staff-is-for-club-staff.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-CLUBSTAFF";
const lower = TAG.toLowerCase();
const at = (who: string) => `${lower}.${who}@example.invalid`;
const NOTE = `${TAG} I run the Thursday draw`;

let clubId = "";
let orphanId = "";
let eventA = "";
let eventB = "";
let orphanEvent = "";
const userIds: Record<string, string> = {};

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  if (ids.length) {
    await prisma.namesakeNotice.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { newOrganizationId: { in: ids } }] } });
    await prisma.joinRequest.deleteMany({ where: { organizationId: { in: ids } } });
    await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
    await prisma.organizationMember.deleteMany({ where: { organizationId: { in: ids } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: lower } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const newEvent = (organizationId: string, name: string) => ({
  organizationId,
  name: `${TAG} ${name}`,
  dates: "",
  course: "",
  city: "",
  address: "",
  regDeadline: "",
  shareToken: `${lower}-${name}-${Date.now()}`,
});

beforeAll(async () => {
  await scrub();
  const [club, orphan, other] = await Promise.all([
    prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } }),
    prisma.organization.create({ data: { name: `${TAG} orphan club`, kind: "personal" } }),
    prisma.organization.create({ data: { name: `${TAG} Namesake Society`, kind: "club", city: "Zzville" } }),
  ]);
  clubId = club.id;
  orphanId = orphan.id;
  const [a, b, o] = await Promise.all([
    prisma.event.create({ data: newEvent(club.id, "Spring Medal") }),
    prisma.event.create({ data: newEvent(club.id, "Autumn Scramble Cup") }),
    prisma.event.create({ data: newEvent(orphan.id, "legacy") }),
  ]);
  eventA = a.id;
  eventB = b.id;
  orphanEvent = o.id;

  for (const who of ["commissioner", "clubadmin", "guest", "plainmember", "playerb", "applicant", "orphanadmin"]) {
    const u = await prisma.user.create({ data: { email: at(who), name: `${TAG} ${who}`, password: "x:unusable", emailVerifiedAt: new Date() } });
    userIds[who] = u.id;
  }
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: club.id, userId: userIds.commissioner, role: "owner" },
      { organizationId: club.id, userId: userIds.clubadmin, role: "admin" },
      { organizationId: club.id, userId: userIds.plainmember, role: "member" },
    ],
  });
  await prisma.account.createMany({
    data: [
      // The set-up: Admin of ONE event and nothing at the club.
      { eventId: a.id, email: at("guest"), name: `${TAG} guest`, role: "admin" },
      // Admin of one event, and a plain `member` row at the club: still not staff.
      { eventId: a.id, email: at("plainmember"), name: `${TAG} plainmember`, role: "admin" },
      // Somebody on the OTHER tournament, whom the guest has no business knowing.
      { eventId: b.id, email: at("playerb"), name: `${TAG} playerb`, role: "player" },
      { eventId: o.id, email: at("orphanadmin"), name: `${TAG} orphanadmin`, role: "admin" },
    ],
  });
  await prisma.joinRequest.create({ data: { organizationId: club.id, userId: userIds.applicant, note: NOTE } });
  await prisma.namesakeNotice.create({
    data: { organizationId: club.id, newOrganizationId: other.id, name: `${TAG} Namesake Society`, town: "Zzville", byName: `${TAG} founder` },
  });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const viewAs = (who: string, role: string, organizationId = clubId) => clubStaffView({ email: at(who), role: role as "admin" }, organizationId);

describe("club staff are shown the club's people (the controls)", () => {
  for (const who of ["commissioner", "clubadmin"]) {
    it(`${who} gets the staff list, the other tournaments' people, the request and the namesake`, async () => {
      const view = await viewAs(who, "player");
      expect(view, `${who} was refused`).not.toBeNull();
      const text = JSON.stringify(view);
      expect(text).toContain(at("commissioner"));
      expect(text, "the other tournament's player").toContain(at("playerb"));
      expect(text, "the other tournament's name").toContain("Autumn Scramble Cup");
      expect(view!.asks.map((a) => a.email)).toEqual([at("applicant")]);
      expect(view!.asks[0].note).toBe(NOTE);
      expect(view!.namesakes).toHaveLength(1);
      expect(view!.namesakes[0].words).toContain(`${TAG} Namesake Society`);
    });
  }

  it("an ownerless club's event Admin keeps the report (the escape hatch)", async () => {
    const view = await viewAs("orphanadmin", "admin", orphanId);
    expect(view, "the hatch was closed").not.toBeNull();
    expect(JSON.stringify(view)).toContain(at("orphanadmin"));
  });
});

describe("somebody who is not club staff is given none of it", () => {
  it("a guest Admin of one event gets null, so there is nothing of the club's people to serialise", async () => {
    const view = await viewAs("guest", "admin");
    expect(view).toBeNull();
    const text = JSON.stringify(view);
    for (const secret of [at("commissioner"), at("clubadmin"), at("applicant"), NOTE, `${TAG} Namesake Society`, "Autumn Scramble Cup", at("playerb")]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("a plain `member` of the club who is Admin of one event gets null", async () => {
    expect(await viewAs("plainmember", "admin")).toBeNull();
  });

  it("a person with no tie to the club gets null, and so does a viewer whose address is unknown", async () => {
    expect(await viewAs("orphanadmin", "admin", clubId)).toBeNull();
    expect(await clubStaffView({ email: at("nobody"), role: "admin" }, clubId)).toBeNull();
  });

  it("the guest still reads their own event's helpers, from the event", async () => {
    const state = await loadEventState(eventA);
    const emails = state?.accounts.map((a) => a.email) ?? [];
    expect(emails).toContain(at("guest"));
    expect(emails, "the other tournament's people are not in this event").not.toContain(at("playerb"));
    expect(eventB).not.toBe(eventA);
    expect(orphanEvent).not.toBe(eventA);
  });
});
