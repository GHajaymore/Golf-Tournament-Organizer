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
import { idKey, numberKey, saysNothing } from "./domain/entry-member";
import { standingWritten, type EntryStanding } from "./domain/entry-standing";
import { DEFAULT_LOCALE } from "./domain/locale";

/** The character between the cells of a file: a comma, or what a club system in half of Europe and a paste from a spreadsheet write. */
export type Delimiter = "," | ";" | "\t";

/**
 * WHICH CHARACTER SEPARATES THE CELLS (K4-A, 27 Dec 2026). ONE answer, asked once, of the HEADING line, by `parseCsv`.
 *
 * A club's system in Germany writes `Name;Email;Handicap`, and a copy out of a spreadsheet is separated by tabs. The whole heading
 * was read as one column and the secretary was told her file has no Name column. The one of `;`, tab and `,` that the heading
 * holds most of, counted OUTSIDE quotes, is the separator. A tie is the comma, which is what every file was read by before, and so
 * is a heading of one column. Never asked of a row: a note with semicolons in it would turn a comma file into another file, and
 * 12,4 in a semicolon file is a handicap and not two cells. Not a pipe, and not a setting she picks.
 */
export function delimiterOf(headingLine: string): Delimiter {
  const seen: Record<Delimiter, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let i = 0; i < headingLine.length; i += 1) {
    const c = headingLine[i];
    if (c === '"') {
      // A doubled quote inside a quoted heading is a quote, and leaves the state alone.
      if (inQuotes && headingLine[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && (c === "," || c === ";" || c === "\t")) seen[c] += 1;
  }
  if (seen[";"] > seen[","] && seen[";"] > seen["\t"]) return ";";
  if (seen["\t"] > seen[","] && seen["\t"] > seen[";"]) return "\t";
  return ",";
}

/**
 * Splits one line of a file at the character it is TOLD, honouring quoted fields that contain it. The second argument is required:
 * a caller that left it out would read a semicolon file as one column again.
 */
export function splitCsvLine(line: string, delimiter: Delimiter): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === delimiter) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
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

/** The field a header cell names, or null when we don't recognise it. */
export function matchColumn(header: string): string | null {
  // Byte-order marks ride along on the first cell of a file saved by Excel
  // and would otherwise make the name column unrecognisable — the single most
  // common reason a valid CSV appears to have no header.
  const h = header.replace(/^﻿/, "").trim().toLowerCase();
  for (const [field, aliases] of Object.entries(CSV_COLUMN_ALIASES)) {
    if (aliases.includes(h)) return field;
  }
  return null;
}

/** A heading as the file wrote it: the byte-order mark a spreadsheet puts on the first one, and the spaces round it, aside. */
function headingAsWritten(header: string): string {
  return header.replace(/^\uFEFF/, "").trim();
}

export interface CsvTable {
  /** Field name per column position; null where the header wasn't recognised. */
  columns: (string | null)[];
  /** The heading row as the file wrote it, trimmed, so a sentence can name a column the secretary will recognise. */
  headers: string[];
  /** The character between its cells (`delimiterOf`). Nothing else decides it again. */
  delimiter: Delimiter;
  /** Data rows, already split. Header excluded. */
  rows: string[][];
}

/**
 * Split a whole file into records, honouring newlines inside quoted cells.
 *
 * A record is not a line. `"Flat 2\n14 High Street"` in an Address column, or
 * a Notes cell somebody pressed Enter in, is ONE field containing a newline —
 * and every spreadsheet in the world writes it that way. Splitting on `\n`
 * first turned that row into two: the tail became a record of its own, and
 * because the roster importer matches a nameless row by name, it created a
 * member whose display name was the next cell along — in the reported case, a
 * real member's email address.
 *
 * So the quote state has to be tracked across the whole file rather than
 * within a line, which is the one thing a line-at-a-time reader cannot do.
 */
export function splitCsvRecords(csv: string): string[] {
  const records: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < csv.length; i += 1) {
    const c = csv[i];
    if (c === '"') {
      // A doubled quote is an escaped quote and leaves the state alone.
      if (inQuotes && csv[i + 1] === '"') {
        cur += '""';
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      cur += c;
      continue;
    }
    if (!inQuotes && (c === "\n" || c === "\r")) {
      // Swallow the \n of a \r\n pair rather than emitting an empty record.
      if (c === "\r" && csv[i + 1] === "\n") i += 1;
      records.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  records.push(cur);
  return records;
}

/** Header row plus data rows, with blank lines dropped. */
export function parseCsv(csv: string): CsvTable | null {
  const lines = splitCsvRecords(csv).filter((l) => l.trim() !== "");
  if (lines.length === 0) return null;
  const delimiter = delimiterOf(lines[0]);
  const header = splitCsvLine(lines[0], delimiter);
  return {
    columns: header.map(matchColumn),
    headers: header.map(headingAsWritten),
    delimiter,
    rows: lines.slice(1).map((l) => splitCsvLine(l, delimiter)),
  };
}

/** A handicap that may be written with a comma: the whole number read, the one digit in the next cell, and whether the app is sure. */
interface CommaHandicap {
  /** The column of the handicap cell; the digit is in the next. */
  at: number;
  read: string;
  next: string;
  /** True: the two cells are not read at all. False: read as today, and she is asked to check. */
  sure: boolean;
}

/**
 * 12,4 NOT QUOTED IN A COMMA FILE, ON A LINE THAT IS NOT TOO LONG (Golf Product Lead, 28 Dec 2026, no. 5). `zz-Bea,12,4,` under
 * Name, Handicap, Phone is three values, so `tooManyValues` lets it by: she was 12 with a phone of "4", and 12 for 12.4 went into
 * strokes without a word. No file is refused and no line is left out. ONE answer, for every importer of people:
 *
 *   a whole-number handicap, the very next cell one digit alone,    SURE: a lone digit is never an address or a number to ring. Neither
 *   and that cell under Email or Phone                              cell is read (`cell` and `cellHolding` below give a blank for both),
 *                                                                   so she goes in with no handicap, and is named.
 *   the same two cells under any other heading, on a line whose     NOT SURE: read as today, and named to be checked.
 *   last cell is empty or that is shorter than the headings
 *   anything else                                                   read as today, and nothing is said: `12,0412345678`, or a full line.
 *
 * Only in a file separated by commas: in any other, 12,4 is one cell and is read as 12.4.
 */
export function commaInHandicap(table: CsvTable, row: string[]): CommaHandicap | null {
  if (table.delimiter !== ",") return null;
  for (let at = 0; at + 1 < table.columns.length; at += 1) {
    if (table.columns[at] !== "handicap") continue;
    const read = (row[at] ?? "").trim();
    const next = (row[at + 1] ?? "").trim();
    if (!/^\+?\d{1,2}$/.test(read) || !/^\d$/.test(next)) continue;
    const under = table.columns[at + 1];
    if (under === "email" || under === "phone") return { at, read, next, sure: true };
    const short = row.length < table.columns.length || (row[row.length - 1] ?? "").trim() === "";
    return short ? { at, read, next, sure: false } : null;
  }
  return null;
}

/** A row's cells as every reader takes them: trimmed, and the two a comma was surely written in (`commaInHandicap`) as blanks. */
function cellsRead(table: CsvTable, row: string[]): (i: number) => string {
  const comma = commaInHandicap(table, row);
  const out = comma?.sure ? comma.at : -2;
  return (i) => (i === out || i === out + 1 ? "" : (row[i] ?? "").trim());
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
 * says which member she is (Golf Product Lead, 28 Dec 2026, b, no. 2). So picking one of two is a wrong fact stored. Other doubled
 * headings are left to `cell`: "Membership" beside "Category" is an ordinary club export that imports correctly, and refusing it
 * would turn away files that are read today (draft #1678, 9 Dec 2026). A doubled name is read as today and SAID (`doubledColumns`).
 */
const NEVER_GUESSED: Record<string, string> = {
  phone: "a phone number",
  email: "an email address",
  handicap: "a handicap",
  ghin: "a handicap ID",
  preferredTee: "a tee",
  memberNumber: "a member number",
  gender: "a gender",
};

/**
 * WHETHER A CELL OF A DOUBLED COLUMN HOLDS ANYTHING. Asked of the one list (`saysNothing`), and for a handicap ID of the ID's own
 * reader (`idKey`): a column of zeros holds no ID, so "GHIN" of 0 down the file beside a filled "Handicap ID" is read and said, never
 * refused (Golf Product Lead, 28 Dec 2026, b, no. 4). Only the ID: a handicap of 0 is scratch and holds something.
 */
const holdsAnything = (field: string, value: string): boolean => (field === "ghin" ? idKey(value) !== "" : !saysNothing(value));

/** The longest heading a sentence gives back. A file comes from somebody else's system: what it wrote is echoed as text, and only so much. */
const HEADING_SHOWN_MAX = 40;
const shownHeading = (heading: string): string => (heading.length > HEADING_SHOWN_MAX ? `${heading.slice(0, HEADING_SHOWN_MAX)}…` : heading);
/** "a and b", "a, b and c". */
const listed = (items: string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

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
 * TWO NAME COLUMNS are never refused: "Name" beside "Member" (yes or no) is an ordinary club export. Where more than one holds
 * anything the file is read as today (`cell`: the first that holds something on each line) and it is said which was used for names.
 */
export function doubledColumns(table: CsvTable): { refusal: string | null; said: string[] } {
  const said: string[] = [];
  for (const field of duplicateColumns(table)) {
    const what = NEVER_GUESSED[field];
    if (!what && field !== "name") continue;
    const at = table.columns.flatMap((c, i) => (c === field ? [i] : []));
    const name = (i: number) => shownHeading(table.headers[i] || field);
    const holding = at.filter((i) => table.rows.some((row) => holdsAnything(field, row[i] ?? "")));
    if (!what) {
      // Names: read as today, and said. The first of them that holds anything is the one `cell` takes.
      if (holding.length > 1) {
        const rest = holding.slice(1).map((i) => `"${name(i)}"`);
        said.push(`"${name(holding[0])}" was used for names. ${listed(rest)} ${rest.length === 1 ? "was not read as a name" : "were not read as names"}.`);
      }
      continue;
    }
    if (holding.length > 1) {
      return {
        refusal:
          `The columns ${listed(holding.map((i) => `"${name(i)}"`))} ${holding.length === 2 ? "both" : "all"} give ${what}, ` +
          "so nothing was imported: we will not guess which is right. Delete the column you do not want and upload the file again.",
        said: [],
      };
    }
    if (holding.length === 1) {
      const empty = at.filter((i) => i !== holding[0]).map(name);
      said.push(`${listed(empty)} ${empty.length === 1 ? "has nothing in it" : "have nothing in them"}, so ${name(holding[0])} was used.`);
    }
  }
  return { refusal: null, said };
}

/**
 * A person's name, from whichever columns the file happens to carry.
 *
 * Club systems export "First Name"/"Last Name" at least as often as a single
 * "Name", and requiring one shape means half the exports in the world need
 * editing in Excel before they will load.
 */
export function nameFrom(table: CsvTable, row: string[]): string {
  const whole = cell(table, row, "name");
  if (whole) return whole;
  const first = cell(table, row, "firstName");
  const last = cell(table, row, "lastName");
  return [first, last].filter(Boolean).join(" ").trim();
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
