import { describe, expect, it } from "vitest";
import { filledIn, judgeMemberFile, type FileLine, type MemberOnFile } from "../domain/member-import";

/**
 * THE MEMBER IMPORT'S JUDGEMENT, WHERE THE RULING LEFT A CASE TO BE READ (24 Dec 2026). The ruled rows, RN-1 to RN-27, are pressed on
 * real rows in `member-import-names-what-it-leaves.audit.test.ts`. These are the cases the code met beside them, each read the way
 * that writes LESS to a member's record. Worked by hand; each file is judged with its lines in both orders. Everybody is invented.
 */
const TOM = "zz-Tom Hale";
const line = (over: Partial<FileLine> = {}): FileLine => {
  const l = { name: TOM, email: "", ghin: "", memberNumber: "", figure: null, said: null, refused: false, ...over };
  return { written: JSON.stringify(l), ...l };
};
const held = (id: string, over: Partial<MemberOnFile> = {}): MemberOnFile => ({
  id, name: TOM, email: "", ghin: "", memberNumber: "", handicap: 12.4, handicapType: "18", handicapSource: "manual", status: "active", ...over,
});
/** What each line is, in the file's own order; the other order must say the same of every line. */
function judged(lines: FileLine[], club: MemberOnFile[]) {
  const one = judgeMemberFile(lines, club);
  const other = judgeMemberFile([...lines].reverse(), club);
  expect([...other.lines].reverse().map((l) => l.is), "the order of the lines changed the answer").toEqual(one.lines.map((l) => l.is));
  return one;
}
const is = (lines: FileLine[], club: MemberOnFile[]) => judged(lines, club).lines.map((l) => (l.is === "member" ? l.id : l.is));

describe("how far a handicap moves on the name alone", () => {
  it("5.0 is saved and 5.1 is not, whatever the arithmetic of tenths leaves", () => {
    // 8.3 less 3.3 is 5.000000000000001 to a computer. It is 5.0 to a golfer.
    expect(is([line({ figure: 8.3 })], [held("m", { handicap: 3.3 })])).toEqual(["m"]);
    expect(is([line({ figure: 8.4 })], [held("m", { handicap: 3.3 })])).toEqual(["left-out"]);
  });

  it("is measured over eighteen holes, whichever kind each index is", () => {
    // A nine-hole 6.8 is 13.6 over eighteen: 14.2 is 0.6 away, not 7.4.
    expect(is([line({ figure: 14.2 })], [held("m", { handicap: 6.8, handicapType: "9" })])).toEqual(["m"]);
    // A nine-hole 9.0 is 18.0: 9.5 is 8.5 away, not 0.5.
    expect(is([line({ figure: 9.5 })], [held("m", { handicap: 9, handicapType: "9" })])).toEqual(["left-out"]);
    // The same figure again, with no 9 or 18 in the file, is the index he is on.
    expect(is([line({ figure: 9 })], [held("m", { handicap: 9, handicapType: "9" })])).toEqual(["m"]);
  });

  it("no figure on either side is no move", () => {
    expect(is([line()], [held("m")])).toEqual(["m"]);
    expect(is([line({ figure: 30 })], [held("m", { handicap: 0, handicapSource: "none" })])).toEqual(["m"]);
  });
});

describe("a handicap ID is one golfer's", () => {
  it("two new names on one ID in the file: neither", () => {
    const lines = [line({ name: "zz-Bob Hale", ghin: "7001" }), line({ name: "zz-Robert Hale", ghin: "7001" }), line({ name: "zz-Ann Moss", ghin: "7009" })];
    expect(is(lines, [])).toEqual(["left-out", "left-out", "new"]);
  });

  it("a member with no ID, given one another member holds: left out, not saved without it", () => {
    expect(is([line({ ghin: "007-001" })], [held("m"), held("r", { name: "zz-Robert Hale", ghin: "7001" })])).toEqual(["left-out"]);
  });

  it("the member who holds the ID is still sure when somebody else's line gives it too", () => {
    const lines = [line({ ghin: "7001" }), line({ name: "zz-Bob Hale", ghin: "7001" })];
    expect(is(lines, [held("m", { ghin: "7001" })])).toEqual(["m", "left-out"]);
  });

  it("N/A and zeros are no ID: two people who both have N/A are not one", () => {
    expect(is([line({ name: "zz-Ann Moss", ghin: "N/A" }), line({ name: "zz-Bob Hale", ghin: "n/a" })], [])).toEqual(["new", "new"]);
  });
});

describe("one name is judged whole", () => {
  it("a line of the name with a broken email is not saved, so the name's other line is not either", () => {
    // Without this a slip in the son's address would put the other line of the name, whoever's it is, on the father.
    const j = judged([line({ figure: 14, refused: true, email: "zz-son@@broken" }), line({ figure: 12.1 })], [held("m")]);
    expect(j.lines.map((l) => l.is)).toEqual(["refused", "left-out"]);
    expect(j.leftOut).toEqual([{ name: TOM, lines: 1 }]);
    expect(j.sameNameTwice).toBe(true);
  });

  it("capitals, accents and spaces do not make another name", () => {
    const j = judged([line({ name: "zz-José  Núñez", figure: 12 }), line({ name: "ZZ-JOSE NUNEZ", figure: 13 })], []);
    expect(j.lines.map((l) => l.is)).toEqual(["left-out", "left-out"]);
    expect(j.leftOut).toEqual([{ name: "zz-José  Núñez", lines: 2 }]);
  });

  it("two new people of one name differ by their email, or by their number, alone", () => {
    expect(is([line({ email: "zz-a@example.invalid" }), line({ email: "zz-b@example.invalid" })], [])).toEqual(["new", "new"]);
    expect(is([line({ memberNumber: "101" }), line({ memberNumber: "102" })], [])).toEqual(["new", "new"]);
    // One with a number and one with none are not shown to differ.
    expect(is([line({ memberNumber: "101" }), line({ figure: 9 })], [])).toEqual(["left-out", "left-out"]);
  });

  it("control: the father and a son with his own ID, number and email are both saved", () => {
    const father = held("f", { email: "zz-tom@example.invalid", memberNumber: "101", ghin: "7001" });
    const lines = [line({ ghin: "7001", figure: 12.1 }), line({ email: "zz-son@example.invalid", memberNumber: "102", ghin: "7002", figure: 21.4 })];
    expect(is(lines, [father])).toEqual(["f", "new"]);
  });
});

describe("a name on more lines than are read against each other", () => {
  const toms = (n: number) => Array.from({ length: n }, (_, i) => line({ ghin: String(8001 + i) }));

  it("20 lines are judged one by one, and 21 are all left out", () => {
    expect(is(toms(20), [])).toEqual(Array(20).fill("new"));
    const j = judged([...toms(21), line({ name: "zz-Ann Moss" })], []);
    expect(j.lines.map((l) => l.is)).toEqual([...Array(21).fill("left-out"), "new"]);
    expect(j.leftOut).toEqual([{ name: TOM, lines: 21 }]);
  });

  it("control: one line written 30 times over is one line", () => {
    const j = judgeMemberFile(Array.from({ length: 30 }, () => line({ figure: 12 })), []);
    expect(j.lines.map((l) => l.is)).toEqual(["new", ...Array(29).fill("same-line")]);
  });
});

describe("a member known by the name alone, who has an email the line does not give", () => {
  const checked = (l: Partial<FileLine>, m: Partial<MemberOnFile>) =>
    judged([line(l)], [held("m", m)]).lines.map((x) => (x.is === "member" ? x.check === true : x.is));
  const withEmail = { email: "zz-tom@example.invalid" };

  it("is marked to be checked", () => {
    expect(checked({ memberNumber: "101" }, withEmail)).toEqual([true]);
  });

  it("controls: not where he has none, the line gives it, or his number or handicap ID agrees", () => {
    expect(checked({ memberNumber: "101" }, {})).toEqual([false]);
    expect(checked({ ...withEmail, memberNumber: "101" }, withEmail)).toEqual([false]);
    expect(checked({ memberNumber: "101", ghin: "7001" }, { ...withEmail, memberNumber: "0101" })).toEqual([false]);
    expect(checked({ memberNumber: "101", ghin: "7001" }, { ...withEmail, ghin: "7001" })).toEqual([false]);
  });

  it("what was filled in is said: the first number, ID and phone, or another phone and the one it replaced", () => {
    const none = { memberNumber: "", ghin: "", phone: "" };
    expect(filledIn({ memberNumber: "205", ghin: "", phone: "" }, none)).toEqual(["member number 205 added"]);
    expect(filledIn({ memberNumber: "", ghin: "7001", phone: "" }, none)).toEqual(["handicap ID 7001 added"]);
    expect(filledIn({ memberNumber: "205", ghin: "7001", phone: "+1 555 0100" }, none)).toEqual(["member number 205, handicap ID 7001 and phone added"]);
    const his = { memberNumber: "101", ghin: "7001", phone: "+1 555 0100" };
    expect(filledIn({ memberNumber: "101", ghin: "7001", phone: "1-555-0100" }, his)).toEqual([]);
    expect(filledIn(none, his)).toEqual([]);
    expect(filledIn({ memberNumber: "205", ghin: "", phone: "+1 555 0111" }, { ...his, memberNumber: "" })).toEqual(["member number 205 added", "phone changed, was +1 555 0100"]);
    // Too short for a phone, and the same as the one held: not a change.
    expect(filledIn({ ...none, phone: "555" }, { ...none, phone: "555" })).toEqual([]);
  });
});

describe("whose email it is", () => {
  it("a member with none is not given an address another member has, and it is said", () => {
    const j = judged([line({ email: "ZZ-Hales@example.invalid" })], [held("m"), held("p", { name: "zz-Pat Hale", email: "zz-hales@example.invalid" })]);
    expect(j.lines).toEqual([{ is: "member", id: "m", email: "" }]);
    expect(j.emailNotSaved).toEqual([{ name: TOM, lines: 1 }]);
  });

  it("control: nobody has it, so it is filled in; his own address back again is nothing to write and nothing to say", () => {
    expect(judged([line({ email: "zz-tom@example.invalid" })], [held("m")]).lines).toEqual([{ is: "member", id: "m", email: "zz-tom@example.invalid" }]);
    const j = judged([line({ email: "zz-tom@example.invalid" })], [held("m", { email: "zz-tom@example.invalid" })]);
    expect([j.lines, j.emailNotSaved]).toEqual([[{ is: "member", id: "m", email: "" }], []]);
  });
});
