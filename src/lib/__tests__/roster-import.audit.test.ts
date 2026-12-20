import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * The roster importer, against the real database.
 *
 * Re-uploading a corrected export is how a club actually keeps handicaps
 * current — once a month, when the new indexes land. That makes the
 * update-vs-insert decision the whole ballgame: get it wrong one way and the
 * roster doubles every month, wrong the other and a narrower export wipes
 * phone numbers off every member.
 *
 * THROUGH THE REAL ACTION since 20 Dec 2026. Until then this file drove a copy
 * of the old import's rules, so it stayed green whatever the action did. Who a
 * line is, where two people share a name, is held by
 * `two-people-of-one-name-are-two-members.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-IMPORT";

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { importCsvMembers } = await import("@/app/actions/roster");

interface Club {
  id: string;
  eventId: string;
}
let club: Club;

async function aClub(name: string): Promise<Club> {
  const org = await prisma.organization.create({
    data: { name: `${TAG} ${name}`, kind: "club", subscription: { create: { plan: "free", planTermsApply: true } } },
  });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name} medal`,
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: `${TAG.toLowerCase()}-${name}`,
    },
  });
  return { id: org.id, eventId: event.id };
}

/** One press of Import, by that club's secretary. */
function importInto(to: Club, csv: string) {
  auth.session = { eventId: to.eventId, role: "admin", viewRole: "admin", email: "zz-secretary@example.invalid", name: "zz-Secretary" };
  return importCsvMembers(csv);
}

const roster = () =>
  prisma.member.findMany({ where: { organizationId: club.id }, orderBy: { name: "asc" } });

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  club = await aClub("club");
});

beforeEach(async () => {
  await prisma.member.deleteMany({ where: { organizationId: club.id } });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("importing a club's membership list", () => {
  it("creates members from a plain file", async () => {
    const r = await importInto(club, "name,email,handicap\nzz-Ann Doyle,zz-ann@example.invalid,12.4\nzz-Rob Ferris,zz-rob@example.invalid,8");
    expect(r).toMatchObject({ imported: 2, updated: 0, skippedInvalid: 0 });
    const rows = await roster();
    expect(rows.map((m) => m.name)).toEqual(["zz-Ann Doyle", "zz-Rob Ferris"]);
    expect(rows[0].handicap).toBeCloseTo(12.4);
  });

  it("accepts a member with no email at all", async () => {
    // The rule that separates this from the entry-list importer. A club roster
    // is a record of members, and plenty have no email on file — refusing them
    // means the roster can never match the list it was copied from.
    const r = await importInto(club, "name,handicap\nzz-Old Tom,6");
    expect(r.imported).toBe(1);
    expect((await roster())[0].email).toBe("");
  });

  it("skips a row with no name, and one with a malformed email", async () => {
    const r = await importInto(
      club,
      "name,email\n,zz-nobody@example.invalid\nzz-Bad Row,not-an-email\nzz-Good One,zz-good@example.invalid",
    );
    expect(r.imported).toBe(1);
    expect(r.skippedInvalid).toBe(2);
  });

  it("updates rather than duplicating when the file is uploaded again", async () => {
    const csv = "name,email,handicap\nzz-Ann Doyle,zz-ann@example.invalid,12.4";
    await importInto(club, csv);
    const again = await importInto(club, "name,email,handicap\nzz-Ann Doyle,zz-ann@example.invalid,10.1");
    expect(again).toMatchObject({ imported: 0, updated: 1 });
    const rows = await roster();
    expect(rows).toHaveLength(1);
    expect(rows[0].handicap).toBeCloseTo(10.1);
  });

  it("matches on email even when the name has changed", async () => {
    // Someone marries, or the export switches to "Doyle, Ann". Same person.
    await importInto(club, "name,email,handicap\nzz-Ann Doyle,zz-ann@example.invalid,12.4");
    await importInto(club, "name,email,handicap\nzz-Ann Fitzgerald,zz-ann@example.invalid,12.4");
    const rows = await roster();
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("zz-Ann Fitzgerald");
  });

  it("matches on name when there is no email to match on", async () => {
    await importInto(club, "name,handicap\nzz-Old Tom,6");
    const again = await importInto(club, "name,handicap\nzz-Old Tom,5");
    expect(again).toMatchObject({ imported: 0, updated: 1 });
    expect(await prisma.member.count({ where: { organizationId: club.id } })).toBe(1);
  });

  it("does NOT wipe stored fields when a narrower file is uploaded", async () => {
    // The destructive failure this guards. A club uploads a full export, then
    // later a handicaps-only sheet; blanking absent columns would erase every
    // phone number and GHIN on the roster in one click.
    await importInto(
      club,
      "name,email,phone,ghin,handicap\nzz-Ann Doyle,zz-ann@example.invalid,555-0100,1234567,12.4",
    );
    await importInto(club, "name,email,handicap\nzz-Ann Doyle,zz-ann@example.invalid,9.8");

    const m = (await roster())[0];
    expect(m.handicap).toBeCloseTo(9.8);
    expect(m.phone).toBe("555-0100");
    expect(m.ghin).toBe("1234567");
  });

  it("leaves a stored handicap alone when the cell is blank", async () => {
    // parseFloat("") is NaN, which would otherwise land as 0 — turning a
    // 12.4 handicapper into a scratch player without anyone touching it.
    await importInto(club, "name,email,handicap\nzz-Ann Doyle,zz-ann@example.invalid,12.4");
    await importInto(club, "name,email,handicap,phone\nzz-Ann Doyle,zz-ann@example.invalid,,555-0100");
    const m = (await roster())[0];
    expect(m.handicap).toBeCloseTo(12.4);
    expect(m.phone).toBe("555-0100");
  });

  it("reports a row that changes nothing rather than counting it as an update", async () => {
    await importInto(club, "name,email\nzz-Ann Doyle,zz-ann@example.invalid");
    const again = await importInto(club, "name,email\nzz-Ann Doyle,zz-ann@example.invalid");
    expect(again).toMatchObject({ imported: 0, updated: 0, skippedDuplicates: 1 });
    expect(await prisma.member.count({ where: { organizationId: club.id } })).toBe(1);
  });

  it("collapses two rows for the same person inside one file", async () => {
    // One name on one email is one person, added once, with the later line kept.
    const r = await importInto(
      club,
      "name,email,handicap\nzz-Ann Doyle,zz-ann@example.invalid,12.4\nzz-Ann Doyle,zz-ann@example.invalid,11.0",
    );
    expect(r).toMatchObject({ imported: 1, updated: 0 });
    const rows = await roster();
    expect(rows).toHaveLength(1);
    expect(rows[0].handicap).toBeCloseTo(11.0);
  });

  it("reads split names, quoted commas and a BOM in one go", async () => {
    const csv =
      '﻿Last Name,First Name,HI,Mobile\r\n' +
      '"Doyle, Jr.",zz-Ann,12.4,555-0100\r\n';
    const r = await importInto(club, csv);
    expect(r.imported).toBe(1);
    const m = (await roster())[0];
    expect(m.name).toBe("zz-Ann Doyle, Jr.");
    expect(m.handicap).toBeCloseTo(12.4);
    expect(m.phone).toBe("555-0100");
  });

  it("keeps a 9-hole handicap flagged as 9", async () => {
    await importInto(club, "name,email,handicap,handicap type\nzz-Ann,zz-ann@example.invalid,6,9");
    expect((await roster())[0].handicapType).toBe("9");
  });

  it("refuses a file with no name column instead of importing junk", async () => {
    const r = await importInto(club, "email,handicap\nzz-ann@example.invalid,12.4");
    expect(r.error).toBeTruthy();
    expect(await prisma.member.count({ where: { organizationId: club.id } })).toBe(0);
  });

  it("scopes everything to one club", async () => {
    const other = await aClub("rival");
    await importInto(club, "name,email\nzz-Ann Doyle,zz-ann@example.invalid");
    await importInto(other, "name,email\nzz-Ann Doyle,zz-ann@example.invalid");
    // The same person on two clubs' rosters is two rows, not a clash.
    expect(await prisma.member.count({ where: { organizationId: club.id } })).toBe(1);
    expect(await prisma.member.count({ where: { organizationId: other.id } })).toBe(1);
  });
});
