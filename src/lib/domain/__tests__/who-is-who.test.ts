import { describe, expect, it } from "vitest";
import { LARGE_MOVE, movedFar, numberKey, numberToKeep, whoIsWho, type FileLine, type HeldPerson } from "../who-is-who";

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

  // What it does today. QA accepted it for one round (finding A): the same ID is to mean the same person, renumbered.
  it("the same ID and a new number, and no email: two people, and the one held is named [QA behaviour 6]", () => {
    const renumbered = [line(TOM, { memberNumber: "205", ghin: "7001" })];
    const club = [held("a", TOM, { memberNumber: "101", ghin: "7001" })];
    expect(said(renumbered, club)).toEqual(["new"]);
    expect(whoIsWho(renumbered, club, () => false)).toMatchObject([{ is: "new", otherNumber: ["a"] }]);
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

/** QA's second ruling, 20 Dec 2026: the number or the ID is not the one held. The same rows press the import itself in section 6 of the audit file. */
describe("one name and one email, and a number that is not the same", () => {
  const [x, z] = [at("tom"), at("tom-too")];
  const on = (memberNumber = "", ghin = "") => line(TOM, { email: x, memberNumber, ghin });
  const father = held("a", TOM, { email: x, memberNumber: "101", ghin: "7001" });
  const numbered = held("a", TOM, { email: x, memberNumber: "101" });
  const noEmail = held("b", TOM, { memberNumber: "102" });
  const doubt = "cannot tell: not-told-apart";

  it("leading zeros are not a difference, and a letter is [Z1 to Z4]", () => {
    expect(said([on("42")], [held("a", TOM, { email: x, memberNumber: "0042" })])).toEqual(["a by email"]);
    const two = [held("a", TOM, { ghin: "0042" }), held("b", TOM, { ghin: "43" })];
    expect(said([line(TOM, { ghin: "0043" }), line(TOM, { ghin: "42" })], two)).toEqual(["b by number", "a by number"]);
    expect(said([line(TOM, { ghin: "0" })], [held("a", TOM, { ghin: "000" })])).toEqual(["a by number"]);
    expect(said([line(TOM, { ghin: "A42" })], [held("a", TOM, { ghin: "A0042" })])[0]).toMatch(/^new/);
    expect(said([on("0042"), on("42")])).toEqual(["new", "again 0, later"]);
  });

  it("one of the two changed is the same person; both is nobody we can tell [N1, N3, N4, N6]", () => {
    expect(said([on("205")], [numbered])).toEqual(["a by email"]);
    expect(said([on("205", "7001")], [father])).toEqual(["a by email"]);
    expect(said([on("101", "7002")], [father])).toEqual(["a by email"]);
    expect(said([on("205", "7002")], [father])).toEqual(["cannot tell: number-and-id"]);
    // The ID is still his, so a second person of the name does not put it in doubt.
    expect(said([on("205", "7001")], [father, noEmail])).toEqual(["a by email"]);
    expect(said([on("205")], [{ ...numbered, active: false }])).toEqual(["a by email"]);
  });

  it("a number neither of two people has gives nobody away [T1, T2, T3, T5]", () => {
    expect(said([on("102")], [numbered, noEmail])).toEqual([`b by number, email with ${TOM}`]);
    expect(said([on("300")], [numbered, noEmail])).toEqual([doubt]);
    expect(said([on("301"), on("302")], [numbered, noEmail])).toEqual([doubt, doubt]);
    expect(said([on("205"), on("206")], [numbered])).toEqual([doubt, doubt]);
  });

  it("where the second person's own line is there, the first is the one renumbered", () => {
    expect(said([on("300"), line(TOM, { memberNumber: "102" })], [numbered, noEmail])).toEqual(["a by email", "b by number"]);
  });

  it("a line with no number is the same person as the one line beside it, and a person of its own beside two [T6, T7]", () => {
    expect(said([on(), on("205")], [numbered])).toEqual(["a by email", "again 0, later"]);
    expect(said([on("205"), on()], [numbered])).toEqual(["a by email", "again 0, later"]);
    const alone = `new beside somebody, email with ${TOM}`;
    expect(said([on(), on("101"), on("102")])).toEqual(["new beside somebody", alone, alone]);
    expect(said([on("101"), on(), on("102")])).toEqual(["new beside somebody", alone, alone]);
    expect(said([on("101"), on("102"), on()])).toEqual(["new beside somebody", alone, alone]);
  });

  it("the email says one and the number says the other: nobody we can tell, whichever of them has a number [M2]", () => {
    const other = held("b", TOM, { email: z, memberNumber: "205" });
    expect(said([on("205")], [numbered, other])).toEqual([doubt]);
    expect(said([on("205")], [held("a", TOM, { email: x }), other])).toEqual([doubt]);
    expect(said([on("205"), line(TOM, { email: z, memberNumber: "101" })], [numbered, other])).toEqual([doubt, doubt]);
    // On two lines, the email's number on the second of them.
    expect(said([on(), on("205")], [numbered, other])).toEqual([doubt, "again 0, later"]);
    // The first one's own line is in the file too, so the other line can only be the second.
    expect(said([on("205"), line(TOM, { memberNumber: "101" })], [numbered, other])).toEqual([`b by number, email with ${TOM}`, "a by number"]);
  });

  it("the email's member has no number, and the number is that of another who has no email: nobody we can tell [QA behaviour 4]", () => {
    expect(said([on("205")], [held("a", TOM, { email: x }), held("b", TOM, { memberNumber: "205" })])).toEqual([doubt]);
    expect(said([on("", "7002")], [held("a", TOM, { email: x }), held("b", TOM, { ghin: "7002" })])).toEqual([doubt]);
    // The way out: once the email's member has a number of his own, the line can only be the other one's.
    expect(said([on("205")], [numbered, held("b", TOM, { memberNumber: "205" })])).toEqual([`b by number, email with ${TOM}`]);
  });

  it("the email and the ID are one member's, and the number is another's of the name: the first, by two signs of three [QA behaviour 5]", () => {
    expect(said([on("102", "7001")], [father, noEmail])).toEqual(["a by email"]);
    expect(said([on("102", "7001")], [father, { ...noEmail, email: z }])).toEqual(["a by email"]);
  });

  it("a bare line of the name beside a new number: either could be the one held, so neither is guessed", () => {
    expect(said([on("205"), line(TOM)], [numbered])).toEqual([doubt, doubt]);
    expect(said([on("205", "7002"), line(TOM)], [father])).toEqual(["cannot tell: number-and-id", doubt]);
  });

  it("somebody added beside a member of another number carries who that is, unless that member's own line is in the file [H13]", () => {
    const beside = (lines: FileLine[], club: HeldPerson[]) =>
      whoIsWho(lines, club, () => false).map((w) => (w.is === "new" ? w.otherNumber : w.is));
    expect(beside([line(TOM, { memberNumber: "205" })], [noEmail])).toEqual([["b"]]);
    expect(beside([line(TOM, { ghin: "7002" })], [held("c", TOM, { ghin: "7001" })])).toEqual([["c"]]);
    expect(beside([line(TOM, { memberNumber: "205" }), line(TOM, { memberNumber: "102" })], [noEmail])).toEqual([[], "member"]);
    expect(beside([line(TOM, { memberNumber: "205" })], [{ ...noEmail, guestOnly: true }])).toEqual([[]]);
  });

  it("a number is compared without its leading zeros, and the fuller of two is the one kept", () => {
    expect(["0042", " 42 ", "000", "A0042", "a0042", ""].map(numberKey)).toEqual(["42", "42", "0", "a0042", "a0042", ""]);
    expect(numberToKeep("0042", "42")).toBe("0042");
    expect(numberToKeep("42", "0042")).toBe("0042");
    expect(numberToKeep("A42", "a42")).toBe("A42");
    expect(numberToKeep("101", "205")).toBe("205");
    expect(numberToKeep("", "205")).toBe("205");
  });

  it("marks that make another letter are kept: two Hindi names and two Japanese ones are four people", () => {
    expect(said([line("zz-रमा")], [held("ram", "zz-राम")])).toEqual(["new"]);
    expect(said([line("zz-がとう")], [held("kato", "zz-かとう")])).toEqual(["new"]);
    expect(said([line("zz-がとう".normalize("NFD"))], [held("gato", "zz-がとう".normalize("NFC"))])).toEqual(["gato by name"]);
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
