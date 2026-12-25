import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { importCsvMembers } from "@/app/actions/roster";

/**
 * The roster importer, against the real database.
 *
 * Re-uploading a corrected export is how a club actually keeps handicaps
 * current — once a month, when the new indexes land. That makes the
 * update-vs-insert decision the whole ballgame: get it wrong one way and the
 * roster doubles every month, wrong the other and a narrower export wipes
 * phone numbers off every member.
 *
 * THE ACTION ITSELF, since 24 Dec 2026. This file drove a copy of the import
 * typed out here, so it stayed green whatever the import did. Who a line is,
 * and who is left out, is `member-import-names-what-it-leaves.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-IMPORT";

let orgId = "";

/** The import, pressed by the secretary of this club. Her tournament is made the first time she is asked for. */
async function importInto(organizationId: string, csv: string) {
  const event =
    (await prisma.event.findFirst({ where: { organizationId }, select: { id: true } })) ??
    (await prisma.event.create({
      data: { organizationId, name: `${TAG} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${organizationId}` },
      select: { id: true },
    }));
  auth.session = { eventId: event.id, role: "admin", viewRole: "admin", email: "zz-secretary@example.invalid", name: `${TAG} Secretary` };
  return importCsvMembers(csv);
}

const roster = () =>
  prisma.member.findMany({ where: { organizationId: orgId }, orderBy: { name: "asc" } });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  orgId = org.id;
});

beforeEach(async () => {
  await prisma.member.deleteMany({ where: { organizationId: orgId } });
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("importing a club's membership list", () => {
  it("creates members from a plain file", async () => {
    const r = await importInto(orgId, "name,email,handicap\nAnn Doyle,ann@x.test,12.4\nRob Ferris,rob@x.test,8");
    expect(r).toMatchObject({ imported: 2, updated: 0, skippedInvalid: 0 });
    const rows = await roster();
    expect(rows.map((m) => m.name)).toEqual(["Ann Doyle", "Rob Ferris"]);
    expect(rows[0].handicap).toBeCloseTo(12.4);
  });

  it("accepts a member with no email at all", async () => {
    // The rule that separates this from the entry-list importer. A club roster
    // is a record of members, and plenty have no email on file — refusing them
    // means the roster can never match the list it was copied from.
    const r = await importInto(orgId, "name,handicap\nOld Tom,6");
    expect(r.imported).toBe(1);
    expect((await roster())[0].email).toBe("");
  });

  it("skips a row with no name, and one with a malformed email", async () => {
    const r = await importInto(
      orgId,
      "name,email\n,nobody@x.test\nBad Row,not-an-email\nGood One,good@x.test",
    );
    expect(r.imported).toBe(1);
    expect(r.skippedInvalid).toBe(2);
  });

  it("updates rather than duplicating when the file is uploaded again", async () => {
    const csv = "name,email,handicap\nAnn Doyle,ann@x.test,12.4";
    await importInto(orgId, csv);
    const again = await importInto(orgId, "name,email,handicap\nAnn Doyle,ann@x.test,10.1");
    expect(again).toMatchObject({ imported: 0, updated: 1 });
    const rows = await roster();
    expect(rows).toHaveLength(1);
    expect(rows[0].handicap).toBeCloseTo(10.1);
  });

  it("the same first name with another surname on her address: left out and named, and she keeps her name", async () => {
    // This said the name was replaced: "someone marries, same person". It may be, and it may be a second Ann of the
    // family, and the importer cannot tell. Golf, 24 Dec 2026 (RN-14): left out, and changed by hand in Members.
    await importInto(orgId, "name,email,handicap\nAnn Doyle,ann@x.test,12.4");
    const r = await importInto(orgId, "name,email,handicap\nAnn Fitzgerald,ann@x.test,12.4");
    expect(r).toMatchObject({ imported: 0, updated: 0, leftOut: [{ name: "Ann Fitzgerald", lines: 1 }] });
    const rows = await roster();
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("Ann Doyle");
  });

  it("matches on name when there is no email to match on", async () => {
    await importInto(orgId, "name,handicap\nOld Tom,6");
    const again = await importInto(orgId, "name,handicap\nOld Tom,5");
    expect(again).toMatchObject({ imported: 0, updated: 1 });
    expect(await prisma.member.count({ where: { organizationId: orgId } })).toBe(1);
  });

  it("does NOT wipe stored fields when a narrower file is uploaded", async () => {
    // The destructive failure this guards. A club uploads a full export, then
    // later a handicaps-only sheet; blanking absent columns would erase every
    // phone number and GHIN on the roster in one click.
    await importInto(
      orgId,
      "name,email,phone,ghin,handicap\nAnn Doyle,ann@x.test,555-0100,1234567,12.4",
    );
    await importInto(orgId, "name,email,handicap\nAnn Doyle,ann@x.test,9.8");

    const m = (await roster())[0];
    expect(m.handicap).toBeCloseTo(9.8);
    expect(m.phone).toBe("555-0100");
    expect(m.ghin).toBe("1234567");
  });

  it("leaves a stored handicap alone when the cell is blank", async () => {
    // parseFloat("") is NaN, which would otherwise land as 0 — turning a
    // 12.4 handicapper into a scratch player without anyone touching it.
    await importInto(orgId, "name,email,handicap\nAnn Doyle,ann@x.test,12.4");
    await importInto(orgId, "name,email,handicap,phone\nAnn Doyle,ann@x.test,,555-0100");
    const m = (await roster())[0];
    expect(m.handicap).toBeCloseTo(12.4);
    expect(m.phone).toBe("555-0100");
  });

  it("reports a row that changes nothing rather than counting it as an update", async () => {
    await importInto(orgId, "name,email\nAnn Doyle,ann@x.test");
    const again = await importInto(orgId, "name,email\nAnn Doyle,ann@x.test");
    expect(again).toMatchObject({ imported: 0, updated: 0, skippedDuplicates: 1 });
    expect(await prisma.member.count({ where: { organizationId: orgId } })).toBe(1);
  });

  it("two rows for one person that do not agree: neither is taken, and she is not added twice", async () => {
    // The second row used to win: 11.0, whichever way round the file had them. Golf, 24 Dec 2026 (4a, 5): nothing
    // says which is right, so both are left out and named. The same row twice, word for word, is one row.
    const r = await importInto(
      orgId,
      "name,email,handicap\nAnn Doyle,ann@x.test,12.4\nAnn Doyle,ann@x.test,11.0",
    );
    expect(r).toMatchObject({ imported: 0, updated: 0, leftOut: [{ name: "Ann Doyle", lines: 2 }], sameNameTwice: true });
    expect(await roster()).toHaveLength(0);
    const twice = await importInto(orgId, "name,email,handicap\nAnn Doyle,ann@x.test,12.4\nAnn Doyle,ann@x.test,12.4");
    expect(twice).toMatchObject({ imported: 1, updated: 0, leftOut: [] });
    const rows = await roster();
    expect(rows).toHaveLength(1);
    expect(rows[0].handicap).toBeCloseTo(12.4);
  });

  it("reads split names, quoted commas and a BOM in one go", async () => {
    const csv =
      '﻿Last Name,First Name,HI,Mobile\r\n' +
      '"Doyle, Jr.",Ann,12.4,555-0100\r\n';
    const r = await importInto(orgId, csv);
    expect(r.imported).toBe(1);
    const m = (await roster())[0];
    expect(m.name).toBe("Ann Doyle, Jr.");
    expect(m.handicap).toBeCloseTo(12.4);
    expect(m.phone).toBe("555-0100");
  });

  it("keeps a 9-hole handicap flagged as 9", async () => {
    await importInto(orgId, "name,email,handicap,handicap type\nAnn,ann@x.test,6,9");
    expect((await roster())[0].handicapType).toBe("9");
  });

  it("refuses a file with no name column instead of importing junk", async () => {
    const r = await importInto(orgId, "email,handicap\nann@x.test,12.4");
    expect(r.error).toBeTruthy();
    expect(await prisma.member.count({ where: { organizationId: orgId } })).toBe(0);
  });

  it("scopes everything to one club", async () => {
    const other = await prisma.organization.create({ data: { name: `${TAG} rival`, kind: "club" } });
    await importInto(orgId, "name,email\nAnn Doyle,ann@x.test");
    await importInto(other.id, "name,email\nAnn Doyle,ann@x.test");
    // The same person on two clubs' rosters is two rows, not a clash.
    expect(await prisma.member.count({ where: { organizationId: orgId } })).toBe(1);
    expect(await prisma.member.count({ where: { organizationId: other.id } })).toBe(1);
    await prisma.organization.delete({ where: { id: other.id } });
  });
});
