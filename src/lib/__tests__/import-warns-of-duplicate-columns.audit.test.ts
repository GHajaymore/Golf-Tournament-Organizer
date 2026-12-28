import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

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
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { importCsvSignups, previewCsvSignups } from "@/app/actions/tournament";
import { importCsvMembers } from "@/app/actions/roster";
import { MARK, at, cleanup, secretary, club, asTheSecretary, type Club } from "./entries-doors-fixtures";

/**
 * TWO COLUMNS, ONE FACT: THE IMPORTS NEVER PICK ONE IN SILENCE (QA gate 1677, 9 Dec 2026, draft #1678; ruled by the Golf Product
 * Lead on 27 Dec 2026, no. 10, and joined by hand in K4-A).
 *
 * `duplicateColumns` (src/lib/csv.ts) was written to warn "two phone columns, so the wrong number lands on the tee sheet", and
 * nothing on either import door called it: through the real actions, a file with "Phone" and "Mobile" both filled stored the FIRST
 * column's number and the answer said nothing about the second.
 *
 * The ruling, which is one rule with no exception to remember:
 *   both columns hold anything, in any row    refused, nothing written, both headings named (even where every row agrees, and even
 *                                             where only one row of forty fills the second)
 *   one of the two is empty in every row      read, the other column used, and SAID: club systems export Phone, Mobile and Home
 *                                             phone side by side with one of them empty, and refusing that file loses the secretary
 *
 * Asked by both doors before anything is stored (`doubledColumns`): the entry list in the one reading Check the list and the import
 * share, the member import after its name-column check.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/import-warns-of-duplicate-columns.audit.test.ts
 */

const prisma = new PrismaClient();
let organizerId = "";
beforeAll(async () => {
  await cleanup(prisma);
  organizerId = await secretary(prisma);
});
afterAll(async () => {
  try {
    await cleanup(prisma);
  } finally {
    await prisma.$disconnect();
  }
});

const OFFICE = "07700 900111";
const MOBILE = "07700 900222";
const n = (who: string) => `${MARK} ${who}`;
let made = 0;
async function aClub(label: string): Promise<Club> {
  made += 1;
  const c = await club(prisma, organizerId, `dupcol ${made} ${label}`);
  await asTheSecretary(jar, organizerId, c.eventId);
  return c;
}
/** A file of people, each [who, phone cell, mobile cell], under the headings as a club system writes them. */
const file = (label: string, ...people: Array<[who: string, phone: string, mobile: string]>) =>
  ["Name,Email,Phone,Mobile,Handicap", ...people.map(([who, phone, mobile]) => `${n(who)},${at(`${label}-${who.toLowerCase()}`)},${phone},${mobile},12`)].join("\n");

const REFUSED =
  'The columns "Phone" and "Mobile" both give a phone number, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.';
const SAID = ["Mobile has nothing in it, so Phone was used."];

/** The files the ruling refuses, each with why it is one. */
const REFUSED_FILES: Array<[what: string, people: Array<[string, string, string]>]> = [
  ["case 15: the two disagree", [["Ben", OFFICE, MOBILE]]],
  ["the two agree in every row", [["Ben", OFFICE, OFFICE]]],
  ["Mobile is filled in one row of three, and Phone is blank on that row", [["Ben", OFFICE, ""], ["Cy", "", MOBILE], ["Di", OFFICE, ""]]],
];

describe("the entry list and two phone columns", () => {
  for (const [what, people] of REFUSED_FILES) {
    it(`refused at Check the list and at the import, naming both headings, and nobody is entered: ${what}`, async () => {
      const c = await aClub("entries refused");
      const csv = file("e", ...people);
      const seen = await previewCsvSignups(csv);
      expect(seen.ok ? "read" : seen.error).toBe(REFUSED);
      const r = await importCsvSignups(csv);
      expect([r.imported, r.error]).toEqual([0, REFUSED]);
      expect(await prisma.player.count({ where: { eventId: c.eventId } })).toBe(0);
      expect(await prisma.member.count({ where: { organizationId: c.orgId } }), "a refused file wrote a member").toBe(0);
    });
  }

  it("case 16: Mobile empty in every row: read, entered with the number Phone holds, and said before the import and after it", async () => {
    const c = await aClub("entries one empty");
    const csv = file("e", ["Ann", OFFICE, ""], ["Bea", "07700 900333", ""]);
    const seen = await previewCsvSignups(csv);
    expect(seen.ok && [seen.rows.length, seen.columnsSaid]).toEqual([2, SAID]);
    const r = await importCsvSignups(csv);
    expect([r.error, r.imported, r.columnsSaid]).toEqual([undefined, 2, SAID]);
    const entered = await prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { name: true, phone: true } });
    expect(entered).toEqual([{ name: n("Ann"), phone: OFFICE }, { name: n("Bea"), phone: "07700 900333" }]);
  });

  it("control: a file with one phone column says nothing about columns", async () => {
    await aClub("entries one column");
    const r = await importCsvSignups(["Name,Email,Phone,Handicap", `${n("Ann")},${at("e-solo-ann")},${OFFICE},12`].join("\n"));
    expect([r.error, r.imported, r.columnsSaid]).toEqual([undefined, 1, undefined]);
  });
});

describe("the member import and two phone columns", () => {
  for (const [what, people] of REFUSED_FILES) {
    it(`refused, naming both headings, and nobody is added: ${what}`, async () => {
      const c = await aClub("members refused");
      const r = await importCsvMembers(file("m", ...people));
      expect([r.imported, r.updated, r.error]).toEqual([0, 0, REFUSED]);
      expect(await prisma.member.count({ where: { organizationId: c.orgId } })).toBe(0);
    });
  }

  it("case 16: Phone empty in every row, the first of the two: read, added with the number Mobile holds, and said", async () => {
    const c = await aClub("members one empty");
    const r = await importCsvMembers(file("m", ["Cy", "", MOBILE], ["Di", "N/A", "07700 900444"]));
    expect([r.error, r.imported, r.columnsSaid]).toEqual([undefined, 2, ["Phone has nothing in it, so Mobile was used."]]);
    const added = await prisma.member.findMany({ where: { organizationId: c.orgId }, orderBy: { name: "asc" }, select: { name: true, phone: true } });
    expect(added).toEqual([{ name: n("Cy"), phone: MOBILE }, { name: n("Di"), phone: "07700 900444" }]);
  });

  it("control: a file with one phone column says nothing about columns", async () => {
    await aClub("members one column");
    const r = await importCsvMembers(["Name,Email,Phone,Handicap", `${n("Ann")},${at("m-solo-ann")},${OFFICE},12`].join("\n"));
    expect([r.error, r.imported, r.columnsSaid]).toEqual([undefined, 1, undefined]);
  });
});

/** 28 Dec 2026: 9 or 18 holes in two columns is half the strokes or twice them; a member number of zeros is none. By both doors. */
describe("the other columns, on both imports", () => {
  const list = (...rows: string[]) => rows.join("\n");
  /** The file through Members, and then through Check the list and the import of a tournament of another club. */
  async function bothDoors(label: string, csv: string) {
    const a = await aClub(`${label} m`);
    const m = await importCsvMembers(csv);
    const members = await prisma.member.findMany({ where: { organizationId: a.orgId }, orderBy: { name: "asc" }, select: { name: true, memberNumber: true, handicapType: true, notes: true } });
    const b = await aClub(`${label} e`);
    const seen = await previewCsvSignups(csv);
    const e = await importCsvSignups(csv);
    return { m, members, seen, e, entered: await prisma.player.count({ where: { eventId: b.eventId } }) };
  }

  it("Holes and Handicap type both filled: refused on both, and nobody goes in", async () => {
    const TWO = 'The columns "Holes" and "Handicap type" both give 9 or 18 holes, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.';
    const r = await bothDoors("holes", list("Name,Handicap,Holes,Handicap type", `${n("Ann")},6.2,18,9`));
    expect([r.m.error, r.seen.ok ? "read" : r.seen.error, r.e.error, r.members, r.entered]).toEqual([TWO, TWO, TWO, [], 0]);
  });

  it("control: Handicap type empty in every row, and Holes says nine: a nine-hole handicap, and said", async () => {
    const r = await bothDoors("one holes", list("Name,Handicap,Holes,Handicap type", `${n("Ann")},6.2,9,`));
    const USED = ["Handicap type has nothing in it, so Holes was used."];
    expect([r.m.error, r.members.map((x) => x.handicapType), r.m.columnsSaid, r.e.columnsSaid, r.entered]).toEqual([undefined, ["9"], USED, USED, 1]);
  });

  it("a Member no column of zeros beside a filled Member number: read and said, and never refused", async () => {
    const r = await bothDoors("zeros", list("Name,Member no,Member number,Handicap", `${n("Ann")},0,101,12`, `${n("Ben")},000,102,14`));
    const USED = ["Member no has nothing in it, so Member number was used."];
    expect([r.m.error, r.members.map((x) => x.memberNumber), r.m.columnsSaid]).toEqual([undefined, ["101", "102"], USED]);
    expect([r.seen.ok && r.seen.columnsSaid, r.e.columnsSaid, r.entered]).toEqual([USED, USED, 2]);
  });

  it("a heading nobody knows is named by both, before the import and after it; Notes go on Members, and Entries says it keeps none", async () => {
    const r = await bothDoors("unknown", list("Name,Playing Hcp,Notes", `${n("Ann")},12,zz-buggy`));
    expect([r.m.unknownColumns, r.m.columnsSaid, r.members.map((x) => x.notes)]).toEqual([["Playing Hcp"], undefined, ["zz-buggy"]]);
    expect(r.seen.ok && [r.seen.unknownColumns, r.seen.columnsSaid]).toEqual([["Playing Hcp"], ["Notes are not kept on Entries."]]);
    expect([r.e.imported, r.e.unknownColumns, r.e.columnsSaid]).toEqual([1, ["Playing Hcp"], ["Notes are not kept on Entries."]]);
    const plain = await bothDoors("known", list("Name,Handicap,Notes", `${n("Ann")},12,N/A`));
    expect([plain.e.imported, plain.e.unknownColumns, plain.e.columnsSaid], "control: nothing to say").toEqual([1, undefined, undefined]);
  });
});
