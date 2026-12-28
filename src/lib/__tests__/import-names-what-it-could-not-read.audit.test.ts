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
import { MARK, at, cleanup, secretary, club, asTheSecretary, hold, type Club } from "./entries-doors-fixtures";

/**
 * A FILE AS A CLUB REALLY HAS IT, ON REAL ROWS, THROUGH ALL THREE IMPORTING PLACES (K4-A, row N2; Golf Product Lead, 27 Dec 2026,
 * rulings 8 and 9): the member import, Check the list and the entry import.
 *
 * Before: a file separated by semicolons was told it has no Name column; a handicap that could not be read ("12..4", "54.1", "Scr")
 * was dropped without a word and the player was added with none; a line whose handicap was written 12,4 in a comma file was read with
 * the 12 as the handicap, which is 0.4 of a stroke too few and nobody asked.
 *
 * Every expectation is worked by hand from the file as written: line numbers as a spreadsheet numbers them (the heading is line 1),
 * the index range from the Rules of Handicapping (54.0 at most; the app's own lower limit is plus 10, held as ten below scratch).
 * A club of its own for each row. Everybody is invented, every address `@example.invalid`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/import-names-what-it-could-not-read.audit.test.ts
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

const n = (who: string) => `${MARK} ${who}`;
const lines = (...written: string[]) => written.join("\n");
const said = (line: number, who: string, cell = "") => ({ line, name: n(who), cell });
let made = 0;
/** A club of its own, its secretary signed in with its tournament open. */
async function aClub(label: string): Promise<Club> {
  made += 1;
  const c = await club(prisma, organizerId, `unread ${made} ${label}`);
  await asTheSecretary(jar, organizerId, c.eventId);
  return c;
}
/** Each member's index as it is stored, by name: a figure, or "no index". */
const membersOf = async (c: Club) =>
  Object.fromEntries(
    (await prisma.member.findMany({ where: { organizationId: c.orgId }, select: { name: true, handicap: true, handicapSource: true } })).map((m) => [
      m.name.slice(MARK.length + 1),
      m.handicapSource === "none" ? "no index" : m.handicap,
    ]),
  );
/** The same of the field. */
const fieldOf = async (c: Club) =>
  Object.fromEntries(
    (await prisma.player.findMany({ where: { eventId: c.eventId }, select: { name: true, handicap: true, handicapSource: true } })).map((p) => [
      p.name.slice(MARK.length + 1),
      p.handicapSource === "none" ? "no index" : p.handicap,
    ]),
  );

/**
 * Cases 8 to 13 in one file, nine people. Line 1 is the heading, so Cal is line 2 and Kim is line 10. By hand:
 *   12..4  not a number: no index, named        54.1  above 54.0: no index, named       54.0  the edge, inside: 54
 *   +10    the other edge: plus ten, held -10   +2.4  a plus handicap: -2.4, never 2.4  blank and N/A: no index, and NOT named
 *   Scr    a word: no index, named (ruling 9)   0     scratch
 */
const NINE: Array<[who: string, cell: string]> = [
  ["Cal", "12..4"], ["Dee", "54.1"], ["Eve", "54.0"], ["Fay", "+10"], ["Gus", "+2.4"], ["Hal", ""], ["Ivy", "N/A"], ["Jon", "Scr"], ["Kim", "0"],
];
const NINE_STORED = { Cal: "no index", Dee: "no index", Eve: 54, Fay: -10, Gus: -2.4, Hal: "no index", Ivy: "no index", Jon: "no index", Kim: 0 };
const NINE_UNREAD = { count: 3, first: [said(2, "Cal", "12..4"), said(3, "Dee", "54.1"), said(9, "Jon", "Scr")] };
const nineFile = (label: string) => lines("Name;Email;Handicap", ...NINE.map(([who, cell]) => `${n(who)};${at(`${label}-${who.toLowerCase()}`)};${cell}`));
/** Case 14: six cells nobody can read, on lines 2 to 7. */
const SIX = ["A", "B", "C", "D", "E", "F"];
const sixFile = (label: string) => lines("Name,Email,Handicap", ...SIX.map((who, i) => `${n(who)},${at(`${label}-${who.toLowerCase()}`)},x${i}`));
const SIX_UNREAD = { count: 6, first: SIX.slice(0, 5).map((who, i) => said(i + 2, who, `x${i}`)) };

describe("the member import", () => {
  it("cases 1 and 2: a file separated by semicolons, and the same with tabs, is read: one member, index 12.4", async () => {
    for (const [sep, label] of [[";", "semi"], ["\t", "tab"]] as const) {
      const c = await aClub(`members ${label}`);
      const r = await importCsvMembers(lines(["Name", "Email", "Handicap"].join(sep), [n("Ann"), at(`m-${label}-ann`), "12,4"].join(sep)));
      expect(r.error, label).toBeUndefined();
      expect([r.imported, r.unknownColumns, r.unread, r.tooManyValues], label).toEqual([1, [], undefined, undefined]);
      expect(await membersOf(c), label).toEqual({ Ann: 12.4 });
    }
  });

  it("case 3: 12,4 in a comma file, not quoted: the line is left out and named, and the rest of the file goes in", async () => {
    const c = await aClub("members comma");
    const r = await importCsvMembers(lines("Name,Email,Handicap", `${n("Bea")},${at("m-bea")},12,4`, `${n("Cal")},${at("m-cal")},"12,4"`));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.skippedInvalid, r.tooManyValues, r.unread]).toEqual([1, 0, { count: 1, first: [said(2, "Bea")] }, undefined]);
    // Bea is not on Members at all: never with 12 for her 12.4.
    expect(await membersOf(c)).toEqual({ Cal: 12.4 });
  });

  it("cases 8 to 13: every member is added; the three cells nobody could read are named with their lines, and a blank and N/A are not", async () => {
    const c = await aClub("members nine");
    const r = await importCsvMembers(nineFile("m9"));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.skippedInvalid, r.unread, r.unreadKept]).toEqual([9, 0, NINE_UNREAD, undefined]);
    expect(await membersOf(c)).toEqual(NINE_STORED);
  });

  it("case 14: six unread: all six are counted, and the first five travel with their lines", async () => {
    const c = await aClub("members six");
    const r = await importCsvMembers(sixFile("m6"));
    expect([r.imported, r.unread]).toEqual([6, SIX_UNREAD]);
    expect(Object.values(await membersOf(c))).toEqual(SIX.map(() => "no index"));
  });

  it("a member already on the list keeps the handicap he had, is named, and is said to have kept it", async () => {
    const c = await aClub("members kept");
    await hold(prisma, c, { name: n("Lee"), email: at("m-lee"), handicap: 14.2 });
    const r = await importCsvMembers(lines("Name,Email,Handicap", `${n("Lee")},${at("m-lee")},12..4`));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.unread, r.unreadKept]).toEqual([0, { count: 1, first: [said(2, "Lee", "12..4")] }, true]);
    expect(await membersOf(c)).toEqual({ Lee: 14.2 });
  });

  it("a line left out for its email is counted as that, and its unread handicap is not named: nothing of it was left blank", async () => {
    const c = await aClub("members left out");
    const r = await importCsvMembers(lines("Name,Email,Handicap", `${n("Moe")},${at("m-moe")},11.0`, `${n("Nan")},not-an-address,12..4`));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.skippedInvalid, r.unread, r.tooManyValues]).toEqual([1, 1, undefined, undefined]);
    expect(await membersOf(c)).toEqual({ Moe: 11 });
  });

  it("case 7: a file of nothing is refused in today's words; a heading with no rows adds nobody and says nothing new", async () => {
    const c = await aClub("members empty");
    expect((await importCsvMembers("")).error).toBe("The file is empty.");
    expect((await importCsvMembers("\n \n")).error).toBe("The file is empty.");
    const bare = await importCsvMembers("Name;Email;Handicap\n");
    expect([bare.error, bare.imported, bare.unread, bare.tooManyValues, bare.columnsSaid]).toEqual([undefined, 0, undefined, undefined, undefined]);
    expect(await membersOf(c)).toEqual({});
  });
});

describe("the entry list: Check the list and the import say the same", () => {
  it("cases 1 and 2: a file separated by semicolons, and the same with tabs, is checked and entered: one player, index 12.4", async () => {
    for (const [sep, label] of [[";", "semi"], ["\t", "tab"]] as const) {
      const c = await aClub(`entries ${label}`);
      const file = lines(["Name", "Email", "Handicap"].join(sep), [n("Ann"), at(`e-${label}-ann`), "12,4"].join(sep));
      const seen = await previewCsvSignups(file);
      expect(seen.ok && [seen.rows.map((row) => [row.name, row.handicapLabel, row.skip]), seen.unread, seen.tooManyValues], label).toEqual([
        [[n("Ann"), "12.4", null]],
        undefined,
        undefined,
      ]);
      const r = await importCsvSignups(file);
      expect([r.error, r.imported, r.unread, r.tooManyValues], label).toEqual([undefined, 1, undefined, undefined]);
      expect(await fieldOf(c), label).toEqual({ Ann: 12.4 });
    }
  });

  it("case 3: the line with four values under three headings is left out and named by both, and the rest are entered", async () => {
    const c = await aClub("entries comma");
    const file = lines("Name,Email,Handicap", `${n("Bea")},${at("e-bea")},12,4`, `${n("Cal")},${at("e-cal")},"12,4"`);
    const LEFT_OUT = { count: 1, first: [said(2, "Bea")] };
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => row.skip), seen.tooManyValues]).toEqual([["too-many-values", null], LEFT_OUT]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.skippedInvalid, r.skippedDuplicates, r.tooManyValues]).toEqual([undefined, 1, 0, 0, LEFT_OUT]);
    expect(await fieldOf(c)).toEqual({ Cal: 12.4 });
    expect(await membersOf(c), "a line left out wrote a member").toEqual({ Cal: 12.4 });
  });

  it("cases 8 to 13: everybody is entered; the same three are named before the import and after it", async () => {
    const c = await aClub("entries nine");
    const file = nineFile("e9");
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.length, seen.rows.filter((row) => row.skip).length, seen.unread]).toEqual([9, 0, NINE_UNREAD]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.unread]).toEqual([undefined, 9, NINE_UNREAD]);
    expect(await fieldOf(c)).toEqual(NINE_STORED);
  });

  it("case 14: six unread: the count is six in both, and the first five travel", async () => {
    const c = await aClub("entries six");
    const file = sixFile("e6");
    const seen = await previewCsvSignups(file);
    expect(seen.ok && seen.unread).toEqual(SIX_UNREAD);
    const r = await importCsvSignups(file);
    expect([r.imported, r.unread]).toEqual([6, SIX_UNREAD]);
    expect(Object.values(await fieldOf(c))).toEqual(SIX.map(() => "no index"));
  });

  it("a row that is not entered is not named: nothing of his was written, so nothing of his was left blank", async () => {
    const c = await aClub("entries in field");
    await prisma.player.create({ data: { eventId: c.eventId, name: n("Max"), email: at("e-max"), handicap: 9.9, seed: 1, status: "confirmed" } });
    const file = lines("Name,Email,Handicap", `${n("Max")},${at("e-max")},12..4`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => row.skip), seen.unread]).toEqual([["duplicate"], undefined]);
    const r = await importCsvSignups(file);
    expect([r.imported, r.skippedDuplicates, r.unread]).toEqual([0, 1, undefined]);
    expect(await fieldOf(c)).toEqual({ Max: 9.9 });
  });

  it("case 7: a file of nothing is refused by both in today's words", async () => {
    await aClub("entries empty");
    const seen = await previewCsvSignups("");
    expect(seen.ok ? "read" : seen.error).toBe("The file is empty.");
    expect((await importCsvSignups("")).error).toBe("The file is empty.");
    const bare = await importCsvSignups("Name;Email;Handicap\n");
    expect([bare.error, bare.imported, bare.unread, bare.tooManyValues]).toEqual([undefined, 0, undefined, undefined]);
  });

  /**
   * CASE 17, PINNED AS IT IS TODAY AND NOT CHANGED BY K4-A (written down 28 Dec 2026, by reading `planCsvSignups` and `fieldToJudge`,
   * before the build): the field the file is judged against is every entry of the tournament whatever its status, so a player who has
   * withdrawn is "already in the field". His row is skipped as a duplicate at Check the list and at the import, he stays withdrawn,
   * and nothing else is said. Whether she should be told he is withdrawn is a finding for N8, not for this change.
   */
  it("case 17: a player who has withdrawn, named in the file, is skipped as already in the field and stays withdrawn", async () => {
    const c = await aClub("entries withdrawn");
    const wes = await prisma.player.create({
      data: { eventId: c.eventId, name: n("Wes"), email: at("e-wes"), handicap: 18, seed: 1, status: "withdrawn" },
      select: { id: true },
    });
    const file = lines("Name,Email,Handicap", `${n("Wes")},${at("e-wes")},17.2`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && seen.rows.map((row) => row.skip)).toEqual(["duplicate"]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.skippedDuplicates, r.skippedInvalid]).toEqual([undefined, 0, 1, 0]);
    const after = await prisma.player.findMany({ where: { eventId: c.eventId }, select: { id: true, status: true, handicap: true } });
    expect(after).toEqual([{ id: wes.id, status: "withdrawn", handicap: 18 }]);
  });
});
