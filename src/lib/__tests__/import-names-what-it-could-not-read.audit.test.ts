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
 * And since 28 Dec 2026 (rulings a no. 5, b nos. 2 and 4): 12,4 not quoted on a line that is not too long is said, and under Email or
 * Phone the handicap is left blank; a tee, a member number or a gender in two columns is refused as a phone is; two name columns are
 * read as before and it is said; a handicap ID column of zeros holds no ID. And case 18, a file sent after the field has closed.
 *
 * And since the second pass of 28 Dec 2026, at the end of this file: a quote mark is a letter unless a cell starts with it, a cell not
 * closed at its end refuses the file, and a line is named by the text's own number.
 *
 * Every expectation is worked by hand from the file as written: line numbers as the text has them (the heading is line 1),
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

/**
 * THE RULINGS OF 28 DEC 2026 (a, no. 5; b, nos. 2 and 4), in the words a secretary reads. Each is written out by hand from the ruling,
 * with the line as a spreadsheet numbers it (the heading is line 1, so the first person is line 2) and the name as the file gives it.
 */
const HOW = 'If it is 12,4, put it in quotes ("12,4") or save the file with semicolons, ';
/** What to do next, by where she is (Golf, 28 Dec 2026): after a member import, at Check the list, after an entry import. */
const TAIL = { members: `${HOW}then import that line again.`, check: `${HOW}then choose the file again.`, entries: `${HOW}or type the handicap on Entries.` };
type At = keyof typeof TAIL;
const leftBlank = (who: string, at: At) =>
  `1 handicap was left blank because it may be written with a comma: line 2 (${n(who)}), read as 12 with "4" in the next cell. ${TAIL[at]}`;
const toCheck = (who: string, at: At) => `Check 1 handicap: line 2 (${n(who)}) was read as 12, with "4" in the next cell. ${TAIL[at]}`;
const TWO_TEES =
  'The columns "Tee" and "Preferred tee" both give a tee, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.';
const NAMES_SAID = '"Name" was used for names. "Member" was not read as a name.';
/** What the field rule answers a list once the tournament is published, and once it is completed (`fieldChangeAllowed`, "bulk"). */
const PUBLISHED =
  "Importing a list or removing several players at once is locked once the tournament is published. Withdraw players one at a time, or ask an Organizer to make a committee correction to the field on the dashboard.";
const COMPLETED = "The tournament is completed, so its field is as it finished. An Organizer can reopen it on the dashboard.";
/** One member as stored, by the name the file gave. */
const memberNamed = (c: Club, who: string) =>
  prisma.member.findFirst({ where: { organizationId: c.orgId, name: n(who) }, select: { handicap: true, handicapSource: true, phone: true, email: true, ghin: true, preferredTee: true } });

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

  it("12,4 not quoted, under Phone, on a line that is not too long: she is saved with no handicap and no phone of 4, and named", async () => {
    const c = await aClub("members comma sure");
    // Bea's line is three values under three headings (the last cell is empty), so it is not left out: 12 was her handicap, 4 her phone.
    const r = await importCsvMembers(lines("Name,Handicap,Phone", `${n("Bea")},12,4,`, `${n("Cal")},9.1,07700 900123`));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.skippedInvalid, r.unread, r.tooManyValues, r.columnsSaid]).toEqual([2, 0, undefined, undefined, [leftBlank("Bea", "members")]]);
    expect(await membersOf(c)).toEqual({ Bea: "no index", Cal: 9.1 });
    expect((await memberNamed(c, "Bea"))?.phone).toBe("");
    expect((await memberNamed(c, "Cal"))?.phone).toBe("07700 900123");
  });

  it("the same two cells under another heading, the last cell empty: read as today, 12, and she is asked to check it", async () => {
    const c = await aClub("members comma check");
    const r = await importCsvMembers(lines("Name,Handicap,Tee,Email", `${n("Dee")},12,4,`));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.unread, r.columnsSaid]).toEqual([1, undefined, [toCheck("Dee", "members")]]);
    expect(await memberNamed(c, "Dee")).toMatchObject({ handicap: 12, handicapSource: "manual", preferredTee: "4", email: "" });
  });

  it("a line left out for its email is not named for its comma either: nothing of it was left blank", async () => {
    const c = await aClub("members comma left out");
    const r = await importCsvMembers(lines("Name,Email,Handicap,Phone", `${n("Moe")},${at("m-moe2")},11.0,`, `${n("Nan")},not-an-address,12,4,`));
    expect(r.error).toBeUndefined();
    expect([r.imported, r.skippedInvalid, r.columnsSaid]).toEqual([1, 1, undefined]);
    expect(await membersOf(c)).toEqual({ Moe: 11 });
  });

  it("Tee and Preferred tee both filled: refused, nobody is saved; a handicap ID column of zeros beside a filled one: read and said", async () => {
    const c = await aClub("members two tees");
    const refused = await importCsvMembers(lines("Name,Tee,Preferred tee", `${n("Bea")},White,Red`));
    expect([refused.error, refused.imported]).toEqual([TWO_TEES, 0]);
    expect(await membersOf(c)).toEqual({});
    const read = await importCsvMembers(lines("Name,GHIN,Handicap ID", `${n("Gus")},0,7000001`, `${n("Hal")},0,7000002`));
    expect([read.error, read.imported, read.columnsSaid]).toEqual([undefined, 2, ["GHIN has nothing in it, so Handicap ID was used."]]);
    expect([(await memberNamed(c, "Gus"))?.ghin, (await memberNamed(c, "Hal"))?.ghin]).toEqual(["7000001", "7000002"]);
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

  it("12,4 not quoted, under Email: Check the list and the import say the same; she is entered with no handicap and no address of 4", async () => {
    const c = await aClub("entries comma sure");
    const file = lines("Name,Handicap,Email", `${n("Bea")},12,4`, `${n("Cal")},9.1,${at("e-cal2")}`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => [row.name, row.email, row.skip]), seen.unread, seen.tooManyValues, seen.columnsSaid]).toEqual([
      [[n("Bea"), "", null], [n("Cal"), expect.any(String), null]],
      undefined,
      undefined,
      [leftBlank("Bea", "check")],
    ]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.skippedInvalid, r.unread, r.columnsSaid]).toEqual([undefined, 2, 0, undefined, [leftBlank("Bea", "entries")]]);
    expect(await fieldOf(c)).toEqual({ Bea: "no index", Cal: 9.1 });
    const bea = await prisma.player.findFirst({ where: { eventId: c.eventId, name: n("Bea") }, select: { email: true, phone: true } });
    expect(bea).toEqual({ email: "", phone: "" });
  });

  it("the same two cells under another heading: entered on 12 as today, and both ask her to check it", async () => {
    const c = await aClub("entries comma check");
    const file = lines("Name,Handicap,Locker,Email", `${n("Dee")},12,4,`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => row.skip), seen.columnsSaid]).toEqual([[null], [toCheck("Dee", "check")]]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.columnsSaid]).toEqual([undefined, 1, [toCheck("Dee", "entries")]]);
    expect(await fieldOf(c)).toEqual({ Dee: 12 });
  });

  it("a row already in the field is not named for its comma: nothing of his was written", async () => {
    const c = await aClub("entries comma in field");
    await prisma.player.create({ data: { eventId: c.eventId, name: n("Max"), email: at("e-max2"), handicap: 9.9, seed: 1, status: "confirmed" } });
    const file = lines("Name,Email,Handicap,Phone", `${n("Max")},${at("e-max2")},12,4,`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => row.skip), seen.columnsSaid]).toEqual([["duplicate"], undefined]);
    const r = await importCsvSignups(file);
    expect([r.imported, r.skippedDuplicates, r.columnsSaid]).toEqual([0, 1, undefined]);
    expect(await fieldOf(c)).toEqual({ Max: 9.9 });
  });

  it("Tee and Preferred tee both filled: refused by both in the same words, and nobody is entered or put on Members", async () => {
    const c = await aClub("entries two tees");
    const file = lines("Name,Tee,Preferred tee", `${n("Bea")},White,Red`);
    const seen = await previewCsvSignups(file);
    expect(seen).toEqual({ ok: false, error: TWO_TEES });
    expect((await importCsvSignups(file)).error).toBe(TWO_TEES);
    expect([await fieldOf(c), await membersOf(c)]).toEqual([{}, {}]);
  });

  it("Name beside Member with Yes under it: read as today, she is entered under her name, and both say which column was used", async () => {
    const c = await aClub("entries two names");
    const file = lines("Name,Member,Handicap", `${n("Bea")},Yes,12.4`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => row.name), seen.columnsSaid]).toEqual([[n("Bea")], [NAMES_SAID]]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.columnsSaid]).toEqual([undefined, 1, [NAMES_SAID]]);
    expect(await fieldOf(c)).toEqual({ Bea: 12.4 });
  });

  /**
   * CASE 18, PINNED AS IT IS TODAY AND NOT CHANGED (written down 28 Dec 2026 by reading `previewCsvSignups`, `importCsvSignups` and
   * `fieldChangeAllowed`): the field rule is asked before the file is read. Once the tournament is published (or completed) a list is
   * refused in ONE sentence at Check the list and at the import: nothing of the file is read, so a file that would also be refused for
   * its two phone columns, and that holds a handicap nobody can read, is told neither, and nobody is entered or put on Members. Older
   * rows held the import's sentence only (`locked-field-add`, `a-late-changes-after-launch`); Check the list had none.
   *
   * And the other meaning of "closed": the entry link shut (`registrationOpen` false) on a tournament not yet published shuts the
   * PLAYERS' door only. The secretary's list still goes in.
   */
  it("case 18: a file sent after the tournament is published, or completed, is refused by both in one sentence and nothing of it is read", async () => {
    const c = await aClub("entries late");
    const file = lines("Name,Email,Handicap,Phone,Mobile", `${n("Lil")},${at("e-lil")},12..4,07700 900111,07700 900222`);
    for (const [status, words] of [["live", PUBLISHED], ["completed", COMPLETED]] as const) {
      await prisma.event.update({ where: { id: c.eventId }, data: { status } });
      expect(await previewCsvSignups(file), status).toEqual({ ok: false, error: words });
      expect(await importCsvSignups(file), status).toEqual({ imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: words });
      expect([await fieldOf(c), await membersOf(c)], status).toEqual([{}, {}]);
    }
  });

  it("case 18, the entry link shut on a tournament not yet published: the players' door is shut, and the secretary's list still goes in", async () => {
    const c = await aClub("entries link shut");
    await prisma.event.update({ where: { id: c.eventId }, data: { registrationOpen: false } });
    const file = lines("Name,Email,Handicap", `${n("Ola")},${at("e-ola")},14.2`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && seen.rows.map((row) => row.skip)).toEqual([null]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported]).toEqual([undefined, 1]);
    expect(await fieldOf(c)).toEqual({ Ola: 14.2 });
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
   * withdrawn has an entry. His row is skipped at Check the list and at the import, and he stays withdrawn. And she is told that he
   * has withdrawn (Golf, 28 Dec 2026, i no. 4), which was a finding when this row was written.
   */
  it("case 17: a player who has withdrawn, named in the file, is skipped, is said to have withdrawn, and stays withdrawn", async () => {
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
    for (const said of [seen, r]) expect(JSON.stringify(said)).toContain(`because that player has withdrawn: line 2 (${n("Wes")}).`);
    const after = await prisma.player.findMany({ where: { eventId: c.eventId }, select: { id: true, status: true, handicap: true } });
    expect(after).toEqual([{ id: wes.id, status: "withdrawn", handicap: 18 }]);
  });
});

/** What one file does through all three places: each club its own, so that nobody is there from the one before. */
async function throughAll(label: string, file: string) {
  const members = await aClub(`${label} members`);
  const m = await importCsvMembers(file);
  const onMembers = await membersOf(members);
  const entries = await aClub(`${label} entries`);
  const seen = await previewCsvSignups(file);
  expect([await fieldOf(entries), await membersOf(entries)], "Check the list wrote something").toEqual([{}, {}]);
  const e = await importCsvSignups(file);
  return { m, onMembers, seen, e, inField: await fieldOf(entries), entries };
}
/** The same refusal from all three, and nobody saved, entered or put on Members by any of them. */
async function refusedByAll(label: string, file: string, words: string) {
  const r = await throughAll(label, file);
  expect([r.m.error, r.m.imported, r.onMembers]).toEqual([words, 0, {}]);
  expect(r.seen).toEqual({ ok: false, error: words });
  expect([r.e.error, r.e.imported, r.inField, await membersOf(r.entries)]).toEqual([words, 0, {}, {}]);
}

/** What Entries says of a Notes column that holds something. Members keeps them. */
const NO_NOTES = "Notes are not kept on Entries.";

describe("a file is read to its end or not at all, and each line has its own number (28 Dec 2026)", () => {
  it('5" putter and 6" putter in the notes: both are saved and entered, each on the handicap of their own line', async () => {
    const r = await throughAll("inches", lines("Name,Notes,Handicap", `${n("Ann")},5" putter,10`, `${n("Ben")},6" putter,24`));
    expect([r.m.error, r.m.imported, r.onMembers]).toEqual([undefined, 2, { Ann: 10, Ben: 24 }]);
    expect(r.seen.ok && r.seen.rows.map((row) => [row.name, row.handicapLabel])).toEqual([[n("Ann"), "10"], [n("Ben"), "24"]]);
    expect([r.e.error, r.e.imported, r.inField]).toEqual([undefined, 2, { Ann: 10, Ben: 24 }]);
  });

  it("a cell not closed at its end: refused by all three in one sentence, with the line, and nobody goes in", async () => {
    await refusedByAll(
      "not closed",
      lines("Name,Notes,Handicap", `${n("Ann")},"tall,10`, `${n("Ben")},x,24`),
      'Line 2 has a quote mark (") that opens a cell and is not closed at its end, so nothing was imported: we cannot tell where the cell ends. Close it or take it out, and upload the file again.',
    );
  });

  it("12,40 and -1,2 under Phone: nobody plays off 12 or -1 and nobody's phone is 40, in all three places", async () => {
    const LEFT = (next: string) => [
      `2 handicaps were left blank because they may be written with a comma: line 2 (${n("Ann")}), read as 12 with "40" in the next cell; line 3 (${n("Ben")}), read as -1 with "2" in the next cell. If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, ${next}`,
    ];
    const r = await throughAll("two digits", lines("Name,Handicap,Phone", `${n("Ann")},12,40`, `${n("Ben")},-1,2`));
    expect([r.m.imported, r.m.columnsSaid, r.onMembers]).toEqual([2, LEFT("then import those lines again."), { Ann: "no index", Ben: "no index" }]);
    expect(r.seen.ok && r.seen.columnsSaid).toEqual(LEFT("then choose the file again."));
    expect([r.e.imported, r.e.columnsSaid, r.inField]).toEqual([2, LEFT("or type the handicaps on Entries."), { Ann: "no index", Ben: "no index" }]);
    expect(await prisma.player.findMany({ where: { eventId: r.entries.eventId }, distinct: ["phone"], select: { phone: true } })).toEqual([{ phone: "" }]);
  });

  it("a digit in Notes after a whole handicap, on a full line: a question to check in all three places, and nothing of the line is lost", async () => {
    const r = await throughAll("note of 4", lines("Name,Handicap,Notes,Phone", `${n("Ann")},12,4,07700 900111`, `${n("Ben")},9,zz-buggy,07700 900222`));
    expect([r.m.error, r.m.imported, r.m.columnsSaid, r.onMembers]).toEqual([undefined, 2, [toCheck("Ann", "members")], { Ann: 12, Ben: 9 }]);
    expect(await prisma.member.count({ where: { name: n("Ann"), notes: "4", phone: "07700 900111" } }), "her note of 4 and her phone are kept").toBeGreaterThan(0);
    expect(r.seen.ok && [r.seen.rows.map((row) => row.skip), r.seen.columnsSaid]).toEqual([[null, null], [NO_NOTES, toCheck("Ann", "check")]]);
    expect([r.e.error, r.e.imported, r.e.columnsSaid, r.inField]).toEqual([undefined, 2, [NO_NOTES, toCheck("Ann", "entries")], { Ann: 12, Ben: 9 }]);
  });

  /** Golf, 28 Dec 2026, on this piece. Read as two IDs of "4", the father and the son were one player, and the son was left out. */
  it("12,4 and 20,4 under Handicap ID, a father and a son of one name: both are entered, neither holds an ID of 4, and she is asked to check both lines", async () => {
    const TOM = n("Tom Hale");
    const file = lines("Name,Handicap,Handicap ID", `${TOM},12,4`, `${TOM},20,4`);
    const CHECK = (then: string) => `Check 2 handicaps: line 2 (${TOM}) was read as 12, with "4" in the next cell; line 3 (${TOM}) was read as 20, with "4" in the next cell. If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, ${then}`;
    // Whatever the club holds of the name: nobody, the father, or the two of them.
    for (const onMembers of [0, 1, 2]) {
      const c = await aClub(`id of 4, ${onMembers} on Members`);
      for (let i = 0; i < onMembers; i += 1) await hold(prisma, c, { name: TOM, memberNumber: `10${i}`, handicap: 12.4 + 8 * i });
      const seen = await previewCsvSignups(file);
      expect(seen.ok && [seen.rows.map((row) => [row.skip, row.handicapId]), seen.columnsSaid], `${onMembers} held`).toEqual([[[null, ""], [null, ""]], [CHECK("then choose the file again.")]]);
      const r = await importCsvSignups(file);
      expect([r.error, r.imported, r.columnsSaid], `${onMembers} held`).toEqual([undefined, 2, [CHECK("or type the handicaps on Entries.")]]);
      const entered = () => prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { handicap: true, ghin: true } });
      expect(await entered(), `${onMembers} held`).toEqual([{ handicap: 12, ghin: "" }, { handicap: 20, ghin: "" }]);
      // CONTROL: sent again, as "We did not hear back" asks, nobody is entered twice.
      expect((await importCsvSignups(file)).imported, `${onMembers} held`).toBe(0);
      expect(await entered(), `${onMembers} held`).toHaveLength(2);
    }
  });

  /** Golf, 28 Dec 2026, on this piece: right to leave her out, and never "skipped 1" alone. */
  it("this club asks for a mobile, and 12,4 ran into the Phone cell: she is left out and named with the reason, before the import and after it", async () => {
    const c = await aClub("asks a mobile");
    await prisma.event.update({ where: { id: c.eventId }, data: { requirePhone: true } });
    const file = lines("Name,Handicap,Phone,Member or guest", `${n("Bea")},12,4,member`, `${n("Cal")},9,07700 900111,member`);
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => row.skip), seen.columnsSaid]).toEqual([["invalid", null], undefined]);
    const NAMED = { count: 1, first: [said(2, "Bea")], commas: { count: 1, first: [{ line: 2, name: n("Bea"), read: "12", next: "4", sure: true }] } };
    expect(seen.ok && [seen.rows[0].because, seen.noMobile]).toEqual(["no-mobile", NAMED]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.skippedInvalid, r.noMobile]).toEqual([undefined, 1, 1, NAMED]);
    expect([await fieldOf(c), await membersOf(c)]).toEqual([{ Cal: 9 }, { Cal: 9 }]);
    // CONTROL: a line with no comma says nothing of one, and a broken address is not named as a mobile.
    const plain = await importCsvSignups(lines("Name,Handicap,Phone,Email", `${n("Dee")},12.4,,${at("asks-dee")}`, `${n("Eve")},9,07700 900222,eve@`));
    expect([plain.imported, plain.skippedInvalid, plain.noMobile]).toEqual([0, 2, { count: 1, first: [said(2, "Dee")] }]);
  });

  /** Golf, 28 Dec 2026, on this piece: the club's own list says the number names two people, so it proves nothing. */
  it("a father and a son of one name on ONE member number, both on Members: both enter, the father by his email, the son filed under nobody, and she is asked to check", async () => {
    const TOM = n("Tom");
    for (const turned of [false, true]) {
      const c = await aClub(`one number, two people${turned ? ", turned" : ""}`);
      const email = at(`one-number-${made}`);
      const father = await hold(prisma, c, { name: TOM, email, memberNumber: "101", handicap: 12.4 });
      await hold(prisma, c, { name: TOM, memberNumber: "101", handicap: 20.1 });
      const two = [`${TOM},${email},12.4,,101`, `${TOM},,20.1,,101`];
      const file = lines("Name,Email,Handicap,Handicap ID,Member number", ...(turned ? two.reverse() : two));
      const seen = await previewCsvSignups(file);
      expect(seen.ok && [seen.rows.map((row) => [row.skip, row.onOneNumber]), seen.oneNumber, seen.sameNumber]).toEqual([
        [[null, true], [null, true]],
        [`${TOM} is on this list twice with member number 101, and Members has two people of that name and number. Both will be in the field. If they are one person, remove one on Entries.`],
        undefined,
      ]);
      const r = await importCsvSignups(file);
      expect([r.error, r.imported, r.skippedDuplicates, r.notLinked, r.sameNumber]).toEqual([undefined, 2, 0, [{ name: TOM, lines: 1 }], undefined]);
      const entered = () => prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { handicap: "asc" }, select: { email: true, handicap: true, memberId: true } });
      const BOTH = [{ email, handicap: 12.4, memberId: father }, { email: "", handicap: 20.1, memberId: null }];
      expect(await entered()).toEqual(BOTH);
      expect((await prisma.member.findMany({ where: { organizationId: c.orgId }, orderBy: { handicap: "asc" }, select: { handicap: true } })).map((m) => m.handicap)).toEqual([12.4, 20.1]);
      // CONTROL: sent again, nobody is entered twice.
      expect((await importCsvSignups(file)).imported).toBe(0);
      expect(await entered()).toEqual(BOTH);
    }
  });

  it("control: ONE of the name on that number. The line with no email is left out and named, before the import and after it, and is never said to be in the field", async () => {
    const TOM = n("Tom");
    const c = await aClub("one number, one person");
    const email = at("one-number-one");
    await hold(prisma, c, { name: TOM, email, memberNumber: "101", handicap: 12.4 });
    const file = lines("Name,Email,Handicap,Handicap ID,Member number", `${TOM},${email},12.4,,101`, `${TOM},,20.1,,101`);
    const NAMED = { count: 1, first: [said(3, "Tom")], on: "member number" };
    const seen = await previewCsvSignups(file);
    expect(seen.ok && [seen.rows.map((row) => [row.skip, row.because]), seen.sameNumber, seen.oneNumber]).toEqual([[[null, undefined], ["duplicate", "number-on-list"]], NAMED, undefined]);
    const r = await importCsvSignups(file);
    expect([r.error, r.imported, r.skippedDuplicates, r.sameNumber]).toEqual([undefined, 1, 1, NAMED]);
    expect(await fieldOf(c)).toEqual({ Tom: 12.4 });
  });

  it("a letter lost before it reached us, as a screen opened before this change still sends it: refused by all three, and nobody goes in", async () => {
    await refusedByAll(
      "lost letter",
      lines("Name,Handicap", `${n("Ann")},10`, `${n("N\uFFFD\uFFFDez")},24`),
      'Line 3 has a letter that was lost when the file was saved (\uFFFD), so nothing was imported. Correct the letter on that line, or export the list again as "CSV UTF-8", and upload the file.',
    );
  });

  it("a stray mark closed by the next one: read as every spreadsheet reads it, and all three ask her to look at that line", async () => {
    const LOOK = `Check line 2 (${n("Ann")}): a cell in quotes runs on to line 3, which looks like a line of its own. If it is, take the quote marks out and import the file again.`;
    const r = await throughAll("runs on", lines("Name,Notes,Handicap", `${n("Ann")},"tall,10`, `${n("Ben")},tall",24`));
    expect([r.m.imported, r.m.columnsSaid]).toEqual([1, [LOOK]]);
    expect(r.seen.ok && r.seen.columnsSaid).toEqual([LOOK, NO_NOTES]);
    expect([r.e.imported, r.e.columnsSaid]).toEqual([1, [LOOK, NO_NOTES]]);
  });

  it("people on lines shorter than the heading, swallowed by a stray mark: not in, and all three places say where to look", async () => {
    const LOOK = `Check line 2 (${n("Ann")}): a cell in quotes runs on to line 3, which looks like a line of its own. If it is, take the quote marks out and import the file again.`;
    const r = await throughAll("short lines", lines("Name,Handicap,Notes,Phone,Email", `${n("Ann")},12,"34 shafts`, `${n("Bo")},5`, `${n("Tom")},8,putter 35"`, `${n("Lee")},9`));
    expect([r.m.imported, r.m.columnsSaid, r.onMembers]).toEqual([2, [LOOK], { Ann: 12, Lee: 9 }]);
    expect(r.seen.ok && r.seen.columnsSaid).toEqual([LOOK, NO_NOTES]);
    expect([r.e.imported, r.e.columnsSaid, r.inField]).toEqual([2, [LOOK, NO_NOTES], { Ann: 12, Lee: 9 }]);
  });

  it("Player holds the name where Name is empty or N/A: all three are saved and entered, nobody is called N/A, and the lines are said", async () => {
    const SAID = [`"Name" was used for names. "Player" was used on 2 lines, where "Name" has none: line 3 (${n("Ben")}) and line 4 (${n("Cal")}).`];
    const r = await throughAll("two columns", lines("Name,Player,Handicap", `${n("Ann")},,1`, `,${n("Ben")},2`, `N/A,${n("Cal")},3`));
    expect([r.m.imported, r.m.skippedInvalid, r.m.columnsSaid, r.onMembers]).toEqual([3, 0, SAID, { Ann: 1, Ben: 2, Cal: 3 }]);
    expect(r.seen.ok && [r.seen.rows.map((row) => row.name), r.seen.columnsSaid]).toEqual([[n("Ann"), n("Ben"), n("Cal")], SAID]);
    expect([r.e.imported, r.e.columnsSaid, r.inField]).toEqual([3, SAID, { Ann: 1, Ben: 2, Cal: 3 }]);
  });

  it("a Member column of Yes beside a first and a last name: she is saved and entered under her own", async () => {
    const SAID = ['"First name" and "Last name" were used for names. "Member" was not read as a name.'];
    const r = await throughAll("member yes", lines("Member,First name,Last name,Handicap", `Yes,${n("Ann")},Hale,12.4`));
    expect([r.m.imported, r.m.columnsSaid, r.onMembers]).toEqual([1, SAID, { "Ann Hale": 12.4 }]);
    expect(r.seen.ok && [r.seen.rows.map((row) => row.name), r.seen.columnsSaid]).toEqual([[`${n("Ann")} Hale`], SAID]);
    expect([r.e.imported, r.e.columnsSaid, r.inField]).toEqual([1, SAID, { "Ann Hale": 12.4 }]);
  });

  it("a total at the foot of the list and a line with no name: nobody is made of either, and both are named with their lines", async () => {
    const TOTALS = { count: 1, first: [{ line: 4, name: "", cell: "Total" }] };
    const NO_NAME = { count: 1, first: [{ line: 3, name: "", cell: "N/A" }] };
    const r = await throughAll("a total", lines("Name,Notes,Handicap", `${n("Ann")},x,10`, "N/A,x,2", "Total,,1"));
    expect([r.m.imported, r.m.skippedInvalid, r.m.totals, r.m.noName, r.onMembers]).toEqual([1, 1, TOTALS, NO_NAME, { Ann: 10 }]);
    expect(r.seen.ok && [r.seen.rows.map((row) => row.skip), r.seen.totals, r.seen.noName]).toEqual([[null, "invalid", "total"], TOTALS, NO_NAME]);
    expect([r.e.imported, r.e.skippedInvalid, r.e.totals, r.e.noName, r.inField]).toEqual([1, 1, TOTALS, NO_NAME, { Ann: 10 }]);
  });

  it("eight names and a total are eight people: a casual round takes them, and a ninth name is still refused", async () => {
    const c = await aClub("casual total");
    await prisma.event.update({ where: { id: c.eventId }, data: { shape: "match" } });
    const eight = ["A", "B", "C", "D", "E", "F", "G", "H"].map((who, i) => `${n(`Cas ${who}`)},${i + 1}`);
    const refused = await importCsvSignups(lines("Name,Handicap", ...eight, `${n("Cas I")},9`));
    expect([refused.imported, refused.error]).toEqual([0, expect.stringMatching(/^A casual round is for up to 8 players/)]);
    const r = await importCsvSignups(lines("Name,Handicap", ...eight, "Total,36"));
    expect([r.error, r.imported, r.totals]).toEqual([undefined, 8, { count: 1, first: [{ line: 10, name: "", cell: "Total" }] }]);
    expect(await prisma.player.count({ where: { eventId: c.eventId } })).toBe(8);
  });

  it("blank lines and a line break in a cell are counted: the line named is the one she finds in the file", async () => {
    // Heading 1, blank 2, Ann 3 and 4 (a line break in her notes), empty cells 5, Cal 6, blank 7, Dee 8.
    const file = lines("Name,Notes,Handicap,Phone", "", `${n("Ann")},"one`, 'two",10,', ",,,", `${n("Cal")},x,12..4,`, "", `${n("Dee")},x,12,4`);
    const CAL = { count: 1, first: [said(6, "Cal", "12..4")] };
    const DEE = (at: At) => `1 handicap was left blank because it may be written with a comma: line 8 (${n("Dee")}), read as 12 with "4" in the next cell. ${TAIL[at]}`;
    const r = await throughAll("own number", file);
    expect([r.m.imported, r.m.skippedInvalid, r.m.unread, r.m.columnsSaid]).toEqual([3, 0, CAL, [DEE("members")]]);
    expect(r.seen.ok && [r.seen.rows.length, r.seen.unread, r.seen.columnsSaid]).toEqual([3, CAL, [NO_NOTES, DEE("check")]]);
    expect([r.e.imported, r.e.skippedInvalid, r.e.unread, r.e.columnsSaid]).toEqual([3, 0, CAL, [NO_NOTES, DEE("entries")]]);
  });
});
