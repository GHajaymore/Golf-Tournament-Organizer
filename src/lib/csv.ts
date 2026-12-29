/**
 * CSV parsing shared by the two places clubs upload a list of people: a
 * tournament's entry list, and the club roster.
 *
 * Extracted rather than copied. The two importers have different rules about
 * what a row must contain — an entry needs an email because that is how the
 * player signs in, a roster member does not — but they must agree on what a
 * *column* is. A club whose spreadsheet says "Hcp Index" should not be
 * understood by one screen and rejected by the other.
 */
import { HANDICAP_BODIES } from "./domain/handicap-body";
import { idKey, numberKey, personKey, saysNothing } from "./domain/entry-member";
import { standingWritten, type EntryStanding } from "./domain/entry-standing";
import { inARow, lineSaid, linesSaid, namesUsedSay, twoNamesSay, type LineSaid, type LinesSaid, type NamePlace, type RunsOn } from "./domain/left-out-words";
import { DEFAULT_LOCALE } from "./domain/locale";

/** The character between the cells of a file: a comma, or what a club system in half of Europe and a paste from a spreadsheet write. */
export type Delimiter = "," | ";" | "\t";

const SEPARATORS: readonly Delimiter[] = [",", ";", "\t"];

/**
 * A LINE OF THE FILE AS HER EDITOR NUMBERS IT: the first is 1, and blank lines and line breaks inside a quoted cell are counted. A
 * type of its own (28 Dec 2026), so that a row's place among the rows, which is another number, is refused where a line is meant:
 * a file with one blank line in it named the wrong line for everybody below.
 */
declare const textLine: unique symbol;
export type LineNo = number & { readonly [textLine]: true };

/** One record of a file: its cells, the text line it starts on, and what is worth asking of a cell that runs over lines. */
interface CsvRecord {
  cells: string[];
  line: LineNo;
  /** How many of each character separate its cells. */
  separators: Record<Delimiter, number>;
  /** The record cut at the line breaks inside its quoted cells: each text line as it would be read on its own. One for most records. */
  cuts: TextLine[];
}
interface TextLine {
  cells: string[];
  /** How many of them, from the left, stand inside the quoted cell that runs on to this line. */
  inside: number;
}
const newRecord = (line: number): CsvRecord => ({ cells: [], line: line as LineNo, separators: { ",": 0, ";": 0, "\t": 0 }, cuts: [{ cells: [], inside: 0 }] });

/**
 * THE ONE READER OF A FILE'S CHARACTERS (28 Dec 2026). A record is not a line: `"Flat 2\n14 High Street"` in an Address column is ONE
 * cell with a line break in it, and every spreadsheet writes it that way. Splitting on line breaks first made its tail a member.
 *
 * A quote mark opens a cell only at the cell's START (spaces and a byte-order mark aside). Anywhere else it is a letter: `5" putter` in
 * a Notes column opened a cell that swallowed the lines after it, and the next golfer's handicap was written on the one before. After
 * the quote mark that closes, only spaces may come before the next cell or the end of the line. Anything else, or no closing mark at
 * all, is `broken`: where the cell ends cannot be known, so nothing after it can be read. Two quote marks inside a cell are one.
 */
function* recordsOf(text: string, separators: readonly Delimiter[]): Generator<CsvRecord | (Pick<CsvRecord, "separators"> & { broken: LineNo })> {
  let line = 1;
  let record = newRecord(line);
  let cur = "";
  let at: "start" | "plain" | "quoted" | "closed" = "start";
  let openedOn = 1;
  /** The quoted cell being read, a text line at a time, each cut into the cells it would be. */
  let inside = [[""]];
  for (let i = 0; i <= text.length; i += 1) {
    const c = text[i];
    const ends = i === text.length;
    // \r\n is one line end, and so is either alone.
    const breaks = c === "\n" || (c === "\r" && text[i + 1] !== "\n");
    if (at === "quoted") {
      if (ends) break;
      if (c === '"' && text[i + 1] === '"') i += 1;
      else if (c === '"') {
        at = "closed";
        continue;
      }
      const cells = inside[inside.length - 1];
      if (breaks) {
        line += 1;
        inside.push([""]);
      } else if (separators.includes(c as Delimiter)) cells.push("");
      else cells[cells.length - 1] += c;
      cur += c;
      continue;
    }
    if (ends || breaks || separators.includes(c as Delimiter)) {
      record.cells.push(cur);
      const runsOver = at === "closed" && inside.length > 1;
      record.cuts[record.cuts.length - 1].cells.push(...(runsOver ? inside[0] : [cur]));
      if (runsOver) record.cuts.push(...inside.slice(1).map((cells) => ({ cells, inside: cells.length })));
      if (ends || breaks) {
        yield record;
        line += 1;
        record = newRecord(line);
      } else record.separators[c as Delimiter] += 1;
    } else {
      if (c === "\r") continue;
      const blank = c.trim() === "";
      if (at === "closed") {
        if (blank) continue;
        yield { broken: openedOn as LineNo, separators: record.separators };
        return;
      }
      if (at === "start" && c === '"') {
        at = "quoted";
        cur = "";
        openedOn = line;
        inside = [[""]];
        continue;
      }
      if (!blank) at = "plain";
      cur += c;
      continue;
    }
    cur = "";
    at = "start";
  }
  if (at === "quoted") yield { broken: openedOn as LineNo, separators: record.separators };
}

const isBlank = (record: CsvRecord): boolean => record.cells.every((c) => c.trim() === "");

/**
 * WHICH CHARACTER SEPARATES THE CELLS (K4-A, 27 Dec 2026). ONE answer, asked once, of the HEADING, by `parseCsv`.
 *
 * A club's system in Germany writes `Name;Email;Handicap`, and a copy out of a spreadsheet is separated by tabs. The whole heading
 * was read as one column and the secretary was told her file has no Name column. The one of `;`, tab and `,` that the heading
 * holds most of, counted OUTSIDE quotes, is the separator. A tie is the comma, which is what every file was read by before, and so
 * is a heading of one column. Never asked of a row: a note with semicolons in it would turn a comma file into another file, and
 * 12,4 in a semicolon file is a handicap and not two cells. Not a pipe, and not a setting she picks.
 *
 * Handed the whole file, and reads no further than its first line that is not blank. A heading with a quote mark that is never closed
 * is asked of what stands before the mark: read as commas, `Name;"Handicap` had no Name column, and the line to put right was not said.
 */
export function delimiterOf(text: string): Delimiter {
  for (const heading of recordsOf(text, SEPARATORS)) {
    if (!("broken" in heading) && isBlank(heading)) continue;
    const seen = heading.separators;
    if (seen[";"] > seen[","] && seen[";"] > seen["\t"]) return ";";
    if (seen["\t"] > seen[","] && seen["\t"] > seen[";"]) return "\t";
    break;
  }
  return ",";
}

/**
 * Splits one line of a file at the character it is TOLD, honouring quoted fields that contain it. The second argument is required:
 * a caller that left it out would read a semicolon file as one column again.
 */
export function splitCsvLine(line: string, delimiter: Delimiter): string[] {
  for (const record of recordsOf(line, [delimiter])) return "broken" in record ? [] : record.cells;
  return [];
}

/**
 * Header spellings we accept for each field.
 *
 * Generous on purpose. These files come out of club management systems,
 * handicap exports and whatever a committee member typed in Excel, and a
 * rejected import over the word "Mobile" is a support email rather than a
 * data problem.
 */
/**
 * A HANDICAP ID, WHOEVER ISSUED IT (no-email player identity, PR 1). Read into
 * the `ghin` field — `Player.ghin` and `Member.ghin` already hold "the player's
 * number with their own body". Each body's own name for its number comes from
 * `HANDICAP_BODIES`, so a body added there brings its header with it.
 */
const HANDICAP_ID_ALIASES = [
  ...new Set([
    "ghin",
    "ghin number",
    "ghin #",
    "ghin id",
    "handicap number",
    "handicap id",
    "whs number",
    "whs id",
    "cdh",
    "cdh number",
    "golf id",
    "golf ireland number",
    "golf canada number",
    ...HANDICAP_BODIES.map((b) => b.number.toLowerCase()),
  ]),
];

export const CSV_COLUMN_ALIASES: Record<string, string[]> = {
  name: ["name", "player", "player name", "full name", "member", "member name"],
  firstName: ["first name", "firstname", "first", "given name", "forename"],
  lastName: ["last name", "lastname", "last", "surname", "family name"],
  handicap: ["handicap", "hcp", "handicap index", "index", "hi", "h'cap"],
  email: ["email", "e-mail", "email address", "e-mail address"],
  phone: ["phone", "phone number", "mobile", "cell", "cell phone", "telephone", "contact"],
  handicapType: ["handicap type", "9/18", "hcp type", "holes"],
  ghin: HANDICAP_ID_ALIASES,
  /** Member or guest — read through `standingWritten` (`domain/entry-standing.ts`). */
  standing: ["member or guest", "member/guest", "member / guest", "membership", "category", "standing"],
  /** A column headed "Guest", where yes means a guest. */
  guestFlag: ["guest", "guest?", "is guest"],
  homeClub: ["home club", "club", "home course"],
  gender: ["gender", "sex", "m/f"],
  memberNumber: ["member number", "member no", "member #", "membership number", "member id"],
  preferredTee: ["preferred tee", "tee", "tees", "default tee"],
  notes: ["notes", "note", "comment", "comments"],
};

/** The field a header cell names, or null when we don't recognise it. A heading written on two lines of its cell is the same heading. */
export function matchColumn(header: string): string | null {
  // Byte-order marks ride along on the first cell of a file saved by Excel
  // and would otherwise make the name column unrecognisable — the single most
  // common reason a valid CSV appears to have no header.
  const h = headingAsWritten(header).toLowerCase();
  for (const [field, aliases] of Object.entries(CSV_COLUMN_ALIASES)) {
    if (aliases.includes(h)) return field;
  }
  return null;
}

/** A heading as the file wrote it, on one line: the byte-order mark a spreadsheet puts on the first one, and the spaces round it, aside. */
function headingAsWritten(header: string): string {
  return header.replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim();
}

export interface CsvTable {
  /** Field name per column position; null where the header wasn't recognised. */
  columns: (string | null)[];
  /** The heading row as the file wrote it, trimmed, so a sentence can name a column the secretary will recognise. */
  headers: string[];
  /** The character between its cells (`delimiterOf`). Nothing else decides it again. */
  delimiter: Delimiter;
  /** Data rows, already split. Header and blank lines excluded, `,,,` among them. None of them where the file is `broken`. */
  rows: string[][];
  /** The text line each row starts on, in step with `rows`. What a sentence names; never the row's place, which the switches use. */
  lines: LineNo[];
  /** The rows with a cell in quotes that runs on to a text line which looks like a line of its own (`runsOnLines`). Null: the headings. */
  runsOn: Array<{ row: number | null; line: LineNo; to: LineNo }>;
  /** The line a quote mark opens a cell on that is not closed at its end, or null. Asked by `brokenRefusal`. */
  broken: LineNo | null;
  /** The first line that holds a letter lost before the file reached us (U+FFFD), or null. Asked by `fileRefusal`. */
  lost: LineNo | null;
}

/** The line of the first � of a text, or null: what a reader writes for a letter it could not make out. Nobody's name has one. */
function lostLetter(text: string): LineNo | null {
  const at = text.indexOf("\uFFFD");
  return at < 0 ? null : (((text.slice(0, at).match(/\r\n|\r|\n/g) ?? []).length + 1) as LineNo);
}

/**
 * WHERE A QUOTED CELL RUNS ON TO WHAT MAY BE A LINE OF ITS OWN, OR NULL. A stray quote mark closed by the next one lines below is a cell
 * every spreadsheet would read, and it swallows the people between. Either of these shows it:
 *
 *   the counting   the first text line has as many cells as the heading, and so has a later one; and neither holds, under a heading,
 *                  what that heading never does (`neverUnder`): the two lines of an address in the middle of a row count the same.
 *   the reading    a later text line, as far as the quoted cell goes, laid under the headings from the left: a name in the name's
 *                  place, and something that fits its own heading (`fitsUnder`). People on lines shorter than the heading: `Bo,5`.
 *
 * `headings` is the table the lines are laid under. The heading record is asked the same of itself: its first line is the headings, and
 * a later one is counted only where the whole of it is inside one quoted cell, because `"Handicap⏎Index","Home⏎club"` is headings too.
 */
function runsOnTo(record: CsvRecord, headings: CsvTable, isHeading: boolean): LineNo | null {
  if (record.cuts.length < 2) return null;
  const fields = headings.columns;
  const couldBe = (cells: string[]) => cells.length === fields.length && !cells.some((c, i) => neverUnder(fields[i], c.trim()));
  const counts = fields.length > 1 && (isHeading || couldBe(record.cuts[0].cells));
  const later = record.cuts.findIndex(({ cells, inside }, i) => {
    if (i === 0) return false;
    if (counts && couldBe(cells) && (!isHeading || inside === cells.length)) return true;
    const own = cells.slice(0, inside);
    return own.length > 1 && nameFrom(headings, own) !== "" && own.some((c, at) => fitsUnder(fields[at], c.trim(), headings.headers[at] ?? ""));
  });
  return later > 0 ? ((record.line + later) as LineNo) : null;
}

/** Words under a heading that never holds words. Kept narrow, so "Scr" and "12..4" are still a handicap somebody wrote badly. */
function neverUnder(field: string | null, value: string): boolean {
  if (saysNothing(value)) return false;
  if (field === "email") return !value.includes("@");
  if (field === "phone") return !/\d/.test(value);
  return field === "handicap" && /\p{L}.*\s.*\p{L}/u.test(value);
}

/** A hole of a file of scores: "7", "H7" or "Hole 7". It is no field of a person's. */
const A_HOLE = /^(h(ole)?\s*)?\d{1,2}$/i;
/** Whether a cell is what its heading asks for. A postcode is not a number, and "14 High St" is not a phone. */
function fitsUnder(field: string | null | undefined, value: string, heading: string): boolean {
  if (!field && A_HOLE.test(heading)) return /^\d{1,2}$/.test(value);
  if (field === "handicap") return /^[+\-\u2212]?\d{1,2}([.,]\d+)?$/.test(value);
  if (field === "email") return /^\S+@\S+$/.test(value);
  if (field === "phone") return /^[+\d\s().-]+$/.test(value) && value.replace(/\D/g, "").length > 5;
  return (field === "ghin" || field === "memberNumber") && !saysNothing(value) && (/^[\d\s.-]*\d[\d\s.-]*$/.test(value) || /^\S*\d\S*$/.test(value));
}

/** Header row plus data rows, with blank lines dropped. */
export function parseCsv(csv: string): CsvTable | null {
  const delimiter = delimiterOf(csv);
  const records: CsvRecord[] = [];
  let broken: LineNo | null = null;
  for (const record of recordsOf(csv, [delimiter])) {
    if ("broken" in record) broken = record.broken;
    else if (!isBlank(record)) records.push(record);
  }
  if (records.length === 0 && broken === null) return null;
  const lost = lostLetter(csv);
  const header = records.length > 0 ? records[0].cells : [];
  // A file that cannot be read to its end gives no rows at all: a caller that forgets to ask why writes nobody.
  const data = broken === null ? records.slice(1) : [];
  const table: CsvTable = {
    columns: header.map(matchColumn),
    headers: header.map(headingAsWritten),
    delimiter,
    rows: data.map((r) => r.cells),
    lines: data.map((r) => r.line),
    runsOn: [],
    broken,
    lost,
  };
  if (broken !== null) return table;
  // The headings that run on are laid under what stands on their own first line, "Notes" and not "Notes, zz Ann, 12".
  const first = records[0].cuts[0].cells;
  const own = { ...table, headers: first.map(headingAsWritten), columns: first.map(matchColumn) };
  table.runsOn = records.flatMap((r, i) => {
    const to = i === 0 ? runsOnTo(r, own, true) : runsOnTo(r, table, false);
    return to === null ? [] : [{ row: i === 0 ? null : i - 1, line: r.line, to }];
  });
  return table;
}

/**
 * WHY THIS FILE IS NOT READ AT ALL, OR NULL. Asked straight after `parseCsv` by every importer: a cell whose end cannot be found leaves
 * nobody after it to be read with certainty, so nobody is.
 */
export function brokenRefusal(table: CsvTable): string | null {
  if (table.broken === null) return null;
  return (
    `Line ${table.broken} has a quote mark (") that opens a cell and is not closed at its end, so nothing was imported: ` +
    "we cannot tell where the cell ends. Close it or take it out, and upload the file again."
  );
}

/**
 * THE SAME, OF A FILE OF PEOPLE, on the server. A letter that is gone cannot be put back, and a name is stored from the file: the screen
 * reads the letters (`file-text.ts`), and a tab opened before it did still sends what it could not read as �. A file of scores writes no
 * name, only finds who it is among the players, so it asks `brokenRefusal` alone.
 */
export function fileRefusal(table: CsvTable): string | null {
  const broken = brokenRefusal(table);
  if (broken || table.lost === null) return broken;
  return `Line ${table.lost} has a letter that was lost when the file was saved (\uFFFD), so nothing was imported. Correct the letter on that line, or export the list again as "CSV UTF-8", and upload the file.`;
}

/** The lines whose quoted cell runs on to what looks like another line, to name (`runsOnSay`). */
export function runsOnLines(table: CsvTable): RunsOn[] {
  return table.runsOn.map(({ row, line, to }) => ({ ...lineSaid(line, row === null ? "the headings" : nameFrom(table, table.rows[row])), to }));
}

/** A handicap that may be written with a comma: the whole number read, the digits in the next cell, and whether the app is sure. */
export interface CommaHandicap {
  /** The column of the handicap cell; the digits are in the next. */
  at: number;
  read: string;
  next: string;
  /** True: the two cells are not read at all. False: read as today, and she is asked to check. */
  sure: boolean;
}

/** The headings that say who she is: one digit is nobody's handicap ID and nobody's name, so it is never read as one (`cellsRead`). */
const SAYS_WHO: ReadonlySet<string> = new Set(["ghin", "name", "firstName", "lastName"]);
/** The headings under which one digit is more likely the end of the handicap before it than anything of its own, on a full line too. */
const NEVER_ONE_DIGIT: ReadonlySet<string> = new Set([...SAYS_WHO, "homeClub", "gender", "preferredTee", "notes"]);

/**
 * 12,4 NOT QUOTED IN A COMMA FILE, ON A LINE THAT IS NOT TOO LONG. `zz-Bea,12,4,` under Name, Handicap, Phone is three values, so
 * `tooManyValues` lets it by: she was 12 with a phone of "4", and 12 for 12.4 went into strokes without a word. No file is refused and
 * no line is left out. ONE answer, for every importer of people, by what the next cell is under:
 *
 *   Email, Phone                      one digit or two, on any line. SURE: that is never an address or a number to ring. Neither cell
 *                                     is read (`cell` and `cellHolding` below give a blank for both), so she goes in with no
 *                                     handicap, and is named.
 *   Home club, Tee, Gender, Notes     one digit, on any line. NOT SURE: read as the whole number, and named to be checked.
 *   Handicap ID, and a name           the same, and the digit is a blank: a father's 12,4 and his son's 20,4 were one ID of "4", and the
 *                                     son was left out (Golf, 28 Dec 2026).
 *   9 or 18 holes                     any figure is a cell of its own. Read as today, and nothing is said.
 *   Member number, and any other      a member number, a flight or a locker may well be 4. NOT SURE for one digit, on a line whose last
 *                                     cell is empty or that is shorter than the headings; on a full line, nothing is said.
 *
 * TWO digits under anything but Email or Phone are read as today, and nothing is said. The whole table is Golf's (Product Lead,
 * 28 Dec 2026, no. 5, and "The comma table" later that day).
 *
 * Only in a file separated by commas: in any other, 12,4 is one cell and is read as 12.4.
 */
export function commaInHandicap(table: CsvTable, row: string[]): CommaHandicap | null {
  if (table.delimiter !== ",") return null;
  for (let at = 0; at + 1 < table.columns.length; at += 1) {
    if (table.columns[at] !== "handicap") continue;
    const read = (row[at] ?? "").trim();
    const next = (row[at + 1] ?? "").trim();
    if (!/^[+\-\u2212]?\d{1,2}$/.test(read) || !/^\d{1,2}$/.test(next)) continue;
    const under = table.columns[at + 1];
    if (under === "email" || under === "phone") return { at, read, next, sure: true };
    if (under === "handicapType" || next.length > 1) continue;
    const short = row.length < table.columns.length || (row[row.length - 1] ?? "").trim() === "";
    if (short || (under !== null && NEVER_ONE_DIGIT.has(under))) return { at, read, next, sure: false };
  }
  return null;
}

/** A row's cells as every reader takes them: trimmed, and the two a comma was surely written in (`commaInHandicap`), or a digit under a heading that says who she is, as blanks. */
function cellsRead(table: CsvTable, row: string[]): (i: number) => string {
  const comma = commaInHandicap(table, row);
  const out = comma?.sure ? comma.at : -2;
  const digit = comma && SAYS_WHO.has(table.columns[comma.at + 1] ?? "") ? comma.at + 1 : -1;
  return (i) => (i === out || i === out + 1 || i === digit ? "" : (row[i] ?? "").trim());
}

/** Whether a line's handicap ID was not read, because it is more likely the end of a handicap written 12,4 (`commaInHandicap`). */
export function idLostToComma(table: CsvTable, row: string[]): boolean {
  const comma = commaInHandicap(table, row);
  return comma !== null && table.columns[comma.at + 1] === "ghin";
}

/**
 * Reads a field from a row, trimmed, or "" when the column is absent.
 *
 * Takes the first column carrying a VALUE rather than the first column
 * carrying the name. Two headers can legitimately claim one field — "Phone"
 * and "Mobile" are both a phone number, and a club system that exports both
 * routinely fills one and leaves the other blank. Reading the first position
 * unconditionally then returned an empty string for a row that plainly had a
 * number in it, and the importer skipped the entrant as unreachable.
 *
 * Falls back to the first matching column when every one of them is empty, so
 * "no value" still reads as "".
 */
export function cell(table: CsvTable, row: string[], field: string): string {
  const written = cellsRead(table, row);
  let first = -1;
  for (let i = 0; i < table.columns.length; i += 1) {
    if (table.columns[i] !== field) continue;
    if (first === -1) first = i;
    const value = written(i);
    if (value) return value;
  }
  return first === -1 ? "" : written(first);
}

/** The first of a field's columns whose cell `holds` something, trimmed, or "". */
function cellHolding(table: CsvTable, row: string[], field: string, holds: (value: string) => boolean): string {
  const written = cellsRead(table, row);
  for (let i = 0; i < table.columns.length; i += 1) {
    if (table.columns[i] !== field) continue;
    const value = written(i);
    if (holds(value)) return value;
  }
  return "";
}

/**
 * A CELL THAT SAYS SOMETHING, READ ONCE FOR EVERY IMPORTER (Golf, 24 Dec 2026). "N/A", "none", "-" and the like are a blank, by one
 * list (`saysNothing`), in every cell a file fills in but the name and the handicap, which have readers of their own. In the phone
 * cell they were kept as the member's phone, and as a new number they asked again for a yes to texts; in the notes they were notes.
 */
export function saidCell(table: CsvTable, row: string[], field: string): string {
  return cellHolding(table, row, field, (v) => !saysNothing(v));
}

/**
 * The three cells that say who a row is. In the email cell "N/A" was read as a broken address, so a club whose system writes it down
 * the column had every line of its file refused; in the entry list's handicap ID cell it was stored, and made a guest a member.
 */
export function emailCell(table: CsvTable, row: string[]): string {
  return saidCell(table, row, "email").toLowerCase();
}
export function handicapIdCell(table: CsvTable, row: string[]): string {
  return cellHolding(table, row, "ghin", (v) => idKey(v) !== "");
}
/**
 * THE HANDICAP CELL, FOR ALL THREE IMPORTING PLACES (K4-A, 27 Dec 2026): the member import, Check the list and the entry import. What
 * it holds is read by the one reader (`parseHandicapInput`), and what that cannot read is named to the secretary. So "N/A" and the
 * like are a blank here as in every other cell: nothing was given, nothing was lost, and nothing is named. And where "Handicap" says
 * N/A beside an "Index" that holds the figure, the figure is the one read.
 */
export function handicapCell(table: CsvTable, row: string[]): string {
  return saidCell(table, row, "handicap");
}

/**
 * A LINE WITH MORE VALUES THAN THE FILE HAS HEADINGS (Golf Product Lead, 27 Dec 2026, no. 8). A handicap written 12,4 in a comma
 * file, with no quotes round it, is two cells: it cannot be told from a fourth column, and reading the 12 gives her 0.4 of a stroke
 * too few. The line is left out and named by every importer of people, and the rest of the file goes in. Empty cells after the last
 * value are not values: a spreadsheet writes them for columns that once held something.
 */
export function tooManyValues(table: CsvTable, row: string[]): boolean {
  let values = row.length;
  while (values > 0 && row[values - 1].trim() === "") values -= 1;
  return values > table.columns.length;
}
export function memberNumberCell(table: CsvTable, row: string[]): string {
  return cellHolding(table, row, "memberNumber", (v) => numberKey(v) !== "");
}

/**
 * A row as it is written, to know the same row twice: word for word, capitals, the spaces around a cell and the empty columns at the
 * end aside. Asked by both importers.
 */
export function lineAsWritten(row: string[]): string {
  const cells = row.map((c) => c.trim().toLowerCase());
  while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
  return JSON.stringify(cells);
}

/**
 * What the row's own member-or-guest column says, or null when the file says
 * nothing readable (no such column, a blank, a word like "Social"). A
 * "Member or guest" column is read before a "Guest" yes/no column.
 */
export function standingCell(table: CsvTable, row: string[]): EntryStanding | null {
  return standingWritten(cell(table, row, "standing"), "standing") ?? standingWritten(cell(table, row, "guestFlag"), "guestFlag");
}

/**
 * Fields claimed by more than one header, for warning the organizer.
 *
 * Worth surfacing rather than silently resolving: two phone columns is
 * usually a spreadsheet somebody merged badly, and an import that quietly
 * picks one is how the wrong number ends up on the tee sheet.
 */
export function duplicateColumns(table: CsvTable): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const c of table.columns) {
    if (!c) continue;
    if (seen.has(c)) dupes.add(c);
    seen.add(c);
  }
  return [...dupes];
}

/**
 * The facts an import must never guess between, in the words the refusal uses: every column that reaches a person or decides strokes,
 * or says who she is. A contact detail or a handicap figure reaches a person (a call on the morning, a code sent, strokes given); a
 * tee picked from the wrong column is a whole field's worth of wrong strokes, a gender chooses the women's set, and a member number
 * says which member she is (Golf Product Lead, 28 Dec 2026, b, no. 2). And a figure for nine holes read as one for eighteen is half the
 * strokes. So picking one of two is a wrong fact stored. Other doubled
 * headings are left to `cell`: "Membership" beside "Category" is an ordinary club export that imports correctly, and refusing it
 * would turn away files that are read today (draft #1678, 9 Dec 2026). A doubled name is read as today and SAID (`doubledColumns`).
 */
const NEVER_GUESSED: Record<string, string> = {
  phone: "a phone number",
  email: "an email address",
  handicap: "a handicap",
  handicapType: "9 or 18 holes",
  ghin: "a handicap ID",
  preferredTee: "a tee",
  memberNumber: "a member number",
  gender: "a gender",
};

/**
 * WHETHER A CELL OF A DOUBLED COLUMN HOLDS ANYTHING. Asked of the one list (`saysNothing`), and for a handicap ID of the ID's own
 * reader (`idKey`): a column of zeros holds no ID, so "GHIN" of 0 down the file beside a filled "Handicap ID" is read and said, never
 * refused (Golf Product Lead, 28 Dec 2026, b, no. 4). A member number likewise, of its own (`numberKey`), which has always read 000 as
 * none. No other: a handicap of 0 is scratch and holds something.
 */
const holdsAnything = (field: string, value: string): boolean =>
  field === "ghin" ? idKey(value) !== "" : field === "memberNumber" ? numberKey(value) !== "" : !saysNothing(value);

/** The longest heading a sentence gives back. A file comes from somebody else's system: what it wrote is echoed as text, and only so much. */
const HEADING_SHOWN_MAX = 40;
const shownHeading = (heading: string): string => (heading.length > HEADING_SHOWN_MAX ? `${heading.slice(0, HEADING_SHOWN_MAX)}…` : heading);

/** The headings the app has no column for, as the file wrote them: nothing under them is read, and both importers say so. */
export function unusedHeadings(table: CsvTable): string[] {
  return table.headers.filter((h, i) => table.columns[i] === null && h !== "").map(shownHeading);
}

/** Whether a column of this field holds anything on any line. */
export function columnHolds(table: CsvTable, field: string): boolean {
  return table.columns.some((c, i) => c === field && table.rows.some((row) => holdsAnything(field, row[i] ?? "")));
}

/**
 * ONE FACT IN TWO COLUMNS (QA gate 1677; draft #1678; ruled by the Golf Product Lead, 27 Dec 2026, no. 10). Asked by both importers
 * of people straight after the file is parsed and before a row is read: the entry list in the one reading Check the list and the
 * import share, and the member import.
 *
 *   more than one of the columns holds anything, in any row    `refusal`: nothing is imported, and the headings are named as the
 *                                                              file wrote them. Even where every row agrees, and even where one
 *                                                              row of forty fills the second: one rule, and she deletes a column.
 *   one holds something and the others nothing, in every row   read (`cell` takes the one with a value), and `said`: club systems
 *                                                              export Phone, Mobile and Home phone side by side with one empty.
 *   none holds anything                                        nothing was used, so nothing is said.
 *
 * "Holds anything" is `holdsAnything`: N/A down a column is nothing in it, and neither is a handicap ID of zeros.
 *
 * TWO NAME COLUMNS are never refused: "Name" beside "Member" (yes or no) is an ordinary club export. Each line's name is read by
 * `namedOn`, and it is said which column was used, on which lines another was, and which lines give two names (`namesSaid`).
 */
export function doubledColumns(table: CsvTable): { refusal: string | null; said: string[] } {
  const said: string[] = [];
  for (const field of duplicateColumns(table)) {
    const what = NEVER_GUESSED[field];
    if (!what) continue;
    const at = table.columns.flatMap((c, i) => (c === field ? [i] : []));
    const name = (i: number) => shownHeading(table.headers[i] || field);
    // The 4 of an unquoted 12,4 under Phone is not a phone (`commaInHandicap`), so it is not a second one either. A handicap is there.
    const written = (row: string[], i: number) => (field === "handicap" ? (row[i] ?? "") : cellsRead(table, row)(i));
    const holding = at.filter((i) => table.rows.some((row) => holdsAnything(field, written(row, i))));
    if (holding.length > 1) {
      return {
        refusal:
          `The columns ${inARow(holding.map((i) => `"${name(i)}"`), "")} ${holding.length === 2 ? "both" : "all"} give ${what}, ` +
          "so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.",
        said: [],
      };
    }
    if (holding.length === 1) {
      const empty = at.filter((i) => i !== holding[0]).map(name);
      said.push(`${inARow(empty, "")} ${empty.length === 1 ? "has nothing in it" : "have nothing in them"}, so ${name(holding[0])} was used.`);
    }
  }
  return { refusal: null, said: [...said, ...namesSaid(table)] };
}

/** What `doubledColumns` says of the names: nothing for a file with one place for them. Only of the lines that are people. */
function namesSaid(table: CsvTable): string[] {
  const heading = (i: number) => shownHeading(table.headers[i] || table.columns[i] || "");
  /** The headings of a place: the column's own, or those of the first and last names that hold anything. */
  const headingsOf = (place: NameFrom): string[] =>
    place !== "halves"
      ? [heading(place)]
      : table.columns.flatMap((c, i) => ((c === "firstName" || c === "lastName") && table.rows.some((row) => halfOfAName((row[i] ?? "").trim()) !== "") ? [heading(i)] : []));
  const places: NameFrom[] = [...table.columns.flatMap((c, i) => (c === "name" ? [i] : [])), "halves"];
  const people = table.rows.flatMap((row, at) => (lineIs(table, row).is === "person" ? [{ line: table.lines[at], ...namedOn(table, row) }] : []));
  // The first place that gave somebody's name; a "Member" or "Guest" that stood for one only where no other did.
  const main = places.find((p) => people.some((l) => l.from === p && !l.standsIn)) ?? places.find((p) => people.some((l) => l.from === p));
  if (main === undefined) return [];
  const place = (p: NameFrom): NamePlace => {
    const lines = people.filter((l) => l.from === p).map((l) => lineSaid(l.line, l.name));
    // A first and last name that were not used are inside the name that was, or are said on their own line below.
    const holds = p !== "halves" && table.rows.some((row) => holdsAnything("name", row[p] ?? ""));
    return { headings: headingsOf(p), lines, unread: lines.length === 0 && holds };
  };
  return [
    ...namesUsedSay(place(main), places.filter((p) => p !== main).map(place)),
    ...twoNamesSay(people.flatMap((l) => (l.other ? [{ ...lineSaid(l.line, l.name), headings: headingsOf(l.other.from), says: l.other.name }] : []))),
  ];
}

/** Where a line's name stands: a column under a whole-name heading, or the first and last names together. */
type NameFrom = number | "halves";

/**
 * WHAT A CELL UNDER A WHOLE-NAME HEADING HOLDS (28 Dec 2026). "Member" is a name heading and a tick box, and a club system writes N/A
 * down a column it does not use: a member called "Yes" and a player called "N/A" were made of them.
 *
 *   a blank, N/A and the like, yes or no, one character, no letter in it    nothing: nobody's name
 *   "Member", "Guest" and the like                                          the word for what she is; her name only where the line has no
 *                                                                           other, because a club does enter "Guest"
 */
function wholeName(value: string): "name" | "standing" | "nothing" {
  if (saysNothing(value) || [...value].length < 2 || !/\p{L}/u.test(value)) return "nothing";
  if (standingWritten(value, "standing") !== null) return "standing";
  return standingWritten(value, "guestFlag") !== null ? "nothing" : "name";
}
/** A first or a last name, or "": Na and No are surnames, so only N/A and a dash are a blank here. */
function halfOfAName(value: string): string {
  return /^(n\/a|-+)$/i.test(value) ? "" : value;
}

interface NamedOn {
  name: string;
  from: NameFrom | null;
  /** The name is the word "Member" or "Guest", and the line has no other. */
  standsIn: boolean;
  /** Another column gives another name on this line. */
  other?: { name: string; from: NameFrom };
}

/**
 * WHOSE LINE THIS IS, AND FROM WHICH COLUMN. Club systems export "First Name"/"Last Name" at least as often as a single "Name", so both
 * are read: the whole-name columns from the left, then the first and last names together. A second name that is only the first and last
 * of the one read, or the same name written another way, is not another.
 */
export function namedOn(table: CsvTable, row: string[]): NamedOn {
  const written = cellsRead(table, row);
  const whole = table.columns.flatMap((c, from) => (c === "name" ? [{ name: written(from), from: from as NameFrom, held: wholeName(written(from)) }] : []));
  const halves = ["firstName", "lastName"].map((field) => cellHolding(table, row, field, (v) => halfOfAName(v) !== "")).filter(Boolean);
  const joined = halves.join(" ");
  const names = [
    ...whole.filter((w) => w.held === "name"),
    ...([...joined].length > 1 && /\p{L}/u.test(joined) ? [{ name: joined, from: "halves" as NameFrom, held: "name" as const }] : []),
  ];
  const read = names[0] ?? whole.find((w) => w.held === "standing");
  if (!read) return { name: "", from: null, standsIn: false };
  const words = new Set(personKey(read.name).split(" "));
  const inIt = (n: { name: string; from: NameFrom }) => personKey(n.name) === personKey(read.name) || (n.from === "halves" && personKey(n.name).split(" ").every((w) => words.has(w)));
  const other = names.find((n) => n !== read && !inIt(n));
  return { name: read.name, from: read.from, standsIn: read.held === "standing", ...(other ? { other: { name: other.name, from: other.from } } : {}) };
}

/** The name on a line, or "" where it holds none. */
export function nameFrom(table: CsvTable, row: string[]): string {
  return namedOn(table, row).name;
}

/**
 * A LINE AT THE FOOT OF A LIST THAT ADDS IT UP, by the whole of its name and nothing beside it that says who somebody is: the word for a
 * total alone, or with a figure or the word for what was counted, "Total players" and "TOTAL (24) =". "Count" and "Players" are a name
 * or a nickname until a figure stands beside them.
 */
const ADDING_UP = /^((sub |grand )?totals?|subtotals?|averages?|avg|sum|mean)$/;
const COUNTED = /^(count|players|members|entries)$/;
function saysATotal(name: string): boolean {
  const words = personKey(name).replace(/[^\p{L}\p{N}.,]+/gu, " ").split(" ").map((w) => w.replace(/^[.,]+|[.,]+$/g, "")).filter(Boolean);
  const figures = words.filter((w) => /^\d+([.,]\d+)*$/.test(w));
  const counted = words.filter((w) => COUNTED.test(w));
  const rest = words.filter((w) => !figures.includes(w) && !counted.includes(w)).join(" ");
  return ADDING_UP.test(rest) || (rest === "" && counted.length > 0 && figures.length > 0);
}
function addsUp(table: CsvTable, row: string[], name: string): boolean {
  return saysATotal(name) && !emailCell(table, row) && !saidCell(table, row, "phone") && !handicapIdCell(table, row) && !memberNumberCell(table, row);
}

/**
 * IS THIS LINE A PERSON? ONE answer, asked by both importers before anything of the line is read (28 Dec 2026). A line that is not is
 * left out and named: "Total, , 1" at the foot of a list was entered in the field off 1. `cell` is what stands where the name should.
 */
export function lineIs(table: CsvTable, row: string[]): { is: "person" | "too-many-values" | "total" | "no-name"; name: string; cell: string } {
  const { name } = namedOn(table, row);
  if (tooManyValues(table, row)) return { is: "too-many-values", name, cell: "" };
  if (name) return { is: addsUp(table, row, name) ? "total" : "person", name, cell: name };
  const at = table.columns.findIndex((c, i) => (c === "name" || c === "firstName" || c === "lastName") && (row[i] ?? "").trim() !== "");
  return { is: "no-name", name, cell: at < 0 ? "" : row[at] };
}

/** How many of a file's lines are people: what a casual round's few places are counted against. */
export function peopleIn(table: CsvTable): number {
  return table.rows.filter((row) => lineIs(table, row).is === "person").length;
}

/** The lines of a file that are not people, to name, for each reason: the same of the same file at the check and at either import. */
export interface LinesNotPeople {
  /** More values than the file has headings (`tooManyValues`). */
  tooManyValues?: LinesSaid;
  /** A total of the lines above it. */
  totals?: LinesSaid;
  /** No name on it. */
  noName?: LinesSaid;
}
export function linesNotPeople(table: CsvTable): LinesNotPeople {
  const out: Record<string, LineSaid[]> = { "too-many-values": [], total: [], "no-name": [] };
  table.rows.forEach((row, at) => {
    const line = lineIs(table, row);
    out[line.is]?.push(lineSaid(table.lines[at], line.is === "too-many-values" ? line.name : "", line.cell));
  });
  return { tooManyValues: linesSaid(out["too-many-values"]), totals: linesSaid(out.total), noName: linesSaid(out["no-name"]) };
}

/** Whether the table can yield a name at all — checked before importing. */
export function hasNameColumn(table: CsvTable): boolean {
  return (
    table.columns.includes("name") ||
    table.columns.includes("firstName") ||
    table.columns.includes("lastName")
  );
}

/**
 * The largest CSV worth sending to a server action.
 *
 * Next caps a server action's body at 1 MB by default, and exceeding it
 * rejects the request before any of our code runs: no error, no result, the
 * screen simply does nothing. A club uploading a whole season's entries got
 * silence and no reason to think anything had gone wrong.
 *
 * Under the limit rather than at it, because the body carries the action's own
 * framing as well as the text, and a file that squeaks past this check only to
 * be rejected by the platform is the same silent failure with extra steps.
 */
export const MAX_CSV_BYTES = 900_000;

/** The most rows an import of people reads (22 Dec 2026): a big club's whole list fits, and a longer file is split. */
export const MAX_CSV_ROWS = 5_000;

/** Why a file of this many rows is not imported, or null. Asked on the server, by every importer of people, before a row is read. */
export function csvRowsRefusal(rows: number): string | null {
  if (rows <= MAX_CSV_ROWS) return null;
  return (
    `That file has more than ${MAX_CSV_ROWS.toLocaleString(DEFAULT_LOCALE)} rows, which is too many to read in one go. ` +
    `Nothing was imported. Split it into a few smaller files and import them one after another.`
  );
}

/**
 * Why this file cannot be uploaded, or null when it can.
 *
 * Measured in BYTES, not characters. A roster of names with accents or a
 * non-Latin script encodes to more bytes than it has characters, and the limit
 * the platform enforces is on bytes — checking length would let exactly the
 * files most likely to be large through.
 */
export function csvSizeRefusal(bytes: number): string | null {
  if (bytes <= MAX_CSV_BYTES) return null;
  const mb = (bytes / 1_000_000).toFixed(1);
  return (
    `That file is ${mb} MB, which is too big to upload in one go (the limit is under 1 MB). ` +
    `Split it into a few smaller files and import them one after another — entries already ` +
    `loaded are skipped as duplicates, so an overlap does no harm.`
  );
}
