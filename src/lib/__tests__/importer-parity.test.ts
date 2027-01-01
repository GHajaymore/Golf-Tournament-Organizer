import { describe, it, expect } from "vitest";
import {
  parseCsv,
  cell,
  nameFrom,
  hasNameColumn,
  duplicateColumns,
  csvSizeRefusal,
  csvRowsRefusal,
  fileRefusal,
  emailCell,
  handicapIdCell,
  memberNumberCell,
  saidCell,
  MAX_CSV_BYTES,
  MAX_CSV_ROWS,
} from "@/lib/csv";
import { parseTeeSheet, teeSheetDrift, teeSheetAsPlayed } from "@/lib/domain/tee-sheet";
import { readSource } from "./source";

/**
 * D10, D13 and D14 of the 2026-08-12 audit, and the reading half of D12.
 *
 * D11 — the entry importer de-duplicating on name — is enforced in the action
 * and covered by the audit suite; there is nothing pure left to test here once
 * the name check is gone.
 */

const table = (csv: string) => parseCsv(csv)!;

describe("D10 — the two importers read the same headers", () => {
  it("builds a name from separate first and last columns", () => {
    // The entry importer looked only for a single "name" column, so a club
    // system exporting this loaded onto the roster and was rejected from the
    // entry list — the same file, the same app, two answers.
    const t = table("First Name,Last Name,Email\nTom,Halloran,tom@example.invalid");
    expect(hasNameColumn(t)).toBe(true);
    expect(nameFrom(t, t.rows[0])).toBe("Tom Halloran");
  });

  it("still prefers a single name column when the file has one", () => {
    const t = table("Name,First Name,Email\nTom Halloran,Ignored,tom@example.invalid");
    expect(nameFrom(t, t.rows[0])).toBe("Tom Halloran");
  });

  it("copes with only one half of the pair", () => {
    const t = table("Surname,Email\nHalloran,tom@example.invalid");
    expect(nameFrom(t, t.rows[0])).toBe("Halloran");
  });

  it("recognises no name column at all", () => {
    expect(hasNameColumn(table("Email,Handicap\na@b.test,10"))).toBe(false);
  });
});

describe("D14 — two headers claiming one field", () => {
  it("takes the column that actually has a value", () => {
    // "Phone" and "Mobile" both mean phone. A club system that exports both
    // and fills one left the importer reading the empty one and skipping the
    // entrant as unreachable.
    const t = table("Name,Phone,Mobile\nTom,,07700 900123");
    expect(cell(t, t.rows[0], "phone")).toBe("07700 900123");
  });

  it("takes the first when both are filled", () => {
    const t = table("Name,Phone,Mobile\nTom,07700 900111,07700 900222");
    expect(cell(t, t.rows[0], "phone")).toBe("07700 900111");
  });

  it("still reads empty when every claiming column is empty", () => {
    const t = table("Name,Phone,Mobile\nTom,,");
    expect(cell(t, t.rows[0], "phone")).toBe("");
  });

  it("reports the duplication so it can be surfaced", () => {
    const t = table("Name,Phone,Mobile,Email\nTom,,07700 900123,a@b.test");
    expect(duplicateColumns(t)).toEqual(["phone"]);
    expect(duplicateColumns(table("Name,Email\nTom,a@b.test"))).toEqual([]);
  });
});

describe("the cells that say who a row is, read one way by every importer (Golf, 24 Dec 2026)", () => {
  const t = table("Name,Email,E-mail address,Handicap ID,Member number\nTom,N/A,Tom@Example.invalid,n/a,TBC\nAnn,none,,007001,0042\nLee,lee@@example,,0,000");

  it("N/A and the like are a blank, and a second column of the field is still read", () => {
    expect(t.rows.map((r) => emailCell(t, r))).toEqual(["tom@example.invalid", "", "lee@@example"]);
    expect(t.rows.map((r) => handicapIdCell(t, r))).toEqual(["", "007001", ""]);
    expect(t.rows.map((r) => memberNumberCell(t, r))).toEqual(["", "0042", ""]);
  });

  it("so they are in the phone, home club, gender, preferred tee and notes cells, where a spreadsheet's 1.23E+11 is one too", () => {
    const more = table("Name,Phone,Mobile,Home club,Gender,Preferred tee,Notes\nTom,N/A,+1 555 0100,none,n/a,-,TBC\nAnn,1.23E+11,,zz Hill GC,F,Red,needs a buggy");
    const fields = ["phone", "homeClub", "gender", "preferredTee", "notes"];
    expect(more.rows.map((r) => fields.map((f) => saidCell(more, r, f)))).toEqual([
      ["+1 555 0100", "", "", "", ""],
      ["", "zz Hill GC", "F", "Red", "needs a buggy"],
    ]);
  });

  it("control: a file with none of those columns gives a blank for each", () => {
    const bare = table("Name\nTom");
    expect([emailCell(bare, bare.rows[0]), handicapIdCell(bare, bare.rows[0]), memberNumberCell(bare, bare.rows[0])]).toEqual(["", "", ""]);
  });
});

describe("a file with too many rows", () => {
  it("5,000 are read and 5,001 are refused, with what to do about it", () => {
    expect(MAX_CSV_ROWS).toBe(5000);
    expect(csvRowsRefusal(5000)).toBeNull();
    expect(csvRowsRefusal(5001)).toBe(
      "That file has more than 5,000 rows, which is too many to read in one go. Nothing was imported. Split it into a few smaller files and import them one after another.",
    );
  });
});

describe("one reader of a file, and no second one (K4-A, 27 Dec 2026)", () => {
  /** Every file that reads a row of somebody's file. `csv.ts` is the reader; the rest ask it. */
  const ASKERS = [
    ["src", "app", "actions", "roster.ts"],
    ["src", "app", "actions", "tournament.ts"],
    ["src", "lib", "domain", "csv-signups.ts"],
    ["src", "lib", "domain", "score-import.ts"],
  ];
  const reader = readSource("src", "lib", "csv.ts");

  it("the character between cells is decided in one place, from the heading line, and the splitter is always told it", () => {
    // One call of `delimiterOf`, in `parseCsv`; and the one scanner of the file is handed that answer.
    expect(reader.match(/\bdelimiterOf\(/g), "delimiterOf: its definition and one call").toHaveLength(2);
    expect(reader).toMatch(/const delimiter = delimiterOf\(csv\);/);
    const calls = reader.match(/\brecordsOf\([^)]*\)/g) ?? [];
    // Its definition; the question itself, which weighs all three; and the two that are told the answer.
    expect(calls).toEqual([
      "recordsOf(text: string, separators: readonly Delimiter[])",
      "recordsOf(text, SEPARATORS)",
      "recordsOf(line, [delimiter])",
      "recordsOf(csv, [delimiter])",
    ]);
  });

  it("no importer splits a line itself, or decides the character again", () => {
    for (const parts of ASKERS) {
      const src = readSource(...parts);
      const at = parts[parts.length - 1];
      // CONTROL: the file was read, and it asks the shared reader.
      expect(src, at).toMatch(/from "(@\/lib|\.\.)\/csv"/);
      expect(src.match(/\bsplitCsvLine\b|\bsplitCsvRecords\b|\bdelimiterOf\b|\bnormalizeDelimiters\b/g) ?? [], at).toEqual([]);
      expect(src.match(/\.split\(\s*(["'`])(,|;|\\t)\1\s*\)/g) ?? [], `${at}: a line split by hand`).toEqual([]);
    }
  });

  it("every importer asks whether the file could be read to its end, straight after it is parsed, on the server for a file of people", () => {
    for (const [parts, asks] of [[["src", "app", "actions", "roster.ts"], "fileRefusal"], [["src", "app", "actions", "tournament.ts"], "fileRefusal"], [["src", "lib", "domain", "score-import.ts"], "brokenRefusal"]] as const) {
      const src = readSource(...parts);
      const at = parts[parts.length - 1];
      expect(src.match(/\bparseCsv\(/g), `${at}: a file parsed`).toHaveLength(1);
      expect(src, at).toMatch(new RegExp(`const table = parseCsv\\(csv\\);[\\s\\S]{0,260}\\b${asks}\\(table\\)`));
      // And no line is numbered from a row's place.
      expect(src.match(/\blineSaid\((?!table\.lines\[|p\.line,)/g) ?? [], `${at}: a line numbered by hand`).toEqual([]);
    }
  });

  it("every screen that takes a list reads its letters in one place, and none by the browser's own reading, which loses them", () => {
    const SCREENS = ["ImportMembers.tsx", "RosterClient.tsx", "players/EntryFile.tsx", "ScoreImport.tsx"];
    for (const at of SCREENS) {
      const src = readSource("src", "components", at);
      // CONTROL: the screen has a file box, and asks the one reader.
      expect(src, at).toMatch(/type(=| = )"file"/);
      expect(src, at).toMatch(/\b(readListFile|textFromBytes)\(/);
      expect(src.match(/\bfile\s*\.text\(/g) ?? [], `${at}: its own reading`).toEqual([]);
    }
  });

  it("a handicap cell is read through the one cell reader in all three importing places, and the unread are collected in each", () => {
    const roster = readSource("src", "app", "actions", "roster.ts");
    const entries = readSource("src", "app", "actions", "tournament.ts");
    for (const [at, src] of [["roster.ts", roster], ["tournament.ts", entries]] as const) {
      expect(src.match(/cell\([^)]*"handicap"\)/g) ?? [], `${at}: the handicap cell read past handicapCell`).toEqual([]);
    }
    expect(roster.match(/parseHandicapInput\(handicapCell\(/g), "the member import").toHaveLength(1);
    expect(entries.match(/parseHandicapInput\(handicapCell\(/g), "Check the list, and the entry import").toHaveLength(2);
    // Each place hands what it could not read to the one collector, and each result carries it.
    expect(roster.match(/unread: linesSaid\(/g), "the member import").toHaveLength(1);
    expect(entries.match(/unread: linesSaid\(/g), "Check the list, and the entry import").toHaveLength(2);
  });

  it("both importers ask whether a column is given twice, before a row is read", () => {
    const whole = readSource("src", "app", "actions", "roster.ts");
    const roster = whole.slice(whole.indexOf("export async function importCsvMembers("));
    const entries = readSource("src", "app", "actions", "tournament.ts");
    // CONTROL: the member import was found.
    expect(roster.length).toBeLessThan(whole.length);
    // The member import: after the name-column refusal, before the members are read.
    const asked = roster.indexOf("doubledColumns(table)");
    expect(asked).toBeGreaterThan(roster.indexOf("hasNameColumn(table)"));
    expect(asked).toBeLessThan(roster.indexOf("prisma.member.findMany("));
    // The entry list: in the one reading Check the list and the import share, so both refuse the same file.
    const shared = entries.slice(entries.indexOf("async function readEntryList("), entries.indexOf("export async function previewCsvSignups("));
    expect(shared.length).toBeGreaterThan(0);
    expect(shared).toContain("doubledColumns(table)");
    expect(shared.indexOf("doubledColumns(table)")).toBeLessThan(shared.indexOf("fieldToJudge(prisma, eventId)"));
    // And the one rule is the reader's, asked of `duplicateColumns`.
    expect(reader).toMatch(/export function doubledColumns\(table: CsvTable\)[\s\S]*?duplicateColumns\(table\)/);
  });

  it("whether a line is a person is one answer, asked by both importers before they read it, and what is not is named by one collector", () => {
    const roster = readSource("src", "app", "actions", "roster.ts");
    const entries = readSource("src", "app", "actions", "tournament.ts");
    const plan = readSource("src", "lib", "domain", "csv-signups.ts");
    expect(roster.match(/\blineIs\(/g), "the member import").toHaveLength(1);
    expect(plan.match(/\blineIs\(/g), "the plan of an entry list").toHaveLength(1);
    expect(roster.match(/\blinesNotPeople\(/g), "the member import").toHaveLength(1);
    expect(entries.match(/\blinesNotPeople\(/g), "Check the list, and the entry import").toHaveLength(2);
    for (const [at, src] of [["roster.ts", roster], ["tournament.ts", entries], ["csv-signups.ts", plan]] as const) {
      expect(src.match(/\b(nameFrom|namedOn|tooManyValues)\(table\b/g) ?? [], `${at}: a name read past lineIs`).toEqual([]);
    }
    // A casual round's few places are counted against people, not lines.
    expect(entries).toMatch(/casualRoundFull\(event, peopleIn\(table\)\)/);
  });

  it("the headings nothing was read under come from one place, on Members and on Entries", () => {
    const roster = readSource("src", "app", "actions", "roster.ts");
    const entries = readSource("src", "app", "actions", "tournament.ts");
    for (const [at, src] of [["the member import", roster], ["the entry list", entries]] as const) expect(src.match(/\bunusedHeadings\(table\)/g), at).toHaveLength(1);
    expect(entries.match(/\.\.\.read\.ignored\b/g), "Check the list, and the import").toHaveLength(2);
    for (const at of ["RosterClient.tsx", "players/EntryFile.tsx", "EntryListAnswer.tsx"]) {
      expect(readSource("src", "components", at).match(/\bignoredColumnsSay\(/g), at).toHaveLength(1);
    }
  });

  it("12,4 not quoted on a line that is not too long is one answer: the readers ask it, and the three importing places say it through one saying", () => {
    const roster = readSource("src", "app", "actions", "roster.ts");
    const entries = readSource("src", "app", "actions", "tournament.ts");
    // The answer is asked by the one place both cell readers take a row through, so no importer can read a struck cell by another road.
    expect(reader).toMatch(/function cellsRead\(table: CsvTable, row: string\[\]\)[^}]*commaInHandicap\(table, row\)/);
    expect(reader.match(/const written = cellsRead\(table, row\);/g), "cell, cellHolding and namedOn").toHaveLength(3);
    // Each importing place asks the same answer for what it names, and says it through the one saying.
    expect(roster.match(/\bcommaInHandicap\(/g), "the member import").toHaveLength(1);
    expect(entries.match(/\bcommaInHandicap\(/g), "Check the list, and the entry import").toHaveLength(2);
    expect(roster.match(/\bcommaHandicapsSay\(/g), "the member import").toHaveLength(1);
    expect(entries.match(/\bcommaHandicapsSay\(/g), "Check the list, and the entry import").toHaveLength(2);
    // And the plan of an entry list reads its cells through the readers, never the row itself.
    expect(readSource("src", "lib", "domain", "csv-signups.ts").match(/\bcols\[/g) ?? [], "csv-signups.ts: a cell read past the readers").toEqual([]);
  });

  it("the three screens say what could not be read through one saying", () => {
    for (const parts of [["src", "components", "RosterClient.tsx"], ["src", "components", "EntryListAnswer.tsx"], ["src", "components", "players", "EntryFile.tsx"]]) {
      const src = readSource(...parts);
      const at = parts[parts.length - 1];
      expect(src, at).toMatch(/unreadFiguresSay\(/);
      expect(src, at).toMatch(/tooManyValuesSay\(/);
      expect(src, `${at}: its own words for it`).not.toMatch(/could not be read|cannot be read|more values than headings/);
    }
  });
});

describe("D13 — a file too big to send", () => {
  it("lets an ordinary file through", () => {
    expect(csvSizeRefusal(50_000)).toBeNull();
    expect(csvSizeRefusal(MAX_CSV_BYTES)).toBeNull();
  });

  it("refuses one over the limit, with what to do about it", () => {
    // Over the platform's body cap the request never reaches our code: no
    // error, no result, the screen simply does nothing. The only fix is to
    // catch it before sending.
    const refusal = csvSizeRefusal(2_400_000);
    expect(refusal).toMatch(/2\.4 MB/);
    expect(refusal).toMatch(/Split it into a few smaller files/);
  });

  it("measures bytes, not characters", () => {
    // A roster in a non-Latin script encodes to more bytes than it has
    // characters, and bytes are what the platform counts — so exactly the
    // files most likely to be too big would have slipped through a length check.
    const text = "é".repeat(500_000); // 500k characters, ~1MB in UTF-8
    expect(text.length).toBeLessThan(MAX_CSV_BYTES);
    expect(csvSizeRefusal(new TextEncoder().encode(text).length)).not.toBeNull();
  });
});

describe("D12 — a published sheet against a field that moved", () => {
  const sheet = parseTeeSheet(
    JSON.stringify({
      savedAt: "2026-08-01T09:00:00.000Z",
      startType: "tee",
      groups: [
        { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["p1", "p2", "p3", "p4"] },
        { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ["p5", "p6"] },
      ],
    }),
  )!;

  it("says nothing when the field is unchanged", () => {
    const drift = teeSheetDrift(sheet, new Set(["p1", "p2", "p3", "p4", "p5", "p6"]));
    expect(drift.stale).toBe(false);
    expect(drift.departed).toEqual([]);
    expect(drift.undrawn).toEqual([]);
  });

  it("names the group left short by a withdrawal", () => {
    // The audit's symptom: the group prints with three and nothing says why.
    const drift = teeSheetDrift(sheet, new Set(["p1", "p2", "p3", "p5", "p6"]));
    expect(drift.stale).toBe(true);
    expect(drift.departed).toEqual(["p4"]);
    expect(drift.shortGroups).toEqual(["Group 1"]);
  });

  it("counts a player who entered after the sheet went out", () => {
    // As much a mismatch as a departure: they have no tee time and no way to
    // find out except by asking.
    const drift = teeSheetDrift(sheet, new Set(["p1", "p2", "p3", "p4", "p5", "p6", "p7"]));
    expect(drift.stale).toBe(true);
    expect(drift.undrawn).toEqual(["p7"]);
    expect(drift.shortGroups).toEqual([]);
  });

  it("reads the sheet without the departed, leaving the stored draw alone", () => {
    const confirmed = new Set(["p1", "p2", "p3", "p5", "p6"]);
    const view = teeSheetAsPlayed(sheet, confirmed);
    expect(view.groups[0].playerIds).toEqual(["p1", "p2", "p3"]);
    // The original is untouched — this is a view, not a migration.
    expect(sheet.groups[0].playerIds).toHaveLength(4);
  });
});

describe("D6 — a newline inside a quoted cell", () => {
  it("keeps a multi-line address as one row", () => {
    // Every spreadsheet writes an Address or Notes cell this way. Splitting on
    // \n first turned one row into two.
    const t = table('Name,Email,Notes\n"Tom Halloran",tom@example.invalid,"Flat 2\n14 High Street"');
    expect(t.rows).toHaveLength(1);
    expect(nameFrom(t, t.rows[0])).toBe("Tom Halloran");
    expect(cell(t, t.rows[0], "email")).toBe("tom@example.invalid");
    expect(cell(t, t.rows[0], "notes")).toBe("Flat 2\n14 High Street");
  });

  it("does not invent a member named after somebody's email address", () => {
    // The reported symptom, and the reason this is not cosmetic. The tail of
    // the broken row became a record of its own, and the roster importer
    // matches a nameless row BY NAME — so it created a member whose display
    // name was the next cell along.
    const t = table('Name,Notes,Email\nTom Halloran,"line one\nline two",real.member@example.invalid');
    expect(t.rows).toHaveLength(1);
    expect(t.rows.map((r) => nameFrom(t, r))).toEqual(["Tom Halloran"]);
    expect(t.rows.some((r) => nameFrom(t, r).includes("@"))).toBe(false);
  });

  it("handles an escaped quote inside a multi-line cell", () => {
    const t = table('Name,Notes\nTom,"he said ""hello""\nthen left"');
    expect(t.rows).toHaveLength(1);
    expect(cell(t, t.rows[0], "notes")).toBe('he said "hello"\nthen left');
  });

  it("still splits ordinary rows, CRLF included", () => {
    const t = table("Name,Email\r\nTom,a@b.test\r\nSam,c@d.test\r\n");
    expect(t.rows).toHaveLength(2);
    expect(nameFrom(t, t.rows[1])).toBe("Sam");
  });

  it("copes with a quoted newline in the header itself", () => {
    const t = table('Name,"Email\nAddress"\nTom,a@b.test');
    expect(t.rows).toHaveLength(1);
    expect(nameFrom(t, t.rows[0])).toBe("Tom");
  });

  it("does not hang on an unterminated quote, and reads nobody rather than losing somebody", () => {
    // A truncated download. It was read as one long cell, and Sam was gone without a word: now the file is refused, by the line the
    // quote mark opens on (28 Dec 2026).
    const t = table('Name,Notes\nTom,"never closed\nSam,also here');
    expect([t.rows, t.lines, t.broken]).toEqual([[], [], 2]);
    expect(fileRefusal(t)).toMatch(/^Line 2 has a quote mark/);
  });
});

/**
 * THE TWO IMPORTERS READ "HANDICAP TYPE" THE SAME WAY (sweep 1, b16,
 * 2026-10-10).
 *
 * A nine-hole index is doubled before it is used (`handicap.ts`), so reading
 * the type wrong halves or doubles the strokes somebody receives. The roster
 * importer took "9" or a 9 standing on its own ("9 holes", "9-hole"); the
 * FIELD importer took the cell only when it was exactly "9". The same file —
 * exported by the same club system with "9 holes" in the column — gave a
 * member a nine-hole index on the roster and an eighteen-hole one in the
 * tournament.
 *
 * One reader now, and both importers are held to it.
 */
describe("b16 — one reading of the handicap-type column", () => {
  it("reads what a club system writes for a nine-hole index", async () => {
    const { parseHandicapType } = await import("@/lib/domain/registration-intake");
    for (const written of ["9", " 9 ", "9 holes", "9-hole", "9 Hole", "Nine", "nine holes", "9H"]) {
      expect(parseHandicapType(written), written).toBe("9");
    }
  });

  it("CONTROL: and does not find a nine where there is none", async () => {
    const { parseHandicapType } = await import("@/lib/domain/registration-intake");
    for (const written of ["", "18", "18 holes", "19", "90", "full", "WHS", "0.9", "1.9", "29"]) {
      expect(parseHandicapType(written), written || "(blank)").toBe("18");
    }
  });

  it("C1 a cell that says there is nothing in it says neither, and every word that says something is read as before", async () => {
    const { parseHandicapType, saidHandicapType } = await import("@/lib/domain/registration-intake");
    for (const nothing of ["", "  ", "N/A", "n/a", "NA", "none", "-", "TBC", null, undefined]) {
      expect(saidHandicapType(nothing), JSON.stringify(nothing)).toBeNull();
    }
    for (const word of ["9", "9 holes", "9H", "Nine", "18", "18 holes", "19", "full", "WHS", "0.9"]) {
      expect(saidHandicapType(word), word).toBe(parseHandicapType(word));
    }
  });

  it("both importers ask it, and neither keeps a reading of its own", async () => {
    const { readSource } = await import("./source");
    const field = readSource("src/app/actions/tournament.ts");
    const roster = readSource("src/app/actions/roster.ts");
    expect(field).toContain('saidHandicapType(cell(table, cols, "handicapType"))');
    expect(roster).toContain('saidHandicapType(cell(table, row, "handicapType"))');
    expect(field).not.toContain('cell(table, cols, "handicapType") === "9"');
    expect(roster).not.toContain('handicapText.trim() === "9"');
  });
});
