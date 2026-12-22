import { describe, expect, it } from "vitest";
import { LARGE_MOVE, movedFar, numberKey, numberToKeep, whoIsWho, type FileLine, type HeldPerson } from "../who-is-who";

/**
 * WHO EVERY LINE OF A FILE IS, from QA's ruling of 20 Dec 2026 and not from the code. Letters in brackets are the ruled
 * rows of `two-people-of-one-name-are-two-members.audit.test.ts`, which press the import itself on a real database.
 */
let row = 1;
const line = (name: string, over: Partial<FileLine> = {}): FileLine => ({
  row: (row += 1), name, email: "", memberNumber: "", ghin: "", figure: null, kind: "18", asWritten: `line ${row}`, refused: false, ...over,
});
const held = (id: string, name: string, over: Partial<HeldPerson> = {}): HeldPerson => ({
  id, name, email: "", memberNumber: "", ghin: "", active: true, guestOnly: false, handicap: null, handicapType: "18", ...over,
});
const [TOM, MARY, ANN] = ["zz-Tom Hale", "zz-Mary Hale", "zz-Ann Doyle"];
const at = (who: string) => `zz-${who}@example.invalid`;

/**
 * Each answer in a few words, the line again named by its place in the list. `same` names the lines that say only what
 * the club holds already, as "line:member" (until 22 Dec a callback; now `whoIsWho`'s own "exact", so such a line carries
 * that member's very figure). Members hold 10.0 unless a row says otherwise, and every other line has a figure of its own
 * that nobody holds, all within 5.0: no two rows tie by accident, no line is nearer one namesake, and no move is far. A line nobody can place is ASKED.
 */
function said(lines: FileLine[], club: HeldPerson[] = [], same: string[] = []): string[] {
  const placeOf = new Map(lines.map((l, i) => [l.row, i]));
  // A member a line is exactly holds a figure of his own (10.5, 11.0, ...), so two such lines are two members, not a tie.
  const named = (id: string) => same.some((s) => s.endsWith(`:${id}`));
  const members = club.map((m, k) => (m.handicap === null ? { ...m, handicap: named(m.id) ? 10 + (k + 1) / 2 : 10 } : m));
  const asSent = lines.map((l, i) => {
    if (l.figure !== null) return l;
    const theirs = same.find((s) => s.startsWith(`${i}:`))?.split(":")[1];
    const m = members.find((x) => x.id === theirs);
    return { ...l, figure: m ? m.handicap : 10.1 + i / 10 };
  });
  return whoIsWho(asSent, members).map((w) => {
    if (w.is === "ask") return `ask: ${w.why}`;
    if (w.is === "waits") return "waits";
    if (w.is === "unchanged") return `${w.id} unchanged`;
    if (w.is === "again") return `again ${placeOf.get(w.row)}${w.wordForWord ? "" : ", later"}`;
    if (w.is === "new") {
      const email = w.emailHeldBy ? `, email with ${w.emailHeldBy}` : "";
      return `new${w.beside.length ? " beside somebody" : ""}${w.besideGuest ? " beside guest" : ""}${email}`;
    }
    return `${w.id} by ${w.by}${w.said.includes("renamed") ? ", renamed" : ""}`;
  });
}

describe("nobody of the name is held", () => {
  // "Beside" is somebody HELD of the name; two added together are said by the import itself ("same-name").
  it("two lines of one name are two people, and somebody is told to look [S01, S02]", () => {
    expect(said([line(TOM), line(TOM)])).toEqual(["new", "new"]);
    expect(said([line(TOM, { email: at("tom") }), line(TOM)])).toEqual(["new", "new"]);
  });

  it("two people the file tells apart are not worth a look [S04, S10, S12]", () => {
    expect(said([line(TOM, { email: at("a") }), line(TOM, { email: at("b") })])).toEqual(["new", "new"]);
    expect(said([line(TOM, { memberNumber: "101" }), line(TOM, { memberNumber: "102" })])).toEqual(["new", "new"]);
    expect(said([line(TOM, { ghin: "1" }), line(TOM, { ghin: "2" })])).toEqual(["new", "new"]);
  });

  it("a line word for word is one line; one name on one email is one person [S16, S05]", () => {
    expect(said([line(TOM, { asWritten: "x" }), line(TOM, { asWritten: "x" })])).toEqual(["new", "again 0"]);
    // The later line is the one used, and the earlier is "again" of it (within 5.0; further apart, both are asked: S05).
    expect(said([line(TOM, { email: at("tom") }), line(TOM, { email: at("tom") })])).toEqual(["again 1, later", "new"]);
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
    expect(said([line(TOM), line(TOM)], [held("tom", TOM)], ["0:tom"])).toEqual(["tom by exact", "new beside somebody"]);
    expect(said([line(TOM), line(TOM)], [held("tom", TOM)])).toEqual(["ask: member-taken", "ask: member-taken"]);
  });

  it("a line refused for its email still counts as one of the name [T03]", () => {
    const refused = line(TOM, { email: "zz-tom(at)example", refused: true });
    // A refused row is never "exactly" anybody (it is not saved), so the next row is not his by default: both are asked.
    expect(said([refused, line(TOM)], [held("tom", TOM)], ["0:tom"])).toEqual(["ask: member-taken", "ask: member-taken"]);
    expect(said([refused, line(TOM)], [held("tom", TOM)])[1]).toBe("ask: member-taken");
  });

  it("their own email comes before a line that only has the name [H08 limit]", () => {
    expect(said([line(TOM), line(TOM, { email: at("tom") })], [held("tom", TOM, { email: at("tom") })])).toEqual(["new beside somebody", "tom by email"]);
  });

  it("a first email is theirs; a different email, number or ID is somebody else [H09, H17, H13, H08 limit]", () => {
    expect(said([line(TOM, { email: at("tom") })], [held("tom", TOM)])).toEqual(["tom by name"]);
    // QA's changed rows (22 Dec): each is asked, him among the choices; the same number with another email is row 20, asked.
    expect(said([line(TOM, { email: at("b") })], [held("tom", TOM, { email: at("a") })])).toEqual(["ask: email-changes-hands"]);
    expect(said([line(TOM, { memberNumber: "205" })], [held("tom", TOM, { memberNumber: "101" })])).toEqual(["ask: changed"]);
    expect(said([line(TOM, { ghin: "2" })], [held("tom", TOM, { ghin: "1" })])).toEqual(["ask: changed"]);
    expect(said([line(TOM, { email: at("b"), memberNumber: "101" })], [held("tom", TOM, { email: at("a"), memberNumber: "101" })])).toEqual(["ask: email-changes-hands"]);
  });

  // QA's finding A, as the 22 Dec design builds it: the same ID means the same person, renumbered, and the number is said.
  it("the same ID and a new number, and no email: the same person, renumbered, and said [QA behaviour 6]", () => {
    const renumbered = [line(TOM, { memberNumber: "205", ghin: "7001", figure: 10.1 })];
    const club = [held("a", TOM, { memberNumber: "101", ghin: "7001", handicap: 10 })];
    expect(said(renumbered, club)).toEqual(["a by id"]);
    expect(whoIsWho(renumbered, club)).toMatchObject([{ is: "member", id: "a", by: "id", said: ["number-changed"] }]);
  });

  it("inactive: a name alone changes nobody, and their own email still finds them [H10, H11]", () => {
    expect(said([line(TOM)], [held("tom", TOM, { active: false })])).toEqual(["tom unchanged"]);
    expect(said([line(TOM, { email: at("tom") })], [held("tom", TOM, { active: false, email: at("tom") })])).toEqual(["tom by email"]);
  });

  it("on the books only as a guest: the member is a new person [H12]", () => {
    expect(said([line(TOM)], [held("guest", TOM, { guestOnly: true })])).toEqual(["new beside guest"]);
    expect(said([line(TOM)], [held("guest", TOM, { guestOnly: true }), held("tom", TOM)])).toEqual(["tom by name"]);
  });
});

describe("two members of the name are held", () => {
  it("one line changes neither, unless one of the two is inactive [H04, H06]", () => {
    expect(said([line(TOM)], [held("a", TOM), held("b", TOM)])).toEqual(["ask: not-told-apart"]);
    expect(said([line(TOM)], [held("a", TOM, { active: false }), held("b", TOM)])).toEqual(["b by name"]);
    expect(said([line(TOM), line(TOM)], [held("a", TOM, { active: false }), held("b", TOM)])).toEqual(["ask: not-told-apart", "ask: not-told-apart"]);
  });

  it("a number of their own tells them apart, and one they share does not [A03, A12, W1]", () => {
    const own = [held("a", TOM, { memberNumber: "101" }), held("b", TOM, { memberNumber: "102" })];
    expect(said([line(TOM, { memberNumber: "102" }), line(TOM, { memberNumber: "101" })], own)).toEqual(["b by number", "a by number"]);
    const shared = [held("a", TOM, { memberNumber: "101" }), held("b", TOM, { memberNumber: "101" })];
    expect(said([line(TOM, { memberNumber: "101" }), line(TOM, { memberNumber: "101" })], shared)).toEqual(["ask: not-told-apart", "ask: not-told-apart"]);
  });

  // Promise 4 (22 Dec): a line with nothing but the name fits both of its name as well, so it is asked and the email's
  // own line waits for that answer. The product ruling's 4d says "the one member left": the clash is QA's to settle.
  it("one has the email: the line with it is theirs, and the other line is asked [A05]", () => {
    expect(said([line(TOM), line(TOM, { email: at("tom") })], [held("a", TOM, { email: at("tom") }), held("b", TOM)])).toEqual(["ask: not-told-apart", "waits"]);
  });

  it("the same file again is the same two [A01]", () => {
    expect(said([line(TOM), line(TOM)], [held("a", TOM), held("b", TOM)], ["0:a", "1:b"])).toEqual(["a by exact", "b by exact"]);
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
  const doubt = "ask: not-told-apart";

  it("leading zeros are not a difference, and a letter is [Z1 to Z4]", () => {
    expect(said([on("42")], [held("a", TOM, { email: x, memberNumber: "0042" })])).toEqual(["a by email"]);
    const two = [held("a", TOM, { ghin: "0042" }), held("b", TOM, { ghin: "43" })];
    expect(said([line(TOM, { ghin: "0043" }), line(TOM, { ghin: "42" })], two)).toEqual(["b by id", "a by id"]);
    // An ID of noughts is nobody's (QA's S5), so "0" against "000" is the name alone, held once.
    expect(said([line(TOM, { ghin: "0" })], [held("a", TOM, { ghin: "000" })])).toEqual(["a by name"]);
    // A0042 is not A42: another ID on the one member of the name, so it is asked (H13's ID form, 22 Dec).
    expect(said([line(TOM, { ghin: "A42" })], [held("a", TOM, { ghin: "A0042" })])).toEqual(["ask: changed"]);
    expect(said([on("0042"), on("42")])).toEqual(["again 1, later", "new"]);
  });

  it("one of the two changed is the same person; both is nobody we can tell [N1, N3, N4, N6]", () => {
    expect(said([on("205")], [numbered])).toEqual(["a by email"]);
    expect(said([on("205", "7001")], [father])).toEqual(["a by id"]);
    expect(said([on("101", "7002")], [father])).toEqual(["a by email"]);
    expect(said([on("205", "7002")], [father])).toEqual(["ask: changed"]);
    // The ID is still his, so a second person of the name does not put it in doubt.
    expect(said([on("205", "7001")], [father, noEmail])).toEqual(["a by id"]);
    expect(said([on("205")], [{ ...numbered, active: false }])).toEqual(["a by email"]);
  });

  it("a number neither of two people has gives nobody away [T1, T2, T3, T5]", () => {
    expect(said([on("102")], [numbered, noEmail])).toEqual(["b by number"]);
    expect(said([on("300")], [numbered, noEmail])).toEqual([doubt]);
    expect(said([on("301"), on("302")], [numbered, noEmail])).toEqual([doubt, doubt]);
    expect(said([on("205"), on("206")], [numbered])).toEqual(["ask: member-taken", "ask: member-taken"]);
  });

  // The ruling's 4d would have the first go on against the one member left; as built it is asked, and the second waits
  // (safer: a weighing in step 6 that depended on the order of the members was tried, and broke part c). QA's to settle.
  it("where the second person's own line is there, the first is asked", () => {
    expect(said([on("300"), line(TOM, { memberNumber: "102" })], [numbered, noEmail])).toEqual(["ask: not-told-apart", "waits"]);
  });

  it("a line with no number is the same person as the one line beside it, and a person of its own beside two [T6, T7]", () => {
    expect(said([on(), on("205")], [numbered])).toEqual(["again 1, later", "a by email"]);
    expect(said([on("205"), on()], [numbered])).toEqual(["again 1, later", "a by email"]);
    // Nobody held, one email on three lines, one with no number: it may be either, so the name is asked (step 8).
    const asked = ["ask: not-told-apart", "ask: not-told-apart", "ask: not-told-apart"];
    expect(said([on(), on("101"), on("102")])).toEqual(asked);
    expect(said([on("101"), on(), on("102")])).toEqual(asked);
    expect(said([on("101"), on("102"), on()])).toEqual(asked);
  });

  it("the email says one and the number says the other: nobody we can tell, whichever of them has a number [M2]", () => {
    const other = held("b", TOM, { email: z, memberNumber: "205" });
    expect(said([on("205")], [numbered, other])).toEqual([doubt]);
    // The second's own email is another, so he is not one it could be (the ruling's 4d, step 3): the email's member.
    expect(said([on("205")], [held("a", TOM, { email: x }), other])).toEqual(["a by email"]);
    expect(said([on("205"), line(TOM, { email: z, memberNumber: "101" })], [numbered, other])).toEqual([doubt, doubt]);
    // On two lines, the email's number on the second of them.
    expect(said([on(), on("205")], [numbered, other])).toEqual(["again 1, later", doubt]);
    // The first one's own line is in the file too. As built the other line is asked and his waits (as "the second
    // person's own line" above): the ruling's 4d would place it on the second. QA's to settle.
    expect(said([on("205"), line(TOM, { memberNumber: "101" })], [numbered, other])).toEqual([doubt, "waits"]);
  });

  it("the email's member has no number, and the number is that of another who has no email: nobody we can tell [QA behaviour 4]", () => {
    expect(said([on("205")], [held("a", TOM, { email: x }), held("b", TOM, { memberNumber: "205" })])).toEqual([doubt]);
    // The ID decides (the ruling's 4d, step 2): his, though the email is the other's (it stays with her).
    expect(said([on("", "7002")], [held("a", TOM, { email: x }), held("b", TOM, { ghin: "7002" })])).toEqual(["b by id"]);
    // The way out: once the email's member has a number of his own, the line can only be the other one's.
    expect(said([on("205")], [numbered, held("b", TOM, { memberNumber: "205" })])).toEqual(["b by number"]);
  });

  it("the email and the ID are one member's, and the number is another's of the name: the first, by two signs of three [QA behaviour 5]", () => {
    expect(said([on("102", "7001")], [father, noEmail])).toEqual(["a by id"]);
    expect(said([on("102", "7001")], [father, { ...noEmail, email: z }])).toEqual(["a by id"]);
  });

  it("a bare line of the name beside a new number: either could be the one held, so neither is guessed", () => {
    expect(said([on("205"), line(TOM)], [numbered])).toEqual(["ask: member-taken", "ask: member-taken"]);
    // Both signs new is nobody we can tell: asked whether it is the bare line's person, or new; the bare line waits.
    expect(said([on("205", "7002"), line(TOM)], [father])).toEqual(["ask: member-taken", "waits"]);
  });

  // Since 22 Dec (QA's changed rows): asked, the one held among the choices, and nothing added until she answers.
  it("a row beside a member of another number is asked, him among the choices, unless his own row is in the file [H13]", () => {
    const offered = (lines: FileLine[], club: HeldPerson[]) =>
      whoIsWho(lines.map((l, i) => ({ ...l, figure: 10.1 + i / 10 })), club.map((m) => ({ ...m, handicap: 10 }))).map((w) =>
        w.is === "ask" ? w.couldBe.map((x) => (typeof x === "object" && "sameAsRow" in x ? "his row" : x)) : w.is === "new" ? w.beside : w.is,
      );
    expect(offered([line(TOM, { memberNumber: "205" })], [noEmail])).toEqual([[{ member: "b" }, "new"]]);
    expect(offered([line(TOM, { ghin: "7002" })], [held("c", TOM, { ghin: "7001" })])).toEqual([[{ member: "c" }, "new"]]);
    // His own row moved, so the one on a new number is asked once (the design's Q3), and his waits for it.
    expect(offered([line(TOM, { memberNumber: "205" }), line(TOM, { memberNumber: "102" })], [noEmail])).toEqual([["his row", "new"], "waits"]);
    expect(offered([line(TOM, { memberNumber: "205" })], [{ ...noEmail, guestOnly: true }])).toEqual([[]]);
  });

  it("a number is compared without its leading zeros, and the fuller of two is the one kept", () => {
    // Noughts alone are no number (QA's S5: "000 is 0", and 0 is nobody's).
    expect(["0042", " 42 ", "000", "A0042", "a0042", ""].map(numberKey)).toEqual(["42", "42", "", "a0042", "a0042", ""]);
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
