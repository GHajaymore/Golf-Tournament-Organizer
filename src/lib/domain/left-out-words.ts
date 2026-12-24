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

/** The whole sentence as text, where it is not drawn (`SignupResult.said`). */
export function inOneLine(say: NamesSay): string {
  return `${say.lead}${say.names.join(", ")}${say.tail}`;
}
