import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { importCsvMembers, type MemberImportResult } from "@/app/actions/roster";

/**
 * THE MEMBER IMPORT WRITES ON NOBODY IT IS NOT SURE OF, AND NAMES WHOM IT LEFT OUT (Golf Product Lead, 24 Dec 2026).
 *
 * A club's file is matched to the club's members, and a wrong match is the wrong golfer's handicap on a record. It matched by the
 * email alone, or by the name alone with the last line winning: a father was given his son's index, and somebody typed on a
 * family's address renamed the member who held it. Now a line that is not certainly one member, or certainly somebody new, is left
 * out and named, and so is every other line of that name.
 *
 * Every row below is worked by hand from the ruling (RN-1 to RN-21), pressed through the real action on real rows, and played with
 * the file's lines in both orders: the answer must not depend on which came first. A club of its own for each play. Everybody is
 * invented (`zz-`), every address `@example.invalid`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/member-import-names-what-it-leaves.audit.test.ts
 */

const prisma = new PrismaClient();
const MARK = "zz-member-import-names";

interface Held {
  name: string;
  email?: string;
  number?: string;
  id?: string;
  index: number;
  status?: "active" | "inactive";
}
const TOM = "zz-Tom Hale";
const FATHER: Held = { name: TOM, email: "zz-tom@example.invalid", number: "101", id: "7001", index: 12.4 };
const SON: Held = { name: TOM, number: "102", id: "7002", index: 21.4 };

let clubs = 0;
/** A club holding these members, with its secretary signed in and a tournament open, as Members is reached. */
async function clubHolding(held: Held[]): Promise<string> {
  clubs += 1;
  const org = await prisma.organization.create({ data: { name: `${MARK} club ${clubs}`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: { organizationId: org.id, name: `${MARK} medal ${clubs}`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${clubs}` },
    select: { id: true },
  });
  if (held.length) {
    await prisma.member.createMany({
      data: held.map((m) => ({
        organizationId: org.id,
        name: m.name,
        email: m.email ?? "",
        memberNumber: m.number ?? "",
        ghin: m.id ?? "",
        handicap: m.index,
        handicapType: "18",
        handicapSource: "manual",
        status: m.status ?? "active",
      })),
    });
  }
  auth.session = { eventId: event.id, role: "admin", viewRole: "admin", email: "zz-secretary@example.invalid", name: `${MARK} Secretary` };
  return org.id;
}

const line = (m: { name: string; email?: string; number?: string; id?: string; index: number | string; status?: string }) =>
  [m.name, m.email ?? "", m.number ?? "", m.id ?? "", String(m.index), m.status ?? "active"].join(" | ");
/** Every member of the club as a line, in one order whatever the database gives. */
const membersOf = async (orgId: string) =>
  (await prisma.member.findMany({ where: { organizationId: orgId } }))
    .map((m) => line({ name: m.name, email: m.email, number: m.memberNumber, id: m.ghin, index: m.handicapSource === "none" ? "no index" : m.handicap, status: m.status }))
    .sort();
const asHeld = (...held: Held[]) => held.map(line).sort();

const file = (header: string, lines: string[]) => [header, ...lines].join("\n");
/** The file as written, and with its lines the other way up. */
const orders = (lines: string[]) => (lines.length > 1 ? [lines, [...lines].reverse()] : [lines]);
/** What the import answered, in the parts these rows are about. */
const answered = (r: MemberImportResult) => ({
  added: r.imported,
  updated: r.updated,
  leftOut: r.leftOut.map((w) => (w.lines > 1 ? `${w.name} (${w.lines} lines)` : w.name)),
  tellThemApart: r.sameNameTwice,
  emailNotSaved: r.emailNotSaved.map((w) => w.name),
});
const NOTHING_SAID = { leftOut: [] as string[], tellThemApart: false, emailNotSaved: [] as string[] };

interface Row {
  what: string;
  held: Held[];
  header: string;
  lines: string[];
  members: string[];
  says: ReturnType<typeof answered>;
}

const ROWS: Row[] = [
  {
    what: "RN-1 control: each on his own handicap ID is each on his own record, and nothing is said",
    held: [FATHER, SON],
    header: "name,handicap id,handicap",
    lines: [`${TOM},7001,12.1`, `${TOM},7002,20.8`],
    members: asHeld({ ...FATHER, index: 12.1 }, { ...SON, index: 20.8 }),
    says: { ...NOTHING_SAID, added: 0, updated: 2 },
  },
  {
    what: "RN-2 a name two members share, and nothing else: out",
    held: [FATHER, SON],
    header: "name,handicap",
    lines: [`${TOM},20.9`],
    members: asHeld(FATHER, SON),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: true, emailNotSaved: [] },
  },
  {
    what: "RN-3 the father by his ID beside a line of the name alone: one name is judged whole, and both are out",
    held: [FATHER, SON],
    header: "name,handicap id,handicap",
    lines: [`${TOM},7001,12.1`, `${TOM},,20.9`],
    members: asHeld(FATHER, SON),
    says: { added: 0, updated: 0, leftOut: [`${TOM} (2 lines)`], tellThemApart: true, emailNotSaved: [] },
  },
  {
    what: "RN-4 nobody held, two handicap IDs: two members",
    held: [],
    header: "name,handicap id,handicap",
    lines: [`${TOM},7001,12.4`, `${TOM},7002,21.4`],
    members: asHeld({ name: TOM, id: "7001", index: 12.4 }, { name: TOM, id: "7002", index: 21.4 }),
    says: { ...NOTHING_SAID, added: 2, updated: 0 },
  },
  {
    what: "RN-5 nobody held, two lines of one name with nothing apart: neither, and the next name is added",
    held: [],
    header: "name,handicap",
    lines: [`${TOM},12.4`, `${TOM},21.4`, "zz-Ann Moss,18.0"],
    members: asHeld({ name: "zz-Ann Moss", index: 18 }),
    says: { added: 1, updated: 0, leftOut: [`${TOM} (2 lines)`], tellThemApart: true, emailNotSaved: [] },
  },
  {
    what: "RN-6 the father held, a handicap ID that is not his: out, and he keeps his ID and index",
    held: [FATHER],
    header: "name,handicap id,handicap",
    lines: [`${TOM},7002,21.4`],
    members: asHeld(FATHER),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-7 control: the son with an email, a number and an ID of his own is added, and his father is as he was",
    held: [FATHER],
    header: "name,email,member number,handicap id,handicap",
    lines: [`${TOM},zz-son@example.invalid,102,7002,21.4`],
    members: asHeld(FATHER, { ...SON, email: "zz-son@example.invalid" }),
    says: { ...NOTHING_SAID, added: 1, updated: 0 },
  },
  {
    what: "RN-8 control: the only member of the name, 0.3 away, is updated as before",
    held: [FATHER],
    header: "name,handicap",
    lines: [`${TOM},12.1`],
    members: asHeld({ ...FATHER, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "RN-9 the only member of the name, 9.0 away on the name alone: out",
    held: [FATHER],
    header: "name,handicap",
    lines: [`${TOM},21.4`],
    members: asHeld(FATHER),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-10 only his number on record, and the file has another: out",
    held: [{ name: TOM, number: "101", index: 12.4 }],
    header: "name,member number,handicap",
    lines: [`${TOM},205,12.3`],
    members: asHeld({ name: TOM, number: "101", index: 12.4 }),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-10 the same file without the number column: 12.3, and still 101",
    held: [{ name: TOM, number: "101", index: 12.4 }],
    header: "name,handicap",
    lines: [`${TOM},12.3`],
    members: asHeld({ name: TOM, number: "101", index: 12.3 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "RN-11 one handicap ID on two lines with two numbers: both out",
    held: [FATHER],
    header: "name,member number,handicap id,handicap",
    lines: [`${TOM},101,7001,12.1`, `${TOM},205,7001,12.1`],
    members: asHeld(FATHER),
    says: { added: 0, updated: 0, leftOut: [`${TOM} (2 lines)`], tellThemApart: true, emailNotSaved: [] },
  },
  {
    what: "RN-11, nobody held: one handicap ID on two lines with two numbers is not two people",
    held: [],
    header: "name,member number,handicap id,handicap",
    lines: [`${TOM},101,7001,12.1`, `${TOM},205,7001,12.1`],
    members: [],
    says: { added: 0, updated: 0, leftOut: [`${TOM} (2 lines)`], tellThemApart: true, emailNotSaved: [] },
  },
  {
    what: "RN-12 control: one line written twice, word for word, is one line",
    held: [],
    header: "name,handicap",
    lines: [`${TOM},12.4`, `${TOM},12.4`],
    members: asHeld({ name: TOM, index: 12.4 }),
    says: { ...NOTHING_SAID, added: 1, updated: 0 },
  },
  {
    what: "RN-13 Pat on Ann's address: Pat is added without it, it is said, and Ann is still Ann",
    held: [{ name: "zz-Ann Hale", email: "zz-ann@example.invalid", index: 15.2 }],
    header: "name,email,handicap",
    lines: ["zz-Pat Hale,zz-ann@example.invalid,24.0"],
    members: asHeld({ name: "zz-Ann Hale", email: "zz-ann@example.invalid", index: 15.2 }, { name: "zz-Pat Hale", index: 24 }),
    says: { added: 1, updated: 0, leftOut: [], tellThemApart: false, emailNotSaved: ["zz-Pat Hale"] },
  },
  {
    what: "RN-14 the same first name with another surname on her address: out, and she is still Ann Hale",
    held: [{ name: "zz-Ann Hale", email: "zz-ann@example.invalid", index: 15.2 }],
    header: "name,email,handicap",
    lines: ["zz-Ann Smith,zz-ann@example.invalid,15.0"],
    members: asHeld({ name: "zz-Ann Hale", email: "zz-ann@example.invalid", index: 15.2 }),
    says: { added: 0, updated: 0, leftOut: ["zz-Ann Smith"], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-15 his own ID with another email: out, and his email and index stand",
    held: [FATHER],
    header: "name,email,handicap id,handicap",
    lines: [`${TOM},zz-new@example.invalid,7001,12.1`],
    members: asHeld(FATHER),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-16 the father's number with an index nearer the son's: out",
    held: [{ ...FATHER, id: "" }, { ...SON, id: "" }],
    header: "name,member number,handicap",
    lines: [`${TOM},101,21.0`],
    members: asHeld({ ...FATHER, id: "" }, { ...SON, id: "" }),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: true, emailNotSaved: [] },
  },
  {
    what: "RN-17 an inactive member by the name alone: out",
    held: [{ ...FATHER, status: "inactive" }],
    header: "name,handicap",
    lines: [`${TOM},12.1`],
    members: asHeld({ ...FATHER, status: "inactive" }),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-17 an inactive member by his handicap ID: updated, and still inactive",
    held: [{ ...FATHER, status: "inactive" }],
    header: "name,handicap id,handicap",
    lines: [`${TOM},7001,12.1`],
    members: asHeld({ ...FATHER, index: 12.1, status: "inactive" }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "RN-18 a handicap ID a member of another name holds: out",
    held: [{ name: "zz-Robert Hale", id: "7001", index: 12.4 }],
    header: "name,handicap id,handicap",
    lines: ["zz-Bob Hale,7001,12.1"],
    members: asHeld({ name: "zz-Robert Hale", id: "7001", index: 12.4 }),
    says: { added: 0, updated: 0, leftOut: ["zz-Bob Hale"], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "zeros a spreadsheet puts in front make no other ID or number: he is updated, and ours stand as they are written",
    held: [FATHER],
    header: "name,member number,handicap id,handicap",
    lines: [`${TOM},0101,007001,12.1`],
    members: asHeld({ ...FATHER, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "N/A in the ID column is no ID: two people are two people, and none is stored",
    held: [],
    header: "name,handicap id,handicap",
    lines: [`${TOM},N/A,12.4`, "zz-Ann Moss,n/a,18.0"],
    members: asHeld({ name: TOM, index: 12.4 }, { name: "zz-Ann Moss", index: 18 }),
    says: { ...NOTHING_SAID, added: 2, updated: 0 },
  },
];

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await prisma.member.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}
beforeAll(scrub);
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the member import, row by row, with the lines in both orders", () => {
  for (const row of ROWS) {
    it(row.what, async () => {
      for (const [i, lines] of orders(row.lines).entries()) {
        const order = i === 0 ? "as written" : "the lines the other way up";
        const orgId = await clubHolding(row.held);
        const r = await importCsvMembers(file(row.header, lines));
        expect(r.error, order).toBeUndefined();
        expect(await membersOf(orgId), `${order}: the members after`).toEqual(row.members);
        expect(answered(r), `${order}: what was answered`).toEqual(row.says);
      }
    });
  }
});

describe("a whole club's file", () => {
  const no = (i: number) => String(i + 1).padStart(3, "0");
  const letters = "ABCDEFGHIJKLMNOPQRSTUVW".split("");

  it("RN-19 control: 200 members, 200 new handicaps: every one updated, and nothing said", async () => {
    const held: Held[] = Array.from({ length: 200 }, (_, i) => ({ name: `zz-Member ${no(i)}`, email: `zz-m${no(i)}@example.invalid`, number: String(1000 + i), id: String(90001 + i), index: 5 + (i % 30) }));
    for (const down of [false, true]) {
      const orgId = await clubHolding(held);
      const lines = held.map((m) => [m.name, m.email, m.number, m.id, (m.index + 0.4).toFixed(1)].join(","));
      const r = await importCsvMembers(file("name,email,member number,handicap id,handicap", down ? lines.reverse() : lines));
      expect(answered(r)).toEqual({ ...NOTHING_SAID, added: 0, updated: 200 });
      expect(await membersOf(orgId)).toEqual(asHeld(...held.map((m) => ({ ...m, index: Number((m.index + 0.4).toFixed(1)) }))));
    }
  });

  it("RN-20 23 members on their numbers alone, and the club gave out new ones: all 23 out, in the file's order", async () => {
    const held: Held[] = letters.map((l, i) => ({ name: `zz-Golfer ${l}`, number: String(100 + i), index: 10 + i / 2 }));
    for (const down of [false, true]) {
      const orgId = await clubHolding(held);
      const lines = held.map((m, i) => `${m.name},${500 + i},${m.index}`);
      const r = await importCsvMembers(file("name,member number,handicap", down ? [...lines].reverse() : lines));
      const names = held.map((m) => m.name);
      expect(answered(r)).toEqual({ added: 0, updated: 0, leftOut: down ? [...names].reverse() : names, tellThemApart: false, emailNotSaved: [] });
      expect(await membersOf(orgId)).toEqual(asHeld(...held));
    }
  });
});

describe("RN-21 the same file sent again adds nobody", () => {
  it("after the son was added beside his father", async () => {
    const orgId = await clubHolding([FATHER]);
    const again = file("name,email,member number,handicap id,handicap", [`${TOM},zz-son@example.invalid,102,7002,21.4`]);
    expect((await importCsvMembers(again)).imported).toBe(1);
    const once = await membersOf(orgId);
    const r = await importCsvMembers(again);
    expect(answered(r)).toEqual({ ...NOTHING_SAID, added: 0, updated: 1 });
    expect(await membersOf(orgId)).toEqual(once);
  });

  it("after Pat was added without the address Ann has", async () => {
    const orgId = await clubHolding([{ name: "zz-Ann Hale", email: "zz-ann@example.invalid", index: 15.2 }]);
    const again = file("name,email,handicap", ["zz-Pat Hale,zz-ann@example.invalid,24.0"]);
    expect((await importCsvMembers(again)).imported).toBe(1);
    const once = await membersOf(orgId);
    const r = await importCsvMembers(again);
    // Pat is known by the name now. The file still gives Ann's address, so it is still not saved and still said.
    expect(answered(r)).toEqual({ added: 0, updated: 1, leftOut: [], tellThemApart: false, emailNotSaved: ["zz-Pat Hale"] });
    expect(await membersOf(orgId)).toEqual(once);
  });

  it("a line with nothing new on it is already up to date, not updated", async () => {
    const orgId = await clubHolding([FATHER]);
    const r = await importCsvMembers(file("name,email", [`${TOM},zz-tom@example.invalid`]));
    expect([r.imported, r.updated, r.skippedDuplicates]).toEqual([0, 0, 1]);
    expect(await membersOf(orgId)).toEqual(asHeld(FATHER));
  });
});

describe("what a saved line may and may not write", () => {
  it("two new people of different names on one address: the first line gets it, and the other is said", async () => {
    const ann = "zz-Ann Hale,zz-hales@example.invalid,15.2";
    const pat = "zz-Pat Hale,zz-hales@example.invalid,24.0";
    for (const [lines, first, second] of [[[ann, pat], "zz-Ann Hale", "zz-Pat Hale"], [[pat, ann], "zz-Pat Hale", "zz-Ann Hale"]] as const) {
      const orgId = await clubHolding([]);
      const r = await importCsvMembers(file("name,email,handicap", [...lines]));
      expect(answered(r)).toEqual({ added: 2, updated: 0, leftOut: [], tellThemApart: false, emailNotSaved: [second] });
      const stored = await prisma.member.findMany({ where: { organizationId: orgId }, select: { name: true, email: true } });
      expect(Object.fromEntries(stored.map((m) => [m.name, m.email]))).toEqual({ [first]: "zz-hales@example.invalid", [second]: "" });
    }
  });

  it("a blank on our side is filled in, a blank cell wipes nothing, and a name typed in capitals is not written over ours", async () => {
    const orgId = await clubHolding([{ name: TOM, index: 12.4 }]);
    await prisma.member.updateMany({ where: { organizationId: orgId }, data: { phone: "+1 555 0100" } });
    const r = await importCsvMembers(file("name,email,phone,member number,handicap id,handicap", [`${TOM.toUpperCase()},zz-tom@example.invalid,,101,7001,`]));
    expect(answered(r)).toEqual({ ...NOTHING_SAID, added: 0, updated: 1 });
    expect(await membersOf(orgId)).toEqual(asHeld(FATHER));
    expect((await prisma.member.findFirstOrThrow({ where: { organizationId: orgId } })).phone).toBe("+1 555 0100");
  });

  it("another club's member of the name is not read and not written", async () => {
    const theirs = await clubHolding([FATHER]);
    const ours = await clubHolding([]);
    const r = await importCsvMembers(file("name,handicap id,handicap", [`${TOM},7001,3.0`]));
    expect(answered(r)).toEqual({ ...NOTHING_SAID, added: 1, updated: 0 });
    expect(await membersOf(theirs)).toEqual(asHeld(FATHER));
    expect(await membersOf(ours)).toEqual(asHeld({ name: TOM, id: "7001", index: 3 }));
  });
});
