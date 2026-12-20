import { describe, expect, it } from "vitest";
import { LARGE_MOVE, movedFar, whoIsWho, type FileLine, type HeldPerson } from "../who-is-who";

/**
 * WHO EVERY LINE OF A FILE IS, from QA's ruling of 20 Dec 2026 and not from the code. Letters in brackets are the ruled
 * rows of `two-people-of-one-name-are-two-members.audit.test.ts`, which press the import itself on a real database.
 */
let row = 0;
const line = (name: string, over: Partial<FileLine> = {}): FileLine => ({
  name, email: "", memberNumber: "", ghin: "", asWritten: `line ${(row += 1)}`, refused: false, ...over,
});
const held = (id: string, name: string, over: Partial<HeldPerson> = {}): HeldPerson => ({
  id, name, email: "", memberNumber: "", ghin: "", active: true, guestOnly: false, ...over,
});
const [TOM, MARY, ANN] = ["zz-Tom Hale", "zz-Mary Hale", "zz-Ann Doyle"];
const at = (who: string) => `zz-${who}@example.invalid`;

/** Each answer in a few words. `same` names the lines that say only what the club holds already, as "line:member". */
function said(lines: FileLine[], club: HeldPerson[] = [], same: string[] = []): string[] {
  return whoIsWho(lines, club, (i, id) => same.includes(`${i}:${id}`)).map((w) => {
    if (w.is === "cannot-tell") return `cannot tell: ${w.why}`;
    if (w.is === "again") return `again ${w.line}${w.wordForWord ? "" : ", later"}`;
    const email = w.emailHeldBy ? `, email with ${w.emailHeldBy}` : "";
    if (w.is === "new") return `new${w.beside ? ` beside ${w.beside}` : ""}${email}`;
    return `${w.id} by ${w.by}${w.renamed ? ", renamed" : ""}${email}`;
  });
}

describe("nobody of the name is held", () => {
  it("two lines of one name are two people, and somebody is told to look [S01, S02]", () => {
    expect(said([line(TOM), line(TOM)])).toEqual(["new beside somebody", "new beside somebody"]);
    expect(said([line(TOM, { email: at("tom") }), line(TOM)])).toEqual(["new beside somebody", "new beside somebody"]);
  });

  it("two people the file tells apart are not worth a look [S04, S10, S12]", () => {
    expect(said([line(TOM, { email: at("a") }), line(TOM, { email: at("b") })])).toEqual(["new", "new"]);
    expect(said([line(TOM, { memberNumber: "101" }), line(TOM, { memberNumber: "102" })])).toEqual(["new", "new"]);
    expect(said([line(TOM, { ghin: "1" }), line(TOM, { ghin: "2" })])).toEqual(["new", "new"]);
  });

  it("a line word for word is one line; one name on one email is one person [S16, S05]", () => {
    expect(said([line(TOM, { asWritten: "x" }), line(TOM, { asWritten: "x" })])).toEqual(["new", "again 0"]);
    expect(said([line(TOM, { email: at("tom") }), line(TOM, { email: at("tom") })])).toEqual(["new", "again 0, later"]);
  });

  it("an email goes to one person: the first line of the file that has it [S06, S18]", () => {
    expect(said([line(TOM, { email: at("f"), memberNumber: "101" }), line(TOM, { email: at("f"), memberNumber: "102" })])).toEqual([
      "new", `new, email with ${TOM}`,
    ]);
    expect(said([line(TOM, { email: at("f") }), line(MARY, { email: at("f") })])).toEqual(["new", `new, email with ${TOM}`]);
  });
});

describe("one member of the name is held", () => {
  it("is known by a name written another way [H01, A07 to A10, A13]", () => {
    expect(said([line("ZZ-TOM  hale")], [held("tom", TOM)])).toEqual(["tom by name"]);
    expect(said([line("zz-Jose Nunez")], [held("jose", "zz-José Núñez")])).toEqual(["jose by name"]);
    expect(said([line("zz-Pat O\u2019Brien")], [held("pat", "zz-Pat O'Brien")])).toEqual(["pat by name"]);
    expect(said([line("Doyle, zz-Ann")], [held("ann", ANN)])).toEqual(["ann by name"]);
  });

  it("a Junior is not the same name, with a comma or without", () => {
    expect(said([line(`${TOM}, Jr.`)], [held("tom", TOM)])).toEqual(["new"]);
    expect(said([line(`${TOM}, Jr.`)], [held("jr", `${TOM}, Jr.`), held("tom", TOM)])).toEqual(["jr by name"]);
  });

  it("with two lines, only the very line the club holds is theirs, or nobody is guessed [H02, H03]", () => {
    expect(said([line(TOM), line(TOM)], [held("tom", TOM)], ["0:tom"])).toEqual(["tom by name", "new beside somebody"]);
    expect(said([line(TOM), line(TOM)], [held("tom", TOM)])).toEqual(["cannot tell: not-told-apart", "cannot tell: not-told-apart"]);
  });

  it("a line refused for its email still counts as one of the name [T03]", () => {
    const refused = line(TOM, { email: "zz-tom(at)example", refused: true });
    expect(said([refused, line(TOM)], [held("tom", TOM)], ["0:tom"])).toEqual(["tom by name", "new beside somebody"]);
    expect(said([refused, line(TOM)], [held("tom", TOM)])[1]).toBe("cannot tell: not-told-apart");
  });

  it("their own email comes before a line that only has the name [H08 limit]", () => {
    expect(said([line(TOM), line(TOM, { email: at("tom") })], [held("tom", TOM, { email: at("tom") })])).toEqual(["new beside somebody", "tom by email"]);
  });

  it("a first email is theirs; a different email, number or ID is somebody else [H09, H17, H13, H08 limit]", () => {
    expect(said([line(TOM, { email: at("tom") })], [held("tom", TOM)])).toEqual(["tom by name"]);
    expect(said([line(TOM, { email: at("b") })], [held("tom", TOM, { email: at("a") })])).toEqual(["new beside somebody"]);
    expect(said([line(TOM, { memberNumber: "205" })], [held("tom", TOM, { memberNumber: "101" })])).toEqual(["new"]);
    expect(said([line(TOM, { ghin: "2" })], [held("tom", TOM, { ghin: "1" })])).toEqual(["new"]);
    expect(said([line(TOM, { email: at("b"), memberNumber: "101" })], [held("tom", TOM, { email: at("a"), memberNumber: "101" })])).toEqual(["tom by number"]);
  });

  it("inactive: a name alone changes nobody, and their own email still finds them [H10, H11]", () => {
    expect(said([line(TOM)], [held("tom", TOM, { active: false })])).toEqual(["cannot tell: inactive"]);
    expect(said([line(TOM, { email: at("tom") })], [held("tom", TOM, { active: false, email: at("tom") })])).toEqual(["tom by email"]);
  });

  it("on the books only as a guest: the member is a new person [H12]", () => {
    expect(said([line(TOM)], [held("guest", TOM, { guestOnly: true })])).toEqual(["new beside guest"]);
    expect(said([line(TOM)], [held("guest", TOM, { guestOnly: true }), held("tom", TOM)])).toEqual(["tom by name"]);
  });
});

describe("two members of the name are held", () => {
  it("one line changes neither, unless one of the two is inactive [H04, H06]", () => {
    expect(said([line(TOM)], [held("a", TOM), held("b", TOM)])).toEqual(["cannot tell: not-told-apart"]);
    expect(said([line(TOM)], [held("a", TOM, { active: false }), held("b", TOM)])).toEqual(["b by name"]);
    expect(said([line(TOM), line(TOM)], [held("a", TOM, { active: false }), held("b", TOM)])).toEqual(["cannot tell: not-told-apart", "cannot tell: not-told-apart"]);
  });

  it("a number of their own tells them apart, and one they share does not [A03, A12, W1]", () => {
    const own = [held("a", TOM, { memberNumber: "101" }), held("b", TOM, { memberNumber: "102" })];
    expect(said([line(TOM, { memberNumber: "102" }), line(TOM, { memberNumber: "101" })], own)).toEqual(["b by number", "a by number"]);
    const shared = [held("a", TOM, { memberNumber: "101" }), held("b", TOM, { memberNumber: "101" })];
    expect(said([line(TOM, { memberNumber: "101" }), line(TOM, { memberNumber: "101" })], shared)).toEqual(["cannot tell: not-told-apart", "cannot tell: not-told-apart"]);
  });

  it("one has the email: the line with it is theirs, and the other line is the other one's [A05]", () => {
    expect(said([line(TOM), line(TOM, { email: at("tom") })], [held("a", TOM, { email: at("tom") }), held("b", TOM)])).toEqual(["b by name", "a by email"]);
  });

  it("the same file again is the same two [A01]", () => {
    expect(said([line(TOM), line(TOM)], [held("a", TOM), held("b", TOM)], ["0:a", "1:b"])).toEqual(["a by name", "b by name"]);
  });
});

describe("an email on another name", () => {
  it("another first name is another person, and the email stays where it is [H15, H14]", () => {
    expect(said([line(MARY, { email: at("f") })], [held("tom", TOM, { email: at("f") })])).toEqual([`new, email with ${TOM}`]);
    expect(said([line(MARY, { memberNumber: "101" })], [held("tom", TOM, { memberNumber: "101" })])).toEqual(["new"]);
  });

  it("the same first name is that member with a new surname, unless the name held is in the file too [H16, H20]", () => {
    const ann = held("ann", ANN, { email: at("ann") });
    const married = line("zz-Ann Fitzgerald", { email: at("ann") });
    expect(said([married], [ann])).toEqual(["ann by email, renamed"]);
    expect(said([married, line(ANN)], [ann])).toEqual([`new, email with ${ANN}`, "ann by name"]);
  });
});

describe("a move worth a look", () => {
  it("is more than 5.0, in tenths, whatever the machine makes of the subtraction [G1]", () => {
    expect(LARGE_MOVE).toBe(5);
    expect(17.1 - 12.1, "CONTROL: the raw subtraction is past five").toBeGreaterThan(5);
    expect([movedFar(21.4, 16.5), movedFar(17.1, 12.1), movedFar(12.1, 17.1)]).toEqual([false, false, false]);
    expect([movedFar(30.2, 25.1), movedFar(6.2, 11.3), movedFar(-2, 3.1)]).toEqual([true, true, true]);
  });
});
