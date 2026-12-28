import { describe, it, expect } from "vitest";
import { delimiterOf, splitCsvLine, parseCsv, handicapCell, tooManyValues, doubledColumns, nameFrom, commaInHandicap, saidCell, emailCell, handicapIdCell, memberNumberCell } from "@/lib/csv";
import { parseHandicapInput } from "@/lib/domain/registration-intake";
import { commaHandicapsSay, commaLine, inOneLine, lineSaid, linesSaid, tooManyValuesSay, unreadFiguresSay, type LineSaid } from "@/lib/domain/left-out-words";

/**
 * A MEMBER OR ENTRY FILE AS A CLUB REALLY HAS IT (K4-A, row N2; Golf Product Lead rulings of 27 Dec 2026, nos. 8, 9 and 10).
 *
 * A club system in Germany writes `Name;Email;Handicap` and a paste out of a spreadsheet is separated by tabs. The whole heading line
 * was read as one column and the secretary was told there is no Name column. A handicap the reader could not make out was dropped
 * without a word, and the member played off scratch or was asked at the desk. Two columns for one fact kept the first and said nothing.
 *
 * Every expectation here is worked by hand, from the file as written and from the Rules of Handicapping's range (a maximum of 54.0;
 * the app's own lower limit is plus 10), never by asking the code. The cases are numbered as the design numbers them (1 to 16; 17 to 19
 * are on real rows, in `import-names-what-it-could-not-read.audit.test.ts`).
 */

const table = (csv: string) => parseCsv(csv)!;
/** The handicap of each row, as the importers read it: the cell through the one reader. */
const figures = (csv: string) => {
  const t = table(csv);
  return t.rows.map((row) => parseHandicapInput(handicapCell(t, row)));
};
const read = (value: number) => ({ ok: true, value, source: "manual" });
const NONE = { ok: true, value: 0, source: "none" };

describe("which character separates the cells: asked of the heading line, once", () => {
  it("case 1: semicolons. Two in the heading and no comma, so three cells, and 12,4 is twelve and four tenths", () => {
    const t = table("Name;Email;Handicap\nzz-Ann;ann@example.invalid;12,4");
    expect(t.delimiter).toBe(";");
    expect(t.columns).toEqual(["name", "email", "handicap"]);
    expect(t.rows).toEqual([["zz-Ann", "ann@example.invalid", "12,4"]]);
    expect(figures("Name;Email;Handicap\nzz-Ann;ann@example.invalid;12,4")).toEqual([read(12.4)]);
  });

  it("case 2: the same file with tabs is the same member", () => {
    const t = table("Name\tEmail\tHandicap\nzz-Ann\tann@example.invalid\t12,4");
    expect(t.delimiter).toBe("\t");
    expect(t.columns).toEqual(["name", "email", "handicap"]);
    expect(t.rows).toEqual([["zz-Ann", "ann@example.invalid", "12,4"]]);
  });

  it("case 4: in a comma file the quotes hold the cell, and it is 12.4", () => {
    const csv = 'Name,Email,Handicap\nzz-Bea,bea@example.invalid,"12,4"';
    expect(table(csv).delimiter).toBe(",");
    expect(table(csv).rows).toEqual([["zz-Bea", "bea@example.invalid", "12,4"]]);
    expect(figures(csv)).toEqual([read(12.4)]);
  });

  it("case 5: counted outside quotes. A semicolon inside a quoted heading is not a third", () => {
    const heading = '"Name; first and last";Email;Handicap';
    expect(delimiterOf(heading)).toBe(";");
    const t = table(`${heading}\nzz-Ann;ann@example.invalid;12,4`);
    expect(t.headers).toEqual(["Name; first and last", "Email", "Handicap"]);
    expect(t.rows[0]).toHaveLength(3);
    // The other way round: three commas inside quotes and two semicolons outside is still semicolons.
    expect(delimiterOf('"a,b,c,d";Email;Handicap')).toBe(";");
    // A doubled quote inside a quoted heading does not close it.
    expect(delimiterOf('"Name ""as; written; here; x""",Email,Handicap')).toBe(",");
  });

  it("case 6: one of each is a tie, and a tie is the comma, as today", () => {
    expect(delimiterOf("Name,Email;Handicap")).toBe(",");
    const t = table("Name,Email;Handicap\nzz-Ann,ann@example.invalid;12.4");
    expect(t.columns).toEqual(["name", null]);
    expect(t.headers).toEqual(["Name", "Email;Handicap"]);
    // A tie between the two new ones, with no comma at all, is the comma too: nothing is guessed.
    expect(delimiterOf("Name;Email\tHandicap")).toBe(",");
  });

  it("the most wins, whichever it is; a file of one column has none and is read as today", () => {
    expect(delimiterOf("Name,Email,Handicap")).toBe(",");
    expect(delimiterOf("Last, first;Email;Handicap")).toBe(";");
    expect(delimiterOf("Name\tEmail\tHandicap;Index")).toBe("\t");
    expect(delimiterOf("Name")).toBe(",");
    expect(delimiterOf("")).toBe(",");
    expect(table("Name\nzz-Ann").rows).toEqual([["zz-Ann"]]);
  });

  it("the heading decides, never a row: a comma file whose first row is full of semicolons stays a comma file", () => {
    const t = table("Name,Notes\nzz-Ann,a;b;c;d;e");
    expect(t.delimiter).toBe(",");
    expect(t.rows).toEqual([["zz-Ann", "a;b;c;d;e"]]);
    // And a semicolon file keeps a comma inside a cell: a name written "Hale, Tom" is one cell.
    expect(table("Name;Handicap\nHale, zz-Tom;12,4").rows).toEqual([["Hale, zz-Tom", "12,4"]]);
  });

  it("the splitter is told the character: it never decides for itself", () => {
    expect(splitCsvLine("a;b,c", ";")).toEqual(["a", "b,c"]);
    expect(splitCsvLine("a;b,c", ",")).toEqual(["a;b", "c"]);
    expect(splitCsvLine('a\t"b\tc"\td', "\t")).toEqual(["a", "b\tc", "d"]);
  });

  it("a byte-order mark on a semicolon file from a spreadsheet is not part of the first heading", () => {
    const t = table("\uFEFFName;Handicap\nzz-Ann;12,4");
    expect(t.delimiter).toBe(";");
    expect(t.columns).toEqual(["name", "handicap"]);
    expect(t.headers).toEqual(["Name", "Handicap"]);
  });

  it("case 7: a file of nothing is no table, and a heading with no rows is a table of none, as today", () => {
    expect(parseCsv("")).toBeNull();
    expect(parseCsv("\n\n  \n")).toBeNull();
    expect(table("Name;Email;Handicap\n").rows).toEqual([]);
    expect(table("Name,Email,Handicap").rows).toEqual([]);
  });
});

describe("case 3: a handicap written 12,4 in a comma file, not quoted (ruling 8)", () => {
  it("four values under three headings: it cannot be told from a fourth column, so the line is one with too many values", () => {
    const t = table('Name,Email,Handicap\nzz-Bea,bea@example.invalid,12,4\nzz-Cal,cal@example.invalid,"12,4"\nzz-Dan,dan@example.invalid');
    expect(t.rows.map((row) => tooManyValues(t, row))).toEqual([true, false, false]);
    expect(nameFrom(t, t.rows[0])).toBe("zz-Bea");
  });

  it("empty cells at the end of a line are not values: a spreadsheet writes them after the last column", () => {
    const t = table("Name;Email;Handicap\nzz-Ann;ann@example.invalid;12,4;;;\nzz-Bea;bea@example.invalid;9,1;;x");
    expect(t.rows.map((row) => tooManyValues(t, row))).toEqual([false, true]);
  });

  it("the ruled words: one, two, and more than five", () => {
    const TAIL = 'If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, then import';
    const NOTE = 'If a line has a tick or a note to the right of the table, give that column a heading or clear it.';
    expect(tooManyValuesSay(linesSaid([lineSaid(0, "zz-Bea")])!, "import")).toBe(
      `1 line was left out because it has more values than headings: line 2 (zz-Bea). ${TAIL} that line again. ${NOTE}`,
    );
    expect(tooManyValuesSay(linesSaid([lineSaid(0, "zz-Bea"), lineSaid(5, "zz-Cal")])!, "import")).toBe(
      `2 lines were left out because they have more values than headings: line 2 (zz-Bea) and line 7 (zz-Cal). ${TAIL} those lines again. ${NOTE}`,
    );
    const seven = linesSaid(["A", "B", "C", "D", "E", "F", "G"].map((n, i) => lineSaid(i, `zz-${n}`)))!;
    expect(seven).toMatchObject({ count: 7 });
    expect(seven.first).toHaveLength(5);
    expect(tooManyValuesSay(seven, "import")).toBe(
      `7 lines were left out because they have more values than headings: line 2 (zz-A), line 3 (zz-B), line 4 (zz-C), line 5 (zz-D), line 6 (zz-E) and 2 more. ${TAIL} those lines again. ${NOTE}`,
    );
    // A line with no name in it is still named, by its number.
    expect(tooManyValuesSay(linesSaid([lineSaid(3, "")])!, "import")).toContain("line 5. If a handicap");
  });

  it("at Check the list nothing has been left out yet, and it says so", () => {
    expect(tooManyValuesSay(linesSaid([lineSaid(0, "zz-Bea")])!, "check")).toBe(
      '1 line will be left out because it has more values than headings: line 2 (zz-Bea). If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, then choose the file again. If a line has a tick or a note to the right of the table, give that column a heading or clear it.',
    );
  });
});

describe("a handicap cell, read by the one reader (cases 8 to 13; ruling 9)", () => {
  const cells = (...written: string[]) => figures(["Name;Handicap", ...written.map((w, i) => `zz-P${i};${w}`)].join("\n"));

  it("case 8: 12..4 is not a number", () => {
    expect(cells("12..4")).toMatchObject([{ ok: false, why: "not-a-number" }]);
  });

  it("case 9: 54.1 is above the Rules' maximum of 54.0", () => {
    expect(cells("54.1")).toMatchObject([{ ok: false, why: "out-of-range" }]);
  });

  it("case 10: the two edges are inside. 54.0 is 54, and +10 is plus ten, held as ten BELOW scratch", () => {
    expect(cells("54.0", "+10", "+10,1")).toMatchObject([read(54), read(-10), { ok: false, why: "out-of-range" }]);
  });

  it("case 11: +2.4 is a plus handicap, he GIVES strokes: never 2.4", () => {
    expect(cells("+2.4", "+2,4")).toEqual([read(-2.4), read(-2.4)]);
  });

  it("case 12: a blank and N/A give nothing, so nothing was lost and nothing is named", () => {
    expect(cells("", "N/A", "n/a", "-", "none")).toEqual([NONE, NONE, NONE, NONE, NONE]);
    // No handicap column at all is the same.
    const bare = table("Name\nzz-Ann");
    expect(parseHandicapInput(handicapCell(bare, bare.rows[0]))).toEqual(NONE);
  });

  it("case 13: 0 and 0.0 are scratch; Scr, scr. and scratch are words, and a word never becomes strokes", () => {
    expect(cells("0", "0.0", "0,0")).toEqual([read(0), read(0), read(0)]);
    expect(cells("Scr", "scr.", "scratch", "SCR")).toMatchObject([
      { ok: false, why: "not-a-number" },
      { ok: false, why: "not-a-number" },
      { ok: false, why: "not-a-number" },
      { ok: false, why: "not-a-number" },
    ]);
  });

  it("where Handicap is N/A down the column and Index holds the figure, the figure is read", () => {
    const t = table("Name;Handicap;Index\nzz-Ann;N/A;12,4");
    expect(parseHandicapInput(handicapCell(t, t.rows[0]))).toEqual(read(12.4));
  });
});

describe("a handicap that could not be read is named, in one sentence (case 14)", () => {
  const cal: LineSaid = lineSaid(3, "zz-Cal", "12..4");

  it("one, on Members: its line as a spreadsheet numbers it, the name, and the cell as it was written", () => {
    expect(cal).toEqual({ line: 5, name: "zz-Cal", cell: "12..4" });
    expect(inOneLine(unreadFiguresSay(linesSaid([cal])!, "members"))).toBe(
      '1 handicap could not be read and was left blank: line 5, zz-Cal ("12..4"). Type it on Members.',
    );
  });

  it("the entry list sends her to Entries, and Check the list says what WILL happen", () => {
    expect(inOneLine(unreadFiguresSay(linesSaid([lineSaid(4, "zz-Dan", "Scr")])!, "entries"))).toBe(
      '1 handicap could not be read and was left blank: line 6, zz-Dan ("Scr"). Type it on Entries.',
    );
    expect(inOneLine(unreadFiguresSay(linesSaid([cal, lineSaid(4, "zz-Dan", "Scr")])!, "check"))).toBe(
      '2 handicaps cannot be read and will be left blank: line 5, zz-Cal ("12..4"), line 6, zz-Dan ("Scr"). Correct them in the file, or type them on Entries after the import.',
    );
  });

  it("six: the first five by line and name, then and 1 more. One sentence, not six", () => {
    const six = linesSaid(["A", "B", "C", "D", "E", "F"].map((n, i) => lineSaid(i, `zz-${n}`, `x${i}`)))!;
    expect(six.count).toBe(6);
    expect(six.first.map((l) => l.line)).toEqual([2, 3, 4, 5, 6]);
    const say = unreadFiguresSay(six, "members");
    expect(say.names).toHaveLength(5);
    expect(inOneLine(say)).toBe(
      '6 handicaps could not be read and were left blank: line 2, zz-A ("x0"), line 3, zz-B ("x1"), line 4, zz-C ("x2"), line 5, zz-D ("x3"), line 6, zz-E ("x4") and 1 more. Type them on Members.',
    );
  });

  it("none is nothing to say; and a cell is given back as text, and only so much of it", () => {
    expect(linesSaid([])).toBeUndefined();
    const long = lineSaid(0, `zz-${"n".repeat(200)}`, `<b>${"9".repeat(200)}</b>`);
    expect(long.cell).toBe(`<b>${"9".repeat(17)}…`);
    expect(long.cell.length).toBe(21);
    expect(long.name.length).toBe(81);
    expect(long.name.endsWith("…")).toBe(true);
  });
});

describe("one fact in two columns (cases 15 and 16; ruling 10)", () => {
  const REFUSED =
    'The columns "Phone" and "Mobile" both give a phone number, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.';

  it("case 15: Phone and Mobile, cells that disagree: refused, both headings named as the file wrote them", () => {
    expect(doubledColumns(table("Name,Phone,Mobile\nzz-Tom,07700 900111,07700 900222"))).toEqual({ refusal: REFUSED, said: [] });
  });

  it("Mobile filled in one row of forty: refused. Both filled and the same in every row: refused. One rule", () => {
    const forty = ["Name;Phone;Mobile", ...Array.from({ length: 40 }, (_, i) => `zz-P${i};07700 9001${String(i).padStart(2, "0")};${i === 17 ? "07700 900999" : ""}`)].join("\n");
    expect(doubledColumns(table(forty)).refusal).toBe(REFUSED);
    // Even where the one row that fills Mobile leaves Phone blank: both columns hold something, so she deletes one.
    expect(doubledColumns(table("Name,Phone,Mobile\nzz-Ann,07700 900111,\nzz-Bea,,07700 900222")).refusal).toBe(REFUSED);
    expect(doubledColumns(table("Name,Phone,Mobile\nzz-Tom,07700 900111,07700 900111")).refusal).toBe(REFUSED);
  });

  it("case 16: Mobile empty in every row: read, not refused, and said", () => {
    const forty = ["Name,Phone,Mobile", ...Array.from({ length: 40 }, (_, i) => `zz-P${i},07700 9001${String(i).padStart(2, "0")},`)].join("\n");
    expect(doubledColumns(table(forty))).toEqual({ refusal: null, said: ["Mobile has nothing in it, so Phone was used."] });
    // The first of the two is the empty one: the same, the other way round. N/A down a column is nothing in it.
    expect(doubledColumns(table("Name,Phone,Mobile\nzz-Ann,N/A,07700 900222\nzz-Bea,,07700 900333"))).toEqual({
      refusal: null,
      said: ["Phone has nothing in it, so Mobile was used."],
    });
  });

  it("three columns: the two that hold something are named in the refusal; two empty beside one are said together", () => {
    expect(doubledColumns(table("Name,Phone,Mobile,Cell\nzz-Tom,07700 900111,,07700 900222")).refusal).toBe(
      'The columns "Phone" and "Cell" both give a phone number, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.',
    );
    expect(doubledColumns(table("Name,Phone,Mobile,Cell\nzz-Tom,,,07700 900222")).said).toEqual(["Phone and Mobile have nothing in them, so Cell was used."]);
    expect(doubledColumns(table("Name,Phone,Mobile,Cell\nzz-Tom,1,2,3")).refusal).toContain('The columns "Phone", "Mobile" and "Cell" all give a phone number,');
  });

  it("an email, a handicap and a handicap ID are the same rule, each in its own words", () => {
    expect(doubledColumns(table("Name,Email,E-mail\nzz-Tom,t@example.invalid,x@example.invalid")).refusal).toContain('"Email" and "E-mail" both give an email address,');
    expect(doubledColumns(table("Name,Handicap,Index\nzz-Tom,12,14.2")).refusal).toContain('"Handicap" and "Index" both give a handicap,');
    expect(doubledColumns(table("Name,GHIN,Handicap ID\nzz-Tom,7001,7002")).refusal).toContain('"GHIN" and "Handicap ID" both give a handicap ID,');
  });

  it("both empty: nothing was used, so nothing is said. No doubled column: nothing", () => {
    expect(doubledColumns(table("Name,Phone,Mobile\nzz-Tom,,"))).toEqual({ refusal: null, said: [] });
    expect(doubledColumns(table("Name,Phone,Email\nzz-Tom,07700 900111,t@example.invalid"))).toEqual({ refusal: null, said: [] });
  });

  it("other doubled headings are left to the reader, as club exports carry them", () => {
    // "Member" is a name heading; a Y/N column under it beside "Name" imports correctly today, and is never refused. Since 28 Dec it
    // is said which of the two was used for names. Membership beside Category decides no strokes and reaches nobody: nothing.
    expect(doubledColumns(table("Name,Member,Email\nzz-Tom Example,Y,t@example.invalid"))).toEqual({
      refusal: null,
      said: ['"Name" was used for names. "Member" was not read as a name.'],
    });
    expect(doubledColumns(table("Name,Membership,Category\nzz-Tom,Full,Member"))).toEqual({ refusal: null, said: [] });
  });

  it("a heading is given back as text, and only so much of it", () => {
    const t = table("Name,Phone,Mobile\nzz-Tom,1,2");
    expect(doubledColumns(t).refusal).not.toBeNull();
    // A heading the matcher knows is never long, so the cap is asked of the function that makes the words.
    const wide = { ...t, headers: ["Name", "P".repeat(200), "Mobile"] };
    expect(doubledColumns(wide).refusal).toContain(`"${"P".repeat(40)}…" and "Mobile"`);
  });
});

/**
 * THE COLUMNS THAT DECIDE STROKES OR SAY WHO SHE IS ARE NEVER GUESSED EITHER (Golf Product Lead, 28 Dec 2026, b, no. 2). A tee picked
 * from the wrong column is a whole field's worth of wrong strokes with nothing said. Each expectation is the ruling's own hard case,
 * with the sentence written out by hand: ruling 10's words, and "a tee", "a member number", "a gender" for the fact.
 */
describe("a tee, a member number or a gender in two columns (ruling of 28 Dec, b, no. 2)", () => {
  const refused = (a: string, b: string, what: string) =>
    `The columns "${a}" and "${b}" both give ${what}, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.`;
  /** Forty lines, zz-Bea first, each line made by `cells` from its place in the file. */
  const forty = (heading: string, cells: (i: number) => string) =>
    table([heading, ...Array.from({ length: 40 }, (_, i) => `${i === 0 ? "zz-Bea" : `zz-P${i}`},${cells(i)}`)].join("\n"));

  it("Tee and Preferred tee, White in one and Red in the other: refused, nothing imported, both headings named", () => {
    expect(doubledColumns(table("Name,Tee,Preferred tee\nzz-Bea,White,Red"))).toEqual({ refusal: refused("Tee", "Preferred tee", "a tee"), said: [] });
  });

  it("Tee beside a Default tee that is empty in all forty lines: read, said, and zz-Bea is on White", () => {
    const t = forty("Name,Tee,Default tee", (i) => `${i % 2 ? "Yellow" : "White"},`);
    expect(doubledColumns(t)).toEqual({ refusal: null, said: ["Default tee has nothing in it, so Tee was used."] });
    expect(saidCell(t, t.rows[0], "preferredTee")).toBe("White");
  });

  it("Member number beside a Member ID filled in one line of forty: refused, both headings named", () => {
    // The eighth person (i = 7, line 9 of the file: the heading is line 1) holds 0412 in one column and 9001 in the other. Every other Member ID is empty.
    const t = forty("Name,Member number,Member ID", (i) => `${String(405 + i).padStart(4, "0")},${i === 7 ? "9001" : ""}`);
    expect(t.rows[7]).toEqual(["zz-P7", "0412", "9001"]);
    expect(doubledColumns(t)).toEqual({ refusal: refused("Member number", "Member ID", "a member number"), said: [] });
    // CONTROL: without that one cell the same file is read, and the number is the first column's.
    const one = forty("Name,Member number,Member ID", (i) => `${String(405 + i).padStart(4, "0")},`);
    expect(doubledColumns(one)).toEqual({ refusal: null, said: ["Member ID has nothing in it, so Member number was used."] });
    expect(memberNumberCell(one, one.rows[7])).toBe("0412");
  });

  it("Gender and Sex, both filled: refused in its own words; one of them N/A down the file: read and said", () => {
    expect(doubledColumns(table("Name,Gender,Sex\nzz-Bea,F,Female\nzz-Cal,M,Male")).refusal).toBe(refused("Gender", "Sex", "a gender"));
    expect(doubledColumns(table("Name,Gender,Sex\nzz-Bea,N/A,Female\nzz-Cal,,Male"))).toEqual({ refusal: null, said: ["Gender has nothing in it, so Sex was used."] });
  });

  it("Name beside Member with Yes and No under it: read as today, zz-Bea is named zz-Bea, and the line said names both headings", () => {
    const t = table("Name,Member\nzz-Bea,Yes\nzz-Cal,No");
    expect(doubledColumns(t)).toEqual({ refusal: null, said: ['"Name" was used for names. "Member" was not read as a name.'] });
    expect(t.rows.map((row) => nameFrom(t, row))).toEqual(["zz-Bea", "zz-Cal"]);
  });

  it("three name columns that all hold something are said together; a second name column with nothing in it says nothing", () => {
    expect(doubledColumns(table("Name,Member,Player\nzz-Bea,Yes,B")).said).toEqual(['"Name" was used for names. "Member" and "Player" were not read as names.']);
    expect(doubledColumns(table("Name,Member\nzz-Bea,\nzz-Cal,"))).toEqual({ refusal: null, said: [] });
  });
});

/**
 * A HANDICAP ID COLUMN OF ZEROS HOLDS NO ID (Golf Product Lead, 28 Dec 2026, b, no. 4). "Holds anything" is asked of the ID's own
 * reader (`idKey`) for the handicap ID columns only: a handicap of 0 is scratch, and a phone of 0 is as it was.
 */
describe("a handicap ID column of zeros beside another (ruling of 28 Dec, b, no. 4)", () => {
  const REFUSED =
    'The columns "GHIN" and "Handicap ID" both give a handicap ID, so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.';
  const forty = (ghin: (i: number) => string, id: (i: number) => string) =>
    table(["Name,GHIN,Handicap ID", ...Array.from({ length: 40 }, (_, i) => `zz-P${i},${ghin(i)},${id(i)}`)].join("\n"));

  it("GHIN is 0 in all forty lines and Handicap ID is filled: read, and said in ruling 10's words", () => {
    const t = forty(() => "0", (i) => String(7000001 + i));
    expect(doubledColumns(t)).toEqual({ refusal: null, said: ["GHIN has nothing in it, so Handicap ID was used."] });
    // The fourth line's ID is the filled column's: 7000001 + 3.
    expect(handicapIdCell(t, t.rows[3])).toBe("7000004");
  });

  it("GHIN is 0 in thirty-nine lines and 1234567 in one: refused, both headings named", () => {
    expect(doubledColumns(forty((i) => (i === 21 ? "1234567" : "0"), (i) => String(7000001 + i)))).toEqual({ refusal: REFUSED, said: [] });
  });

  it("GHIN is 0000000 in every line and Handicap ID is empty in every line: read, nobody is given an ID, nothing is said", () => {
    const t = forty(() => "0000000", () => "");
    expect(doubledColumns(t)).toEqual({ refusal: null, said: [] });
    expect(t.rows.map((row) => handicapIdCell(t, row)).filter(Boolean)).toEqual([]);
  });

  it("only the ID: a handicap of 0 is scratch and holds something, and a phone of 0 is as it was", () => {
    expect(doubledColumns(table("Name,Handicap,Index\nzz-Tom,0,14.2")).refusal).toContain('"Handicap" and "Index" both give a handicap,');
    expect(doubledColumns(table("Name,Phone,Mobile\nzz-Tom,0,07700 900222")).refusal).toContain('"Phone" and "Mobile" both give a phone number,');
  });
});

/**
 * 12,4 NOT QUOTED IN A COMMA FILE, ON A LINE THAT IS NOT TOO LONG (Golf Product Lead, 28 Dec 2026, a, no. 5). `zz-Bea,12,4,` under
 * Name, Handicap, Phone is three values, so it was read: 12 for her 12.4, and a phone of "4". By hand, from the ruling:
 *   under Email or Phone        a lone digit is never either: no handicap, no such phone or email, and she is named (SURE)
 *   under any other heading,    read as today, 12, and named to be checked (NOT SURE)
 *   on a line with an empty last cell or shorter than the headings
 *   anything else               read as today, and nothing is said
 */
describe("12,4 not quoted in a comma file, on a line that is not too long (ruling of 28 Dec, a, no. 5)", () => {
  const first = (csv: string) => {
    const t = table(csv);
    return { t, row: t.rows[0], found: commaInHandicap(t, t.rows[0]) };
  };

  it("under Phone: sure. No handicap is read, no phone of 4, and the line is not one with too many values", () => {
    const { t, row, found } = first("Name,Handicap,Phone\nzz-Bea,12,4,");
    expect(found).toEqual({ at: 1, read: "12", next: "4", sure: true });
    expect(tooManyValues(t, row)).toBe(false);
    expect([parseHandicapInput(handicapCell(t, row)), saidCell(t, row, "phone"), nameFrom(t, row)]).toEqual([NONE, "", "zz-Bea"]);
  });

  it("under Email, on a line with no comma at its end: sure, and the address is a blank, never 4", () => {
    const { t, row, found } = first("Name,Handicap,Email\nzz-Bea,12,4\nzz-Cal,9,cal@example.invalid");
    expect(found).toEqual({ at: 1, read: "12", next: "4", sure: true });
    expect([handicapCell(t, row), emailCell(t, row)]).toEqual(["", ""]);
    // CONTROL: the next line is read whole.
    expect([commaInHandicap(t, t.rows[1]), handicapCell(t, t.rows[1]), emailCell(t, t.rows[1])]).toEqual([null, "9", "cal@example.invalid"]);
  });

  it("a plus handicap written +2,4 under Phone is the same case", () => {
    expect(first("Name,Handicap,Phone\nzz-Bea,+2,4,").found).toEqual({ at: 1, read: "+2", next: "4", sure: true });
  });

  it("under any other heading, with the last cell empty or the line short: not sure. Read as today, 12, and found to be named", () => {
    for (const line of ["zz-Bea,12,4,", "zz-Bea,12,4"]) {
      const { t, row, found } = first(`Name,Handicap,Tee,Email\n${line}`);
      expect(found, line).toEqual({ at: 1, read: "12", next: "4", sure: false });
      expect([parseHandicapInput(handicapCell(t, row)), saidCell(t, row, "preferredTee")], line).toEqual([read(12), "4"]);
    }
    // A heading the app does not know is "any other heading" too.
    expect(first("Name,Handicap,Locker,Email\nzz-Bea,12,4,").found).toEqual({ at: 1, read: "12", next: "4", sure: false });
  });

  it("anything else is read as today and nothing is found: a real phone, a full line, a figure with its tenths, two digits after it", () => {
    expect(first("Name,Handicap,Phone\nzz-Bea,12,0412345678").found).toBeNull();
    expect(first("Name,Handicap,Locker,Tee\nzz-Bea,12,4,White").found).toBeNull();
    expect(first("Name,Handicap,Phone\nzz-Bea,12.4,4,").found).toBeNull();
    expect(first("Name,Handicap,Locker,Email\nzz-Bea,12,41,").found).toBeNull();
    expect(first("Name,Handicap,Phone\nzz-Bea,,4,").found).toBeNull();
  });

  it("only in a comma file: with semicolons 12;4 is two cells that were meant, and 12,4 is one that is read as 12.4", () => {
    const { t, row, found } = first("Name;Handicap;Phone\nzz-Bea;12;4;");
    expect(found).toBeNull();
    expect([handicapCell(t, row), saidCell(t, row, "phone")]).toEqual(["12", "4"]);
    expect(figures("Name;Handicap;Phone\nzz-Bea;12,4;")).toEqual([read(12.4)]);
  });

  it("the ruled words: one left blank, one to check, each with its own line, name and figures", () => {
    expect(commaHandicapsSay([commaLine(0, "zz-Bea", { read: "12", next: "4", sure: true })])).toEqual([
      '1 handicap was left blank because it may be written with a comma: line 2 (zz-Bea), read as 12 with "4" in the next cell. If it is 12,4, put it in quotes ("12,4") or save the file with semicolons, then import that line again.',
    ]);
    expect(commaHandicapsSay([commaLine(0, "zz-Bea", { read: "12", next: "4", sure: false })])).toEqual([
      'Check 1 handicap: line 2 (zz-Bea) was read as 12, with "4" in the next cell. If it is 12,4, put it in quotes ("12,4") or save the file with semicolons, then import that line again.',
    ]);
    // The sixth data row is line 7, and it is told its own figures: 9,7, never somebody else's 12,4.
    expect(commaHandicapsSay([commaLine(5, "zz-Cal", { read: "9", next: "7", sure: true })])[0]).toContain('line 7 (zz-Cal), read as 9 with "7" in the next cell. If it is 9,7, put it in quotes ("9,7")');
    expect(commaHandicapsSay([])).toEqual([]);
  });

  it("more than five: the first five, then and N more; and the blank ones are said before the ones to check", () => {
    // Six left blank on lines 2 to 7, read as 10 to 15 with 1 to 6 after them; one to check on line 9.
    const six = Array.from({ length: 6 }, (_, i) => commaLine(i, `zz-P${i}`, { read: String(10 + i), next: String(i + 1), sure: true }));
    const said = commaHandicapsSay([...six, commaLine(7, "zz-Dee", { read: "20", next: "1", sure: false })]);
    expect(said).toEqual([
      '6 handicaps were left blank because they may be written with a comma: line 2 (zz-P0), read as 10 with "1" in the next cell; line 3 (zz-P1), read as 11 with "2" in the next cell; line 4 (zz-P2), read as 12 with "3" in the next cell; line 5 (zz-P3), read as 13 with "4" in the next cell; line 6 (zz-P4), read as 14 with "5" in the next cell and 1 more. If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, then import those lines again.',
      'Check 1 handicap: line 9 (zz-Dee) was read as 20, with "1" in the next cell. If it is 20,1, put it in quotes ("20,1") or save the file with semicolons, then import that line again.',
    ]);
  });
});
