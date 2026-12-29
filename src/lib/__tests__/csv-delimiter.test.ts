import { describe, it, expect } from "vitest";
import { delimiterOf, splitCsvLine, parseCsv, fileRefusal, runsOnLines, lineIs, linesNotPeople, namedOn, peopleIn, unusedHeadings, cell, type LineNo, handicapCell, tooManyValues, doubledColumns, nameFrom, commaInHandicap, saidCell, emailCell, handicapIdCell, memberNumberCell } from "@/lib/csv";
import { parseHandicapInput } from "@/lib/domain/registration-intake";
import { type BesideOne, besideOneSay, commaHandicapsSay, commaLine, emailNotAddedSay, emailsNotAdded, inOneLine, lineSaid, linesSaid, ignoredColumnsSay, inFieldSay, noMobileLines, noMobileSay, oneNumberSay, sameNumberLines, sameNumberSay, noNameSay, runsOnSay, tooManyValuesSay, totalsSay, unreadFiguresSay, type LineSaid } from "@/lib/domain/left-out-words";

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
/** A line's own number, as the reader gives it. */
const ln = (n: number) => n as LineNo;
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

/**
 * A QUOTE MARK IS A QUOTE MARK ONLY WHERE A CELL STARTS, AND A LINE HAS ITS OWN NUMBER (28 Dec 2026). By hand, from the files as
 * written: `5" putter` is a golfer's club and five inches, never the start of a cell, and everybody's figure is the one on their own line.
 */
describe("a quote mark opens a cell only at the cell's start", () => {
  it('5" putter in the notes is a letter: Ann plays off her own 10 and Ben, off 24, is not lost', () => {
    const t = table('Name,Notes,Handicap\nzz Ann,5" putter,10\nzz Ben,6" putter,24');
    expect(t.rows).toEqual([["zz Ann", '5" putter', "10"], ["zz Ben", '6" putter', "24"]]);
    expect(fileRefusal(t)).toBeNull();
    expect(runsOnLines(t)).toEqual([]);
  });

  it("a cell in quotes is read with spaces round it, a byte-order mark before it, and two marks inside it as one", () => {
    expect(table('Name,Notes,Handicap\nzz Ann,"5"" putter",10').rows).toEqual([["zz Ann", '5" putter', "10"]]);
    expect(table('Name,Notes,Handicap\nzz Ann, "a, b" ,10').rows).toEqual([["zz Ann", "a, b", "10"]]);
    expect(table('\uFEFF"Name","Handicap"\r\n"zz Ann","10"\r\n')).toMatchObject({ headers: ["Name", "Handicap"], rows: [["zz Ann", "10"]] });
  });

  it("a cell not closed at its end: no rows at all, and the line it opens on is said", () => {
    const REFUSED = (line: number) =>
      `Line ${line} has a quote mark (") that opens a cell and is not closed at its end, so nothing was imported: we cannot tell where the cell ends. Close it or take it out, and upload the file again.`;
    const unread = (csv: string) => {
      const t = table(csv);
      return [t.rows, t.lines, fileRefusal(t)];
    };
    // Never closed, on line 2.
    expect(unread('Name,Notes,Handicap\nzz Ann,"tall,10\nzz Ben,x,24')).toEqual([[], [], REFUSED(2)]);
    // Words after the mark that closes, on line 3.
    expect(unread('Name,Handicap\nzz Cal,9\n"zz Ann" Hale,10')).toEqual([[], [], REFUSED(3)]);
    // In the second cell of a record that began on line 2 and runs to line 3: the line the mark is on, not the record's.
    expect(unread('Name,Notes,Handicap\nzz Ann,"one\ntwo","tall')).toEqual([[], [], REFUSED(3)]);
    // In the heading itself, whatever character separates it: what stands before the mark says which.
    for (const c of [",", ";", "\t"]) expect(unread(`Name${c}"Handicap\nzz Ann${c}12`), JSON.stringify(c)).toEqual([[], [], REFUSED(1)]);
  });

  it("a letter lost before the file reached us: refused for a file of people, and its line is said; the same letters whole are read", () => {
    const t = table("Name,Handicap\n\nzz Ann,10\nzz N\uFFFD\uFFFDez,24");
    expect([t.lost, fileRefusal(t)]).toEqual([
      4,
      'Line 4 has a letter that was lost when the file was saved (\uFFFD), so nothing was imported. Correct the letter on that line, or export the list again as "CSV UTF-8", and upload the file.',
    ]);
    expect(table("Name,Handicap\nzz Núñez,24")).toMatchObject({ rows: [["zz Núñez", "24"]], lost: null });
  });

  it("the character between cells is still the heading's own, and a mark in the middle of a heading is a letter", () => {
    expect(delimiterOf('Name;Putter (5");Handicap')).toBe(";");
    expect(delimiterOf("\n\n,,\nName;Email;Handicap\nzz Ann,a,b,c,d,e")).toBe(";");
  });
});

describe("the line a row is on is the text's own number", () => {
  it("blank lines, a line of empty cells and line breaks inside quotes are counted, and \\r\\n is one", () => {
    // Heading 1; blank 2; Ann 3; ",," 4; Bea 5 and 6 (a line break in her notes); Cal 7.
    const t = table('Name,Notes,Handicap\n\nzz Ann,x,1\n,,\nzz Bea,"one\ntwo",2\nzz Cal,y,3');
    expect(t.rows.map((r) => r[0])).toEqual(["zz Ann", "zz Bea", "zz Cal"]);
    expect(t.lines).toEqual([3, 5, 7]);
    // The same file from Windows, and from an old Mac.
    for (const end of ["\r\n", "\r"]) {
      expect(table(['Name,Notes,Handicap', "", "zz Ann,x,1", ",,", `zz Bea,"one${end}two",2`, "zz Cal,y,3"].join(end)).lines, JSON.stringify(end)).toEqual([3, 5, 7]);
    }
    // Two blank lines above the heading move everybody down by two.
    expect(table("\n\nName,Handicap\nzz Ann,1").lines).toEqual([4]);
  });

  it("a cell keeps the line break that was inside its quotes", () => {
    const t = table('Name,Notes\nzz Bea,"one\ntwo"');
    expect(cell(t, t.rows[0], "notes")).toBe("one\ntwo");
  });
});

describe("a quoted cell that runs on over what looks like somebody's line is read, and said", () => {
  const said = (csv: string) => runsOnSay(runsOnLines(table(csv)));
  const looks = (line: number, who: string, to: number) =>
    `Check line ${line} (${who}): a cell in quotes runs on to line ${to}, which looks like a line of its own. If it is, take the quote marks out and import the file again.`;

  it("people on lines shorter than the heading are swallowed too: a name, and something that fits its own heading, is a line of its own", () => {
    // Bo 5 and Tom 8 are inside Ann's notes; only Ann and Lee are read.
    expect(said('Name,Handicap,Notes,Phone,Email\nzz Ann,12,"34 shafts\nzz Bo,5\nzz Tom,8,putter 35"\nzz Lee,9')).toEqual([looks(2, "zz Ann", 3)]);
    expect(said('Name,Handicap,Phone,Notes\nzz Ann,12,"5 putter\nzz Tom,8,"')).toEqual([looks(2, "zz Ann", 3)]);
    expect(said('Name,Handicap,Phone,Notes\nzz Ann,12,"x\nzz Bo,5\nzz Tom,8"')).toEqual([looks(2, "zz Ann", 3)]);
    // Each heading by what fits it: an address, a handicap ID, a member number, a phone, and a first and a last name with a figure.
    expect(said('Name,Email,Notes,Handicap\nzz Ann,ann@example.invalid,"x\nzz Bo,bo@example.invalid"')).toEqual([looks(2, "zz Ann", 3)]);
    expect(said('Name,GHIN,Notes,Handicap\nzz Ann,7001,"x\nzz Bo,700 2"')).toEqual([looks(2, "zz Ann", 3)]);
    expect(said('Name;Member number;Notes;Handicap\nzz Ann;101;"x\nzz Bo;A-102"')).toEqual([looks(2, "zz Ann", 3)]);
    expect(said('Name,Phone,Notes,Handicap\nzz Ann,07700 900111,"x\nzz Bo,07700 900222"')).toEqual([looks(2, "zz Ann", 3)]);
    expect(said('First name,Last name,Handicap,Notes,Email\nzz Ann,Hale,12,"x\nzz Bo,Moss,5"')).toEqual([looks(2, "zz Ann Hale", 3)]);
  });

  it("control: an address of two lines says nothing, wherever its column stands", () => {
    const address = '"Flat 2, High St\nTown, ZZ1 1ZZ"';
    for (const csv of [
      `Name,Email,Member number,Handicap,Address\nzz Ann,ann@example.invalid,101,12.4,${address}`,
      `Name,Address,Email\nzz Ann,${address},ann@example.invalid`,
      `Name,Address,Handicap\nzz Ann,${address},12.4`,
      `Name,Address,Handicap,Email\nzz Ann,${address},12.4,ann@example.invalid`,
      `Name,Address,Phone\nzz Ann,${address},07700 900111`,
      `Name,Member number,Address\nzz Ann,101,${address}`,
      `Name,GHIN,Address\nzz Ann,7001,${address}`,
      `Name,Handicap,Notes\nzz Ann,12,"plays off the yellow tees,\nbuggy, please"`,
    ]) expect(said(csv), csv).toEqual([]);
  });

  it("the headings can swallow lines as well, and are named as the headings; a heading written on two lines is only a heading", () => {
    expect(said('Name,Handicap,"Notes\nzz Ann,12,x"\nzz Tom,8,y')).toEqual([looks(1, "the headings", 2)]);
    expect(said('\nName,"Handicap\nzz Ann,12\nzz Bo,5"\nzz Tom,8')).toEqual([looks(2, "the headings", 3)]);
    expect(said('Name,"Notes\nzz Ann,tall"\nzz Tom,y')).toEqual([looks(1, "the headings", 2)]);
    const t = table('Name,"Handicap\nIndex","Home\r\n  club"\nzz Ann,12.4,Links');
    expect([t.columns, t.headers, runsOnLines(t)]).toEqual([["name", "handicap", "homeClub"], ["Name", "Handicap Index", "Home club"], []]);
    expect(parseHandicapInput(handicapCell(t, t.rows[0]))).toEqual(read(12.4));
  });

  it("Ben's whole line is inside Ann's notes: read as every spreadsheet would, and she is asked to look", () => {
    const csv = 'Name,Notes,Handicap\nzz Ann,"tall,10\nzz Ben,tall",24';
    expect(table(csv).rows).toEqual([["zz Ann", "tall,10\nzz Ben,tall", "24"]]);
    expect(said(csv)).toEqual([
      "Check line 2 (zz Ann): a cell in quotes runs on to line 3, which looks like a line of its own. If it is, take the quote marks out and import the file again.",
    ]);
  });

  it("three lines swallowed, the first of them short: the first that looks whole is the one named", () => {
    expect(said('Name,Notes,Handicap\nzz Ann,"tall,10\nzz Ben,8\nzz Cal,x,7\nzz Dee,tall",24')).toEqual([
      "Check line 2 (zz Ann): a cell in quotes runs on to line 4, which looks like a line of its own. If it is, take the quote marks out and import the file again.",
    ]);
  });

  it("an address on two lines is one cell and nothing is said, with commas in it or without", () => {
    expect(said('Name,Address,Handicap\nzz Ann,"Flat 2\n14 High Street",10')).toEqual([]);
    expect(said('Name,Address,Handicap\nzz Ann,"Flat 2\n14 High Street, zz Town",10')).toEqual([]);
    // CONTROL: commas in another quoted cell of the line are not counted as cells of it.
    expect(said('Name,Notes,Handicap\n"Hale, zz Ann","tall,10\nzz Ben,tall",24')).toHaveLength(1);
  });

  it("two of them are one sentence", () => {
    const pair = (a: string, b: string) => `zz ${a},"tall,10\nzz ${b},tall",24`;
    expect(said(`Name,Notes,Handicap\n${pair("Ann", "Ben")}\n${pair("Cal", "Dee")}`)).toEqual([
      "Check 2 lines: on each a cell in quotes runs on to another line, which looks like a line of its own: line 2 (zz Ann) and line 4 (zz Cal). If it is, take the quote marks out and import the file again.",
    ]);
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
    expect(tooManyValuesSay(linesSaid([lineSaid(ln(2), "zz-Bea")])!, "import")).toBe(
      `1 line was left out because it has more values than headings: line 2 (zz-Bea). ${TAIL} that line again. ${NOTE}`,
    );
    expect(tooManyValuesSay(linesSaid([lineSaid(ln(2), "zz-Bea"), lineSaid(ln(7), "zz-Cal")])!, "import")).toBe(
      `2 lines were left out because they have more values than headings: line 2 (zz-Bea) and line 7 (zz-Cal). ${TAIL} those lines again. ${NOTE}`,
    );
    const seven = linesSaid(["A", "B", "C", "D", "E", "F", "G"].map((n, i) => lineSaid(ln(i + 2), `zz-${n}`)))!;
    expect(seven).toMatchObject({ count: 7 });
    expect(seven.first).toHaveLength(5);
    expect(tooManyValuesSay(seven, "import")).toBe(
      `7 lines were left out because they have more values than headings: line 2 (zz-A), line 3 (zz-B), line 4 (zz-C), line 5 (zz-D), line 6 (zz-E) and 2 more. ${TAIL} those lines again. ${NOTE}`,
    );
    // A line with no name in it is still named, by its number.
    expect(tooManyValuesSay(linesSaid([lineSaid(ln(5), "")])!, "import")).toContain("line 5. If a handicap");
  });

  it("at Check the list nothing has been left out yet, and it says so", () => {
    expect(tooManyValuesSay(linesSaid([lineSaid(ln(2), "zz-Bea")])!, "check")).toBe(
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
  const cal: LineSaid = lineSaid(ln(5), "zz-Cal", "12..4");

  it("one, on Members: its line as a spreadsheet numbers it, the name, and the cell as it was written", () => {
    expect(cal).toEqual({ line: 5, name: "zz-Cal", cell: "12..4" });
    expect(inOneLine(unreadFiguresSay(linesSaid([cal])!, "members"))).toBe(
      '1 handicap could not be read and was left blank: line 5, zz-Cal ("12..4"). Type it on Members.',
    );
  });

  it("the entry list sends her to Entries, and Check the list says what WILL happen", () => {
    expect(inOneLine(unreadFiguresSay(linesSaid([lineSaid(ln(6), "zz-Dan", "Scr")])!, "entries"))).toBe(
      '1 handicap could not be read and was left blank: line 6, zz-Dan ("Scr"). Type it on Entries.',
    );
    expect(inOneLine(unreadFiguresSay(linesSaid([cal, lineSaid(ln(6), "zz-Dan", "Scr")])!, "check"))).toBe(
      '2 handicaps cannot be read and will be left blank: line 5, zz-Cal ("12..4"), line 6, zz-Dan ("Scr"). Correct them in the file, or type them on Entries after the import.',
    );
  });

  it("six: the first five by line and name, then and 1 more. One sentence, not six", () => {
    const six = linesSaid(["A", "B", "C", "D", "E", "F"].map((n, i) => lineSaid(ln(i + 2), `zz-${n}`, `x${i}`)))!;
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
    const long = lineSaid(ln(2), `zz-${"n".repeat(200)}`, `<b>${"9".repeat(200)}</b>`);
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
 * WHOSE LINE IT IS (28 Dec 2026). By hand: "Yes", "N/A", "-", "J" and "12" are nobody's name; "Member" and "Guest" say what she is, and
 * are a name only where the line has no other, because a club does enter "Guest"; Na and No are surnames under First and Last name.
 */
describe("whose line this is, and what is said of the column it came from", () => {
  const names = (csv: string) => {
    const t = table(csv);
    return t.rows.map((row) => nameFrom(t, row));
  };
  const said = (csv: string) => doubledColumns(table(csv)).said;

  it("Name empty on Ben's line and N/A on Cal's, and Player holds both: both are read, and the lines are said", () => {
    const csv = "Name,Player\nzz Ann,\n,zz Ben\nN/A,zz Cal";
    expect(names(csv)).toEqual(["zz Ann", "zz Ben", "zz Cal"]);
    expect(said(csv)).toEqual(['"Name" was used for names. "Player" was used on 2 lines, where "Name" has none: line 3 (zz Ben) and line 4 (zz Cal).']);
  });

  it("a Member column of Yes and No beside a first and a last name: she is zz Ann Hale, and never somebody called Yes", () => {
    const csv = "Member,First name,Last name\nYes,zz Ann,Hale\nNo,zz Ben,Moss";
    expect(names(csv)).toEqual(["zz Ann Hale", "zz Ben Moss"]);
    expect(said(csv)).toEqual(['"First name" and "Last name" were used for names. "Member" was not read as a name.']);
  });

  it("the word Member or Guest loses to any other name on the line, and is the name where it is all there is", () => {
    const csv = "Member,First name,Last name\nMember,zz Ann,Hale\nGuest,,";
    expect(names(csv)).toEqual(["zz Ann Hale", "Guest"]);
    expect(said(csv)).toEqual(['"First name" and "Last name" were used for names. "Member" was used on 1 line, where "First name" and "Last name" have none: line 3 (Guest).']);
    expect(names("Name,Member\nzz Ann,Guest\nGuest,\nVisitor,Member")).toEqual(["zz Ann", "Guest", "Visitor"]);
  });

  it("yes, no, N/A and the like, a dash, one character and a cell with no letter in it are nobody", () => {
    const cells = ["Yes", "no", "N/A", "none", "TBC", "-", "\u2013", "J", "12", "0", "?"];
    expect(names(["Name,Handicap", ...cells.map((c) => `${c},1`)].join("\n"))).toEqual(cells.map(() => ""));
    // Two letters are a name, in any alphabet, and so is a surname that looks like a word for nothing.
    expect(names("Name,Handicap\nJo,1\n\u674E\u660E,2")).toEqual(["Jo", "\u674E\u660E"]);
    expect(names("First name,Last name\nzz Kim,Na\nzz Lee,No\nN/A,Hale\nzz Ann,-\nJ,\n-,N/A")).toEqual(["zz Kim Na", "zz Lee No", "Hale", "zz Ann", "", ""]);
  });

  it("two different names on one line: the first is read, and the line is said with both; the same name twice says nothing of it", () => {
    const csv = "Name,Player\nzz Ann Hale,zz Ann Hale\nzz Cal Moss,ZZ CAL  MOSS\nzz Dee Roe,\nzz Ann Hale,zz Bob Roe";
    expect(names(csv)[3]).toBe("zz Ann Hale");
    expect(said(csv)).toEqual([
      '"Name" was used for names. "Player" was not read as a name.',
      'Check 1 line with two different names: line 5 was read as zz Ann Hale, and "Player" says zz Bob Roe.',
    ]);
    // A first and a last name inside the whole one are the same name; another first name is not.
    expect(said("Name,First name,Last name\nDr zz Ann Hale,zz Ann,Hale")).toEqual([]);
    expect(said("Name,First name,Last name\nHale,zz Ann,Hale\nMoss,zz Ben,Moss")).toEqual([
      'Check 2 lines with two different names: line 2 was read as Hale, and "First name" and "Last name" say zz Ann Hale; line 3 was read as Moss, and "First name" and "Last name" say zz Ben Moss.',
    ]);
    expect(namedOn(table(csv), table(csv).rows[3])).toMatchObject({ from: 0, other: { name: "zz Bob Roe", from: 1 } });
  });

  it("control: one place for names says nothing, and a line that is no person is not among the lines said", () => {
    expect(said("Name,Handicap\nzz Ann,1\n,2")).toEqual([]);
    expect(said("Name,Player,Handicap\nzz Ann,,1\n,Total,9")).toEqual(['"Name" was used for names. "Player" was not read as a name.']);
  });
});

describe("a line that is only a name, and somebody of it in the field", () => {
  it("the words, before the import and after it, for one and for several", () => {
    const one = linesSaid([lineSaid(ln(3), "zz Ann Hale")])!;
    expect(inFieldSay(one, "import")).toBe(
      "1 line was left out, because somebody of that name already has an entry and the line has no email, handicap ID or member number: line 3 (zz Ann Hale). If it is a different person, put their own email on that line and import the file again.",
    );
    expect(inFieldSay(one, "check")).toContain("1 line will be left out, because");
    expect(inFieldSay(one, "check")).toContain("put their own email on that line and choose the file again.");
    expect(inFieldSay(linesSaid([lineSaid(ln(3), "zz Ann Hale"), lineSaid(ln(7), "zz Cal")])!, "import")).toBe(
      "2 lines were left out, because somebody of each name already has an entry and the lines have no email, handicap ID or member number: line 3 (zz Ann Hale) and line 7 (zz Cal). If one of them is a different person, put their own email on that line and import the file again.",
    );
  });
});

/** Golf, 28 Dec 2026 ("A line with an email beside an entry with none, same name"): the words, one and several, before and after. */
describe("a line with an email, and somebody of that name in the field with none", () => {
  const tom = (over = {}) => ({ line: lineSaid(ln(3), "zz-Tom Hale"), on: "handicap ID" as const, inField: true, emailBox: true, ...over });
  const ann = (over = {}) => ({ line: lineSaid(ln(7), "zz-Ann Hale"), on: "member number" as const, inField: true, emailBox: true, ...over });

  it("agreed on a number: he is left out, and where the email goes is said only where it can be typed", () => {
    const say = (all: Parameters<typeof emailsNotAdded>[0], at: "import" | "check" = "import") => emailNotAddedSay(emailsNotAdded(all)!, at);
    expect(say([tom()])).toBe("zz-Tom Hale is already in the field (same handicap ID). The email was not added: add it in the Email box beside the name, on Entries.");
    expect(say([ann()], "check")).toBe("zz-Ann Hale is already in the field (same member number). The email will not be added: add it in the Email box beside the name, on Entries.");
    // A guest's entry has no such box; one that left the field is not in it.
    expect(say([tom({ emailBox: false })])).toBe("zz-Tom Hale is already in the field (same handicap ID). The email was not added.");
    expect(say([tom({ inField: false, emailBox: false })])).toBe("zz-Tom Hale already has an entry (same handicap ID). The email was not added.");
    expect(say([tom(), ann()])).toBe(
      "2 lines on this list are players who are already in the field (same handicap ID or member number): line 3 (zz-Tom Hale) and line 7 (zz-Ann Hale). The emails were not added: add them in the Email boxes beside the names, on Entries.",
    );
    // What is not true of the sixth, who is only counted, is not said of all.
    const six = [tom(), tom(), tom(), tom(), tom(), tom({ emailBox: false })];
    expect(say(six)).toMatch(/^6 lines on this list are players who are already in the field \(same handicap ID\): .* and 1 more\. The emails were not added\.$/);
    expect(emailsNotAdded([])).toBeUndefined();
  });

  it("nothing agrees but the name: both will be in the field, and she is told before she saves", () => {
    const [t, a] = [{ ...tom().line, inField: true }, { ...ann().line, inField: true }];
    expect(besideOneSay([t], "check", false)).toBe(
      "zz-Tom Hale is on this list with an email, and a zz-Tom Hale with no email is already in the field. Both will be in the field. If they are one person, remove one on Entries.",
    );
    expect(besideOneSay([t, a], "check", false)).toBe(
      "2 lines on this list have an email, and somebody of the same name with no email is already in the field: line 3 (zz-Tom Hale) and line 7 (zz-Ann Hale). All of them will be in the field. If two of them are one person, remove one on Entries.",
    );
    // One of them waits for a place, or will: an entry is what both have.
    expect(besideOneSay([{ ...t, inField: false }], "check", false)).toBe(
      "zz-Tom Hale is on this list with an email, and a zz-Tom Hale with no email already has an entry. Both will have one. If they are one person, remove one on Entries.",
    );
    expect(besideOneSay([t, { ...a, inField: false }], "check", false)).toContain("with no email already has an entry: line 3 (zz-Tom Hale) and line 7 (zz-Ann Hale). All of them will have one.");
    expect(besideOneSay([], "check", false)).toBeNull();
  });

  /** Golf, 28 Dec 2026, h nos. 9 and 12, and i nos. 1, 9 and 10: what each sentence says of one line and of several, before the import and after it. */
  it("he goes in beside somebody who may be the same person: what they share or do not, both handicaps, and what to do", () => {
    const about = (over: Partial<NonNullable<BesideOne["about"]>>, line = tom().line): BesideOne => ({ ...line, inField: true, about: { why: "apart", on: "handicap ID", here: 12.4, there: 20.1, ...over } });
    const END = "Both will be in the field. If they are one person, remove one on Entries.";
    const T = "zz-Tom Hale";
    const one = (over: Parameters<typeof about>[0]) => besideOneSay([about(over)], "check", false);
    expect(one({})).toBe(`${T} is on this list with the handicap ID Members gives that name, off 12.4. The ${T} already in the field plays off 20.1. ${END}`);
    expect(one({ on: "email", here: -1.2 })).toBe(`${T} is on this list with the email Members gives that name, off +1.2. The ${T} already in the field plays off 20.1. ${END}`);
    expect(one({ why: "other value", on: "member number" })).toBe(`${T} is on this list with a member number that is not the one Members gives that name, off 12.4. The ${T} already in the field plays off 20.1. ${END}`);
    expect(one({ why: "another's", here: 20.1 })).toBe(`${T} is on this list with the handicap ID Members gives another ${T}, off 20.1. The ${T} already in the field plays off 20.1. ${END}`);
    expect(one({ why: "another's", here: null, there: null })).toBe(`${T} is on this list with the handicap ID Members gives another ${T}. A ${T} is already in the field. ${END}`);
    expect(one({ why: "emails", on: "email", here: 12.1, there: 12.4 })).toBe(
      `${T} is on this list, off 12.1, with a different email from the ${T} already in the field, who plays off 12.4. Both will be in the field. If they are one person, remove one on Entries and check the email on the other.`,
    );
    expect(one({ why: "emails", on: "email", sameNumber: true, here: null, there: null })).toBe(
      `${T} is on this list with the same member number and a different email from the ${T} already in the field. Both will be in the field. If they are one person, remove one on Entries and check the email on the other.`,
    );
    expect(one({ why: "shared", on: "member number", shared: { number: "101", held: 2, onHim: true } })).toBe(
      `${T} is on this list with member number 101, off 12.4. A ${T} already in the field has that number and plays off 20.1. Members has two people of that name and number. ${END}`,
    );
    expect(one({ why: "name", on: undefined })).toBe(`${T} is on this list with no email, and a ${T} with an email is already in the field. ${END}`);
    // After the import, and where one of them has no place yet.
    expect(besideOneSay([about({})], "import", false)).toContain("plays off 20.1. Both are in the field. If they are one person");
    expect(besideOneSay([{ ...about({}), inField: false }], "check", false)).toBe(`${T} is on this list with the handicap ID Members gives that name, off 12.4. The ${T} who already has an entry plays off 20.1. Both will have one. If they are one person, remove one on Entries.`);

    const two = (over: Parameters<typeof about>[0]) => besideOneSay([about(over), about({ ...over, there: null }, ann().line)], "check", false);
    const ALL = "All of them will be in the field. If two of them are one person, remove one on Entries";
    const LIST = "line 3 (zz-Tom Hale), 12.4 here and 20.1 in the field; line 7 (zz-Ann Hale), 12.4 here and no handicap in the field.";
    expect(besideOneSay([about({}), about({ why: "other value", on: "member number", here: 9 }, ann().line)], "check", false)).toBe(
      `2 lines may be players already in the field, with another handicap: line 3 (zz-Tom Hale), 12.4 here and 20.1 in the field; line 7 (zz-Ann Hale), 9 here and 20.1 in the field. ${ALL}.`,
    );
    expect(two({ why: "another's" })).toBe(`2 lines have a handicap ID that Members gives another member of that name, and somebody of each name is already in the field: ${LIST} ${ALL}.`);
    expect(two({ why: "emails", on: "email" })).toBe(`2 lines have a different email from somebody of the same name already in the field: ${LIST} ${ALL} and check the email on the other.`);
    // No email on the line, and one on the entry (Golf, 29 Dec 2026, no. 8): three by name.
    const none = (line: number, name: string, inField = true): BesideOne => ({ ...lineSaid(ln(line), name), inField, about: { why: "name", here: null, there: null } });
    const three = [none(2, "zz Tom"), none(5, "zz-Ann Lee"), none(9, "zz-Bo Park")];
    const NO_EMAIL = "lines have no email, and players of those names with an email are already in the field: line 2 (zz Tom), line 5 (zz-Ann Lee), line 9 (zz-Bo Park)";
    const END_ALL = "If two of them are one person, remove one on Entries.";
    expect(besideOneSay(three, "check", false)).toBe(`3 ${NO_EMAIL}. All of them will be in the field. ${END_ALL}`);
    expect(besideOneSay(three, "import", false)).toBe(`3 ${NO_EMAIL}. All of them are in the field. ${END_ALL}`);
    const ten = [...three, ...[10, 11, 12, 13, 14, 15, 16].map((l) => none(l, `zz-No ${l}`))];
    expect(besideOneSay(ten, "check", false)).toBe(`10 ${NO_EMAIL} and 7 more. All of them will be in the field. ${END_ALL}`);
    // One of them has no place yet.
    expect(besideOneSay([none(2, "zz Tom"), none(5, "zz-Ann Lee", false)], "check", false)).toContain("already have an entry: line 2 (zz Tom), line 5 (zz-Ann Lee). All of them will have one.");
    // A guest's email is on the list and is not kept, so it is never "with no email", alone or beside one that has none.
    const guest = (line: number, name: string): BesideOne => ({ ...none(line, name), about: { why: "name", here: null, there: null, emailDropped: true } });
    const GUEST = "zz Tom is on this list as a guest, and a zz Tom with an email is already in the field. Both will be in the field. If they are one person, remove one on Entries.";
    expect(besideOneSay([guest(2, "zz Tom")], "check", false)).toBe(GUEST);
    expect(besideOneSay([guest(2, "zz Tom"), guest(5, "zz-Ann Lee")], "check", false)).toBe(
      `2 lines are guests, and players of those names with an email are already in the field: line 2 (zz Tom), line 5 (zz-Ann Lee). All of them will be in the field. ${END_ALL}`,
    );
    expect(besideOneSay([guest(2, "zz Tom"), none(5, "zz-Ann Lee")], "check", false)).toBe(`${GUEST} zz-Ann Lee is on this list with no email, and a zz-Ann Lee with an email is already in the field. ${END}`);
    // Published, the button on Entries reads Withdraw.
    const both = "Both are in the field. If they are one person, withdraw one on Entries.";
    expect(besideOneSay([none(2, "zz Tom")], "import", true)).toBe(`zz Tom is on this list with no email, and a zz Tom with an email is already in the field. ${both}`);
    expect(besideOneSay(ten, "import", true)).toBe(`10 ${NO_EMAIL} and 7 more. All of them are in the field. If two of them are one person, withdraw one on Entries.`);
    expect(besideOneSay([about({ why: "emails", on: "email" })], "check", true)).toContain("If they are one person, withdraw one on Entries and check the email on the other.");
    // One of each kind: each in its own sentence, the emails first.
    const bea = { ...lineSaid(ln(9), "zz-Bea"), inField: true };
    expect(besideOneSay([about({}), bea], "check", false)).toBe(`${besideOneSay([bea], "check", false)} ${besideOneSay([about({})], "check", false)}`);
  });
});

/** Golf, 28 Dec 2026, on the entry files' correction pass: the ruled words, and the same for several. */
describe("a line left out because this club asks for a mobile", () => {
  const bea = lineSaid(ln(2), "zz-Bea");
  const cal = lineSaid(ln(3), "zz-Cal");
  const comma = commaLine(ln(2), "zz-Bea", { read: "12", next: "4", sure: true });

  it("is named with that reason; the comma is spoken of only where it was read that way", () => {
    expect(noMobileSay(noMobileLines([{ line: bea, comma }])!, "import")).toBe(
      '1 line was left out because this club asks for a mobile: line 2 (zz-Bea). The handicap may be written with a comma: 12 with "4" in the next cell. Add the mobile to the file, or add zz-Bea on Entries.',
    );
    expect(noMobileSay(noMobileLines([{ line: bea, comma: null }])!, "check")).toBe(
      "1 line will be left out because this club asks for a mobile: line 2 (zz-Bea). Add the mobile to the file, or add zz-Bea on Entries.",
    );
    expect(noMobileSay(noMobileLines([{ line: bea, comma }, { line: cal, comma: null }])!, "import")).toBe(
      '2 lines were left out because this club asks for a mobile: line 2 (zz-Bea) and line 3 (zz-Cal). A handicap may be written with a comma: line 2 (zz-Bea), 12 with "4" in the next cell. Add the mobiles to the file, or add these players on Entries.',
    );
    expect(noMobileLines([])).toBeUndefined();
  });
});

describe("two of one name on one member number, and a line left out for a number", () => {
  it("both go in: Golf's words, and where the places run out they have an entry", () => {
    const two = { name: "zz Tom", memberNumber: "101", lines: 2, held: 2 };
    expect(oneNumberSay(two, true, "check", false)).toBe(
      "zz Tom is on this list twice with member number 101, and Members has two people of that name and number. Both will be in the field. If they are one person, remove one on Entries.",
    );
    expect(oneNumberSay(two, true, "import", true)).toContain("Both are in the field. If they are one person, withdraw one on Entries.");
    expect(oneNumberSay({ ...two, lines: 3, held: 3 }, false, "check", false)).toBe(
      "zz Tom is on this list 3 times with member number 101, and Members has 3 people of that name and number. All of them will have an entry. If two of them are one person, remove one on Entries.",
    );
  });

  it("left out: which line, which number, and what to do if it is somebody else", () => {
    const [tom, ann] = [lineSaid(ln(3), "zz Tom"), lineSaid(ln(5), "zz Ann")];
    expect(sameNumberSay(sameNumberLines([{ line: tom, on: "member number" }])!, "check")).toBe(
      "1 line will be left out, because another line or entry of that name has the same member number: line 3 (zz Tom). If it is a different person, put their own email on that line and choose the file again.",
    );
    expect(sameNumberSay(sameNumberLines([{ line: tom, on: "member number" }, { line: ann, on: "handicap ID" }])!, "import")).toBe(
      "2 lines were left out, because another line or entry of each name has the same handicap ID or member number: line 3 (zz Tom) and line 5 (zz Ann). If one of them is a different person, add them under Add someone new, with their email.",
    );
    // Golf, 28 Dec 2026, i no. 6: an email on that line does not make another person of one handicap ID.
    expect(sameNumberSay(sameNumberLines([{ line: ann, on: "handicap ID" }])!, "check")).toBe(
      "1 line will be left out, because another line or entry of that name has the same handicap ID: line 5 (zz Ann). If it is a different person, add them under Add someone new, with their own handicap ID.",
    );
    expect(sameNumberLines([])).toBeUndefined();
  });
});

describe("the columns nothing is read from", () => {
  it("each heading the app does not know is named as the file wrote it, a long one cut; one it knows, or a blank one, is not", () => {
    expect(unusedHeadings(table(`Name,Section,Notes,,Playing Hcp,${"z".repeat(60)}\nzz Ann,A,x,y,1,2`))).toEqual(["Section", "Playing Hcp", `${"z".repeat(40)}…`]);
    expect(unusedHeadings(table("Name,Handicap\nzz Ann,1"))).toEqual([]);
    expect(ignoredColumnsSay(["Section"])).toBe("Ignored column: Section. Rename to a recognised heading and upload again to bring it in.");
    expect(ignoredColumnsSay(["Section", "Locker"])).toBe("Ignored columns: Section, Locker. Rename to a recognised heading and upload again to bring them in.");
  });
});

describe("a line that is not a person is left out and named", () => {
  const is = (csv: string) => {
    const t = table(csv);
    return t.rows.map((row) => lineIs(t, row).is);
  };

  it("the word for a total alone is a total; a name that holds one, or a line that says who somebody is, is a person", () => {
    const words = ["Total", "TOTALS", "Subtotal", "Grand total", "Average", "averages", "Avg", "Sum", "Mean", "Total:"];
    expect(is(["Name,Handicap", ...words.map((w) => `${w},1`)].join("\n"))).toEqual(words.map(() => "total"));
    expect(is("Name,Handicap\nzz Ann Total,1\nTotal zz Golf,2\nMeans,3")).toEqual(["person", "person", "person"]);
    expect(is("First name,Last name,Handicap\nGrand,Total,1")).toEqual(["total"]);
    // With a figure, a sign, or the word for what was counted beside it.
    const beside = ["Total players", "Total (24)", "TOTAL =", "Count: 24", "Players: 24", "24 entries", "Total members: 24", "Sub-total 12", "Average 14.2", "Total 14,2"];
    expect(is(["Name;Handicap", ...beside.map((w) => `${w};1`)].join("\n"))).toEqual(beside.map(() => "total"));
    expect(is("First name,Last name,Handicap\nTotal,24,1")).toEqual(["total"]);
    // A count of nothing is somebody's name or nickname, and so is a word of another kind beside a total.
    expect(is("Name;Handicap\nCount;1\nPlayers;1\nzz Count 2;1\nTotal Hale;1\nSum Mean;1")).toEqual(["person", "person", "person", "person", "person"]);
    // Somebody called Sum or Mean, with anything of his own on the line.
    expect(is("Name,Email,Phone,Handicap ID,Member number\nSum,sum@example.invalid,,,\nSum,,07700 900111,,\nMean,,,7001,\nMean,,,,42\nMean,,,0,N/A")).toEqual(["person", "person", "person", "person", "total"]);
  });

  it("what is left out is counted for each reason, with its line and what stands where the name should; the rest are people", () => {
    const t = table("Name,Handicap\nzz Ann,1\nN/A,2\n\n,3\nTotal,6\nzz Bea,12,4");
    expect(linesNotPeople(t)).toEqual({
      noName: { count: 2, first: [{ line: 3, name: "", cell: "N/A" }, { line: 5, name: "", cell: "" }] },
      totals: { count: 1, first: [{ line: 6, name: "", cell: "Total" }] },
      tooManyValues: { count: 1, first: [{ line: 7, name: "zz Bea", cell: "" }] },
    });
    expect(peopleIn(t)).toBe(1);
  });

  it("the words, before the import and after it, for one and for several", () => {
    const noName = linesSaid([lineSaid(ln(4), "", "N/A"), lineSaid(ln(9), "")])!;
    expect(noNameSay(noName, "import")).toBe('2 lines were left out because they have no name: line 4 ("N/A") and line 9.');
    expect(noNameSay(noName, "check")).toBe('2 lines will be left out because they have no name: line 4 ("N/A") and line 9.');
    expect(noNameSay(linesSaid([lineSaid(ln(9), "")])!, "import")).toBe("1 line was left out because it has no name: line 9.");
    const total = linesSaid([lineSaid(ln(42), "", "Total")])!;
    expect(totalsSay(total, "import")).toBe('1 line was left out because it is a total and not a person: line 42 ("Total"). If it is a person, add them by hand.');
    expect(totalsSay(total, "check")).toBe('1 line will be left out because it is a total and not a person: line 42 ("Total"). If it is a person, add them by hand.');
    expect(totalsSay(linesSaid([lineSaid(ln(42), "", "Total"), lineSaid(ln(43), "", "Average")])!, "import")).toBe(
      '2 lines were left out because they are totals and not people: line 42 ("Total") and line 43 ("Average"). If one of them is a person, add them by hand.',
    );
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
 *
 * Added later that day, in the last two tests of the cells: "12,40" and "-1,2" are the same case, and a heading that never holds one or
 * two digits (Home club, Tee, Notes, a name, a handicap ID, 9 or 18 holes) is NOT SURE on a full line too. A member number, and a
 * heading the app does not know, may hold them, so for those the table above stands.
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

  it("12,40 and -1,2 under Phone or Email are sure: both cells are blank, and what she is told to write is read", () => {
    for (const [line, was] of [["zz-Bea,12,40", { read: "12", next: "40" }], ["zz-Bea,-1,2", { read: "-1", next: "2" }], ["zz-Bea,\u22121,2", { read: "\u22121", next: "2" }]] as const) {
      for (const under of ["Phone", "Email"]) {
        const { t, row, found } = first(`Name,Handicap,${under}\n${line}`);
        expect(found, `${line} under ${under}`).toEqual({ at: 1, ...was, sure: true });
        expect([handicapCell(t, row), saidCell(t, row, "phone"), emailCell(t, row)], `${line} under ${under}`).toEqual(["", "", ""]);
        expect(parseHandicapInput(`${was.read},${was.next}`)).toEqual(read(was.next === "40" ? 12.4 : -1.2));
      }
    }
  });

  /** Golf's six rows of 28 Dec ("The comma table"), each as it was ruled: what the next cell is under, the two cells, and what is done. */
  it("one digit under Home club, Tee, Gender or Notes, on a full line too: read as 12, never 12.4 and never a blank, and found to be named", () => {
    const full = (heading: string, line: string) => first(`Name,Handicap,${heading},Locker\nzz-Bea,${line},A`);
    for (const heading of ["Home club", "Tee", "Gender", "Notes"]) {
      const { t, row, found } = full(heading, "12,4");
      expect(found, heading).toEqual({ at: 1, read: "12", next: "4", sure: false });
      expect([parseHandicapInput(handicapCell(t, row)), nameFrom(t, row), row[2]], heading).toEqual([read(12), "zz-Bea", "4"]);
    }
    // With its sign, as it is written.
    expect([full("Notes", "-1,2").found, full("Notes", "+2,4").found]).toEqual([{ at: 1, read: "-1", next: "2", sure: false }, { at: 1, read: "+2", next: "4", sure: false }]);
    // CONTROL: nothing is said of a cell that may well be its own on a full line, of two digits, or of a figure with its tenths.
    for (const [heading, line] of [["Member number", "12,4"], ["Flight", "12,4"], ["GHIN", "12,41"], ["Notes", "12,41"], ["Tee", "12,41"], ["Home club", "12,41"], ["Gender", "12,41"], ["Notes", "12,416"], ["Notes", "12.4,4"], ["Tee", "12,White"]]) {
      expect(full(heading, line).found, `${heading}: ${line}`).toBeNull();
    }
  });

  /** Golf, 28 Dec 2026, on this piece: nobody's handicap ID is one digit and nobody is called 4. He keeps the 12, and is named. */
  it("one digit under a handicap ID or a name, on any line: read as 12 and found to be named, and the digit is nobody's ID and no part of a name", () => {
    for (const heading of ["Handicap ID", "GHIN"]) {
      for (const line of [`Name,Handicap,${heading}\nzz-Tom Hale,12,4`, `Name,Handicap,${heading},Tee\nzz-Tom Hale,12,4,White`, `Name,Handicap,${heading},Tee\nzz-Tom Hale,12,4,`]) {
        const { t, row, found } = first(line);
        expect([parseHandicapInput(handicapCell(t, row)), handicapIdCell(t, row), found], line).toEqual([read(12), "", { at: 1, read: "12", next: "4", sure: false }]);
      }
    }
    // The name read is the other one on the line, and never "4 zz-Tom".
    for (const [line, who] of [["Handicap,First name,Last name\n12,4,zz-Tom", "zz-Tom"], ["Handicap,Last name,First name\n12,4,zz-Tom", "zz-Tom"], ["Handicap,Name,Player\n12,4,zz-Tom Hale", "zz-Tom Hale"]]) {
      const { t, row, found } = first(line);
      expect([nameFrom(t, row), found?.sure], line).toEqual([who, false]);
    }
    // CONTROL: an ID of more than one digit, and one after a figure with its tenths, are his.
    expect(["12,41", "12.4,4"].map((cells) => { const { t, row } = first(`Name,Handicap,Handicap ID\nzz-Tom Hale,${cells}`); return handicapIdCell(t, row); })).toEqual(["41", "4"]);
  });

  it("the 4 of a 12,4 under Phone or Email is not a second phone or email: no file is refused for it", () => {
    const refused = (text: string) => doubledColumns(table(text)).refusal;
    expect(refused("Name,Handicap,Phone,Mobile\nzz-Bea,12,4,\nzz-Cal,9.1,,07700900123")).toBeNull();
    expect(refused("Name,Handicap,Email,E-mail address\nzz-Bea,12,4,\nzz-Cal,9.1,,cal@example.invalid")).toBeNull();
    // CONTROL: two real ones are refused as before, and so are two handicaps, the one with a comma among them.
    expect(refused("Name,Handicap,Phone,Mobile\nzz-Bea,12,07700900124,\nzz-Cal,9.1,,07700900123")).toContain('"Phone" and "Mobile" both give');
    expect(refused("Name,Handicap,Phone,Index\nzz-Bea,12,4,9")).toContain('"Handicap" and "Index" both give');
  });

  it("one digit on a line that ends empty or is short: to be checked under any heading, with its sign, but never under 9 or 18 holes", () => {
    for (const line of ["12,4,", "12,4", "-1,2,", "+2,4"]) {
      const [read, next] = line.split(",");
      for (const heading of ["Member number", "Locker", "GHIN", "Tee", "Notes", "Home club", "Gender"]) {
        expect(first(`Name,Handicap,${heading},Email\nzz-Bea,${line}`).found, `${heading}: ${line}`).toEqual({ at: 1, read, next, sure: false });
        expect(first(`Name,Handicap,${heading},Email\nzz-Bea,${read},41,`).found, `${heading}: two digits`).toBeNull();
      }
    }
    // Under Holes or 9/18 any figure is a cell of its own, whatever the line.
    for (const heading of ["Holes", "Handicap type"]) {
      for (const line of ["12,4,x@example.invalid", "12,4,", "12,4", "12,9", "12,18,", "12,40"]) {
        expect(first(`Name,Handicap,${heading},Email\nzz-Bea,${line}`).found, `${heading}: ${line}`).toBeNull();
      }
    }
  });

  it("only in a comma file: with semicolons 12;4 is two cells that were meant, and 12,4 is one that is read as 12.4", () => {
    const { t, row, found } = first("Name;Handicap;Phone\nzz-Bea;12;4;");
    expect(found).toBeNull();
    expect([handicapCell(t, row), saidCell(t, row, "phone")]).toEqual(["12", "4"]);
    expect(figures("Name;Handicap;Phone\nzz-Bea;12,4;")).toEqual([read(12.4)]);
  });

  it("the ruled words: one left blank, one to check, each with its own line, name and figures", () => {
    expect(commaHandicapsSay([commaLine(ln(2), "zz-Bea", { read: "12", next: "4", sure: true })], "members")).toEqual([
      '1 handicap was left blank because it may be written with a comma: line 2 (zz-Bea), read as 12 with "4" in the next cell. If it is 12,4, put it in quotes ("12,4") or save the file with semicolons, then import that line again.',
    ]);
    expect(commaHandicapsSay([commaLine(ln(2), "zz-Bea", { read: "12", next: "4", sure: false })], "members")).toEqual([
      'Check 1 handicap: line 2 (zz-Bea) was read as 12, with "4" in the next cell. If it is 12,4, put it in quotes ("12,4") or save the file with semicolons, then import that line again.',
    ]);
    // The sixth data row is line 7, and it is told its own figures: 9,7, never somebody else's 12,4.
    expect(commaHandicapsSay([commaLine(ln(7), "zz-Cal", { read: "9", next: "7", sure: true })], "members")[0]).toContain('line 7 (zz-Cal), read as 9 with "7" in the next cell. If it is 9,7, put it in quotes ("9,7")');
    expect(commaHandicapsSay([], "check")).toEqual([]);
  });

  it("what to do next is said by where she is: the file chosen again, the line imported again, or the handicap typed on Entries", () => {
    const [bea, cal] = [commaLine(ln(2), "zz-Bea", { read: "-1", next: "2", sure: true }), commaLine(ln(3), "zz-Cal", { read: "12", next: "4", sure: true })];
    const HOW = 'line 2 (zz-Bea), read as -1 with "2" in the next cell. If it is -1,2, put it in quotes ("-1,2") or save the file with semicolons, ';
    const ends = (at: "members" | "entries" | "check") => commaHandicapsSay([bea], at)[0].split(HOW)[1];
    expect([ends("check"), ends("entries"), ends("members")]).toEqual(["then choose the file again.", "or type the handicap on Entries.", "then import that line again."]);
    const both = (at: "members" | "entries" | "check") => commaHandicapsSay([bea, cal], at)[0].split("save the file with semicolons, ")[1];
    expect([both("check"), both("entries"), both("members")]).toEqual(["then choose the file again.", "or type the handicaps on Entries.", "then import those lines again."]);
  });

  it("more than five: the first five, then and N more; and the blank ones are said before the ones to check", () => {
    // Six left blank on lines 2 to 7, read as 10 to 15 with 1 to 6 after them; one to check on line 9.
    const six = Array.from({ length: 6 }, (_, i) => commaLine(ln(i + 2), `zz-P${i}`, { read: String(10 + i), next: String(i + 1), sure: true }));
    const said = commaHandicapsSay([...six, commaLine(ln(9), "zz-Dee", { read: "20", next: "1", sure: false })], "members");
    expect(said).toEqual([
      '6 handicaps were left blank because they may be written with a comma: line 2 (zz-P0), read as 10 with "1" in the next cell; line 3 (zz-P1), read as 11 with "2" in the next cell; line 4 (zz-P2), read as 12 with "3" in the next cell; line 5 (zz-P3), read as 13 with "4" in the next cell; line 6 (zz-P4), read as 14 with "5" in the next cell and 1 more. If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, then import those lines again.',
      'Check 1 handicap: line 9 (zz-Dee) was read as 20, with "1" in the next cell. If it is 20,1, put it in quotes ("20,1") or save the file with semicolons, then import that line again.',
    ]);
  });
});
