import { describe, it, expect } from "vitest";
import {
  entryStanding,
  isGuest,
  readStanding,
  defaultStanding,
  standingWritten,
  handicapIdKey,
  standingHint,
  rosterNoEmailYet,
  previewSummary,
  importButtonWords,
  memberWithoutEmail,
  guestCodesNote,
  STANDING_CHOICE,
  GUEST,
} from "../domain/entry-standing";
import { planCsvSignups, readChoices, tooManyOfOneName, maskEmail, maskHandicapId, type SignupFacts } from "../domain/csv-signups";
import { onMembers } from "../domain/entry-member";
import { parseCsv, matchColumn, standingCell, CSV_COLUMN_ALIASES } from "../csv";
import { HANDICAP_BODIES } from "../domain/handicap-body";
import { golfTermsFor } from "../domain/golf-terms";
import { ORG_GUEST_ROLES } from "../services/access";

/**
 * MEMBER OR GUEST (the no-email player identity, PR 1; Ajay, 2026-11-07): organizers need an
 * email; members may enter without one; a guest ("Guest (not a club member)") needs none.
 *
 * The CSV default is Ajay's table, row by row, asserted here from the TABLE — not from the
 * function's branches — so a change to the code that quietly re-orders the rows goes red.
 */

/** A club with nobody on Members, and one with these. */
const onMembersOf = (held: Array<{ name: string; ghin?: string; memberNumber?: string; email?: string }>) => onMembers(held.map((m) => ({ ghin: "", memberNumber: "", email: "", ...m })));
const NOBODYS = onMembersOf([]);

/** An entry as it stands: what is on it, what the member it is filed under has (nobody, where it is not said), and its handicap (none, the same). */
interface Stands {
  name: string;
  email?: string;
  ghin?: string;
  member?: { ghin?: string; memberNumber?: string; email?: string };
  off?: number;
  nine?: boolean;
  left?: "withdrawn" | "disqualified";
  inField?: boolean;
  emailBox?: boolean;
  onNoTees?: boolean;
}
const entered = (e: Stands): SignupFacts["existing"][number] => ({
  name: e.name,
  email: e.email ?? "",
  ghin: e.ghin ?? "",
  member: e.member ? { ghin: "", memberNumber: "", email: "", ...e.member } : null,
  handicap: e.off ?? 0,
  handicapType: e.nine ? "9" : "18",
  handicapSource: e.off === undefined ? "none" : "manual",
  left: e.left ?? null,
  inField: e.inField ?? !e.left,
  emailBox: e.emailBox ?? false,
  onNoTees: e.onNoTees ?? false,
});

describe("a stored entry's standing", () => {
  it("is what was stored", () => {
    expect(entryStanding({ standing: "guest" })).toBe("guest");
    expect(entryStanding({ standing: "member" })).toBe("member");
  });

  it("reads '' (every entry made before A039) as a member — today's behaviour, never re-labelled", () => {
    expect(entryStanding({ standing: "" })).toBe("member");
    expect(entryStanding({})).toBe("member");
    expect(entryStanding({ standing: null })).toBe("member");
  });

  it("reads an unknown value as a member, never as the guest that later work anonymises", () => {
    expect(entryStanding({ standing: "visitor" })).toBe("member");
    expect(isGuest({ standing: "Guest" })).toBe(true);
    expect(isGuest({ standing: "member" })).toBe(false);
  });

  it("is the club's own word for a guest (ORG_GUEST_ROLES), not a second vocabulary", () => {
    expect((ORG_GUEST_ROLES as readonly string[]).includes(GUEST)).toBe(true);
  });

  it("accepts only a standing this app has from a caller", () => {
    expect(readStanding("guest")).toBe("guest");
    expect(readStanding("member")).toBe("member");
    for (const bad of ["", "Guest", "admin", 1, null, undefined, {}, ["guest"]]) expect(readStanding(bad)).toBeNull();
  });
});

describe("Ajay's CSV default (design §3.3)", () => {
  const TABLE: Array<[string, Parameters<typeof defaultStanding>[0], ReturnType<typeof defaultStanding>]> = [
    ["has an email", { written: null, email: "a@example.invalid", handicapId: "", rosterMatch: false }, { standing: "member" }],
    ["no email, has a handicap ID", { written: null, email: "", handicapId: "1234567", rosterMatch: false }, { standing: "member", check: "handicap-id" }],
    ["no email, name matches a roster member", { written: null, email: "", handicapId: "", rosterMatch: true }, { standing: "member", check: "roster-name" }],
    ["no email, no ID, no match", { written: null, email: "", handicapId: "", rosterMatch: false }, { standing: "guest" }],
    ["the file says guest (with an email)", { written: "guest", email: "a@example.invalid", handicapId: "", rosterMatch: false }, { standing: "guest" }],
    ["the file says member (nothing else)", { written: "member", email: "", handicapId: "", rosterMatch: false }, { standing: "member" }],
  ];
  for (const [row, input, want] of TABLE) {
    it(row, () => expect(defaultStanding(input)).toEqual(want));
  }

  it("does not count punctuation as a handicap ID", () => {
    expect(handicapIdKey(" 12-345 67 ")).toBe("1234567");
    expect(defaultStanding({ written: null, email: "", handicapId: " - ", rosterMatch: false })).toEqual({ standing: "guest" });
  });

  it("reads the file's own words", () => {
    for (const v of ["member", "M", "Club member"]) expect(standingWritten(v, "standing"), v).toBe("member");
    for (const v of ["guest", "G", "Guest (not a club member)", "visitor", "non-member"]) expect(standingWritten(v, "standing"), v).toBe("guest");
    for (const v of ["", "Social", "Junior"]) expect(standingWritten(v, "standing"), v).toBeNull();
    expect(standingWritten("yes", "guestFlag")).toBe("guest");
    expect(standingWritten("Y", "guestFlag")).toBe("guest");
    expect(standingWritten("no", "guestFlag")).toBe("member");
    expect(standingWritten("maybe", "guestFlag")).toBeNull();
  });
});

describe("the CSV's columns", () => {
  it("names a member-or-guest column and a guest yes/no column", () => {
    expect(matchColumn("Member or guest")).toBe("standing");
    expect(matchColumn("Member/Guest")).toBe("standing");
    expect(matchColumn("Guest")).toBe("guestFlag");
    // CONTROL: a "Member" header is still the player's name, as clubs' exports use it.
    expect(matchColumn("Member")).toBe("name");
  });

  it("reads a handicap ID under every body's own name for it", () => {
    for (const h of ["Handicap ID", "WHS number", "CDH", "CDH number", "Golf ID", "GHIN"]) expect(matchColumn(h), h).toBe("ghin");
    for (const b of HANDICAP_BODIES) expect(matchColumn(b.number), b.number).toBe("ghin");
    // CONTROL: the handicap index is not the handicap ID.
    expect(matchColumn("Handicap")).toBe("handicap");
    expect(new Set(CSV_COLUMN_ALIASES.ghin).size).toBe(CSV_COLUMN_ALIASES.ghin.length);
  });

  it("reads the member-or-guest column before a guest yes/no column", () => {
    const t = parseCsv("name,member or guest,guest\nA,member,yes\nB,,yes\nC,,")!;
    expect(standingCell(t, t.rows[0])).toBe("member");
    expect(standingCell(t, t.rows[1])).toBe("guest");
    expect(standingCell(t, t.rows[2])).toBeNull();
  });
});

describe("one reading of an entry list, for the preview and the import", () => {
  const facts = { existing: [entered({ email: "in@example.invalid", name: "Already In" })], rosterNames: ["zz Cleo Roster"], needsPhone: false, members: NOBODYS };
  const file = [
    "name,email,handicap,handicap id,member or guest,phone",
    "zz Ann,ann@example.invalid,10,,,",
    "zz Ben,,12,1234567,,",
    "zz cleo roster,,8,,,",
    "zz Dev,,20,,,",
    "zz Eve,eve@example.invalid,5,,guest,",
    ",x@example.invalid,1,,,",
    "zz Dup,in@example.invalid,1,,,",
    "zz Bad,not-an-email,1,,,",
    "zz Dev,,20,,,",
    "ALREADY in,in@example.invalid,1,,,",
  ].join("\n");
  const table = parseCsv(file)!;

  it("gives each row the default, its check, and what goes on the entry", () => {
    const plan = planCsvSignups(table, facts, {});
    const by = (i: number) => plan[i];
    expect([by(0).standing, by(0).check]).toEqual(["member", null]);
    expect([by(1).standing, by(1).check]).toEqual(["member", "handicap-id"]);
    expect([by(2).standing, by(2).check, by(2).rosterName]).toEqual(["member", "roster-name", "zz Cleo Roster"]);
    expect([by(3).standing, by(3).check]).toEqual(["guest", null]);
    // A guest's email is never put on the entry (it would make a sign-in account).
    expect([by(4).standing, by(4).entryEmail, by(4).emailDropped]).toEqual(["guest", "", true]);
    expect(by(5).skip).toBe("invalid");
    // An address somebody of another name plays on is not that somebody again: the row is left out for a reason of its own.
    expect(by(6).skip).toBe("email-taken");
    // CONTROL: the same name on the same address is, whatever its capitals.
    expect(by(9).skip).toBe("duplicate");
    expect(by(7).skip).toBe("invalid");
    // The same name twice without an email: the second is a duplicate within the file.
    expect(by(8).skip).toBe("duplicate");
    // CONTROL: the rows that should import, do.
    expect(plan.filter((p) => !p.skip).map((p) => p.row)).toEqual([0, 1, 2, 3, 4]);
  });

  it("says which row already in the field is on no tees of its own, by the entry it is: the address, or the name and the numbers", () => {
    const existing = [
      { email: "ann@example.invalid", name: "zz Ann", onNoTees: true },
      { email: "ben@example.invalid", name: "zz Ben", onNoTees: false },
      { email: "", name: "zz Tom", ghin: "7001", onNoTees: false },
      { email: "", name: "zz Tom", ghin: "7002", onNoTees: true },
    ].map(entered);
    const t = parseCsv("name,email,handicap id\nzz Ann,ann@example.invalid,\nzz Ben,ben@example.invalid,\nzz Tom,,7001\nzz Tom,,7002\nzz New,,\nzz New,,")!;
    const plan = planCsvSignups(t, { existing, rosterNames: [], needsPhone: false, members: NOBODYS }, {});
    expect(plan.map((p) => [p.skip, p.onNoTees ?? false])).toEqual([
      ["duplicate", true],
      ["duplicate", false],
      ["duplicate", false],
      ["duplicate", true],
      [null, false],
      // The row above it written twice: nobody in the field, so nothing is said of anybody's tees.
      ["duplicate", false],
    ]);
  });

  it("a line that is only a name, beside somebody of it in the field with an email, is left out; anything of its own on it makes it another person", () => {
    const facts = { existing: [entered({ email: "ann@example.invalid", name: "zz Ann Hale" })], rosterNames: [], needsPhone: false, members: NOBODYS };
    const skips = (...rows: string[]) => planCsvSignups(parseCsv(["name,email,handicap id,member number,handicap", ...rows].join("\n"))!, facts, {}).map((p) => p.skip);
    // Another handicap makes nobody somebody else, and neither do capitals or the surname first.
    expect(skips("zz Ann Hale,,,,10", "ZZ ANN HALE,,,,31", '"Hale, zz Ann",N/A,0,000,10')).toEqual(["in-field", "in-field", "in-field"]);
    expect([skips("zz Ann Hale,,7002,,10"), skips("zz Ann Hale,,,102,10"), skips("zz Ann Hale,son@example.invalid,,,10")]).toEqual([[null], [null], [null]]);
    // CONTROL: her own address is herself again, and another name is nobody in the field.
    expect(skips("zz Ann Hale,ann@example.invalid,,,10", "zz Ann Moss,,,,10")).toEqual(["duplicate", null]);
  });

  it("the other way round, a line with an email beside an entry of that name with none, enters as it always has", () => {
    const t = parseCsv("name,email\nzz Ann Hale,ann@example.invalid")!;
    expect(planCsvSignups(t, { existing: [entered({ name: "zz Ann Hale" })], rosterNames: [], needsPhone: false, members: NOBODYS }, {}).map((p) => p.skip)).toEqual([null]);
  });

  it("one name in one file, with an email on one line and only the name on the other: the one with the email enters, whichever comes first", () => {
    const skips = (rosterNames: string[], ...rows: string[]) => planCsvSignups(parseCsv(["name,email,handicap id,member or guest", ...rows].join("\n"))!, { existing: [], rosterNames, needsPhone: false, members: NOBODYS }, {}).map((p) => p.skip);
    const [her, bare, guest] = ["zz Ann,ann@example.invalid,,", "zz Ann,,,", "zz Ann,ann@example.invalid,,guest"];
    for (const one of [her, guest]) {
      expect(skips([], one, bare), one).toEqual([null, "same-name"]);
      expect(skips([], bare, one), one).toEqual(["same-name", null]);
    }
    // CONTROL: an ID of its own is another person; an address that is no address enters nobody, so the name does; and with two members
    // of the name held, two lines of it both enter.
    expect(skips([], her, "zz Ann,,7002,")).toEqual([null, null]);
    expect(skips([], bare, "zz Ann,ann@,,member")).toEqual([null, "invalid"]);
    expect(skips(["zz Ann", "zz Ann"], bare, her)).toEqual([null, null]);
  });

  it("a line with no email whose handicap ID or member number is the one entered with an email is that player again", () => {
    const ANN: Stands = { email: "ann@example.invalid", name: "zz Ann", ghin: "7001", member: { memberNumber: "101" }, off: 10 };
    const beside = (entry: Stands, row: string, rosterNames: string[] = []) =>
      planCsvSignups(parseCsv(`name,email,handicap id,member number,handicap\n${row}`)!, { existing: [entered(entry)], rosterNames, needsPhone: false, members: NOBODYS }, {}).map((p) => p.skip)[0];
    // Zeros in front and the surname first make nobody else, and either of the two is proof.
    for (const row of ["zz Ann,,7001,,10", "zz Ann,,,101,10", "zz Ann,,007001,0101,31", '"Ann, zz",,7001,,10']) expect(beside(ANN, row), row).toBe("duplicate");
    // CONTROL: another ID than her own is another person, and so is another number at another handicap; another name is nobody of hers.
    for (const row of ["zz Ann,,7002,,10", "zz Ann,,,102,21", "zz Ann,,7002,101,10", "zz Bea,,7001,,10"]) expect(beside(ANN, row), row).toBeNull();
    // Golf, 28 Dec 2026, i: her own ID is her, whatever the number or the email (nos. 2 and 3), and another number at 1.0 or less is no other person (no. 1).
    for (const row of ["zz Ann,,7001,102,10", "zz Ann,son@example.invalid,7001,,10", "zz Ann,,,102,10"]) expect(beside(ANN, row), row).not.toBeNull();
    // Two members of the name held change nothing: the number is what tells the two apart. An entry with nothing to compare: as it was.
    expect(beside(ANN, "zz Ann,,7001,,10", ["zz Ann", "zz Ann"])).toBe("duplicate");
    expect(beside({ ...ANN, ghin: "", member: {} }, "zz Ann,,7001,,10")).toBeNull();
    expect(beside({ ...ANN, ghin: "" }, "zz Ann,,7001,,10")).toBeNull();
  });

  /** Golf, 28 Dec 2026: no line is left out for the comma. The 4 is no ID, and nothing it stood for says the two are one. */
  it("two lines of one name whose 12,4 ran into the Handicap ID both enter; one line written twice is one", () => {
    const skips = (...rows: string[]) => planCsvSignups(parseCsv(["name,handicap,handicap id", ...rows].join("\n"))!, { existing: [], rosterNames: [], needsPhone: false, members: NOBODYS }, {}).map((p) => p.skip);
    expect(skips("zz Tom,12,4", "zz Tom,20,4")).toEqual([null, null]);
    // CONTROL: word for word it is one line twice, and a line that holds nothing but the name is told apart from nobody, as before.
    expect(skips("zz Tom,12,4", "zz Tom,12,4")).toEqual([null, "duplicate"]);
    expect([skips("zz Tom,12,4", "zz Tom,20,"), skips("zz Tom,12,", "zz Tom,20,4"), skips("zz Tom,12,", "zz Tom,20,")]).toEqual([[null, "same-name"], [null, "same-name"], [null, "same-name"]]);
  });

  /** Golf, 28 Dec 2026, on the correction pass: a number the club's own list gives two people of a name proves nothing of either. */
  it("a father and a son of one name on ONE member number, both on Members: both enter, in either order, and are marked; one on Members: the line with no email is left out for the number", () => {
    const [dad, son] = ["zz Tom,dad@example.invalid,,101,12.4", "zz Tom,,,101,20.1"];
    const TWO = onMembersOf([{ name: "zz Tom", memberNumber: "101" }, { name: "ZZ  TOM", memberNumber: "00101" }, { name: "zz Bea", memberNumber: "101" }]);
    const judge = (members: typeof NOBODYS, ...rows: string[]) =>
      planCsvSignups(parseCsv(["name,email,handicap id,member number,handicap", ...rows].join("\n"))!, { existing: [], rosterNames: ["zz Tom", "zz Tom"], needsPhone: false, members }, {}).map((p) => [p.skip, p.because, p.onOneNumber]);
    const marked = [null, undefined, { lines: 2, held: 2 }];
    for (const rows of [[dad, son], [son, dad]]) expect(judge(TWO, ...rows)).toEqual([marked, marked]);
    expect(judge(TWO, "zz Tom,,,101,12.4", son)).toEqual([marked, marked]);
    // CONTROL: one of them alone is one, and so is another name on that number, or a line written twice.
    expect(judge(TWO, son, "zz Bea,,,101,9")).toEqual([[null, undefined, undefined], [null, undefined, undefined]]);
    expect(judge(TWO, son, son)).toEqual([[null, undefined, undefined], ["duplicate", "listed-twice", undefined]]);
    // CONTROL: the number is one man's on Members. The son is left out, and the reason is the number.
    const ONE = onMembersOf([{ name: "zz Tom", memberNumber: "101" }, { name: "zz Tom", memberNumber: "102" }]);
    expect([judge(ONE, dad, son), judge(ONE, son, dad)]).toEqual([[[null, undefined, undefined], ["duplicate", "number-on-list", undefined]], [["duplicate", "number-on-list", undefined], [null, undefined, undefined]]]);
    // A handicap ID is one golfer's, whatever the number.
    expect(judge(TWO, "zz Tom,dad@example.invalid,7001,101,12.4", "zz Tom,,7001,101,12.4")[1].slice(0, 2)).toEqual(["duplicate", "number-on-list"]);
  });

  it("a line left out because it is on the list twice is never said to be in the field", () => {
    const because = (existing: Parameters<typeof planCsvSignups>[1]["existing"], ...rows: string[]) =>
      planCsvSignups(parseCsv(["name,email", ...rows].join("\n"))!, { existing, rosterNames: [], needsPhone: false, members: NOBODYS }, {}).map((p) => [p.skip, p.because]);
    const [ann, bea] = ["zz Ann,ann@example.invalid", "zz Bea,"];
    expect(because([], ann, ann, bea, bea)).toEqual([[null, undefined], ["duplicate", "listed-twice"], [null, undefined], ["duplicate", "listed-twice"]]);
    // And with an ID on it: it is one line, not another of that number.
    const withId = (handicap: string) => `zz Cal,,7009,,${handicap}`;
    const ofCal = (...rows: string[]) => planCsvSignups(parseCsv(["name,email,handicap id,member number,handicap", ...rows].join("\n"))!, { existing: [], rosterNames: [], needsPhone: false, members: NOBODYS }, {}).map((p) => p.because);
    expect(ofCal(withId("10"), withId("10"), withId("11"))).toEqual([undefined, "listed-twice", "number-on-list"]);
    // CONTROL: in the field already, both lines are.
    expect(because([{ email: "ann@example.invalid", name: "zz Ann" }, { name: "zz Bea" }].map(entered), ann, ann, bea, bea)).toEqual([["duplicate", undefined], ["duplicate", undefined], ["duplicate", undefined], ["duplicate", undefined]]);
  });

  it("the same inside one file: the line with the email enters, whichever comes first", () => {
    const skips = (rosterNames: string[], ...rows: string[]) => planCsvSignups(parseCsv(["name,email,handicap id,member number", ...rows].join("\n"))!, { existing: [], rosterNames, needsPhone: false, members: NOBODYS }, {}).map((p) => p.skip);
    const her = "zz Ann,ann@example.invalid,7001,101";
    for (const again of ["zz Ann,,7001,", "zz Ann,,,101"]) {
      expect(skips([], her, again), again).toEqual([null, "duplicate"]);
      expect(skips([], again, her), again).toEqual(["duplicate", null]);
    }
    expect([skips([], her, "zz Ann,,7002,"), skips([], "zz Ann,,7002,", her)]).toEqual([[null, null], [null, null]]);
    // Golf, 28 Dec 2026, i no. 2: a handicap ID is one golfer's, whatever the number.
    expect([skips([], her, "zz Ann,,7001,102"), skips([], "zz Ann,,7001,102", her)]).toEqual([[null, "duplicate"], ["duplicate", null]]);
    // An address that is no address enters nobody, so the line without one does.
    expect(skips([], "zz Ann,,7001,", "zz Ann,ann@,7001,")).toEqual([null, "invalid"]);
    expect(skips(["zz Ann", "zz Ann"], "zz Ann,,7001,", her)).toEqual(["duplicate", null]);
  });

  /** Golf, 28 Dec 2026 ("A line with an email beside an entry with none, same name"). */
  it("a line with an email beside an entry of that name with none: agreed on a number it is him, and left out; else both stand, and she is told where nothing differs", () => {
    const TOM: Stands = { name: "zz Tom", ghin: "7001", member: { ghin: "7001", memberNumber: "101" }, inField: true, emailBox: true };
    const line = (says: string) => `zz Tom,tom@example.invalid,${says},12.4`;
    const judged = (entry: Partial<Stands>, says: string, rosterNames: string[] = []) => {
      const rows = [line(says), "zz Cal,,,,9"];
      const [first, last] = [rows, [...rows].reverse()].map((r) => {
        const plan = planCsvSignups(parseCsv(["name,email,handicap id,member number,handicap", ...r].join("\n"))!, { existing: [entered({ ...TOM, ...entry })], rosterNames, needsPhone: false, members: NOBODYS }, {});
        const his = plan.find((p) => p.name === "zz Tom")!;
        expect(plan.find((p) => p.name === "zz Cal")?.skip, "control: the other line enters").toBeNull();
        return { at: his.row, says: [his.skip, his.agrees, his.besideOne] };
      });
      expect([first.at, last.at], "both orders were not reached").toEqual([0, 1]);
      expect(last.says, "the order of the file changed the answer").toEqual(first.says);
      return first.says;
    };
    const him = (on: string, over = {}) => ["email-not-added", { on, inField: true, emailBox: true, ...over }, undefined];
    const both = [null, undefined, { inField: true }];
    const two = [null, undefined, undefined];
    for (const says of ["7001,", "007001,", "7001,101"]) expect(judged({}, says), says).toEqual(him("handicap ID"));
    for (const says of [",101", ",00101"]) expect(judged({}, says), says).toEqual(him("member number"));
    // Two members of the name held change nothing, and an entry that left the field, or has no Email box, is not told of one.
    expect(judged({}, "7001,", ["zz Tom", "zz Tom"])).toEqual(him("handicap ID"));
    // He has withdrawn: he is not in the field, and nobody is told of a box his entry has not (Golf, 28 Dec 2026, i no. 4).
    const gone = judged({ left: "withdrawn", inField: false, emailBox: false }, "7001,");
    expect([gone[0] !== null, gone[1], gone[2]]).toEqual([true, undefined, undefined]);
    // Nothing agrees but the name: the line gives neither, or the entry has neither.
    expect(judged({}, ",")).toEqual(both);
    expect(judged({ ghin: "", member: undefined }, ",")).toEqual(both);
    expect(judged({ ghin: "", member: undefined }, "7001,101")).toEqual(both);
    // His own ID, and not his member's: another ID is another person, and nothing is said.
    for (const says of ["7002,", "7002,101"]) expect(judged({ member: { memberNumber: "101" } }, says), says).toEqual(two);
    // Golf, i nos. 1, 2 and 5: his own ID is him whatever the number; an ID copied from Members, or a number, that differs is him within 1.0, or with a blank.
    expect(judged({}, "7001,102")).toEqual(him("handicap ID"));
    for (const says of ["7002,", ",102", "7002,101"]) expect(judged({}, says)[0], says).not.toBeNull();
    for (const says of ["7002,", ",102", "7002,101"]) expect(judged({ off: 20.1 }, says), says).toEqual([null, undefined, expect.objectContaining({ inField: true })]);
    // One that left the field, and nothing to say it is he: he enters, and "already has an entry" is said.
    expect(judged({ left: "withdrawn", inField: false }, ",")).toEqual([null, undefined, { inField: false }]);
    // Waiting for a place, or for an approval: an entry, and not in the field.
    expect(judged({ inField: false }, "7001,")).toEqual(him("handicap ID", { inField: false }));
    expect(judged({ inField: false }, ",")).toEqual([null, undefined, { inField: false }]);
    expect(judged({ name: "zz Bea" }, "7001,")).toEqual(two);
  });

  /** Golf, 28 Dec 2026, h no. 12: 1.0 or less apart, or either blank, he is that person; more than that, two, and named. The entry's handicap, never the member's. */
  it("an ID or a number that is only the member's: near, or with no handicap to go by, the line that gives it is left out; 20.1 against 12.4, it enters and is named", () => {
    const entry: Stands = { name: "zz Tom", member: { ghin: "7001", memberNumber: "101" }, emailBox: true };
    const judge = (over: Partial<Stands>, says: string, off = "") => {
      const [p] = planCsvSignups(parseCsv(`name,email,handicap id,member number,handicap\nzz Tom,${says},${off}`)!, { existing: [entered({ ...entry, ...over })], rosterNames: ["zz Tom"], needsPhone: false, members: NOBODYS }, {});
      return [p.skip, p.besideOne];
    };
    const E = "tom@example.invalid";
    const named = [null, expect.objectContaining({ inField: true })];
    for (const says of [`${E},7001,`, `${E},,101`, `${E},7001,101`]) {
      expect(judge({}, says), says).toEqual(["email-not-added", undefined]);
      expect(judge({ off: 20.1 }, says, "12.4"), says).toEqual(named);
      expect(judge({ off: 12.4 }, says, "12.1"), says).toEqual(["email-not-added", undefined]);
    }
    expect(judge({ off: 20.1 }, ",7001,", "12.4")).toEqual(named);
    // The entry has an email of its own, and it is not his member's.
    for (const says of [",7001,", ",,101"]) {
      expect(judge({ email: "son@example.invalid", off: 20.1 }, says, "12.4"), says).toEqual(named);
      expect(judge({ email: "son@example.invalid", off: 20.1 }, says, "20.4"), says).toEqual(["duplicate", undefined]);
    }
    // Linked by his own email: he is that member, at any handicap.
    expect(judge({ email: E, member: { ghin: "7001", email: E }, off: 20.1 }, ",7001,", "12.4")).toEqual(["duplicate", undefined]);
    // One who left the field, and the line is his.
    expect(judge({ left: "withdrawn", inField: false }, ",7001,")[0]).not.toBeNull();
    // CONTROL: the entry's own ID is proof at any handicap; and a member number typed in a list is not kept on the entry, so the list sent again is not everybody twice.
    expect(judge({ ghin: "7001", off: 20.1 }, ",7001,", "12.4")).toEqual(["duplicate", undefined]);
    expect(judge({ ghin: "7001" }, `${E},7001,`)).toEqual(["email-not-added", undefined]);
    expect(judge({}, ",,101")).toEqual(["duplicate", undefined]);
  });

  /** A line against the one entry of the name, filed under the one member (ID 7001): is he left out? */
  const leftOut = (entry: Partial<Stands>, handicap: string, more: { heading: string; cell: string } = { heading: "notes", cell: "" }) =>
    planCsvSignups(parseCsv(`name,handicap id,handicap,${more.heading}\nzz Tom,7001,${handicap},${more.cell}`)!, { existing: [entered({ name: "zz Tom", member: { ghin: "7001" }, ...entry })], rosterNames: ["zz Tom"], needsPhone: false, members: NOBODYS }, {})[0].skip !== null;

  it("1.0 is counted in whole tenths, over eighteen holes, and a blank is no 0", () => {
    // 13.4 less 12.4 and 8.3 less 7.3: exactly ten tenths, though 8.3 - 7.3 is a hair over 1 as the machine counts it. A plus is below nought.
    for (const [off, line, out] of [[12.4, "13.4", true], [7.3, "8.3", true], [12.4, "11.4", true], [12.4, "13.5", false], [12.4, "11.3", false], [12.4, "13.3", true], [-0.4, "0.6", true], [-0.4, "+1.5", false], [undefined, "30", true], [0, "30", false], [0, "", true]] as const)
      expect(leftOut({ off }, line), `${off} and ${line}`).toBe(out);
    // 6.8 over nine is 13.6: the file's own 9 says so, and the same 6.8 with nothing said is the index he holds.
    expect(leftOut({ off: 6.8, nine: true }, "6.8", { heading: "handicap type", cell: "9" })).toBe(true);
    expect([leftOut({ off: 6.8, nine: true }, "6.8"), leftOut({ off: 6.8, nine: true }, "13.6"), leftOut({ off: 6.8, nine: true }, "7.0")]).toEqual([true, true, false]);
  });

  it("father and son in the field, neither with an email: the line is the one whose number it gives, and he who is in the field before one who left", () => {
    const t = parseCsv("name,email,handicap id\nzz Tom,tom@example.invalid,7002")!;
    const judge = (...existing: Parameters<typeof planCsvSignups>[1]["existing"]) => planCsvSignups(t, { existing, rosterNames: [], needsPhone: false, members: NOBODYS }, {})[0];
    const [father, son] = [{ name: "zz Tom", ghin: "7001", emailBox: true }, { name: "zz Tom", ghin: "7002", emailBox: false }].map(entered);
    for (const order of [[father, son], [son, father]]) expect(judge(...order).agrees).toEqual({ on: "handicap ID", inField: true, emailBox: false });
    const gone = entered({ name: "zz Tom", ghin: "7002", left: "withdrawn" });
    for (const order of [[gone, son], [son, gone]]) expect(judge(...order).agrees?.inField).toBe(true);
    // Golf, 28 Dec 2026, i no. 4: he alone has it, and he has withdrawn. He stays out, and nobody is told of an email to add.
    expect([judge(father, gone).skip !== null, judge(father, gone).agrees]).toEqual([true, undefined]);
  });

  /**
   * TWO OF ONE NAME ON ONE MEMBER NUMBER (Golf, 28 Dec 2026, the last page, no. 2). Each entry is paired with one line at most, the nearest
   * at 1.0 or less; the rest go in while fewer are in than Members has. Asked in every order of the file and of the field.
   */
  describe("two of one name on one member number, against who is in", () => {
    const TWO = onMembersOf([{ name: "zz Tom", memberNumber: "101" }, { name: "zz Tom", memberNumber: "101" }, { name: "zz Tom", memberNumber: "205" }]);
    const on101 = { member: { memberNumber: "101" } };
    const orders = <T,>(all: readonly T[]): T[][] => (all.length < 2 ? [[...all]] : all.flatMap((one, i) => orders([...all.slice(0, i), ...all.slice(i + 1)]).map((rest) => [one, ...rest])));
    /** The handicaps of the lines that go in, the same whichever way up the file and the field are. */
    const goingIn = (field: Array<Omit<Stands, "name">>, lines: string[], needsPhone = false) => {
      const answers = orders(lines).flatMap((file) =>
        orders(field).map((existing) => {
          const plan = planCsvSignups(parseCsv(["name,handicap,email,member number,handicap id,phone,member or guest", ...file.map((l) => `zz Tom,${l}`)].join("\n"))!, { existing: existing.map((e) => entered({ name: "zz Tom", ...e })), rosterNames: ["zz Tom", "zz Tom", "zz Tom"], needsPhone, members: TWO }, {});
          return file.filter((_l, i) => plan[i].skip === null).map((l) => l.split(",")[0]).sort();
        }),
      );
      for (const a of answers) expect(a, "the order of the file or of the field changed the answer").toEqual(answers[0]);
      return answers[0];
    };
    const line = (off: string, email = "", id = "", phone = "") => `${off},${email},101,${id},${phone},member`;

    it("an entry answers for one line only, the nearest, and no two lines of a file answer for each other", () => {
      expect(goingIn([{ ...on101, off: 12.4 }], [line("12.1"), line("12.3")])).toEqual(["12.1"]);
      expect(goingIn([], [line("12.4"), line("12.1")])).toEqual(["12.1", "12.4"]);
      // Filed under nobody, he may be either of them; and one with no handicap is the last to be taken for the line.
      expect(goingIn([{ off: 20.1 }, { ...on101, off: 12.4 }], [line("12.1"), line("20.3")])).toEqual([]);
      expect(goingIn([{ ...on101 }, { ...on101, off: 12.4 }], [line("12.1"), line("20.3")])).toEqual([]);
    });

    it("the father has his own ID; a line with an ID that is not his is left out by the handicap, and does not use up his entry: the father's own line is still him", () => {
      const members = onMembersOf([{ name: "zz Tom", ghin: "7001", memberNumber: "101" }, { name: "zz Tom", memberNumber: "101" }]);
      const father = entered({ name: "zz Tom", ghin: "7001", off: 12.4, member: { ghin: "7001", memberNumber: "101" } });
      for (const file of orders([line("12.1", "dad@example.invalid"), line("13.1", "", "7002")])) {
        const plan = planCsvSignups(parseCsv(["name,handicap,email,member number,handicap id,phone,member or guest", ...file.map((l) => `zz Tom,${l}`)].join("\n"))!, { existing: [father], rosterNames: ["zz Tom", "zz Tom"], needsPhone: false, members }, {});
        expect(file.map((l, i) => [l.split(",")[0], plan[i].skip]).sort(), "somebody goes in, so the father is in twice").toEqual([["12.1", "email-not-added"], ["13.1", "left-out"]]);
      }
    });

    it("the ceiling: no more go in than Members has, the farthest first; one on another number is not counted, and neither is one who withdrew", () => {
      expect(goingIn([{ ...on101, off: 12.4 }, { off: 20.1 }], [line("16.0")])).toEqual([]);
      expect(goingIn([{ ...on101, off: 12.4 }], [line("16.0"), line("20.1")])).toEqual(["20.1"]);
      expect(goingIn([{ ...on101, off: 12.4 }, { member: { memberNumber: "205" }, off: 16 }], [line("20.1")])).toEqual(["20.1"]);
      expect(goingIn([{ ...on101, off: 12.4 }, { ...on101, off: 5, left: "withdrawn" }], [line("20.1")])).toEqual(["20.1"]);
      // A line with an ID that no entry there has is another golfer, whatever the count.
      expect(goingIn([{ ...on101, ghin: "7001", off: 12.4 }, { ...on101, ghin: "7002", off: 20.1 }], [line("16.0", "", "7003")])).toEqual(["16.0"]);
      expect(goingIn([{ ...on101, ghin: "7001", off: 12.4 }, { ...on101, off: 20.1 }], [line("16.0", "", "7003")])).toEqual([]);
    });

    it("two different emails are never paired: he goes in inside the count, and past it he does not", () => {
      const dad = { ...on101, email: "dad@example.invalid", off: 12.4 };
      expect(goingIn([dad], [line("12.1", "new@example.invalid")])).toEqual(["12.1"]);
      expect(goingIn([dad, { ...on101, off: 20.1 }], [line("12.1", "new@example.invalid")])).toEqual([]);
      // His own email is he, and his entry answers for no other line.
      expect(goingIn([dad], [line("12.4", "dad@example.invalid"), line("12.1")])).toEqual(["12.1"]);
    });

    it("one in the field answers before one who withdrew; a line sent with a copy of itself is one line", () => {
      const plan = planCsvSignups(parseCsv("name,handicap,member number\nzz Tom,12.1,101")!, { existing: [entered({ name: "zz Tom", ...on101, off: 12.1, left: "withdrawn" }), entered({ name: "zz Tom", ...on101, off: 12.9 })], rosterNames: ["zz Tom", "zz Tom"], needsPhone: false, members: TWO }, {});
      expect([plan[0].skip, plan[0].because]).toEqual(["duplicate", expect.not.stringContaining("withdrawn")]);
      expect(goingIn([{ ...on101, off: 12.4 }], [line("12.4"), line("12.4")])).toEqual([]);
      expect(goingIn([], [line("12.4", "", "7001"), line("20.1", "", "7001"), line("16.0", "", "7002")])).toEqual(["12.4", "16.0"]);
    });

    it("a line with no mobile, where the club asks for one, may be somebody already in, and takes nobody's place", () => {
      const M = "07700 900111";
      expect(goingIn([{ ...on101, off: 12.4 }], [line("30.0"), line("20.1", "", "", M)], true)).toEqual(["20.1"]);
      const plan = planCsvSignups(parseCsv("name,handicap,member number,phone,member or guest\nzz Tom,12.1,101,,member\nzz Tom,30,101,,member")!, { existing: [entered({ name: "zz Tom", ...on101, off: 12.4 })], rosterNames: ["zz Tom", "zz Tom"], needsPhone: true, members: TWO }, {});
      expect(plan.map((p) => p.because === "no-mobile")).toEqual([false, true]);
    });
  });

  /**
   * AN ENTRY FILED UNDER A MEMBER IT IS NOT (Golf, 30 Dec 2026). Tom is in by his name under his father's record, 7001 at 12.4. Members gives
   * 7002 and 7003 to other Toms. Asked in every order of the file and of the field.
   */
  describe("in by the name alone under his father, and the list has the family's handicap IDs", () => {
    const TOMS = onMembersOf([{ name: "zz Tom", ghin: "7001" }, { name: "zz Tom", ghin: "7002" }, { name: "zz Tom", ghin: "7003" }]);
    const UNDER: Stands = { name: "zz Tom", member: { ghin: "7001" }, off: 20.1 };
    const orders = <T,>(all: readonly T[]): T[][] => (all.length < 2 ? [[...all]] : all.flatMap((one, i) => orders([...all.slice(0, i), ...all.slice(i + 1)]).map((rest) => [one, ...rest])));
    /** The lines that go in ("ID handicap"), the same whichever way up the file and the field are. */
    const goingIn = (field: Array<Partial<Stands>>, lines: Array<[id: string, off: string, email?: string]>) => {
      const answers = orders(lines).flatMap((file) =>
        orders(field).map((existing) => {
          const plan = planCsvSignups(parseCsv(["name,handicap id,handicap,email", ...file.map((l) => `zz Tom,${l[0]},${l[1]},${l[2] ?? ""}`)].join("\n"))!, { existing: existing.map((e) => entered({ ...UNDER, ...e })), rosterNames: ["zz Tom", "zz Tom", "zz Tom"], needsPhone: false, members: TOMS }, {});
          return file.filter((_l, i) => plan[i].skip === null).map(([id, off]) => `${id} ${off}`).sort();
        }),
      );
      for (const a of answers) expect(a, "the order of the file or of the field changed the answer").toEqual(answers[0]);
      return answers[0];
    };
    const DAD: [string, string] = ["7001", "12.4"];

    it("the father goes in and the nearest other Tom is the one entered: one line for one entry, equal ones by the figure and then the ID", () => {
      expect(goingIn([{}], [DAD, ["7002", "20.1"]])).toEqual(["7001 12.4"]);
      expect(goingIn([{}], [DAD, ["7002", "20.6"], ["7003", "20.2"]])).toEqual(["7001 12.4", "7002 20.6"]);
      expect(goingIn([{}], [DAD, ["7002", "20.3"], ["7003", "19.9"]])).toEqual(["7001 12.4", "7002 20.3"]);
      expect(goingIn([{}], [DAD, ["7002", "20.1"], ["7003", "20.1"]])).toEqual(["7001 12.4", "7003 20.1"]);
      // His ID on two lines is one golfer.
      expect(goingIn([{}], [DAD, ["7002", "20.1"], ["7002", "20.4"]])).toEqual(["7001 12.4"]);
      // Two entries of the name under the father: one for each.
      expect(goingIn([{}, { off: 21.0 }], [DAD, ["7002", "20.1"], ["7003", "21.2"]])).toEqual(["7001 12.4"]);
    });

    it("the father's ID may be on another entry and on no line of the file; one with an entry of his own takes nobody else's", () => {
      const dad: Stands = { name: "zz Tom", ghin: "7001", off: 12.4, member: undefined };
      expect(goingIn([{}, dad], [["7002", "20.1"]])).toEqual([]);
      expect(goingIn([{}, dad, { ghin: "7003", member: undefined, off: 20.6 }], [["7002", "20.6"], ["7003", "20.1"]])).toEqual([]);
      // Near his father's figure, that other entry says nothing.
      expect(goingIn([{ off: 12.9 }, dad], [["7002", "12.9"]])).toEqual(["7002 12.9"]);
      // Linked to his father by the email: his father's, at any handicap.
      expect(goingIn([{ email: "dad@example.invalid", member: { ghin: "7001", email: "dad@example.invalid" } }, dad], [["7002", "20.1"]])).toEqual(["7002 20.1"]);
    });

    it("controls: the father's line is the entry, or his ID is nowhere: the son goes in. So he does with an email that is not the entry's", () => {
      expect(goingIn([{ off: 12.4 }], [DAD, ["7002", "12.9"]])).toEqual(["7002 12.9"]);
      expect(goingIn([{ off: undefined }], [DAD, ["7002", "12.9"]])).toEqual(["7002 12.9"]);
      expect(goingIn([{}], [["7002", "20.1"]])).toEqual(["7002 20.1"]);
      expect(goingIn([{ ghin: "7009" }], [DAD, ["7002", "20.1"]])).toEqual(["7001 12.4", "7002 20.1"]);
      expect(goingIn([{ email: "one@example.invalid" }], [DAD, ["7002", "20.1", "two@example.invalid"]])).toEqual(["7001 12.4", "7002 20.1"]);
      // The one entered is taken already, by a line with an ID Members has not: today's answer, and he is not two.
      expect(goingIn([{}], [DAD, ["7009", "20.2"], ["7002", "20.1"]])).toEqual(["7001 12.4", "7002 20.1"]);
    });

    it("one still in the field is asked before one who withdrew", () => {
      expect(goingIn([{ off: 20.1, left: "withdrawn" }, { off: 20.3 }], [DAD, ["7002", "20.1"], ["7003", "20.9"]])).toEqual(["7001 12.4"]);
      const [, son] = planCsvSignups(parseCsv("name,handicap id,handicap\nzz Tom,7001,12.4\nzz Tom,7002,20.1")!, { existing: [entered({ ...UNDER, left: "withdrawn" }), entered({ ...UNDER, off: 20.6 })], rosterNames: ["zz Tom"], needsPhone: false, members: TOMS }, {});
      expect([son.skip, son.because]).toEqual(["left-out", "not-members"]);
    });
  });

  /** Another email and another member number (Golf, 30 Dec 2026): in, and named; and nothing is said where he is known to be two. */
  it("in on one email and number, and the line gives another of each: beside him, unless Members or the handicap IDs say there are two, or he has left", () => {
    const [A, B] = ["a@example.invalid", "b@example.invalid"];
    const beside = (says: string, more: Array<{ ghin?: string; memberNumber?: string; email?: string }> = [], over: Partial<Stands> = {}) => {
      const [p] = planCsvSignups(parseCsv(`name,email,handicap id,member number,handicap\nzz Tom,${says},12.1`)!, {
        existing: [entered({ name: "zz Tom", email: A, member: { memberNumber: "101", email: A }, off: 12.4, ...over })],
        rosterNames: [],
        needsPhone: false,
        members: onMembersOf([{ name: "zz Tom", memberNumber: "101", email: over.member?.email ?? A }, ...more.map((m) => ({ name: "zz Tom", ...m }))]),
      }, {});
      expect(p.skip, says).toBeNull();
      return p.besideOne?.about?.why ?? null;
    };
    const line = `${B},,205`;
    expect(beside(line)).toBe("emails");
    expect(beside(`${B},7002,205`), "an ID on the line alone").toBe("emails");
    // Members holds the second man, by any one of the three.
    expect(beside(line, [{ memberNumber: "205" }])).toBeNull();
    expect(beside(line, [{ email: B }])).toBeNull();
    expect(beside(`${B},7002,205`, [{ ghin: "7002" }])).toBeNull();
    // The IDs differ, on the entry or only his member's.
    expect(beside(`${B},7002,205`, [], { ghin: "7001" })).toBeNull();
    expect(beside(`${B},7002,205`, [], { member: { ghin: "7001", memberNumber: "101" } })).toBeNull();
    // He has left the field.
    for (const left of ["withdrawn", "disqualified"] as const) expect(beside(line, [], { left }), left).toBeNull();
    // CONTROLS: the email that is his own member's is no second man's; and with the number silent or the same it is said, whoever holds the email.
    expect(beside(line, [], { member: { memberNumber: "101", email: B } })).toBe("emails");
    for (const says of [`${B},,`, `${B},,101`]) for (const left of [undefined, "withdrawn"] as const) expect(beside(says, [{ email: B }], { left }), says).toBe("emails");
  });

  it("applies the organizer's switches, and a switch clears the check", () => {
    const plan = planCsvSignups(table, facts, readChoices({ 1: "guest", 3: "member" }, table.rows.length));
    expect([plan[1].standing, plan[1].check]).toEqual(["guest", null]);
    expect([plan[3].standing, plan[3].check]).toEqual(["member", null]);
  });

  it("never asks a guest for a mobile, and still asks a member where the tournament does", () => {
    const t = parseCsv("name,phone,member or guest\nzz G,,guest\nzz M,,member")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: true, members: NOBODYS }, {});
    expect(plan.map((p) => p.skip)).toEqual([null, "invalid"]);
  });

  it("N/A in the email or the handicap ID cell is a blank: never a broken email, and never what makes somebody a member", () => {
    const t = parseCsv("name,email,handicap id\nzz A,N/A,1234567\nzz B,none,n/a\nzz C,-,-")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: false, members: NOBODYS }, {});
    expect(plan.map((p) => [p.skip, p.standing, p.check, p.email, p.handicapId])).toEqual([
      [null, "member", "handicap-id", "", "1234567"],
      [null, "guest", null, "", ""],
      [null, "guest", null, "", ""],
    ]);
  });

  it("N/A in the phone cell is a blank: the next phone column is read, and with none a member is still asked for one", () => {
    const t = parseCsv("name,phone,mobile,member or guest\nzz A,N/A,+1 555 0100,member\nzz B,N/A,,member")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: true, members: NOBODYS }, {});
    expect(plan.map((p) => p.skip)).toEqual([null, "invalid"]);
  });

  it("two names on one address in the file: the first is entered, every other name is named, and none of them is a duplicate", () => {
    const t = parseCsv("name,email\nzz-Tom Hale,hale@example.invalid\nzz-Sam Hale,HALE@example.invalid\nzz-Tom  HALE,hale@example.invalid\nzz-Pat Hale,hale@example.invalid")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: false, members: NOBODYS }, {});
    expect(plan.map((p) => p.skip)).toEqual([null, "email-taken", "duplicate", "email-taken"]);
  });

  it("more than twenty rows of one name with no email are too many; with emails, or left out as today, they are not", () => {
    const none = { existing: [], rosterNames: [], needsPhone: false, members: NOBODYS };
    const rows = (n: number, cells: (i: number) => string) => Array.from({ length: n }, (_, i) => `zz Tom,${cells(i)}`).join("\n");
    const asked = (csv: string) => tooManyOfOneName(planCsvSignups(parseCsv(`name,email,handicap id,handicap\n${csv}`)!, none, {}));
    expect(asked(rows(21, (i) => `,${8001 + i},10`))).toBe(
      "The file has more than 20 rows named zz Tom with no email, so nothing was imported. Check that the name column holds the players' names. If they are different people, put an email on each of them, or add them by hand.",
    );
    expect(asked(rows(20, (i) => `,${8001 + i},10`))).toBeNull();
    expect(asked(rows(30, (i) => `zz-tom${i}@example.invalid,,10`))).toBeNull();
    // A placeholder typed thirty times: the first is entered and the rest are left out, as before.
    expect(asked(rows(30, (i) => `,,${i}`))).toBeNull();
  });

  it("drops a switch it cannot trust", () => {
    expect(readChoices({ 0: "guest", 1: "admin", 99: "member", "-1": "guest", x: "member" }, 3)).toEqual({ 0: "guest" });
    expect(readChoices("guest", 3)).toEqual({});
    expect(readChoices(["guest"], 3)).toEqual({});
  });

  it("masks what the screen shows", () => {
    expect(maskEmail("dana@example.invalid")).toBe("d…@example.invalid");
    expect(maskEmail("")).toBe("");
    expect(maskHandicapId("12-345 67")).toBe("•••4567");
    expect(maskHandicapId("")).toBe("");
  });
});

describe("the words (UX Writer: a guest is never lesser)", () => {
  const us = golfTermsFor("us");
  const uk = golfTermsFor("uk");

  it("says the hint in the club's golf words", () => {
    expect(standingHint("zz Club", us)).toBe(
      "Member: belongs to zz Club. Add their email so they can sign in. Guest (not a club member): no email needed. Everyone scores from the cart QR on the day.",
    );
    expect(standingHint("", uk)).toContain("belongs to the club.");
    expect(standingHint("", uk)).toContain("from the buggy QR");
    expect(rosterNoEmailYet("zz A and zz B", us)).toBe("zz A and zz B have no email yet. They're entered and score from the cart QR.");
    expect(rosterNoEmailYet("zz A", us)).toBe("zz A has no email yet. They're entered and score from the cart QR.");
  });

  it("says before the press that a member without an email turns round codes on (TD, 2026-11-07)", () => {
    expect(memberWithoutEmail(true)).toBe(
      "They can play and score now. Add an email later so they can sign in. This also turns round codes on for this tournament.",
    );
    // A tournament that already has round codes: nothing turns on, and nothing is said about it.
    expect(memberWithoutEmail(false)).toBe("They can play and score now. Add an email later so they can sign in.");
  });

  it("says it under the Guest choice too: a guest always enters without an email (UX Writer and TD, 2026-11-07)", () => {
    expect(guestCodesNote(true)).toBe("This also turns round codes on for this tournament.");
    // The same sentence the member hears, not a second wording of it.
    expect(memberWithoutEmail(true).endsWith(guestCodesNote(true))).toBe(true);
    expect(guestCodesNote(false)).toBe("");
  });

  it("counts the preview the way the design wrote it", () => {
    expect(previewSummary({ members: 18, toCheck: 3, guests: 6, skipped: 2 })).toBe("18 members (3 to check), 6 guests. 2 rows skipped.");
    expect(previewSummary({ members: 1, toCheck: 0, guests: 1, skipped: 0 })).toBe("1 member, 1 guest.");
    expect(importButtonWords(24)).toBe("Import 24 players");
    expect(importButtonWords(1)).toBe("Import 1 player");
  });

  it("never calls a guest lesser", () => {
    const words = [STANDING_CHOICE.guest, standingHint("zz", us), previewSummary({ members: 1, toCheck: 0, guests: 2, skipped: 0 })].join(" ");
    expect(words).not.toMatch(/\b(only|just|limited|basic)\b/i);
    expect(STANDING_CHOICE.guest).toBe("Guest (not a club member)");
  });
});
