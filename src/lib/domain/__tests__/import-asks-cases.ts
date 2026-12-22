import { line, person, rows, type Answer, type Case, type Choice, type Line, type Person } from "./import-asks";

/**
 * PART D OF THE MEMBER IMPORT THAT ASKS: THE CASES TYPED BY HAND (22 Dec 2026).
 *
 * From QA's ruling on the import (its five serious holes S1 to S5, its section 3, the rows it changed), QA's conditions on
 * the design (S2's second half, S4 for a number, H06 and its limit, the accepted residual Q1, Q2, row order), the product
 * ruling (A to F) and the later ruling on rows 20 and 22. Not from the code. Everybody is invented; every row is
 * "zz-Tom Hale" unless it says otherwise.
 *
 * The short form is (email, member number, handicap ID, handicap): "-" is blank, a letter an invented address. Rows are
 * numbered as her spreadsheet numbers them, the heading being row 1, so the first row of a file is row 2.
 *
 * Each case says what each row must be. Then one more test runs the design's seven promises over every case, in EVERY
 * order of its rows and of its members, and sends the same file again after the save. So a case written in one order is
 * held in all of them.
 *
 * The cases live here, not in a test file, so the rows that already hold on #1867 can run on their own too
 * (`import-asks-kept.test.ts`): a planted fault needs a file that is green with nothing broken.
 */

type Kind = Answer["is"];
export interface RowWant {
  /** The kinds allowed. */
  is: Kind[];
  id?: string;
  /** Never this member. */
  not?: string[];
  inList?: boolean;
  /** These must be among the choices. */
  offers?: Choice[];
  said?: boolean;
  quiet?: boolean;
  by?: string;
  beside?: string[];
}

export interface Typed extends Case {
  name: string;
  /** One for each row, in the file's order. */
  want: RowWant[];
  /** The row (by number) that is used where two rows are one person. */
  usedRow?: number;
  /** Already so on #1867 (read, not run): it must stay so, and `import-asks-kept.test.ts` holds it with nothing else red. */
  holds?: true;
}

const member = (id: string, also: Partial<RowWant> = {}): RowWant => ({ is: ["member"], id, ...also });
const added = (also: Partial<RowWant> = {}): RowWant => ({ is: ["new"], ...also });
const asked = (also: Partial<RowWant> = {}): RowWant => ({ is: ["ask"], ...also });
const open = (also: Partial<RowWant> = {}): RowWant => ({ is: ["ask", "waits"], ...also });
const again: RowWant = { is: ["again"] };
const ANN_HALE = "zz-Ann Hale";
const ANN_DOYLE = "zz-Ann Doyle";
const ROBERT = "zz-Robert Hale";
const BOB = "zz-Bob Hale";

function m(id: string, short: string, handicap: number, over: Partial<Person> = {}): Person {
  return person(id, short, handicap, over);
}
function l(short: string, figure: number | null, over: Partial<Line> = {}): Line {
  return line(short, figure, over);
}

export const CASES: Typed[] = [
  // ── QA S1: a renumbered club, two Toms, and a number handed on ─────────────────────────────────────────────────────
  {
    name: "S1 first send: A 101/12.4 and B 102/14.0; the file 102/12.0 and 103/14.1. Nothing is saved on either, both asked by themselves",
    held: [m("A", "-,101,-", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("-,102,-", 12.0), l("-,103,-", 14.1)),
    want: [asked({ inList: false }), asked({ inList: false })],
  },
  {
    name: "S1 first send, said to be renumbered: the same",
    held: [m("A", "-,101,-", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("-,102,-", 12.0), l("-,103,-", 14.1)),
    renumbered: true,
    want: [asked({ inList: false }), asked({ inList: false })],
  },
  {
    name: "S1 with one email: A (x, 101), B (-, 102); the row (x, 102) is asked by itself",
    held: [m("A", "x,101,-", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("x,102,-", 12.5)),
    want: [asked({ inList: false, not: ["A", "B"] })],
  },
  {
    name: "design 1.4: two Toms; a number alone does not settle a row whose handicap is nearer the other Tom",
    held: [m("A", "-,101,-", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("-,102,-", 12.6)),
    want: [asked({ not: ["B"] })],
  },
  {
    name: "design 1.4: both rows on the other Tom's number and nearer the other Tom: both asked",
    held: [m("A", "-,101,-", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("-,102,-", 12.6), l("-,101,-", 14.2)),
    want: [open({ inList: false }), open({ inList: false })],
  },
  {
    holds: true,
    name: "Q1, the accepted residual: numbers exchanged AND each handicap nearer the other Tom reads as an ordinary month (pinned so a change is seen)",
    held: [m("A", "-,101,-", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("-,102,-", 14.1), l("-,101,-", 12.5)),
    want: [member("B"), member("A")],
  },
  {
    holds: true,
    name: "two Toms on their own numbers, handicaps crossing nothing: an ordinary month is quiet",
    held: [m("A", "-,101,-", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("-,101,-", 12.6), l("-,102,-", 13.8)),
    want: [member("A"), member("B")],
  },

  // ── QA S2: a row carrying a namesake's handicap ID is saved on the holder or asked, never on anybody else ────────────
  {
    name: "S2: father (x, 205, -), son (-, 206, 7002); the row (x, 205, 7002) is never the father's",
    held: [m("F", "x,205,-", 12.4), m("S", "-,206,7002", 16.0)],
    lines: rows(l("x,205,7002", 16.5)),
    want: [{ is: ["ask", "member"], not: ["F"] }],
  },
  {
    name: "S2, the father's blank ID: father (x, 205, -), son (s, 206, 7002); the row (x, 205, 7002) never fills the father's ID",
    held: [m("F", "x,205,-", 12.4), m("S", "s,206,7002", 16.0)],
    lines: rows(l("x,205,7002", 12.6)),
    want: [{ is: ["ask", "member"], not: ["F"] }],
  },
  {
    name: "S2, the ID typed wrongly: father (x, 101, 7001), son (s, -, 7002); the father's row typed with 7002 never lands on the father",
    held: [m("F", "x,101,7001", 12.4), m("S", "s,-,7002", 16.0)],
    lines: rows(l("x,101,7002", 12.6)),
    want: [{ is: ["ask", "member"], not: ["F"] }],
  },
  {
    holds: true,
    name: "E: father and son share 101; the row with the son's ID is the son's, and the father's own row the father's",
    held: [m("F", "x,101,-", 12.4), m("S", "-,101,7002", 16.0)],
    lines: rows(l("-,101,7002", 16.5), l("x,101,-", 12.6)),
    want: [member("S"), member("F")],
  },
  {
    name: "E, the son's row alone: the son's, the father untouched",
    held: [m("F", "x,101,-", 12.4), m("S", "-,101,7002", 16.0)],
    lines: rows(l("-,101,7002", 16.5)),
    want: [member("S")],
  },

  // ── QA S3, S4, S5 ─────────────────────────────────────────────────────────────────────────────────────────────────
  {
    name: "S3: known by email, the handicap moves 8.5: saved, and said",
    held: [m("A", "x,101,-", 12.4)],
    lines: rows(l("x,-,-", 20.9)),
    want: [member("A", { said: true })],
  },
  {
    name: "S4 for an ID: a first handicap ID is always said",
    held: [m("A", "-,205,-", 12.4)],
    lines: rows(l("-,205,7002", 14.0)),
    want: [member("A", { said: true })],
  },
  {
    name: "S4 for a number: a first member number is always said",
    held: [m("A", "-,-,7001", 12.4)],
    lines: rows(l("-,205,7001", 12.6)),
    want: [member("A", { said: true })],
  },
  {
    name: "S4 with two of the name: the first number filled on A by his ID, and said",
    held: [m("A", "-,-,7001", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("-,205,7001", 12.6)),
    want: [member("A", { said: true })],
  },
  {
    name: "S5: an ID of zeros is blank, so father 0000 and son 0000 meet by name alone, and the 9.0 move is said",
    held: [m("A", "-,-,0000", 12.4)],
    lines: rows(l("-,-,0000", 21.4)),
    want: [member("A", { said: true, by: "name" })],
  },
  {
    name: "S5: 000 and 0 are both blank, not one ID",
    held: [m("A", "-,-,000", 12.4)],
    lines: rows(l("-,-,0", 12.6)),
    want: [member("A", { by: "name" })],
  },
  {
    holds: true,
    name: "S5: two new rows of one name with ID 0 and 0000 are two people, not one",
    held: [],
    lines: rows(l("-,-,0", 8.2), l("-,-,0000", 21.4)),
    want: [added(), added()],
  },
  {
    name: "S5: an ID on three names (file and club together) is blank for the import, so Tom is known by name",
    held: [m("A", "-,-,9999", 12.4)],
    lines: rows(l("-,-,9999", 12.6, { name: ANN_DOYLE }), l("-,-,9999", 10.0, { name: BOB }), l("-,-,9999", 12.8)),
    want: [added(), added(), member("A", { by: "name" })],
  },
  ...["N/A", "-", "none"].map(
    (word): Typed => ({
      name: `4c: "${word}" in the number cell is blank, so the member is not asked about a new number`,
      held: [m("A", "-,101,-", 12.4)],
      lines: rows(l("-,-,-", 12.6, { memberNumber: word })),
      want: [member("A")],
    }),
  ),
  {
    name: "4c: a number a spreadsheet wrote as 1.23E+11 is blank, and said",
    held: [m("A", "-,101,-", 12.4)],
    lines: rows(l("-,1.23E+11,-", 12.6)),
    want: [member("A", { said: true })],
  },

  // ── QA section 1, the rows that changed ──────────────────────────────────────────────────────────────────────────
  {
    name: "H13: (-, 101, 8.2), the row (-, 205, 21.4): asked by itself, with him and somebody new among the choices",
    held: [m("A", "-,101,-", 8.2)],
    lines: rows(l("-,205,-", 21.4)),
    want: [asked({ inList: false, offers: [{ member: "A" }, "new"] })],
  },
  {
    name: "H13, a near handicap: in the list question",
    held: [m("A", "-,101,-", 8.2)],
    lines: rows(l("-,205,-", 8.5)),
    want: [asked({ inList: true, offers: [{ member: "A" }, "new"] })],
  },
  {
    name: "H13 said, ID: 7001 held, 7002 in the file, a far move: asked by itself",
    held: [m("A", "-,-,7001", 8.2)],
    lines: rows(l("-,-,7002", 21.4)),
    want: [asked({ inList: false, offers: [{ member: "A" }] })],
  },
  {
    name: "H08 limit, number: (x, 101, 8.2), the row (-, 205, 21.4): asked by itself",
    held: [m("A", "x,101,-", 8.2)],
    lines: rows(l("-,205,-", 21.4)),
    want: [asked({ inList: false })],
  },
  {
    name: "H09 limit: (-, 101, 21.4), the row (x, 205, 8.2): asked by itself",
    held: [m("A", "-,101,-", 21.4)],
    lines: rows(l("x,205,-", 8.2)),
    want: [asked({ inList: false })],
  },
  {
    name: "H08 limit, his own row: a blank row first, then his own with the email; his is his, the other is added",
    held: [m("A", "x,-,-", 8.2)],
    lines: rows(l("-,-,-", 21.4), l("x,-,-", 8.2)),
    want: [added({ beside: ["A"] }), member("A", { quiet: true })],
  },
  {
    name: "H17: (x, 8.2), the row (y, 21.4): asked, him among the choices",
    held: [m("A", "x,-,-", 8.2)],
    lines: rows(l("y,-,-", 21.4)),
    want: [asked({ offers: [{ member: "A" }] })],
  },
  {
    holds: true,
    name: "H17 with his own row too (QA 3.2, a different email tells them apart): his is his, the other is added, nothing asked",
    held: [m("A", "x,-,-", 8.2)],
    lines: rows(l("x,-,-", 8.2), l("y,-,-", 21.4)),
    want: [member("A", { quiet: true }), added()],
  },
  {
    name: "N5, F3: (x, 101, 12.4), the row (x, 205, 21.4): asked",
    held: [m("A", "x,101,-", 12.4)],
    lines: rows(l("x,205,-", 21.4)),
    want: [asked()],
  },
  {
    name: "N5 at exactly 5.0 (12.4 to 17.4): saved, and the number said",
    held: [m("A", "x,101,-", 12.4)],
    lines: rows(l("x,205,-", 17.4)),
    want: [member("A", { said: true })],
  },
  {
    name: "a bare second row on one email, 20.9 against 12.0: Tom is 12.0, the second row is asked",
    held: [m("A", "x,101,-", 12.4)],
    lines: rows(l("x,101,-", 12.0), l("x,-,-", 20.9)),
    want: [{ is: ["member", "waits"], id: "A" }, open()],
  },
  {
    name: "the same with 13.0 as the LATER row: one person, the later row used",
    held: [m("A", "x,101,-", 12.4)],
    lines: rows(l("x,101,-", 12.0), l("x,-,-", 13.0)),
    want: [again, member("A", { said: true })],
    usedRow: 3,
  },
  {
    name: "the same with 13.0 as the EARLIER row: one person, the later row used",
    held: [m("A", "x,101,-", 12.4)],
    lines: rows(l("x,-,-", 13.0), l("x,101,-", 12.0)),
    want: [again, member("A", { said: true })],
    usedRow: 3,
  },
  {
    name: "S05, nobody held: one name, one email, 8.2 and 21.4: both asked",
    held: [],
    lines: rows(l("x,-,-", 8.2), l("x,-,-", 21.4)),
    want: [asked(), asked()],
  },
  {
    name: "S05 with him held: both asked, whoever is held",
    held: [m("A", "x,-,-", 8.0)],
    lines: rows(l("x,-,-", 8.2), l("x,-,-", 21.4)),
    want: [open({ not: ["A"] }), open({ not: ["A"] })],
  },
  {
    name: "S05, 8.2 and 9.0: one person, the later row used",
    held: [],
    lines: rows(l("x,-,-", 8.2), l("x,-,-", 9.0)),
    want: [again, added()],
    usedRow: 3,
  },
  {
    name: "behaviour 6: the same ID and a new number is one person, and the number is said",
    held: [m("A", "-,101,7001", 12.4)],
    lines: rows(l("-,205,7001", 12.0)),
    want: [member("A", { said: true })],
  },
  {
    name: "behaviour 7: somebody added beside two Toms names both",
    held: [m("A", "a,101,-", 12.4), m("B", "b,102,-", 14.0)],
    lines: rows(l("c,103,-", 9.0)),
    want: [added({ beside: ["A", "B"] })],
  },
  ...["1234567", "123 456 7", "123.456.7"].map(
    (written): Typed => ({
      name: `behaviour 8: the ID 123-456-7 written ${written} is the same ID: nothing changes, nothing is said`,
      held: [m("A", "-,-,123-456-7", 12.4)],
      lines: rows(l(`-,-,${written}`, 12.4)),
      want: [member("A", { quiet: true })],
    }),
  ),
  {
    name: "behaviour 8: member numbers 101-1 and 1011 are two numbers, so it is asked",
    held: [m("A", "-,101-1,-", 12.4)],
    lines: rows(l("-,1011,-", 12.6)),
    want: [asked()],
  },
  {
    name: "row 20 (number the same, email different, no ID): asked, even with a small move",
    held: [m("A", "y,101,-", 12.4)],
    lines: rows(l("x,101,-", 12.6)),
    want: [asked({ inList: false })],
  },
  {
    name: "row 22 (ID the same, email different): saved and said with a small move",
    held: [m("A", "y,-,7001", 12.4)],
    lines: rows(l("x,-,7001", 12.6)),
    want: [member("A", { said: true })],
  },
  {
    name: "row 22 with a move of 5.1: asked",
    held: [m("A", "y,-,7001", 12.4)],
    lines: rows(l("x,-,7001", 17.5)),
    want: [asked({ inList: false })],
  },

  // ── H06 and its limit (QA's condition 3) ─────────────────────────────────────────────────────────────────────────
  {
    holds: true,
    name: "H06: one active and one inactive Tom, one row known by name: the active one, the inactive as he was",
    held: [m("A", "-,-,-", 12.4), m("B", "-,-,-", 14.0, { active: false })],
    lines: rows(l("-,-,-", 12.6)),
    want: [member("A")],
  },
  {
    name: "H06 limit: the same two Toms and two rows: neither changed, nobody added",
    held: [m("A", "-,-,-", 12.4), m("B", "-,-,-", 14.0, { active: false })],
    lines: rows(l("-,-,-", 12.6), l("-,-,-", 14.1)),
    want: [open(), open()],
  },
  {
    name: "H10: one inactive Tom, one row by name alone: unchanged",
    held: [m("A", "-,-,-", 12.4, { active: false })],
    lines: rows(l("-,-,-", 21.4)),
    want: [{ is: ["unchanged"], id: "A" }],
  },
  {
    name: "H11: an inactive Tom on his own email: corrected, and said",
    held: [m("A", "x,-,-", 12.4, { active: false })],
    lines: rows(l("x,-,-", 12.6)),
    want: [member("A", { said: true })],
  },
  {
    holds: true,
    name: "H12: a guest's record is not a member",
    held: [m("G", "-,-,-", 12.4, { guestOnly: true })],
    lines: rows(l("-,-,-", 8.2)),
    want: [added({ not: ["G"] })],
  },

  // ── QA section 3 ─────────────────────────────────────────────────────────────────────────────────────────────────
  {
    holds: true,
    name: "3.1 (A01): two Toms stored by the first import, the same file again: each his own, nothing said",
    held: [m("A", "-,-,-", 8.2), m("B", "-,-,-", 21.4)],
    lines: rows(l("-,-,-", 8.2), l("-,-,-", 21.4)),
    want: [member("A", { quiet: true }), member("B", { quiet: true })],
  },
  {
    name: "3.1 (H02): one Tom held; his own row and another: his unchanged, the other added beside him",
    held: [m("A", "-,-,-", 8.2)],
    lines: rows(l("-,-,-", 8.2), l("-,-,-", 21.4)),
    want: [member("A", { quiet: true }), added({ beside: ["A"] })],
  },
  {
    name: "3.3: A (-, 101), B (-, -); rows (x, 101, 12.0) and (x, -, 13.5): the second is asked, never B's",
    held: [m("A", "-,101,-", 12.4), m("B", "-,-,-", 14.0)],
    lines: rows(l("x,101,-", 12.0), l("x,-,-", 13.5)),
    want: [{ is: ["member", "waits", "ask"], not: ["B"] }, open({ not: ["B"] })],
  },
  {
    name: "3.4 (F with two people): A (x, 101, 7001), B (-, 102, -); the father's ID copied onto the son's row: both asked, 'two people' offered",
    held: [m("A", "x,101,7001", 12.4), m("B", "-,102,-", 14.0)],
    lines: rows(l("x,101,7001", 12.4), l("-,102,7001", 14.1)),
    want: [asked({ offers: ["two-people"] }), asked({ offers: ["two-people"] })],
  },
  {
    name: "F: one member on two rows, old number and new, both with his ID: which row is asked, nobody added",
    held: [m("A", "-,101,7001", 12.4)],
    lines: rows(l("-,205,7001", 12.0), l("-,101,7001", 12.4)),
    want: [asked({ offers: ["two-people"] }), asked({ offers: ["two-people"] })],
  },
  {
    name: "F, two rows that differ in nothing but the handicap: one person, the later row used",
    held: [m("A", "-,101,7001", 12.4)],
    lines: rows(l("-,101,7001", 12.0), l("-,-,7001", 12.2)),
    want: [again, member("A")],
    usedRow: 3,
  },
  {
    name: "C: Tom (x, 101) by his number on one row and by his email on another; a second Tom (-, 102): the email row is asked, 'same as row 2' offered",
    held: [m("T1", "x,101,-", 12.4), m("T2", "-,102,-", 14.0)],
    lines: rows(l("-,101,-", 12.0), l("x,-,-", 13.0)),
    want: [{ is: ["member", "waits"], not: ["T2"] }, asked({ not: ["T2"], offers: [{ sameAsRow: 2 }] })],
  },
  {
    name: "D: the second Tom has neither email nor number: both rows asked, neither Tom changed",
    held: [m("T1", "x,101,-", 12.4), m("T2", "-,-,-", 14.0)],
    lines: rows(l("-,101,-", 12.6), l("x,-,-", 12.8)),
    want: [open(), open()],
  },
  {
    name: "Q2 (prototype case 138): A (-, -, 7001), B (x, 101, -); the row (x, 101, 7001) is asked",
    held: [m("A", "-,-,7001", 12.4), m("B", "x,101,-", 14.0)],
    lines: rows(l("x,101,7001", 12.6)),
    want: [asked()],
  },
  {
    name: "Q3: his own row exactly as held and a son joining on a new number: no question",
    held: [m("A", "-,101,-", 12.4)],
    lines: rows(l("-,101,-", 12.4), l("-,205,-", 20.0)),
    want: [member("A", { quiet: true }), added({ beside: ["A"] })],
  },
  {
    name: "Q3: his handicap moved and a namesake joins on a new number: asked, nobody added yet",
    held: [m("A", "-,101,-", 12.4)],
    lines: rows(l("-,101,-", 13.0), l("-,205,-", 20.0)),
    want: [{ is: ["member", "waits", "ask"] }, open()],
  },
  {
    name: "design step 8: (x, 101, 7001) held; rows (-, 101, -) and (x, 205, 7001): the second waits, it is not saved alone",
    held: [m("A", "x,101,7001", 12.4)],
    lines: rows(l("-,101,-", 12.0), l("x,205,7001", 12.2)),
    want: [open(), open()],
  },

  // ── The name (ruling 4a) ─────────────────────────────────────────────────────────────────────────────────────────
  {
    name: "4a: a member who married, the same ID: asked",
    held: [m("AH", "-,-,7001", 15.0, { name: ANN_HALE })],
    lines: rows(l("-,-,7001", 15.2, { name: ANN_DOYLE })),
    want: [asked({ offers: [{ member: "AH" }] })],
  },
  {
    name: "4a: a member who married, the same number: asked",
    held: [m("AH", "-,301,-", 15.0, { name: ANN_HALE })],
    lines: rows(l("-,301,-", 15.2, { name: ANN_DOYLE })),
    want: [asked({ offers: [{ member: "AH" }] })],
  },
  {
    name: "H16: the same email and first name, a new surname: renamed, and said",
    held: [m("AH", "a,-,-", 15.0, { name: ANN_HALE })],
    lines: rows(l("a,-,-", 15.2, { name: ANN_DOYLE })),
    want: [member("AH", { said: true })],
  },
  {
    holds: true,
    name: "F4: the same email and first name, a new surname, another number: somebody new",
    held: [m("AH", "a,301,-", 15.0, { name: ANN_HALE })],
    lines: rows(l("a,302,-", 15.2, { name: ANN_DOYLE })),
    want: [added()],
  },
  {
    holds: true,
    name: "4a: another first name with the same ID is always somebody new, and said",
    held: [m("RH", "-,-,7001", 12.0, { name: ROBERT })],
    lines: rows(l("-,-,7001", 12.2, { name: BOB })),
    want: [added({ not: ["RH"] })],
  },

  // ── Repeats, refusals, the size of one name ───────────────────────────────────────────────────────────────────────
  {
    holds: true,
    name: "S16: the same row twice, word for word, nobody held: one person",
    held: [],
    lines: rows(l("-,-,-", 8.2), l("-,-,-", 8.2)),
    want: [added(), again],
  },
  {
    name: "S16 with him held, a far move: one person, by name alone, said",
    held: [m("A", "-,-,-", 12.4)],
    lines: rows(l("-,-,-", 21.4), l("-,-,-", 21.4)),
    want: [member("A", { said: true }), again],
  },
  {
    name: "T03: a row refused for its email still counts as one of the name, so the other is not saved by name alone",
    held: [m("A", "-,-,-", 8.2)],
    lines: rows(l("zz-tom(at)example,-,-", 8.2, { refused: true }), l("-,-,-", 21.4)),
    want: [{ is: ["ask", "waits", "member", "again", "new"] }, open({ not: ["A"] })],
  },
  {
    name: "more than 20 rows of one name: every row of it is asked, none is paired",
    held: [],
    lines: rows(...Array.from({ length: 21 }, (_, i) => l(`-,${500 + i},-`, 10 + i / 10))),
    want: Array.from({ length: 21 }, () => asked()),
  },
  {
    holds: true,
    name: "CONTROL: exactly 20 rows of one name, each its own number: twenty people",
    held: [],
    lines: rows(...Array.from({ length: 20 }, (_, i) => l(`-,${500 + i},-`, 10 + i / 10))),
    want: Array.from({ length: 20 }, () => added()),
  },
];

export function wrongWith(got: Answer, want: RowWant, c: Typed, i: number): string[] {
  const out: string[] = [];
  const shown = got.is === "other" ? `"${got.was}"` : got.is;
  if (!want.is.includes(got.is)) return [`is ${shown}, not ${want.is.join(" or ")}`];
  if (want.id && (got.is === "member" || got.is === "unchanged") && got.id !== want.id) out.push(`${got.is} ${got.id}, not ${want.id}`);
  if (want.not && (got.is === "member" || got.is === "unchanged") && want.not.includes(got.id)) out.push(`saved on ${got.id}`);
  if (got.is === "ask") {
    if (want.inList !== undefined && got.inList !== want.inList) out.push(want.inList ? "asked by itself, not in the list question" : "put in the list question");
    for (const o of want.offers ?? []) {
      const has = got.couldBe.some((c2) => JSON.stringify(c2) === JSON.stringify(o));
      if (!has) out.push(`${JSON.stringify(o)} is not among the choices ${JSON.stringify(got.couldBe)}`);
    }
  }
  if (got.is === "member") {
    if (want.said && got.said === 0) out.push("saved and nothing said");
    if (want.quiet && got.said > 0) out.push("what the club holds already, and something is said");
    if (want.by && got.by !== want.by) out.push(`known by ${got.by || "nothing"}, not ${want.by}`);
  }
  if (got.is === "new") for (const b of want.beside ?? []) if (!got.beside.includes(b)) out.push(`added without naming ${b} beside it`);
  if (got.is === "again" && c.usedRow !== undefined && got.row !== c.usedRow) out.push(`left out for row ${got.row}, not for row ${c.usedRow}`);
  if (c.usedRow !== undefined && c.lines[i].row === c.usedRow && got.is === "again") out.push("the later row is the one left out");
  return out;
}

