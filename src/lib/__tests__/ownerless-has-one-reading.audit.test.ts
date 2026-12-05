import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { organizationAccessFor } from "@/lib/services/org-access";
import { planOwnerBackfill, applyOwnerBackfill, countsOf, countAdminRunNoCommissioner, dryRunLines } from "../../../scripts/backfill-org-owners";

/**
 * "OWNERLESS" HAS ONE READING: NOBODY RUNS THE CLUB (J42, 5 Dec 2026). On real rows.
 *
 * The hatch in `org-access.ts` opened only for a club with NO members; the backfill looked for clubs
 * with no members; `askMembershipRule` asked for no Commissioner. So a member-less club whose organizer
 * added a plain Member first was STRANDED: the hatch shut, nobody held a seat that could run it, and the
 * backfill and its --dry-run skipped it because it had a member. Now all three ask `clubHasNoOwner`.
 *
 *   stranded club   only a Member and a Guest: the event Admin gets the hatch; the backfill counts it as
 *                   stranded and seats the event Admin as Commissioner; the Member and Guest keep their seats
 *   member-admin    the event Admin is ALSO the club's plain Member: their one seat becomes the Commissioner's
 *   admin-led club  an Admin and no Commissioner (the control): somebody runs it, so no hatch, no backfill
 *   owned club      a Commissioner and a Member (the control): the guest event Admin is denied
 *   nobody club     no members at all: the hatch, as before
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/ownerless-has-one-reading.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-ONEREADING";
const lower = TAG.toLowerCase();
const at = (who: string) => `${lower}.${who}@example.invalid`;
const ids: Record<string, string> = {};
const clubIds = () => [ids.stranded, ids.memberAdmin, ids.adminLed, ids.owned, ids.nobody];

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const orgIds = orgs.map((o) => o.id);
  if (orgIds.length) {
    await prisma.event.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organizationMember.deleteMany({ where: { organizationId: { in: orgIds } } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: lower } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let n = 0;
async function clubWith(name: string, seats: [string, string][], eventAdmins: string[]) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name}`, kind: "club" } });
  for (const [who, role] of seats) {
    const user = await prisma.user.upsert({
      where: { email: at(who) },
      update: {},
      create: { email: at(who), name: `${TAG} ${who}`, password: "x:unusable", emailVerifiedAt: new Date() },
    });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role } });
  }
  n += 1;
  const e = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name} medal`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${lower}-${n}-${Date.now()}`,
    },
  });
  for (const who of eventAdmins) {
    await prisma.account.create({ data: { eventId: e.id, email: at(who), name: `${TAG} ${who}`, role: "admin" } });
  }
  return org.id;
}

const seatsOf = async (organizationId: string) =>
  (
    await prisma.organizationMember.findMany({
      where: { organizationId },
      select: { role: true, user: { select: { email: true } } },
    })
  )
    .map((m) => `${m.role}:${m.user.email}`)
    .sort();

beforeAll(async () => {
  await scrub();
  ids.stranded = await clubWith("stranded club", [["plain-member", "member"], ["plain-guest", "guest"]], ["organizer"]);
  ids.memberAdmin = await clubWith("member admin club", [["both", "member"]], ["both"]);
  ids.adminLed = await clubWith("admin led club", [["club-admin", "admin"]], ["led-organizer"]);
  ids.owned = await clubWith("owned club", [["commissioner", "owner"], ["owned-member", "member"]], ["guest-organizer"]);
  ids.nobody = await clubWith("nobody club", [], ["nobody-organizer"]);
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("one reading of 'ownerless'", () => {
  it("the hatch opens for a club nobody runs, including one with only a Member and a Guest", async () => {
    expect((await organizationAccessFor(at("organizer"), ids.stranded, "admin")).reason, "stranded").toBe("ownerless");
    expect((await organizationAccessFor(at("both"), ids.memberAdmin, "admin")).reason, "plain member who organizes").toBe("ownerless");
    expect((await organizationAccessFor(at("nobody-organizer"), ids.nobody, "admin")).reason, "no members").toBe("ownerless");
  });

  it("CONTROLS: a club somebody runs is never on the hatch, and the hatch still needs an event Admin", async () => {
    expect((await organizationAccessFor(at("led-organizer"), ids.adminLed, "admin")).reason, "Admin, no Commissioner").toBe("denied");
    expect((await organizationAccessFor(at("guest-organizer"), ids.owned, "admin")).reason, "the takeover").toBe("denied");
    expect((await organizationAccessFor(at("plain-member"), ids.stranded, "player")).reason, "a Member is no organizer").toBe("denied");
    expect((await organizationAccessFor(at("club-admin"), ids.adminLed, "player")).reason).toBe("member");
  });

  it("the backfill plans and counts the stranded clubs; --dry-run says how many, with no names", async () => {
    const plans = await planOwnerBackfill(prisma, { organizationIds: clubIds() });
    expect(plans.map((p) => p.organizationId).sort()).toEqual([ids.stranded, ids.memberAdmin, ids.nobody].sort());
    // The admin-led club is counted apart: somebody runs it, but it has no Commissioner (#1472, owed item 4).
    const n = countsOf(plans, await countAdminRunNoCommissioner(prisma, { organizationIds: clubIds() }));
    expect(n).toMatchObject({ ownerless: 3, stranded: 2, actionable: 3, stuck: 0, adminRunNoCommissioner: 1 });
    const printed = dryRunLines(n).join("\n");
    expect(printed).toContain("(stranded): 2");
    expect(printed).toContain("run by Admins alone, no Commissioner (not ownerless; never written; demo club left out): 1");
    expect(printed).not.toContain("@");
  });

  it("seats the event Admin as Commissioner, keeps the Member and Guest as they were, and touches no club somebody runs", async () => {
    const before = { adminLed: await seatsOf(ids.adminLed), owned: await seatsOf(ids.owned) };
    const plans = await planOwnerBackfill(prisma, { organizationIds: clubIds() });
    expect(await applyOwnerBackfill(prisma, plans)).toBe(3);

    expect(await seatsOf(ids.stranded)).toEqual([`guest:${at("plain-guest")}`, `member:${at("plain-member")}`, `owner:${at("organizer")}`].sort());
    expect(await seatsOf(ids.memberAdmin), "one seat, now the Commissioner's").toEqual([`owner:${at("both")}`]);
    expect(await seatsOf(ids.adminLed)).toEqual(before.adminLed);
    expect(await seatsOf(ids.owned)).toEqual(before.owned);

    expect((await organizationAccessFor(at("organizer"), ids.stranded, "admin")).reason).toBe("member");
    expect((await organizationAccessFor(at("both"), ids.memberAdmin, "admin")).reason).toBe("member");

    // Idempotent by the same reading.
    const again = await planOwnerBackfill(prisma, { organizationIds: clubIds() });
    expect(again).toEqual([]);
  });
});
