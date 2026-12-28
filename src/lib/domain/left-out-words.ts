import type { LineNo } from "../csv";
import { personKey, type Proof } from "./entry-member";

/**
 * WHO WAS LEFT OUT, OR LEFT WITHOUT A MEMBER, IN WORDS (Golf Product Lead, 24 Dec 2026, sections 4b and 4c). One place for the member
 * import (Members, Entries and the draw), the entry list, Add player and the field added to Members. Each is a sentence with names in
 * the middle: ten in sight, then a press for the rest (`NamesSaid`).
 */

/** A name, and how many lines of the file (or entries) it stands for. */
export interface NameLines {
  name: string;
  lines: number;
}

/** A sentence with names in it: what comes before them, the names, and what comes after. */
export interface NamesSay {
  lead: string;
  names: string[];
  tail: string;
}

/** How many names are in sight before the press for the rest. */
export const NAMES_IN_SIGHT = 10;

/** Names as they came, each once and in that order, with how many times. Capitals and accents do not make another name. */
export function tallyNames(names: readonly string[]): NameLines[] {
  const by = new Map<string, NameLines>();
  for (const name of names) {
    const seen = by.get(personKey(name));
    if (seen) seen.lines += 1;
    else by.set(personKey(name), { name, lines: 1 });
  }
  return [...by.values()];
}

const total = (who: readonly NameLines[]) => who.reduce((n, w) => n + w.lines, 0);
/** "zz-Tom Hale (2 lines)": more than one of a name is counted beside it. */
const named = (who: readonly NameLines[], several: string) => who.map((w) => (w.lines > 1 ? `${w.name} (${w.lines} ${several})` : w.name));
const which = (n: number) => (n === 1 ? "the app cannot tell which member it is" : "the app cannot tell which members they are");

/** The member import: lines left out. */
export function linesLeftOutSay(who: readonly NameLines[]): NamesSay {
  const n = total(who);
  return {
    lead: `${n} ${n === 1 ? "line was" : "lines were"} left out, because ${which(n)}: `,
    names: named(who, "lines"),
    tail:
      n === 1
        ? ". Nothing was changed or added for that name. Add or correct it by hand in Members."
        : ". Nothing was changed or added for these names. Add or correct them by hand in Members.",
  };
}

/** After it, where a name left out is on two lines or on two members. */
export const TELL_TWO_APART = "A handicap ID tells two people of one name apart: put it on each of them, in Members and in your file.";
/** After it, where more than ten lines were left out. */
export const NEW_NUMBERS_WAY_OUT =
  "If your club gave out new member numbers, take that column out of the file and import it again. The handicaps are then updated and the old numbers stay.";
/** Whether so many were left out that the club may have given out new numbers. */
export function mayBeNewNumbers(who: readonly NameLines[]): boolean {
  return total(who) > 10;
}

/** The member import: saved, without the email on the line. */
export function emailNotSavedSay(who: readonly NameLines[]): NamesSay {
  const n = total(who);
  return {
    lead: `The email was not saved for ${n === 1 ? "1 member, because another member has it" : `${n} members, because other members have them`}: `,
    names: named(who, "lines"),
    tail: ".",
  };
}

/** A member the import knew by the name alone, and what it put on him (`filledIn`). */
export interface NameFilled {
  name: string;
  filled: string[];
}

/**
 * The member import: a member known by the name alone, who has an email the file does not give, and what was put on him (ruled
 * 22 Dec 2026, reworded 24 Dec). It is saved, and named in sight for her to check, with what to do if he is the wrong one.
 */
export function checkTheNameSay(who: readonly NameFilled[]): NamesSay {
  if (who.length === 1) {
    const { name, filled } = who[0];
    return { lead: "Found by name only: ", names: [`${name} (${filled.join(", ")})`], tail: `. If that is the wrong ${name}, correct it in Members.` };
  }
  return {
    lead: `${who.length} members were found by name only: `,
    names: who.map((w) => `${w.name} (${w.filled.join(", ")})`),
    tail: ". If one is the wrong person, correct it in Members.",
  };
}

/** The member import, where no answer came back: it may have gone in, and sending it again is safe. */
export const IMPORT_NOT_HEARD = "We did not hear back, so it may have gone in. Import the file again: nobody is added twice.";

/** An entry list, the same. Its check writes nothing, and says so. */
export const ENTRIES_NOT_HEARD = "We did not hear back, so it may have gone in. Import the file again: anybody already in the field is skipped.";

/** An entry list, and Add player: entered, filed under no member. Never at the public entry link. */
export function noMemberSay(who: readonly NameLines[]): NamesSay {
  const n = total(who);
  return {
    lead: `${n} ${n === 1 ? "player was" : "players were"} entered without a link to Members, because ${which(n)}: `,
    names: named(who, "entries"),
    tail: ". Nothing was changed in Members.",
  };
}

/** An entry list: a row nothing tells apart from another row of its name in the same file. */
export function sameNameRowsSay(who: readonly NameLines[]): NamesSay {
  const n = total(who);
  return {
    lead:
      n === 1
        ? "1 row was left out, because nothing tells it apart from another row of that name: "
        : `${n} rows were left out, because nothing tells them apart from other rows of those names: `,
    names: named(who, "rows"),
    tail: ". Give each of them a handicap ID in the file, then import it again.",
  };
}

/** An entry list: a row whose email another player in the field has. An email is one player's sign-in, so it is never entered on two. */
export function emailTakenSay(who: readonly NameLines[]): NamesSay {
  const one = total(who) === 1;
  return {
    lead: one
      ? "1 row was left out, because its email is already used by another player in the field: "
      : `${total(who)} rows were left out, because their emails are already used by other players in the field: `,
    names: named(who, "rows"),
    tail: `. An email is one player's sign-in. Take the email off ${one ? "that row, or give it another" : "those rows, or give them another"}, then import it again.`,
  };
}

/** The field added to Members: who was not. */
export function notAddedSay(who: readonly NameLines[]): NamesSay {
  const n = total(who);
  return {
    lead: `${n} ${n === 1 ? "player was" : "players were"} not added to Members, because ${which(n)}: `,
    names: named(who, "entries"),
    tail: `. Add or correct ${n === 1 ? "that member" : "those members"} by hand.`,
  };
}

/* ── What a file's own cells did (K4-A, 27 Dec 2026) ─────────────────────────────────────────────────────────────────────────── */

/** A line of a file, named to the secretary: its number as her editor counts the text's lines, who it is, and the cell as it was written. */
export interface LineSaid {
  line: number;
  name: string;
  /** "" where the sentence is about the whole line. */
  cell: string;
}

/** Lines to name: how many there are, and the first few. The rest are a count: a long file's answer stays short. */
export interface LinesSaid {
  count: number;
  first: LineSaid[];
}

/** How many lines a sentence names before "and N more". */
const LINES_IN_SIGHT = 5;
/** A file comes from somebody else's system: a name or a cell is given back as text, and only so much of it. */
const NAME_SHOWN_MAX = 80;
const CELL_SHOWN_MAX = 20;
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** One line to name, by the number the reader gave it (`CsvTable.lines`): never a row's place, which the type refuses. */
export function lineSaid(line: LineNo, name: string, cell = ""): LineSaid {
  return { line, name: cut(name.trim(), NAME_SHOWN_MAX), cell: cut(cell.trim(), CELL_SHOWN_MAX) };
}

/** What a result carries of them, or nothing where there are none. */
export function linesSaid(all: readonly LineSaid[]): LinesSaid | undefined {
  return all.length === 0 ? undefined : { count: all.length, first: all.slice(0, LINES_IN_SIGHT) };
}

const andMore = (lines: LinesSaid): string => (lines.count > lines.first.length ? ` and ${lines.count - lines.first.length} more` : "");

/** "line 4 (zz Ann)", or "line 4" for a line with no name on it. */
const lineWho = (l: { line: number; name: string }): string => (l.name ? `line ${l.line} (${l.name})` : `line ${l.line}`);
/** "a", "a and b", "a, b and c", "a, b, c, d, e and 2 more". */
export const inARow = (shown: readonly string[], more: string): string =>
  more || shown.length < 2 ? `${shown.join(", ")}${more}` : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;

/** "line 4 ("N/A")", or "line 9" for a line whose cell is empty: a line whose name is no name, by what stands where it should. */
const lineCell = (l: LineSaid): string => (l.cell ? `line ${l.line} ("${l.cell}")` : `line ${l.line}`);
const leftOutLead = (lines: LinesSaid, at: "import" | "check"): string =>
  `${lines.count} ${lines.count === 1 ? "line" : "lines"} ${at === "check" ? "will be" : lines.count === 1 ? "was" : "were"} left out because ${lines.count === 1 ? "it" : "they"}`;

/** Lines nobody's name can be read on (`lineIs` in csv.ts), by both importers and at Check the list. */
export function noNameSay(lines: LinesSaid, at: "import" | "check"): string {
  return `${leftOutLead(lines, at)} ${lines.count === 1 ? "has" : "have"} no name: ${inARow(lines.first.map(lineCell), andMore(lines))}.`;
}

/** Lines that add the others up. Said with a way back, because nothing but the word says it is not a person. */
export function totalsSay(lines: LinesSaid, at: "import" | "check"): string {
  const one = lines.count === 1;
  return `${leftOutLead(lines, at)} ${one ? "is a total and not a person" : "are totals and not people"}: ${inARow(lines.first.map(lineCell), andMore(lines))}. If ${one ? "it is a person, add them" : "one of them is a person, add them"} by hand.`;
}

/**
 * An entry list: a line that is only a name, and somebody of that name has an entry already, with an email (28 Dec 2026). Left out,
 * because it may be him again, and said with what makes it somebody else. True of a withdrawn entry too, and never told to Put him back: that entry is his alone.
 */
export function inFieldSay(lines: LinesSaid, at: "import" | "check"): string {
  const one = lines.count === 1;
  const load = at === "check" ? "choose" : "import";
  return (
    `${lines.count} ${one ? "line" : "lines"} ${at === "check" ? "will be" : one ? "was" : "were"} left out, because ` +
    `${one ? "somebody of that name already has an entry and the line has" : "somebody of each name already has an entry and the lines have"} no email, handicap ID or member number: ` +
    `${inARow(lines.first.map(lineWho), andMore(lines))}. ` +
    `If ${one ? "it" : "one of them"} is a different person, put one of those on that line and ${load} the file again.`
  );
}

/** The lines whose email was not put on the entry they are about, to name, and what is true of ALL of them, named or in the count. */
export interface EmailsNotAdded extends LinesSaid {
  /** What each agrees with its entry on; null where it is not the same for all. */
  on: Proof | null;
  /** Each of those entries is in the field. */
  inField: boolean;
  /** Each of them has an Email box on Entries. */
  emailBox: boolean;
}
export function emailsNotAdded(all: ReadonlyArray<{ line: LineSaid; on: Proof; inField: boolean; emailBox: boolean }>): EmailsNotAdded | undefined {
  const lines = linesSaid(all.map((l) => l.line));
  return lines && { ...lines, on: all.every((l) => l.on === all[0].on) ? all[0].on : null, inField: all.every((l) => l.inField), emailBox: all.every((l) => l.emailBox) };
}

/**
 * An entry list: a line with an email, and somebody of that name entered with none who has the same handicap ID or member number (Golf,
 * 28 Dec 2026). One person: left out, and his entry is not written on, so she is told where the email goes. Only of an entry that has
 * the box: a guest's holds no email, and one that has left the field has no row to type it in.
 */
export function emailNotAddedSay(who: EmailsNotAdded, at: "import" | "check"): string {
  const one = who.count === 1;
  const was = at === "check" ? "will not be" : one ? "was not" : "were not";
  const there = who.inField ? `${one ? "is" : "are"} already in the field` : `already ${one ? "has" : "have"} an entry`;
  const way = who.emailBox ? `: ${one ? "add it in the Email box beside the name" : "add them in the Email boxes beside the names"}, on Entries.` : ".";
  const same = `(same ${who.on ?? "handicap ID or member number"})`;
  if (one) return `${who.first[0].name} ${there} ${same}. The email ${was} added${way}`;
  return `${who.count} lines on this list are players who ${there} ${same}: ${inARow(who.first.map(lineWho), andMore(who))}. The emails ${was} added${way}`;
}

/** A line that will be entered with an email, beside somebody of that name entered with none. `inField`: both have a place, or will. */
export interface BesideOne extends LineSaid {
  inField: boolean;
}
/**
 * Check the list, of those lines (Golf, 28 Dec 2026): both stand, and she can take one out. Asked by the screen, of the lines still to
 * go in as she has set them: one she makes a guest has no email any more. Null where there is none.
 */
export function besideOneSay(all: readonly BesideOne[]): string | null {
  const lines = linesSaid(all);
  if (!lines) return null;
  const inField = all.every((l) => l.inField);
  const there = inField ? "is already in the field" : "already has an entry";
  if (lines.count === 1) {
    const { name } = lines.first[0];
    return `${name} is on this list with an email, and a ${name} with no email ${there}. Both will ${inField ? "be in the field" : "have one"}. If they are one person, remove one on Entries.`;
  }
  return `${lines.count} lines on this list have an email, and somebody of the same name with no email ${there}: ${inARow(lines.first.map(lineWho), andMore(lines))}. All of them will ${inField ? "be in the field" : "have one"}. If two of them are one person, remove one on Entries.`;
}

/** The columns of a file the app does not read, on Members and on Entries, before the import and after it. */
export function ignoredColumnsSay(headings: readonly string[]): string {
  const one = headings.length === 1;
  return `Ignored ${one ? "column" : "columns"}: ${headings.join(", ")}. Rename to a recognised heading and upload again to bring ${one ? "it" : "them"} in.`;
}

/** A Notes column goes on Members and nowhere on an entry, and an entry list has been able to hold one all along without a word. */
export const NOTES_NOT_KEPT = "Notes are not kept on Entries.";

/** A place a line's name can stand: the headings of it, as the file wrote them (two for a first and a last name). */
export interface NamePlace {
  headings: string[];
  /** The lines whose name was read there. */
  lines: LineSaid[];
  /** It holds something, and was used on no line. */
  unread: boolean;
}

const quoted = (headings: readonly string[]): string => inARow(headings.map((h) => `"${h}"`), "");
const several = (n: number, one: string, more: string): string => (n === 1 ? one : more);

/**
 * WHICH COLUMN THE NAMES CAME FROM, WHERE A FILE HAS MORE THAN ONE (Golf Product Lead, 28 Dec 2026, b, for the column used and the one
 * that was not). A column used only where the first of them has no name is said with its lines. `main` is the column of the first.
 */
export function namesUsedSay(main: NamePlace, others: readonly NamePlace[]): string[] {
  const used = others.filter((o) => o.lines.length > 0);
  const unread = others.filter((o) => o.unread).flatMap((o) => o.headings);
  if (used.length === 0 && unread.length === 0) return [];
  const has = several(main.headings.length, "has", "have");
  return [
    [
      `${quoted(main.headings)} ${several(main.headings.length, "was", "were")} used for names.`,
      ...used.map((o) => {
        const lines = linesSaid(o.lines) as LinesSaid;
        return `${quoted(o.headings)} ${several(o.headings.length, "was", "were")} used on ${lines.count} ${several(lines.count, "line", "lines")}, where ${quoted(main.headings)} ${has} none: ${inARow(lines.first.map(lineWho), andMore(lines))}.`;
      }),
      ...(unread.length > 0 ? [`${quoted(unread)} ${several(unread.length, "was not read as a name", "were not read as names")}.`] : []),
    ].join(" "),
  ];
}

/** A line that gives two names: the one it was read as, and the one another column gives. */
export interface TwoNames extends LineSaid {
  headings: string[];
  says: string;
}
export function twoNamesSay(found: readonly TwoNames[]): string[] {
  if (found.length === 0) return [];
  const first = found.slice(0, LINES_IN_SIGHT).map((l) => `line ${l.line} was read as ${l.name}, and ${quoted(l.headings)} ${several(l.headings.length, "says", "say")} ${cut(l.says.trim(), NAME_SHOWN_MAX)}`);
  const more = found.length > first.length ? ` and ${found.length - first.length} more` : "";
  return [`Check ${found.length} ${several(found.length, "line", "lines")} with two different names: ${first.join("; ")}${more}.`];
}

/**
 * A FILE THAT IS NOT UTF-8 IS READ AS WINDOWS WRITES IT, AND SAID (28 Dec 2026; `textFromBytes` in file-text.ts): it is right for most
 * clubs' files and a guess for all of them. The screen's own sentence, before the import and after it.
 */
export const NOT_UTF8 = 'This file was not saved as UTF-8. Check the names with accents, such as "Núñez", and correct any that are wrong by hand.';

/** A line with a cell in quotes that runs on to a text line which looks like a line of its own (`runsOnLines` in csv.ts). */
export interface RunsOn extends LineSaid {
  to: number;
}

/**
 * A CELL IN QUOTES THAT RUNS ON OVER WHAT LOOKS LIKE SOMEBODY ELSE'S LINE IS READ, AND SAID (28 Dec 2026). The file is a legal one, so
 * it is not refused; but a stray quote mark does the same, and the people it swallowed were not in the import and nobody knew. The
 * same words before the import and after it. Nothing where there is none.
 */
export function runsOnSay(found: readonly RunsOn[]): string[] {
  if (found.length === 0) return [];
  if (found.length === 1) {
    return [`Check ${lineWho(found[0])}: a cell in quotes runs on to line ${found[0].to}, which looks like a line of its own. If it is, take the quote marks out and import the file again.`];
  }
  const lines = linesSaid(found) as LinesSaid;
  return [
    `Check ${found.length} lines: on each a cell in quotes runs on to another line, which looks like a line of its own: ${inARow(lines.first.map(lineWho), andMore(lines))}. If it is, take the quote marks out and import the file again.`,
  ];
}

/**
 * A HANDICAP THAT COULD NOT BE READ IS NAMED AND LEFT BLANK, NEVER DROPPED IN SILENCE (K4-A; Golf Product Lead, 27 Dec 2026, no. 9).
 * ONE saying for the three importing places: the member import ("members"), the entry import ("entries") and Check the list ("check"),
 * where nothing has happened yet. "12..4", "54.1" and "Scr" are named; a blank and "N/A" gave nothing and are not (`handicapCell`).
 * He was added with no handicap, and on the day played off scratch or was asked at the desk, and nothing had said so.
 */
export function unreadFiguresSay(unread: LinesSaid, at: "members" | "entries" | "check"): NamesSay {
  const one = unread.count === 1;
  const lead =
    at === "check"
      ? `${unread.count} ${one ? "handicap cannot" : "handicaps cannot"} be read and will be left blank: `
      : `${unread.count} ${one ? "handicap could not be read and was" : "handicaps could not be read and were"} left blank: `;
  const then =
    at === "check"
      ? `Correct ${one ? "it" : "them"} in the file, or type ${one ? "it" : "them"} on Entries after the import.`
      : `Type ${one ? "it" : "them"} on ${at === "members" ? "Members" : "Entries"}.`;
  return { lead, names: unread.first.map((l) => `line ${l.line}, ${l.name} ("${l.cell}")`), tail: `${andMore(unread)}. ${then}` };
}

/** The member import, after it, where one of them was on the list already: the file's cell changed nothing of his. */
export const UNREAD_KEEPS_THEIRS = "A member who already had a handicap keeps it.";

/**
 * A LINE WITH MORE VALUES THAN HEADINGS IS LEFT OUT AND NAMED (Golf Product Lead, 27 Dec 2026, no. 8; `tooManyValues` in csv.ts). The
 * ruled words, for both importers ("import"), and before anything is done at Check the list ("check"). Its last sentence is for a
 * club whose lines hold a tick beside the table (28 Dec 2026, no. 6).
 */
export function tooManyValuesSay(lines: LinesSaid, at: "import" | "check"): string {
  const one = lines.count === 1;
  const list = inARow(lines.first.map(lineWho), andMore(lines));
  const lead =
    at === "check"
      ? `${lines.count} ${one ? "line will be left out because it has" : "lines will be left out because they have"}`
      : `${lines.count} ${one ? "line was left out because it has" : "lines were left out because they have"}`;
  const then = at === "check" ? "then choose the file again" : `then import ${one ? "that line" : "those lines"} again`;
  return `${lead} more values than headings: ${list}. If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, ${then}. If a line has a tick or a note to the right of the table, give that column a heading or clear it.`;
}

/** A line whose handicap may be written with a comma: what was read, and the digits in the next cell (`commaInHandicap` in csv.ts). */
export interface CommaLine {
  line: number;
  name: string;
  read: string;
  next: string;
  /** True: the handicap was left blank. False: it was read, and is to be checked. */
  sure: boolean;
}

/** One such line to name, by the number the reader gave it, as `lineSaid` takes it. */
export function commaLine(line: LineNo, name: string, found: { read: string; next: string; sure: boolean }): CommaLine {
  return { line, name: cut(name.trim(), NAME_SHOWN_MAX), read: found.read, next: found.next, sure: found.sure };
}

/**
 * 12,4 NOT QUOTED IN A COMMA FILE, ON A LINE THAT IS NOT TOO LONG, IS SAID (Golf Product Lead, 28 Dec 2026, no. 5). The ruled words,
 * the same before the import and after it, for every importer of people: first the handicaps left blank because the app is sure, then
 * the ones read as today that she is asked to check. One sentence each, the first five lines and a count of the rest. One line is
 * told its own two figures; several are told the rule. Nothing where there is none.
 *
 * ONLY WHAT TO DO NEXT DIFFERS, by where she is (`at`): at Check the list nothing is in yet, so the file is chosen again; on Members a
 * line imported again corrects her; on Entries it is skipped, because she is in the field, so the handicap is typed there.
 */
export function commaHandicapsSay(found: readonly CommaLine[], at: "members" | "entries" | "check"): string[] {
  const say = (sure: boolean): string[] => {
    const all = found.filter((l) => l.sure === sure);
    if (all.length === 0) return [];
    const one = all.length === 1;
    const first = all.slice(0, LINES_IN_SIGHT);
    const more = all.length > first.length ? ` and ${all.length - first.length} more` : "";
    const lead = sure
      ? `${all.length} ${one ? "handicap was left blank because it" : "handicaps were left blank because they"} may be written with a comma: `
      : `Check ${all.length} ${one ? "handicap" : "handicaps"}: `;
    const lines = first.map((l) => (sure ? `${lineWho(l)}, read as ${l.read} with "${l.next}" in the next cell` : `${lineWho(l)} was read as ${l.read}, with "${l.next}" in the next cell`));
    const figure = `${all[0].read},${all[0].next}`;
    const how = one
      ? `If it is ${figure}, put it in quotes ("${figure}") or save the file with semicolons, `
      : 'If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, ';
    const then = {
      check: "then choose the file again.",
      entries: `or type the ${one ? "handicap" : "handicaps"} on Entries.`,
      members: `then import ${one ? "that line" : "those lines"} again.`,
    }[at];
    return [`${lead}${lines.join("; ")}${more}. ${how}${then}`];
  };
  return [...say(true), ...say(false)];
}

/** The whole sentence as text, where it is not drawn (`SignupResult.said`). */
export function inOneLine(say: NamesSay): string {
  return `${say.lead}${say.names.join(", ")}${say.tail}`;
}
