import type { LineNo } from "../csv";
import { personKey, type MayBe, type Proof } from "./entry-member";
import { indexFigure } from "./handicap-label";

/**
 * WHO WAS LEFT OUT, OR LEFT WITHOUT A MEMBER, IN WORDS (Golf Product Lead, 24 Dec 2026, sections 4b and 4c). One place for the member
 * import (Members, Entries and the draw), the entry list, Add player and the field added to Members. Each is a sentence with names in
 * the middle: ten in sight, then a press for the rest (`NamesSaid`).
 */

/** Where on Entries one person is added by hand: the panel's own title, and what every sentence calls it (Golf, 28 Dec 2026). */
export const WAY_IN = "Add someone new";
/** The way in for a line left out that is somebody else after all. `how` begins with a comma, or is "". */
const addThem = (one: boolean, how: string): string => ` If ${one ? "it" : "one of them"} is a different person, add them under ${WAY_IN}${how}.`;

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
/** "3 lines will be left out", and after the import "3 lines were left out". */
const outLead = (lines: LinesSaid, at: "import" | "check"): string => `${lines.count} ${lines.count === 1 ? "line" : "lines"} ${at === "check" ? "will be" : lines.count === 1 ? "was" : "were"} left out`;
/** A handicap as the field shows it, or the words for none. */
const figureOr = (index: number | null, none: string): string => (index === null ? none : indexFigure(index));
const theLines = (lines: LinesSaid): string => inARow(lines.first.map(lineWho), andMore(lines));
const leftOutLead = (lines: LinesSaid, at: "import" | "check"): string =>
  `${outLead(lines, at)} because ${lines.count === 1 ? "it" : "they"}`;

/** Lines nobody's name can be read on (`lineIs` in csv.ts), by both importers and at Check the list. */
export function noNameSay(lines: LinesSaid, at: "import" | "check"): string {
  return `${leftOutLead(lines, at)} ${lines.count === 1 ? "has" : "have"} no name: ${inARow(lines.first.map(lineCell), andMore(lines))}.`;
}

/** Lines that add the others up. Said with a way back, because nothing but the word says it is not a person. */
export function totalsSay(lines: LinesSaid, at: "import" | "check"): string {
  const one = lines.count === 1;
  return `${leftOutLead(lines, at)} ${one ? "is a total and not a person" : "are totals and not people"}: ${inARow(lines.first.map(lineCell), andMore(lines))}. If ${one ? "it is a person, add them" : "one of them is a person, add them"} by hand.`;
}

/** The lines left out for a handicap ID or a member number alone, to name, and which of the two where it is the same for all. */
export interface SameNumberLines extends LinesSaid {
  on: Proof | null;
  /** One of the others has no email of its own, so an email on this line would not let it in. */
  noEmail?: true;
}
export function sameNumberLines(all: ReadonlyArray<{ line: LineSaid; on: Proof; noEmail?: boolean }>): SameNumberLines | undefined {
  const lines = linesSaid(all.map((l) => l.line));
  return lines && { ...lines, on: all.every((l) => l.on === all[0].on) ? all[0].on : null, ...(all.some((l) => l.noEmail) ? { noEmail: true as const } : {}) };
}

/**
 * An entry list: a line with no email, left out because a line or an entry of that name has the same handicap ID or member number (28 Dec
 * 2026). It was a "duplicate" and only counted, and a family can share a number. An email of his own on the line makes him another entry
 * where the other has one, and never where it is the ID they share: one ID is one golfer, so there the way in is by hand.
 */
export function sameNumberSay(lines: SameNumberLines, at: "import" | "check"): string {
  const one = lines.count === 1;
  const way =
    lines.on === "handicap ID"
      ? addThem(one, ", with their own handicap ID")
      : lines.on === null || lines.noEmail
        ? addThem(one, ", with their email")
        : ` If ${one ? "it" : "one of them"} is a different person, put their own email on that line and ${at === "check" ? "choose" : "import"} the file again.`;
  return `${outLead(lines, at)}, because another line or entry of ${one ? "that name" : "each name"} has the same ${lines.on ?? "handicap ID or member number"}: ${theLines(lines)}.${way}`;
}

const people = (held: number): string => (held === 2 ? "two" : `${held}`);
/** "Both will be in the field", or "will have an entry" where one of them has no place; and after the import, that they are and have. */
const bothAre = (inField: boolean, entry: string, at: "import" | "check"): string => (inField ? (at === "check" ? "will be in the field" : "are in the field") : `${at === "check" ? "will have" : "have"} ${entry}`);

/** The way out where the two are one person. Published, the button on Entries reads Withdraw (the signed words, 29 Dec 2026, 2f). */
const takeOneOut = (published: boolean): string => `${published ? "withdraw" : "remove"} one on Entries`;

/**
 * A name that goes in more than once on ONE member number, which Members gives to more than one person of that name (Golf, 28 Dec 2026,
 * in his words). `inField`: everybody the list enters gets a place.
 */
export function oneNumberSay(who: { name: string; memberNumber: string; lines: number; held: number }, inField: boolean, at: "import" | "check", published: boolean): string {
  const name = cut(who.name.trim(), NAME_SHOWN_MAX);
  const two = who.lines === 2;
  return (
    `${name} is on this list ${two ? "twice" : `${who.lines} times`} with member number ${cut(who.memberNumber.trim(), CELL_SHOWN_MAX)}, and Members has ${people(who.held)} people of that name and number. ` +
    `${two ? "Both" : "All of them"} ${bothAre(inField, "an entry", at)}. If ${two ? "they" : "two of them"} are one person, ${takeOneOut(published)}.`
  );
}

/** The lines left out because the club asks every member for a mobile, and those of them whose handicap may be written with a comma. */
export interface NoMobileLines extends LinesSaid {
  commas?: { count: number; first: CommaLine[] };
}
export function noMobileLines(all: ReadonlyArray<{ line: LineSaid; comma: CommaLine | null }>): NoMobileLines | undefined {
  const lines = linesSaid(all.map((l) => l.line));
  const commas = all.flatMap((l) => (l.comma ? [l.comma] : []));
  return lines && { ...lines, ...(commas.length > 0 ? { commas: { count: commas.length, first: commas.slice(0, LINES_IN_SIGHT) } } : {}) };
}

/**
 * An entry list: a member's line with no mobile, where the club asks for one (Golf, 28 Dec 2026, in his words). It was "skipped 1 invalid
 * row". Never for the comma: where 12,4 ran into the Phone cell the reason is still the mobile, and the comma is said after it.
 */
export function noMobileSay(lines: NoMobileLines, at: "import" | "check"): string {
  const one = lines.count === 1;
  const out = at === "check" ? "will be" : one ? "was" : "were";
  const { commas } = lines;
  const ran = (l: CommaLine) => `${l.read} with "${l.next}" in the next cell`;
  const comma = !commas
    ? ""
    : one
      ? ` The handicap may be written with a comma: ${ran(commas.first[0])}.`
      : ` ${commas.count === 1 ? "A handicap" : `${commas.count} handicaps`} may be written with a comma: ${commas.first.map((l) => `${lineWho(l)}, ${ran(l)}`).join("; ")}${commas.count > commas.first.length ? ` and ${commas.count - commas.first.length} more` : ""}.`;
  const add = one ? `Add the mobile to the file, or add ${lines.first[0].name} on Entries.` : "Add the mobiles to the file, or add these players on Entries.";
  return `${lines.count} ${one ? "line" : "lines"} ${out} left out because this club asks for a mobile: ${inARow(lines.first.map(lineWho), andMore(lines))}.${comma} ${add}`;
}

/**
 * An entry list: a line that is only a name, and somebody of that name has an entry already, with an email (28 Dec 2026). Left out,
 * because it may be him again, and said with what makes it somebody else.
 */
export function inFieldSay(lines: LinesSaid, at: "import" | "check"): string {
  const one = lines.count === 1;
  const load = at === "check" ? "choose" : "import";
  return (
    `${lines.count} ${one ? "line" : "lines"} ${at === "check" ? "will be" : one ? "was" : "were"} left out, because ` +
    `${one ? "somebody of that name already has an entry and the line has" : "somebody of each name already has an entry and the lines have"} no email, handicap ID or member number: ` +
    `${inARow(lines.first.map(lineWho), andMore(lines))}. ` +
    `If ${one ? "it" : "one of them"} is a different person, put their own email on that line and ${load} the file again.`
  );
}

/** Where an email the list may not add is typed. */
const typeEmail = (one: boolean): string => `${one ? "add it in the Email box beside the name" : "add them in the Email boxes beside the names"}, on Entries.`;

/** The lines whose email was not put on the entry they are about, to name, and what is true of ALL of them, named or in the count. */
export interface EmailsNotAdded extends LinesSaid {
  /** What each agrees with its entry on; null where it is not the same for all. */
  on: Proof | null;
  /** Each of those entries is in the field. */
  inField: boolean;
  /** Each of them has an Email box on Entries. */
  emailBox: boolean;
  /** One of them is known only by what Members has for that name, so it may be somebody else, and the way in is said. */
  maybe?: true;
}
export function emailsNotAdded(all: ReadonlyArray<{ line: LineSaid; on: Proof; inField: boolean; emailBox: boolean; maybe?: true }>): EmailsNotAdded | undefined {
  const lines = linesSaid(all.map((l) => l.line));
  return (
    lines && {
      ...lines,
      on: all.every((l) => l.on === all[0].on) ? all[0].on : null,
      inField: all.every((l) => l.inField),
      emailBox: all.every((l) => l.emailBox),
      ...(all.some((l) => l.maybe) ? { maybe: true as const } : {}),
    }
  );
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
  const way = `${who.emailBox ? `: ${typeEmail(one)}` : "."}${who.maybe ? addThem(one, ", with their email") : ""}`;
  const same = `(same ${who.on ?? "handicap ID or member number"})`;
  if (one) return `${who.first[0].name} ${there} ${same}. The email ${was} added${way}`;
  return `${who.count} lines on this list are players who ${there} ${same}: ${inARow(who.first.map(lineWho), andMore(who))}. The emails ${was} added${way}`;
}

/**
 * WHAT IS SAID OF A LINE LEFT OUT, beyond the sentences above (Golf Product Lead, 28 Dec 2026, h, i and the last page). One line may have
 * two of them: that it is the player already in, and that his handicap differs. `inField`: that player has a place; without one it is "has an entry".
 */
export type Told =
  /** The ID, number or email is the one Members gives the player already in. */
  | { say: "members"; on: Proof; inField: boolean; emailBox: boolean }
  /** It is not the one Members gives him, and nothing else says he is another. */
  | { say: "not-members"; on: "handicap ID" | "member number"; inField: boolean }
  /** Nothing both of them give. `bare`: the entry has nothing at all to be known by. */
  | { say: "nothing-tells"; inField: boolean; bare: boolean }
  /** One email and two handicap IDs: an entry's, or another line's. */
  | { say: "same-email"; as: "field" | "entry" | "line" }
  /** As many as Members has of that name and number are in already. */
  | { say: "past"; held: number }
  /** He withdrew, or was disqualified. `putBack`: nobody else of the name is in. `maybe`: he is known only by his name, or by what Members has. */
  | { say: "gone"; how: "withdrawn" | "disqualified"; putBack: boolean; maybe: boolean }
  /** His own ID, and something else on the line that is not his and is not changed. */
  | { say: "other-number"; inField: boolean }
  | { say: "other-email"; inField: boolean; emailBox: boolean }
  /** The list's handicap and the entry's, null for none. */
  | { say: "handicap"; here: number; there: number | null };

type Of<S extends Told["say"]> = Extract<Told, { say: S }>;
interface ToldLines<S extends Told["say"]> extends LinesSaid {
  told: Of<S>[];
}

/** Each sentence of the lines left out, one for each thing said: every line of it named, or counted past the fifth. */
export function leftOutSay(all: ReadonlyArray<{ line: LineSaid; told: Told }>, at: "import" | "check"): string[] {
  /** The lines of one kind, in one sentence for each way that kind is worded (`by`). */
  const each = <S extends Told["say"]>(say: S, by: (t: Of<S>) => string | number | boolean, words: (lines: ToldLines<S>, first: Of<S>, one: boolean) => string): string[] => {
    const of = all.flatMap((l) => (l.told.say === say ? [{ line: l.line, told: l.told as Of<S> }] : []));
    return [...new Set(of.map((l) => by(l.told)))].map((way) => {
      const group = of.filter((l) => by(l.told) === way);
      const lines = linesSaid(group.map((l) => l.line)) as LinesSaid;
      return words({ ...lines, told: group.map((l) => l.told) }, group[0].told, group.length === 1);
    });
  };
  const there = (told: ReadonlyArray<{ inField: boolean }>) => (told.every((t) => t.inField) ? "already in the field" : `who already ${told.length === 1 ? "has" : "have"} an entry`);
  const willNotBe = (one: boolean) => (at === "check" ? "will not be" : one ? "was not" : "were not");
  const him = (lines: LinesSaid) => `the ${lines.first[0].name}`;

  return [
    ...each("members", () => "", (lines, first, one) => {
      const byEmail = lines.told.some((t) => t.on === "email");
      const lead = one
        ? `Members gives its ${first.on} to ${him(lines)} ${there(lines.told)}`
        : `Members gives their handicap ID${byEmail ? ", member number or email" : " or member number"} to players ${there(lines.told)}`;
      const box = lines.told.every((t) => t.on !== "email" || t.emailBox);
      const email = byEmail ? ` The ${one ? "email" : "emails"} ${willNotBe(one)} added to ${one ? "that entry" : "those entries"}${box ? `: ${typeEmail(one)}` : "."}` : "";
      return `${outLead(lines, at)}, because ${lead}: ${theLines(lines)}.${email}${addThem(one, byEmail ? "" : ", with their email")}`;
    }),
    ...each("not-members", (t) => t.on, (lines, first, one) => {
      const byId = first.on === "handicap ID";
      const lead = one
        ? `its ${first.on} is not the one Members gives ${him(lines)} ${there(lines.told)}`
        : `their ${first.on}s are not the ones Members gives those players, ${lines.told.every((t) => t.inField) ? "who are already in the field" : "who already have an entry"}`;
      const thing = `${byId ? "ID" : "number"}${one ? "" : "s"}`;
      return `${outLead(lines, at)}, because ${lead}: ${theLines(lines)}.${addThem(one, byId ? ", with that handicap ID" : ", with their email")} If the ${thing} in Members ${one ? "is" : "are"} old, correct ${one ? "it" : "them"} in Members.`;
    }),
    ...each("nothing-tells", () => "", (lines, _first, one) => {
      const inField = lines.told.every((t) => t.inField);
      const { name } = lines.first[0];
      const lead = one
        ? `a ${name} ${inField ? "is already in the field" : "already has an entry"} and nothing on this list tells the two apart`
        : `players of those names ${inField ? "are already in the field" : "already have an entry"} and nothing on this list tells them apart`;
      const has = one ? `The ${name} ${inField ? "in the field" : "who has an entry"} has` : `The players ${inField ? "in the field" : "who have an entry"} have`;
      const bare = lines.told.every((t) => t.bare) ? ` ${has} no handicap ID, member number or email.` : "";
      return `${outLead(lines, at)}, because ${lead}: ${theLines(lines)}.${bare}${addThem(one, ", with their email")}`;
    }),
    ...each("same-email", (t) => t.as === "line", (lines, first, one) => {
      const inField = lines.told.every((t) => t.as === "field");
      const other = one ? `the ${lines.first[0].name}` : "somebody of that name";
      const as = first.as === "line" ? "another line of that name" : inField ? `${other} already in the field` : `${other} who already has an entry`;
      return `${outLead(lines, at)}, because ${one ? "it has" : "each has"} the same email as ${as} and a different handicap ID: ${theLines(lines)}.${addThem(one, ", with their own handicap ID and no email")}`;
    }),
    ...each("past", (t) => t.held, (lines, first, one) =>
      `${outLead(lines, at)}, because Members has ${first.held} people of ${one ? "that" : "each"} name and member number, and that many are already in or on this list: ${theLines(lines)}.${addThem(one, ", with their email")}`),
    ...each("gone", (t) => `${t.how} ${t.putBack} ${t.maybe}`, (lines, first, one) => {
      const who = one ? "that player" : "those players";
      const lead = first.how === "withdrawn" ? `${who} ${one ? "has" : "have"} withdrawn` : `${who} ${one ? "was" : "were"} disqualified`;
      const back = first.putBack ? ` If ${one ? "they are" : "one of them is"} playing after all, press Put back beside their name under Withdrawn, on Entries.` : "";
      const stays = first.how === "disqualified" ? " This list does not change that." : "";
      return `${outLead(lines, at)}, because ${lead}: ${theLines(lines)}.${back}${stays}${first.maybe ? addThem(one, ", with their email") : ""}`;
    }),
    ...each("other-number", () => "", (lines, _first, one) =>
      one
        ? `${lines.first[0].name} ${lines.told[0].inField ? "is already in the field" : "already has an entry"} (same handicap ID). The member number on this list is different and ${willNotBe(one)} changed: correct it in Members.`
        : `${lines.count} lines on this list are players ${there(lines.told)} (same handicap ID), with a different member number: ${theLines(lines)}. The member numbers ${willNotBe(one)} changed: correct them in Members.`),
    ...each("other-email", () => "", (lines, _first, one) => {
      const box = lines.told.every((t) => t.emailBox);
      return one
        ? `${lines.first[0].name} ${lines.told[0].inField ? "is already in the field" : "already has an entry"} (same handicap ID). The email on this list is different and ${willNotBe(one)} changed${box ? ": if it is right, change it in the Email box beside the name, on Entries." : "."}`
        : `${lines.count} lines on this list are players ${there(lines.told)} (same handicap ID), with a different email: ${theLines(lines)}. The emails ${willNotBe(one)} changed${box ? ": if they are right, change them in the Email boxes beside the names, on Entries." : "."}`;
    }),
    ...each("handicap", () => "", (lines, _first, one) => {
      const said = lines.first.map((l, i) => `${lineWho(l)}, ${indexFigure(lines.told[i].here)} on the list and ${figureOr(lines.told[i].there, "none")} on Entries`);
      return `${lines.count} ${one ? "handicap" : "handicaps"} on this list ${one ? "is not the one" : "are not the ones"} on Entries and ${willNotBe(one)} changed: ${said.join("; ")}${andMore(lines)}. If the list is right, type ${one ? "it" : "them"} on Entries.`;
    }),
  ];
}

/** Why the two may be one, and the two handicaps, null for none. */
export interface About {
  why: MayBe;
  on?: Proof;
  /** The line's, and the entry's. */
  here: number | null;
  there: number | null;
  /** Two emails, and the member number agrees. */
  sameNumber?: boolean;
  /** The line gives an email and is a guest's, so it is not kept: never "with no email". */
  emailDropped?: true;
  /** The number Members gives to `held` of the name; `onHim`: it is his whose entry it is, as far as Members says. */
  shared?: { number: string; held: number; onHim: boolean };
}
/**
 * A line that goes in, and somebody of that name entered who may be the same person. `inField`: both have a place, or will. Without
 * `about` the line has an email, the entry has none, and nothing else can be said of the two.
 */
export interface BesideOne extends LineSaid {
  inField: boolean;
  about?: About;
}
/** Whether that turns on the line's own email: made a guest he has none. */
export const turnsOnHisEmail = ({ about }: Pick<BesideOne, "about">): boolean => !about || about.on === "email";

/**
 * Of those lines (Golf, 28 Dec 2026): both stand, and she can take one out. Before the import the screen asks it of the lines still to
 * go in as she has set them, and after it the import does. `published`: an entry is withdrawn now, not removed. Null where there is none.
 */
export function besideOneSay(all: readonly BesideOne[], at: "import" | "check", published: boolean): string | null {
  const kinds = new Map<string, BesideOne[]>();
  for (const l of [...all].sort((a, b) => (a.about ? 1 : 0) - (b.about ? 1 : 0))) {
    // Too far from what Members has for him, or on another value than that: one sentence where there are several.
    const kind = !l.about ? "" : l.about.why === "other value" ? "apart" : l.about.why === "another's" ? `another's ${l.about.on}` : l.about.emailDropped ? "name, and an email" : l.about.why;
    kinds.set(kind, [...(kinds.get(kind) ?? []), l]);
  }
  const said = [...kinds.values()].map((lines) => (lines.length === 1 ? besideHim(lines[0], at, published) : besideThem(lines, at, published)));
  return said.length > 0 ? said.join(" ") : null;
}
/** How many lines with no email, beside an entry that has one, are said by name. */
const NO_EMAIL_IN_SIGHT = 3;
const AND_THE_EMAIL = " and check the email on the other";
function besideHim(l: BesideOne, at: "import" | "check", published: boolean): string {
  const { name, about, inField } = l;
  const both = `Both ${bothAre(inField, "one", at)}. If they are one person, ${takeOneOut(published)}`;
  const isThere = inField ? "is already in the field" : "already has an entry";
  const him = `${name} ${inField ? "already in the field" : "who already has an entry"}`;
  if (!about) return `${name} is on this list with an email, and a ${name} with no email ${isThere}. ${both}.`;
  if (about.why === "name") return `${name} is on this list ${about.emailDropped ? "as a guest" : "with no email"}, and a ${name} with an email ${isThere}. ${both}.`;
  const off = about.here === null ? "" : `, off ${indexFigure(about.here)}`;
  if (about.why === "emails") {
    const plays = about.there === null ? "" : `${inField ? ", who plays" : ","} off ${indexFigure(about.there)}`;
    return `${name} is on this list${off}${off ? "," : ""} with ${about.sameNumber ? "the same member number and " : ""}a different email from the ${him}${plays}. ${both}${AND_THE_EMAIL}.`;
  }
  if (about.shared) {
    const has = [about.shared.onHim ? "has that number" : "", about.there === null ? "" : `plays off ${indexFigure(about.there)}`].filter(Boolean).join(" and ");
    return `${name} is on this list with member number ${cut(about.shared.number.trim(), CELL_SHOWN_MAX)}${off}. A ${has ? `${him} ${has}` : `${name} ${isThere}`}. Members has ${people(about.shared.held)} people of that name and number. ${both}.`;
  }
  const what = {
    apart: `the ${about.on} Members gives that name`,
    "other value": `a ${about.on} that is not the one Members gives that name`,
    "another's": `the ${about.on} Members gives another ${name}`,
    shared: "",
  }[about.why];
  return `${name} is on this list with ${what}${off}. ${about.there === null ? `A ${name} ${isThere}` : `The ${him} plays off ${indexFigure(about.there)}`}. ${both}.`;
}
function besideThem(all: readonly BesideOne[], at: "import" | "check", published: boolean): string {
  const lines = linesSaid(all) as LinesSaid;
  const inField = all.every((l) => l.inField);
  const { about } = all[0];
  const [there, have] = inField ? ["already in the field", "is already in the field"] : ["who already has an entry", "already has an entry"];
  const rest = (list: string) => `: ${list}. All of them ${bothAre(inField, "one", at)}. If two of them are one person, ${takeOneOut(published)}`;
  if (!about) return `${lines.count} lines on this list have an email, and somebody of the same name with no email ${have}${rest(theLines(lines))}.`;
  if (about.why === "name") {
    // Golf, 29 Dec 2026, no. 8, in the UX Writer's words: three by name. A guest's line may give an email, which an entry does not keep.
    const three = { count: all.length, first: all.slice(0, NO_EMAIL_IN_SIGHT) };
    const list = `${three.first.map(lineWho).join(", ")}${andMore(three)}`;
    return `${lines.count} lines ${about.emailDropped ? "are guests" : "have no email"}, and players of those names with an email ${inField ? "are already in the field" : "already have an entry"}${rest(list)}.`;
  }
  const figures = all.slice(0, lines.first.length).map((l) => `${lineWho(l)}, ${figureOr(l.about?.here ?? null, "no handicap")} here and ${figureOr(l.about?.there ?? null, "no handicap")} ${inField ? "in the field" : "on Entries"}`);
  const list = `${figures.join("; ")}${andMore(lines)}`;
  if (about.why === "emails") return `${lines.count} lines have a different email from somebody of the same name ${there}${rest(list)}${AND_THE_EMAIL}.`;
  if (about.why === "another's") return `${lines.count} lines have a ${about.on} that Members gives another member of that name, and somebody of each name ${have}${rest(list)}.`;
  if (about.why === "shared") return `${lines.count} lines have a member number that Members gives to more than one person of that name, and somebody of each name ${have}${rest(list)}.`;
  return `${lines.count} lines may be players ${inField ? "already in the field" : "who already have an entry"}, with another handicap${rest(list)}.`;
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
