import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { organizationAccessFor } from "@/lib/services/org-access";
import { planOwnerBackfill, applyOwnerBackfill, countsOf, countAdminRunNoCommissioner, dryRunLines, parseArgs } from "../../../scripts/backfill-org-owners";

/**
 * THE OWNERLESS-CLUB BACKFILL, PROVED ON REAL ROWS (J42), before the hatch in `org-access.ts` may go.
 *
 * `organizationAccessFor` lets an event Admin administer a club with NO members at all (the hatch);
 * `scripts/backfill-org-owners.ts` gives every such club an owner so the hatch stops applying. This file
 * is the proof the backfill does what its header says, on zz clubs only (the script is always handed
 * their ids here, so nothing else in the database is planned or written):
 *
 *   picked club    oldest event holds only a player and an assistant; the next holds two admins; a
 *                  later one an admin whose address sorts first. The owner is the FIRST admin (by
 *                  email) of the OLDEST event that has one; nobody else gains a seat
 *   existing user  the admin already signed in: their own User gets the seat, no second one is made
 *   stuck club     no admin on any event: left ownerless, nobody created, nobody seated
 *   owned club     has a club Admin already (somebody runs it): not planned, not touched
 *   demo club      `isDemo`: left out
 *   the door       before: the hatch answers "ownerless" to every event admin; after: "member" to the
 *                  owner, "denied" to every other admin of that club
 *   idempotent     a second run plans only the stuck club and writes nothing; a club that gains a
 *                  member between the plan and the apply is not given a second seat
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/org-owner-backfill.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-OWNERBACKFILL";
const lower = TAG.toLowerCase();
const at = (who: string) => `${lower}.${who}@example.invalid`;

const ids: Record<string, string> = {};
const clubIds = () => [ids.picked, ids.existing, ids.stuck, ids.owned, ids.demo, ids.race];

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

const T0 = new Date("2025-01-01T09:00:00Z").getTime();
let n = 0;
async function eventFor(organizationId: string, name: string, dayOffset: number, accounts: [string, string][]) {
  n += 1;
  const e = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${name}`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${lower}-${n}-${Date.now()}`,
      createdAt: new Date(T0 + dayOffset * 86_400_000),
    },
  });
  for (const [who, role] of accounts) {
    await prisma.account.create({ data: { eventId: e.id, email: at(who), name: `${TAG} ${who}`, role } });
  }
  return e.id;
}

const membersOf = (organizationId: string) =>
  prisma.organizationMember.findMany({ where: { organizationId }, select: { role: true, user: { select: { email: true } } } });

beforeAll(async () => {
  await scrub();
  const club = (name: string, isDemo = false) =>
    prisma.organization.create({ data: { name: `${TAG} ${name}`, kind: "club", isDemo } }).then((o) => o.id);
  ids.picked = await club("picked club");
  ids.existing = await club("existing user club");
  ids.stuck = await club("stuck club");
  ids.owned = await club("owned club");
  ids.demo = await club("demo club", true);
  ids.race = await club("race club");

  // Created out of order on purpose: the oldest event is made LAST, so a pick that read rows in
  // insertion order rather than by the event's date would land on the wrong club founder.
  await eventFor(ids.picked, "later", 20, [["a-late", "admin"]]);
  await eventFor(ids.picked, "second", 10, [["c-first", "admin"], ["b-first", "admin"]]);
  await eventFor(ids.picked, "oldest", 0, [["0-player", "player"], ["0-assistant", "assistant"]]);

  await prisma.user.create({ data: { email: at("signed-in"), name: `${TAG} Signed In`, password: "x:unusable", emailVerifiedAt: new Date() } });
  await eventFor(ids.existing, "only", 0, [["signed-in", "admin"]]);

  await eventFor(ids.stuck, "only", 0, [["stuck-player", "player"], ["stuck-assistant", "assistant"]]);

  const plain = await prisma.user.create({ data: { email: at("club-admin"), name: `${TAG} Club Admin`, password: "x:unusable" } });
  await prisma.organizationMember.create({ data: { organizationId: ids.owned, userId: plain.id, role: "admin" } });
  await eventFor(ids.owned, "only", 0, [["owned-admin", "admin"]]);

  await eventFor(ids.demo, "only", 0, [["demo-admin", "admin"]]);
  await eventFor(ids.race, "only", 0, [["race-admin", "admin"]]);
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the ownerless-club backfill", () => {
  it("parses its flags: --dry-run, the named report by default, --apply, never both", () => {
    expect(parseArgs(["--dry-run"]).mode).toBe("dry-run");
    expect(parseArgs([]).mode).toBe("report");
    expect(parseArgs(["--report"]).mode).toBe("report");
    expect(parseArgs(["--apply"]).mode).toBe("apply");
    expect(parseArgs(["--dry-run", "--apply"]).error).toBeTruthy();
    expect(parseArgs(["--report", "--apply"]).error).toBeTruthy();
  });

  it("--dry-run prints counts only: no club name and no address, from the same plans the apply would use", async () => {
    const plans = await planOwnerBackfill(prisma, { organizationIds: clubIds() });
    expect(plans.some((p) => p.ownerEmail), "the control: these plans DO hold addresses").toBe(true);
    const printed = dryRunLines(countsOf(plans, 0)).join("\n");
    expect(printed).toContain("would be given an owner: 3");
    expect(printed.toLowerCase()).not.toContain(lower);
    expect(printed).not.toContain("@");
  });

  it("before it runs, the hatch lets every event admin of an ownerless club administer it", async () => {
    for (const who of ["b-first", "c-first", "a-late"]) {
      expect((await organizationAccessFor(at(who), ids.picked, "admin")).reason, who).toBe("ownerless");
    }
    // A club that has anyone at all is never on the hatch (the control).
    expect((await organizationAccessFor(at("owned-admin"), ids.owned, "admin")).reason).toBe("denied");
  });

  it("plans the right owner by the rule and leaves the rest alone", async () => {
    const plans = await planOwnerBackfill(prisma, { organizationIds: clubIds() });
    const by = Object.fromEntries(plans.map((p) => [p.organizationId, p]));

    expect(by[ids.picked]?.ownerEmail, "first admin by email of the OLDEST event that has an admin").toBe(at("b-first"));
    expect(by[ids.picked]?.userExists).toBe(false);
    expect(by[ids.existing]?.ownerEmail).toBe(at("signed-in"));
    expect(by[ids.existing]?.userExists).toBe(true);
    expect(by[ids.stuck]?.ownerEmail, "no admin anywhere: nobody is named").toBe("");
    expect(by[ids.owned], "a club somebody runs is not ownerless").toBeUndefined();
    expect(by[ids.demo], "the demo club is left out").toBeUndefined();

    // The owned club (an Admin, no Commissioner) is run by Admins alone: counted apart, never planned.
    const adminRun = await countAdminRunNoCommissioner(prisma, { organizationIds: clubIds() });
    expect(countsOf(plans.filter((p) => p.organizationId !== ids.race), adminRun)).toEqual({
      ownerless: 3,
      actionable: 2,
      usersToCreate: 1,
      stuck: 1,
      stranded: 0,
      adminRunNoCommissioner: 1,
    });
  });

  it("seats exactly the picked owner, grants nobody else anything, and closes the hatch for the others", async () => {
    const plans = await planOwnerBackfill(prisma, { organizationIds: clubIds().filter((id) => id !== ids.race) });
    expect(await applyOwnerBackfill(prisma, plans)).toBe(2);

    expect(await membersOf(ids.picked)).toEqual([{ role: "owner", user: { email: at("b-first") } }]);
    expect(await membersOf(ids.existing)).toEqual([{ role: "owner", user: { email: at("signed-in") } }]);
    expect(await membersOf(ids.stuck)).toEqual([]);
    expect(await membersOf(ids.owned)).toEqual([{ role: "admin", user: { email: at("club-admin") } }]);
    expect(await membersOf(ids.demo)).toEqual([]);

    // The owner who never signed in is an identity nobody has proved: no password, no proved address,
    // so no session until they claim it like any invited staff member.
    const made = await prisma.user.findUniqueOrThrow({ where: { email: at("b-first") } });
    expect(made.password).toBe("");
    expect(made.emailVerifiedAt).toBeNull();
    expect(await prisma.user.count({ where: { email: at("signed-in") } })).toBe(1);
    // Nobody who is not an admin is given an identity.
    for (const who of ["0-player", "0-assistant", "stuck-player", "stuck-assistant", "c-first", "a-late", "owned-admin", "demo-admin"]) {
      expect(await prisma.user.count({ where: { email: at(who) } }), who).toBe(0);
    }

    expect((await organizationAccessFor(at("b-first"), ids.picked, "admin")).reason).toBe("member");
    expect((await organizationAccessFor(at("signed-in"), ids.existing, "admin")).reason).toBe("member");
    for (const who of ["c-first", "a-late"]) {
      expect((await organizationAccessFor(at(who), ids.picked, "admin")).reason, `${who} loses the hatch`).toBe("denied");
    }
  });

  it("is idempotent: a second run plans only the stuck club and writes nothing", async () => {
    const before = await prisma.organizationMember.count({ where: { organizationId: { in: clubIds() } } });
    const plans = await planOwnerBackfill(prisma, { organizationIds: clubIds().filter((id) => id !== ids.race) });
    expect(plans.map((p) => p.organizationId)).toEqual([ids.stuck]);
    expect(await applyOwnerBackfill(prisma, plans)).toBe(0);
    expect(await prisma.organizationMember.count({ where: { organizationId: { in: clubIds() } } })).toBe(before);
    expect(await prisma.user.count({ where: { email: { startsWith: lower } } })).toBe(3);
  });

  it("does not seat a second person in a club that gained a member between the plan and the apply", async () => {
    const plans = await planOwnerBackfill(prisma, { organizationIds: [ids.race] });
    expect(plans[0]?.ownerEmail).toBe(at("race-admin"));
    const someone = await prisma.user.create({ data: { email: at("race-staff"), name: `${TAG} Race Staff`, password: "x:unusable" } });
    await prisma.organizationMember.create({ data: { organizationId: ids.race, userId: someone.id, role: "owner" } });

    expect(await applyOwnerBackfill(prisma, plans)).toBe(0);
    expect(await membersOf(ids.race)).toEqual([{ role: "owner", user: { email: at("race-staff") } }]);
    expect(await prisma.user.count({ where: { email: at("race-admin") } })).toBe(0);
  });
});
