import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { importCsvMembers, type MemberImportResult } from "@/app/actions/roster";
import { checkTheNameSay, inOneLine } from "@/lib/domain/left-out-words";

/**
 * THE MEMBER IMPORT WRITES ON NOBODY IT IS NOT SURE OF, AND NAMES WHOM IT LEFT OUT (Golf Product Lead, 24 Dec 2026).
 *
 * A club's file is matched to the club's members, and a wrong match is the wrong golfer's handicap on a record. It matched by the
 * email alone, or by the name alone with the last line winning: a father was given his son's index, and somebody typed on a
 * family's address renamed the member who held it. Now a line that is not certainly one member, or certainly somebody new, is left
 * out and named, and so is every other line of that name.
 *
 * Every row below is worked by hand from the ruling (RN-1 to RN-27), pressed through the real action on real rows, and played with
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
  phone?: string;
  index: number;
  /** The index is a nine-hole one. */
  nine?: boolean;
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
        phone: m.phone ?? "",
        memberNumber: m.number ?? "",
        ghin: m.id ?? "",
        handicap: m.index,
        handicapType: m.nine ? "9" : "18",
        handicapSource: "manual",
        status: m.status ?? "active",
      })),
    });
  }
  auth.session = { eventId: event.id, role: "admin", viewRole: "admin", email: "zz-secretary@example.invalid", name: `${MARK} Secretary` };
  return org.id;
}

const line = (m: { name: string; email?: string; number?: string; id?: string; index: number | string; nine?: boolean; status?: string }) =>
  [m.name, m.email ?? "", m.number ?? "", m.id ?? "", `${m.index}${m.nine ? " (9)" : ""}`, m.status ?? "active"].join(" | ");
/** Every member of the club as a line, in one order whatever the database gives. */
const membersOf = async (orgId: string) =>
  (await prisma.member.findMany({ where: { organizationId: orgId } }))
    .map((m) => line({ name: m.name, email: m.email, number: m.memberNumber, id: m.ghin, index: m.handicapSource === "none" ? "no index" : m.handicap, nine: m.handicapType === "9", status: m.status }))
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
/** Who was known by the name alone and named for her to check, with what was filled in. */
const toCheck = (r: MemberImportResult) => r.checkTheName.map((w) => `${w.name}: ${w.filled.join(", ")}`);
const NOTHING_SAID = { leftOut: [] as string[], tellThemApart: false, emailNotSaved: [] as string[] };

interface Row {
  what: string;
  held: Held[];
  header: string;
  lines: string[];
  members: string[];
  says: ReturnType<typeof answered>;
  /** Named for her to check. Left out: nobody. */
  check?: string[];
  /** Counted as a line with a bad email. Left out: none. */
  badEmails?: number;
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
    what: "28 Dec: the surname first is the member we hold, and he keeps his name as it is held",
    held: [FATHER],
    header: "name,handicap",
    lines: ['"Hale, zz-Tom",12.1'],
    members: asHeld({ ...FATHER, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "28 Dec: a nickname in quote marks is the member held without them",
    held: [{ name: "zz-Tom Tank Hale", index: 12.4 }],
    header: "name,handicap",
    lines: ['zz-Tom "Tank" Hale,12.1'],
    members: asHeld({ name: "zz-Tom Tank Hale", index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "28 Dec: the son, \"Hale, zz-Tom, Jr\", is not his father: added as typed",
    held: [FATHER],
    header: "name,handicap",
    lines: ['"Hale, zz-Tom, Jr",12.1'],
    members: asHeld(FATHER, { name: "Hale, zz-Tom, Jr", index: 12.1 }),
    says: { ...NOTHING_SAID, added: 1, updated: 0 },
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
  {
    // 6.0 over nine holes is 12.0 over eighteen, 0.4 from the 12.4 he is on.
    what: "RN-22 a nine-hole 6.0 for an eighteen-hole 12.4, on the name alone: he has not moved, and is updated",
    held: [{ name: TOM, index: 12.4 }],
    header: "name,handicap,9/18",
    lines: [`${TOM},6.0,9`],
    members: asHeld({ name: TOM, index: 6, nine: true }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    // He is on 6.8 over nine holes, 13.6 over eighteen. "N/A" does not say eighteen, so the same 6.8 is still a nine-hole index.
    what: "C1 a nine-hole 6.8 sent again beside N/A in the 9/18 column: still a nine-hole index, as beside an empty cell",
    held: [{ name: TOM, id: "7001", index: 6.8, nine: true }, { name: "zz-Lee Reed", index: 6.8, nine: true }, { name: "zz-Ann Moss", index: 6.8, nine: true }],
    header: "name,handicap id,handicap,9/18",
    // By his handicap ID, by the name alone, and the empty cell.
    lines: [`${TOM},7001,6.8,N/A`, "zz-Lee Reed,,6.8,none", "zz-Ann Moss,,6.8,"],
    members: asHeld({ name: TOM, id: "7001", index: 6.8, nine: true }, { name: "zz-Lee Reed", index: 6.8, nine: true }, { name: "zz-Ann Moss", index: 6.8, nine: true }),
    says: { ...NOTHING_SAID, added: 0, updated: 3 },
  },
  {
    what: "C1 control: the same line with 18 says eighteen, and he is changed to it",
    held: [{ name: TOM, id: "7001", index: 6.8, nine: true }],
    header: "name,handicap id,handicap,9/18",
    lines: [`${TOM},7001,6.8,18`],
    members: asHeld({ name: TOM, id: "7001", index: 6.8 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    // 9.0 over nine holes is 18.0: 5.6 away.
    what: "RN-22 a nine-hole 9.0 for an eighteen-hole 12.4, on the name alone: out",
    held: [{ name: TOM, index: 12.4 }],
    header: "name,handicap,9/18",
    lines: [`${TOM},9.0,9`],
    members: asHeld({ name: TOM, index: 12.4 }),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-23 the father by his ID beside a line of the name with a broken email: neither is saved, and the bad email is counted",
    held: [FATHER],
    header: "name,email,handicap id,handicap",
    lines: [`${TOM},,7001,12.1`, `${TOM},tom@@example,,21.0`],
    members: asHeld(FATHER),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: true, emailNotSaved: [] },
    badEmails: 1,
  },
  {
    what: "RN-24 two new names on one handicap ID: both out",
    held: [],
    header: "name,handicap id,handicap",
    lines: ["zz-Ann Moss,9001,18.0", "zz-Lee Moss,9001,9.0"],
    members: [],
    says: { added: 0, updated: 0, leftOut: ["zz-Ann Moss", "zz-Lee Moss"], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-25 a member with no ID, given the one another member holds: out",
    held: [{ name: "zz-Bob Hale", id: "7001", index: 9.1 }, { name: TOM, index: 12.4 }],
    header: "name,handicap id,handicap",
    lines: [`${TOM},7001,12.1`],
    members: asHeld({ name: "zz-Bob Hale", id: "7001", index: 9.1 }, { name: TOM, index: 12.4 }),
    says: { added: 0, updated: 0, leftOut: [TOM], tellThemApart: false, emailNotSaved: [] },
  },
  {
    what: "RN-26 N/A in the ID cell of a member who holds 7001: updated, and 7001 stays",
    held: [FATHER],
    header: "name,handicap id,handicap",
    lines: [`${TOM},N/A,12.1`],
    members: asHeld({ ...FATHER, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "RN-27 N/A down the email column: every line saved, no email written, and none counted as a bad one",
    held: [],
    header: "name,email,handicap id,handicap",
    lines: [`${TOM},N/A,7001,12.4`, `${TOM},n/a,7002,21.4`, "zz-Ann Moss,N/A,,18.0"],
    members: asHeld({ name: TOM, id: "7001", index: 12.4 }, { name: TOM, id: "7002", index: 21.4 }, { name: "zz-Ann Moss", index: 18 }),
    says: { ...NOTHING_SAID, added: 3, updated: 0 },
  },
  {
    what: "RN-27 N/A for a member who has an email: updated, and his email stays",
    held: [FATHER],
    header: "name,email,handicap id,handicap",
    lines: [`${TOM},-,7001,12.1`],
    members: asHeld({ ...FATHER, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "known by the name alone, with an email the file does not give: filled in, and named for her to check",
    held: [{ name: TOM, email: FATHER.email, index: 12.4 }],
    header: "name,phone,member number,handicap id,handicap",
    lines: [`${TOM},+1 555 0100,101,7001,12.1`],
    members: asHeld({ ...FATHER, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
    check: [`${TOM}: member number 101, handicap ID 7001 and phone added`],
  },
  {
    what: "the same with N/A in the email cell, which gives none: named",
    held: [{ name: TOM, email: FATHER.email, index: 12.4 }],
    header: "name,email,member number",
    lines: [`${TOM},N/A,101`],
    members: asHeld({ name: TOM, email: FATHER.email, number: "101", index: 12.4 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
    check: [`${TOM}: member number 101 added`],
  },
  {
    what: "the same with another phone than the one he has: named",
    held: [{ name: TOM, email: FATHER.email, phone: "+1 555 0100", index: 12.4 }],
    header: "name,phone",
    lines: [`${TOM},+1 555 0111`],
    members: asHeld({ name: TOM, email: FATHER.email, index: 12.4 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
    check: [`${TOM}: phone changed, was +1 555 0100`],
  },
  {
    what: "control: his own phone written another way, and a new handicap: nothing to check",
    held: [{ name: TOM, email: FATHER.email, phone: "+1 555 0100", index: 12.4 }],
    header: "name,phone,handicap",
    lines: [`${TOM},1-555-0100,12.1`],
    members: asHeld({ name: TOM, email: FATHER.email, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "control: he has no email, so nothing on him disagrees with the file: filled in with nothing to check",
    held: [{ name: TOM, index: 12.4 }],
    header: "name,member number,handicap id,handicap",
    lines: [`${TOM},101,7001,12.1`],
    members: asHeld({ name: TOM, number: "101", id: "7001", index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
  },
  {
    what: "control: his member number agrees too: filled in with nothing to check",
    held: [{ name: TOM, email: FATHER.email, number: "101", index: 12.4 }],
    header: "name,member number,handicap id,handicap",
    lines: [`${TOM},101,7001,12.1`],
    members: asHeld({ ...FATHER, index: 12.1 }),
    says: { ...NOTHING_SAID, added: 0, updated: 1 },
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
        // Names are in the file's order, so the other way up they are too.
        const says = i === 0 ? row.says : { ...row.says, leftOut: [...row.says.leftOut].reverse() };
        expect(answered(r), `${order}: what was answered`).toEqual(says);
        expect(toCheck(r), `${order}: who was named to be checked`).toEqual(row.check ?? []);
        expect(r.skippedInvalid, `${order}: bad emails counted`).toBe(row.badEmails ?? 0);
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

describe("a file longer than the app reads", () => {
  it("5,001 rows are refused in words, and nothing is saved", async () => {
    const orgId = await clubHolding([FATHER]);
    // Each with a broken email, so that a file read to its end would still write nobody: only the count of rows can refuse it.
    const lines = Array.from({ length: 5001 }, (_, i) => `zz-Golfer ${i},zz@@broken`);
    const r = await importCsvMembers(file("name,email", lines));
    expect(r.error).toBe("That file has more than 5,000 rows, which is too many to read in one go. Nothing was imported. Split it into a few smaller files and import them one after another.");
    expect([r.imported, r.updated]).toEqual([0, 0]);
    expect(await membersOf(orgId)).toEqual(asHeld(FATHER));
  });

  it("21 lines of one name, each with an ID of its own: all left out, and the next name is added", async () => {
    const orgId = await clubHolding([]);
    const lines = [...Array.from({ length: 21 }, (_, i) => `${TOM},${8001 + i}`), "zz-Ann Moss,8100"];
    const r = await importCsvMembers(file("name,handicap id", lines));
    expect([r.imported, r.leftOut]).toEqual([1, [{ name: TOM, lines: 21 }]]);
    expect((await membersOf(orgId)).map((m) => m.split(" | ")[0])).toEqual(["zz-Ann Moss"]);
  });

  it("CAP-3 24 lines of one name among 300 others: the 300 are saved, and the name is left out with its count", async () => {
    const orgId = await clubHolding([]);
    const lines = [...Array.from({ length: 24 }, (_, i) => `${TOM},${8001 + i}`), ...Array.from({ length: 300 }, (_, i) => `zz-Golfer ${i},${9001 + i}`)];
    const r = await importCsvMembers(file("name,handicap id", lines));
    expect([r.imported, r.leftOut]).toEqual([300, [{ name: TOM, lines: 24 }]]);
    expect(await prisma.member.count({ where: { organizationId: orgId, name: TOM } })).toBe(0);
    expect(await prisma.member.count({ where: { organizationId: orgId } })).toBe(300);
  });

  it("what is sent is a list of letters and not a text: refused in words", async () => {
    const orgId = await clubHolding([FATHER]);
    const r = await importCsvMembers([..."name\nzz-Ann Moss"] as unknown as string);
    expect(r.error).toBe("The file is empty.");
    expect(await membersOf(orgId)).toEqual(asHeld(FATHER));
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

  it("a member named to be checked is not named again: nothing is filled in the second time", async () => {
    await clubHolding([{ name: TOM, email: FATHER.email, index: 12.4 }]);
    const again = file("name,member number", [`${TOM},101`]);
    expect(toCheck(await importCsvMembers(again))).toEqual([`${TOM}: member number 101 added`]);
    expect(toCheck(await importCsvMembers(again))).toEqual([]);
  });

  it("a line with nothing new on it is already up to date, not updated", async () => {
    const orgId = await clubHolding([FATHER]);
    const r = await importCsvMembers(file("name,email", [`${TOM},zz-tom@example.invalid`]));
    expect([r.imported, r.updated, r.skippedDuplicates]).toEqual([0, 0, 1]);
    expect(await membersOf(orgId)).toEqual(asHeld(FATHER));
  });
});

describe("a member found by his name only: the whole sentence, and what is held after it", () => {
  const LEE: Held = { name: "zz-Lee Reed", email: "zz-lee@example.invalid", phone: "+1 555 0100", index: 9 };
  const ANN: Held = { name: "zz-Ann Moss", email: "zz-ann@example.invalid", index: 18 };
  const TOM_HELD: Held = { name: TOM, email: FATHER.email, index: 12.4 };
  const HEADER = "name,phone,member number,handicap id";
  const TOMS = `${TOM},,205,`;
  const LEES = "zz-Lee Reed,+1 555 0142,,";
  const ANNS = "zz-Ann Moss,+1 555 0123,,9001";
  const said = async (lines: string[]) => inOneLine(checkTheNameSay((await importCsvMembers(file(HEADER, lines))).checkTheName));
  const phones = async (orgId: string) =>
    Object.fromEntries((await prisma.member.findMany({ where: { organizationId: orgId }, select: { name: true, phone: true } })).map((m) => [m.name, m.phone]));

  it("W-1 a first member number is called one", async () => {
    const orgId = await clubHolding([TOM_HELD]);
    expect(await said([TOMS])).toBe(`Found by name only: ${TOM} (member number 205 added). If that is the wrong ${TOM}, correct it in Members.`);
    expect(await membersOf(orgId)).toEqual(asHeld({ ...TOM_HELD, number: "205" }));
  });

  it("W-2 another phone is written, and the one it replaced is in the sentence", async () => {
    const orgId = await clubHolding([LEE]);
    expect(await said([LEES])).toBe("Found by name only: zz-Lee Reed (phone changed, was +1 555 0100). If that is the wrong zz-Lee Reed, correct it in Members.");
    expect(await phones(orgId)).toEqual({ "zz-Lee Reed": "+1 555 0142" });
  });

  it("W-3 three of them in one file are named in the file's order, whichever that is", async () => {
    const filled = [`${TOM} (member number 205 added)`, "zz-Ann Moss (handicap ID 9001 and phone added)", "zz-Lee Reed (phone changed, was +1 555 0100)"];
    for (const [i, lines] of orders([TOMS, ANNS, LEES]).entries()) {
      const orgId = await clubHolding([TOM_HELD, LEE, ANN]);
      const names = i === 0 ? filled : [...filled].reverse();
      expect(await said(lines)).toBe(`3 members were found by name only: ${names.join(", ")}. If one is the wrong person, correct it in Members.`);
      expect(await phones(orgId)).toEqual({ [TOM]: "", "zz-Lee Reed": "+1 555 0142", "zz-Ann Moss": "+1 555 0123" });
    }
  });
});

describe("what a saved line may and may not write", () => {
  const DETAILS = { phone: true, homeClub: true, gender: true, preferredTee: true, notes: true } as const;
  const detailsOf = (orgId: string, name: string) => prisma.member.findFirstOrThrow({ where: { organizationId: orgId, name }, select: DETAILS });

  it("N/A in the phone, home club, gender, preferred tee and notes cells is a blank: his stand, and none is stored on somebody new", async () => {
    const orgId = await clubHolding([FATHER]);
    const his = { phone: "+1 555 0100", homeClub: "zz Hill GC", gender: "M", preferredTee: "White", notes: "needs a buggy" };
    await prisma.member.updateMany({ where: { organizationId: orgId }, data: his });
    const r = await importCsvMembers(file("name,handicap id,phone,home club,gender,preferred tee,notes", [`${TOM},7001,N/A,none,n/a,-,N/A`, "zz-Ann Moss,,1.23E+11,N/A,none,-,TBC"]));
    expect(answered(r)).toEqual({ ...NOTHING_SAID, added: 1, updated: 0 });
    expect(await detailsOf(orgId, TOM)).toEqual(his);
    expect(await detailsOf(orgId, "zz-Ann Moss")).toEqual({ phone: "", homeClub: "", gender: "", preferredTee: "", notes: "" });
  });

  it("control: a cell that says something is stored, over a phone, a home club, a gender and a tee we have", async () => {
    const orgId = await clubHolding([FATHER]);
    await prisma.member.updateMany({ where: { organizationId: orgId }, data: { phone: "+1 555 0100", homeClub: "zz Hill GC", gender: "", preferredTee: "White" } });
    const r = await importCsvMembers(file("name,handicap id,phone,home club,gender,preferred tee", [`${TOM},7001,+1 555 0142,zz Dale GC,M,Yellow`]));
    expect(answered(r)).toEqual({ ...NOTHING_SAID, added: 0, updated: 1 });
    expect(await detailsOf(orgId, TOM)).toEqual({ phone: "+1 555 0142", homeClub: "zz Dale GC", gender: "M", preferredTee: "Yellow", notes: "" });
  });

  it("N-1 and N-2 a file's notes go on a member who has none, and never over notes typed by hand", async () => {
    const orgId = await clubHolding([{ name: "zz-Ann Moss", index: 18 }, { name: "zz-Lee Reed", index: 9 }]);
    await prisma.member.updateMany({ where: { organizationId: orgId, name: "zz-Ann Moss" }, data: { notes: "needs a buggy" } });
    const r = await importCsvMembers(file("name,notes", ["zz-Ann Moss,Full member", "zz-Lee Reed,Full member"]));
    expect([r.updated, r.skippedDuplicates]).toEqual([1, 1]);
    expect((await detailsOf(orgId, "zz-Ann Moss")).notes).toBe("needs a buggy");
    expect((await detailsOf(orgId, "zz-Lee Reed")).notes).toBe("Full member");
  });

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
