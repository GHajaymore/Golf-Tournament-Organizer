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
import { standingWritten, type EntryStanding } from "./domain/entry-standing";

/** Splits one CSV line, honouring quoted fields containing commas. */
export function splitCsvLine(line: string): string[] {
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
    } else if (c === ",") {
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

export interface CsvTable {
  /** Field name per column position; null where the header wasn't recognised. */
  columns: (string | null)[];
  /** The header row as the file wrote it, trimmed, so a refusal can name a column the organizer will recognise. */
  headers: string[];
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
  const header = splitCsvLine(lines[0]);
  return {
    columns: header.map(matchColumn),
    headers: header.map((h) => h.replace(/^﻿/, "").trim()),
    rows: lines.slice(1).map(splitCsvLine),
  };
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
 *
 * When two such columns are BOTH filled, differently, this would take the first —
 * a guess. Both import doors refuse that file first (`doubledColumnRefusal`), for
 * the fields where a guess stores a wrong fact about a person.
 */
export function cell(table: CsvTable, row: string[], field: string): string {
  let first = -1;
  for (let i = 0; i < table.columns.length; i += 1) {
    if (table.columns[i] !== field) continue;
    if (first === -1) first = i;
    const value = (row[i] ?? "").trim();
    if (value) return value;
  }
  return first === -1 ? "" : (row[first] ?? "").trim();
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
 * The fields an import must never guess between, in the words the refusal uses.
 *
 * A contact detail or a handicap figure reaches a person (a call on the morning, a code
 * sent, strokes given), so picking one of two is a wrong fact stored. Other doubled fields
 * are left to `cell`: "Name" beside a "Member" yes/no column, or "Membership" beside
 * "Category", are ordinary club exports, and refusing them would turn away files that
 * import correctly today.
 */
const NEVER_GUESSED: Record<string, string> = {
  phone: "a phone number",
  email: "an email address",
  handicap: "a handicap",
  ghin: "a handicap ID",
};

/**
 * WHY THIS FILE CANNOT BE IMPORTED AS IT STANDS: two of its columns give one field
 * different values on the same row (QA gate 1677, 9 Dec 2026). Null when it can.
 *
 * The one rule both import doors ask, before anything is stored: the entry list
 * (`readEntryList`, so the preview refuses exactly what the import would) and the
 * roster (`importCsvMembers`). It refuses rather than warns, because a warning after
 * the import would have stored one of the two numbers already, and there is no way
 * to know which the club meant. Two columns where one is blank on a row, or where
 * both say the same, are not a guess: `cell` reads them as before.
 */
export function doubledColumnRefusal(table: CsvTable): string | null {
  for (const field of duplicateColumns(table)) {
    const what = NEVER_GUESSED[field];
    if (!what) continue;
    const at = table.columns.flatMap((c, i) => (c === field ? [i] : []));
    // One number written two ways ("07700 900111", "07700-900111") or one address in two
    // cases is the same fact, not a choice.
    const same = (v: string) => (field === "phone" ? v.replace(/[\s().-]/g, "") : v.trim().toLowerCase());
    const clashing = table.rows.flatMap((row, r) => (new Set(at.map((i) => same(row[i] ?? "")).filter(Boolean)).size > 1 ? [r] : []));
    if (clashing.length === 0) continue;
    const names = at.map((i) => `"${table.headers[i] || field}"`);
    const listed = names.length === 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    // The row as a spreadsheet numbers it: the header is row 1. (Blank lines, which the
    // reader drops, are not counted; a file saved from a spreadsheet has none.)
    const first = clashing[0];
    const person = nameFrom(table, table.rows[first]);
    const firstRow = `row ${first + 2}${person ? ` (${person})` : ""}`;
    const rows = clashing.length === 1 ? `${firstRow} has` : `${clashing.length} rows have`;
    const firstOf = clashing.length === 1 ? "" : `, the first being ${firstRow}`;
    return (
      `The columns ${listed} ${names.length === 2 ? "both" : "all"} give ${what}, and ${rows} a different one in each${firstOf}, ` +
      "so nothing was imported: we will not guess which is right. " +
      "Delete the column you do not want (or clear the unwanted cells) and upload the file again."
    );
  }
  return null;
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
