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
import { planCsvSignups, readChoices, tooManyOfOneName, maskEmail, maskHandicapId } from "../domain/csv-signups";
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
  const facts = { existing: [{ email: "in@example.invalid", name: "Already In" }], rosterNames: ["zz Cleo Roster"], needsPhone: false };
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
    ];
    const t = parseCsv("name,email,handicap id\nzz Ann,ann@example.invalid,\nzz Ben,ben@example.invalid,\nzz Tom,,7001\nzz Tom,,7002\nzz New,,\nzz New,,")!;
    const plan = planCsvSignups(t, { existing, rosterNames: [], needsPhone: false }, {});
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
    const facts = { existing: [{ email: "ann@example.invalid", name: "zz Ann Hale" }], rosterNames: [], needsPhone: false };
    const skips = (...rows: string[]) => planCsvSignups(parseCsv(["name,email,handicap id,member number,handicap", ...rows].join("\n"))!, facts, {}).map((p) => p.skip);
    // Another handicap makes nobody somebody else, and neither do capitals or the surname first.
    expect(skips("zz Ann Hale,,,,10", "ZZ ANN HALE,,,,31", '"Hale, zz Ann",N/A,0,000,10')).toEqual(["in-field", "in-field", "in-field"]);
    expect([skips("zz Ann Hale,,7002,,10"), skips("zz Ann Hale,,,102,10"), skips("zz Ann Hale,son@example.invalid,,,10")]).toEqual([[null], [null], [null]]);
    // CONTROL: her own address is herself again, and another name is nobody in the field.
    expect(skips("zz Ann Hale,ann@example.invalid,,,10", "zz Ann Moss,,,,10")).toEqual(["duplicate", null]);
  });

  it("the other way round, a line with an email beside an entry of that name with none, enters as it always has", () => {
    const t = parseCsv("name,email\nzz Ann Hale,ann@example.invalid")!;
    expect(planCsvSignups(t, { existing: [{ email: "", name: "zz Ann Hale" }], rosterNames: [], needsPhone: false }, {}).map((p) => p.skip)).toEqual([null]);
  });

  it("one name in one file, with an email on one line and only the name on the other: the one with the email enters, whichever comes first", () => {
    const skips = (rosterNames: string[], ...rows: string[]) => planCsvSignups(parseCsv(["name,email,handicap id,member or guest", ...rows].join("\n"))!, { existing: [], rosterNames, needsPhone: false }, {}).map((p) => p.skip);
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
    const ANN = { email: "ann@example.invalid", name: "zz Ann", ghin: "7001", memberNumber: "101" };
    const beside = (entry: typeof ANN, row: string, rosterNames: string[] = []) =>
      planCsvSignups(parseCsv(`name,email,handicap id,member number,handicap\n${row}`)!, { existing: [entry], rosterNames, needsPhone: false }, {}).map((p) => p.skip)[0];
    // Zeros in front and the surname first make nobody else, and either of the two is proof.
    for (const row of ["zz Ann,,7001,,10", "zz Ann,,,101,10", "zz Ann,,007001,0101,31", '"Ann, zz",,7001,,10']) expect(beside(ANN, row), row).toBe("duplicate");
    // CONTROL: a differing ID or number is another person, whatever the other says; so is an email of its own; another name is nobody of hers.
    for (const row of ["zz Ann,,7002,,10", "zz Ann,,,102,10", "zz Ann,,7001,102,10", "zz Ann,,7002,101,10", "zz Ann,son@example.invalid,7001,,10", "zz Bea,,7001,,10"]) expect(beside(ANN, row), row).toBeNull();
    // Two members of the name held change nothing: the number is what tells the two apart. An entry with nothing to compare: as it was.
    expect(beside(ANN, "zz Ann,,7001,,10", ["zz Ann", "zz Ann"])).toBe("duplicate");
    expect(beside({ ...ANN, ghin: "", memberNumber: "" }, "zz Ann,,7001,,10")).toBeNull();
    expect(beside({ ...ANN, ghin: "" }, "zz Ann,,7001,,10")).toBeNull();
  });

  it("the same inside one file: the line with the email enters, whichever comes first", () => {
    const skips = (rosterNames: string[], ...rows: string[]) => planCsvSignups(parseCsv(["name,email,handicap id,member number", ...rows].join("\n"))!, { existing: [], rosterNames, needsPhone: false }, {}).map((p) => p.skip);
    const her = "zz Ann,ann@example.invalid,7001,101";
    for (const again of ["zz Ann,,7001,", "zz Ann,,,101"]) {
      expect(skips([], her, again), again).toEqual([null, "duplicate"]);
      expect(skips([], again, her), again).toEqual(["duplicate", null]);
    }
    for (const son of ["zz Ann,,7002,", "zz Ann,,7001,102"]) expect([skips([], her, son), skips([], son, her)], son).toEqual([[null, null], [null, null]]);
    // An address that is no address enters nobody, so the line without one does.
    expect(skips([], "zz Ann,,7001,", "zz Ann,ann@,7001,")).toEqual([null, "invalid"]);
    expect(skips(["zz Ann", "zz Ann"], "zz Ann,,7001,", her)).toEqual(["duplicate", null]);
  });

  /** Golf, 28 Dec 2026 ("A line with an email beside an entry with none, same name"). */
  it("a line with an email beside an entry of that name with none: agreed on a number it is him, and left out; else both stand, and she is told where nothing differs", () => {
    const TOM = { email: "", name: "zz Tom", ghin: "7001", memberNumber: "101", inField: true, emailBox: true };
    const line = (says: string) => `zz Tom,tom@example.invalid,${says},12.4`;
    const judged = (entry: Partial<typeof TOM> & { left?: boolean }, says: string, rosterNames: string[] = []) => {
      const rows = [line(says), "zz Cal,,,,9"];
      const [first, last] = [rows, [...rows].reverse()].map((r) => {
        const plan = planCsvSignups(parseCsv(["name,email,handicap id,member number,handicap", ...r].join("\n"))!, { existing: [{ ...TOM, ...entry }], rosterNames, needsPhone: false }, {});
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
    expect(judged({ left: true, inField: false, emailBox: false }, "7001,")).toEqual(him("handicap ID", { inField: false, emailBox: false }));
    // Nothing agrees but the name: the line gives neither, or the entry has neither.
    expect(judged({}, ",")).toEqual(both);
    expect(judged({ ghin: "", memberNumber: "" }, ",")).toEqual(both);
    expect(judged({ ghin: "", memberNumber: "" }, "7001,101")).toEqual(both);
    // They differ, so they are two people; one that left the field is not in it; and nobody of the name is there.
    for (const says of ["7002,", ",102", "7001,102", "7002,101"]) expect(judged({}, says), says).toEqual(two);
    expect(judged({ left: true, inField: false }, ",")).toEqual(two);
    // Waiting for a place, or for an approval: an entry, and not in the field.
    expect(judged({ inField: false }, "7001,")).toEqual(him("handicap ID", { inField: false }));
    expect(judged({ inField: false }, ",")).toEqual([null, undefined, { inField: false }]);
    expect(judged({ name: "zz Bea" }, "7001,")).toEqual(two);
  });

  it("father and son in the field, neither with an email: the line is the one whose number it gives, and he who is in the field before one who left", () => {
    const t = parseCsv("name,email,handicap id\nzz Tom,tom@example.invalid,7002")!;
    const judge = (...existing: Parameters<typeof planCsvSignups>[1]["existing"]) => planCsvSignups(t, { existing, rosterNames: [], needsPhone: false }, {})[0];
    const [father, son] = [{ email: "", name: "zz Tom", ghin: "7001", inField: true, emailBox: true }, { email: "", name: "zz Tom", ghin: "7002", inField: true, emailBox: false }];
    for (const order of [[father, son], [son, father]]) expect(judge(...order).agrees).toEqual({ on: "handicap ID", inField: true, emailBox: false });
    const gone = { ...son, left: true, inField: false };
    for (const order of [[gone, son], [son, gone]]) expect(judge(...order).agrees?.inField).toBe(true);
    expect(judge(father, gone).agrees?.inField).toBe(false);
  });

  it("applies the organizer's switches, and a switch clears the check", () => {
    const plan = planCsvSignups(table, facts, readChoices({ 1: "guest", 3: "member" }, table.rows.length));
    expect([plan[1].standing, plan[1].check]).toEqual(["guest", null]);
    expect([plan[3].standing, plan[3].check]).toEqual(["member", null]);
  });

  it("never asks a guest for a mobile, and still asks a member where the tournament does", () => {
    const t = parseCsv("name,phone,member or guest\nzz G,,guest\nzz M,,member")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: true }, {});
    expect(plan.map((p) => p.skip)).toEqual([null, "invalid"]);
  });

  it("N/A in the email or the handicap ID cell is a blank: never a broken email, and never what makes somebody a member", () => {
    const t = parseCsv("name,email,handicap id\nzz A,N/A,1234567\nzz B,none,n/a\nzz C,-,-")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: false }, {});
    expect(plan.map((p) => [p.skip, p.standing, p.check, p.email, p.handicapId])).toEqual([
      [null, "member", "handicap-id", "", "1234567"],
      [null, "guest", null, "", ""],
      [null, "guest", null, "", ""],
    ]);
  });

  it("N/A in the phone cell is a blank: the next phone column is read, and with none a member is still asked for one", () => {
    const t = parseCsv("name,phone,mobile,member or guest\nzz A,N/A,+1 555 0100,member\nzz B,N/A,,member")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: true }, {});
    expect(plan.map((p) => p.skip)).toEqual([null, "invalid"]);
  });

  it("two names on one address in the file: the first is entered, every other name is named, and none of them is a duplicate", () => {
    const t = parseCsv("name,email\nzz-Tom Hale,hale@example.invalid\nzz-Sam Hale,HALE@example.invalid\nzz-Tom  HALE,hale@example.invalid\nzz-Pat Hale,hale@example.invalid")!;
    const plan = planCsvSignups(t, { existing: [], rosterNames: [], needsPhone: false }, {});
    expect(plan.map((p) => p.skip)).toEqual([null, "email-taken", "duplicate", "email-taken"]);
  });

  it("more than twenty rows of one name with no email are too many; with emails, or left out as today, they are not", () => {
    const none = { existing: [], rosterNames: [], needsPhone: false };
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
