import { personKey } from "./entry-member";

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

/** A line of a file, named to the secretary: its number as a spreadsheet numbers it, who it is, and the cell as it was written. */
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

/** One line to name, from its place among the file's data rows (the first is 0, and is line 2: the heading is line 1). */
export function lineSaid(row: number, name: string, cell = ""): LineSaid {
  return { line: row + 2, name: cut(name.trim(), NAME_SHOWN_MAX), cell: cut(cell.trim(), CELL_SHOWN_MAX) };
}

/** What a result carries of them, or nothing where there are none. */
export function linesSaid(all: readonly LineSaid[]): LinesSaid | undefined {
  return all.length === 0 ? undefined : { count: all.length, first: all.slice(0, LINES_IN_SIGHT) };
}

const andMore = (lines: LinesSaid): string => (lines.count > lines.first.length ? ` and ${lines.count - lines.first.length} more` : "");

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
  const named = lines.first.map((l) => (l.name ? `line ${l.line} (${l.name})` : `line ${l.line}`));
  const more = andMore(lines);
  const list = more || named.length < 2 ? `${named.join(", ")}${more}` : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
  const lead =
    at === "check"
      ? `${lines.count} ${one ? "line will be left out because it has" : "lines will be left out because they have"}`
      : `${lines.count} ${one ? "line was left out because it has" : "lines were left out because they have"}`;
  const then = at === "check" ? "then choose the file again" : `then import ${one ? "that line" : "those lines"} again`;
  return `${lead} more values than headings: ${list}. If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, ${then}. If a line has a tick or a note to the right of the table, give that column a heading or clear it.`;
}

/** A line whose handicap may be written with a comma: what was read, and the one digit in the next cell (`commaInHandicap` in csv.ts). */
export interface CommaLine {
  line: number;
  name: string;
  read: string;
  next: string;
  /** True: the handicap was left blank. False: it was read, and is to be checked. */
  sure: boolean;
}

/** One such line to name, from its place among the file's data rows, as `lineSaid` numbers it. */
export function commaLine(row: number, name: string, found: { read: string; next: string; sure: boolean }): CommaLine {
  return { line: row + 2, name: cut(name.trim(), NAME_SHOWN_MAX), read: found.read, next: found.next, sure: found.sure };
}

/**
 * 12,4 NOT QUOTED IN A COMMA FILE, ON A LINE THAT IS NOT TOO LONG, IS SAID (Golf Product Lead, 28 Dec 2026, no. 5). The ruled words,
 * the same before the import and after it, for every importer of people: first the handicaps left blank because the app is sure, then
 * the ones read as today that she is asked to check. One sentence each, the first five lines and a count of the rest. One line is
 * told its own two figures; several are told the rule. Nothing where there is none.
 */
export function commaHandicapsSay(found: readonly CommaLine[]): string[] {
  const who = (l: CommaLine): string => (l.name ? `line ${l.line} (${l.name})` : `line ${l.line}`);
  const say = (sure: boolean): string[] => {
    const all = found.filter((l) => l.sure === sure);
    if (all.length === 0) return [];
    const one = all.length === 1;
    const first = all.slice(0, LINES_IN_SIGHT);
    const more = all.length > first.length ? ` and ${all.length - first.length} more` : "";
    const lead = sure
      ? `${all.length} ${one ? "handicap was left blank because it" : "handicaps were left blank because they"} may be written with a comma: `
      : `Check ${all.length} ${one ? "handicap" : "handicaps"}: `;
    const lines = first.map((l) => (sure ? `${who(l)}, read as ${l.read} with "${l.next}" in the next cell` : `${who(l)} was read as ${l.read}, with "${l.next}" in the next cell`));
    const figure = `${all[0].read},${all[0].next}`;
    const then = one
      ? `If it is ${figure}, put it in quotes ("${figure}") or save the file with semicolons, then import that line again.`
      : 'If a handicap is written with a comma, such as 12,4, put it in quotes ("12,4") or save the file with semicolons, then import those lines again.';
    return [`${lead}${lines.join("; ")}${more}. ${then}`];
  };
  return [...say(true), ...say(false)];
}

/** The whole sentence as text, where it is not drawn (`SignupResult.said`). */
export function inOneLine(say: NamesSay): string {
  return `${say.lead}${say.names.join(", ")}${say.tail}`;
}
