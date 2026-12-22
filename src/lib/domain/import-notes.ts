import { LARGE_MOVE } from "./who-is-who";

/**
 * WHAT THE MEMBER IMPORT TELLS THE SECRETARY BEYOND ITS COUNTS (QA's ruling, 20 Dec 2026).
 *
 * One sentence for each reason, with a count and the names, so an ordinary yearly file says nothing here and somebody
 * worth a look is never lost among two hundred who are not. The import says who; the words are only here.
 */
export type ImportNoteWhy =
  | "changed-meanwhile"
  | "two-rows-one-member"
  | "answer-together"
  | "waits"
  | "inactive"
  | "left-out"
  | "shared-id"
  | "number-changed"
  | "id-changed"
  | "number-added"
  | "id-added"
  | "big-move"
  | "same-name"
  | "beside-guest"
  | "no-email"
  | "email-not-saved"
  | "renamed"
  | "email-changed"
  | "still-inactive"
  | "later-line"
  | "repeated"
  | "email-added";

export interface ImportNote {
  why: ImportNoteWhy;
  /** Everybody it is about, as they are shown: a name, or a name and what happened to it. */
  who: string[];
}

/** Names drawn before a press asks for the rest. */
export const NAMES_IN_SIGHT = 10;

const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
const members = (n: number) => (n === 1 ? "1 member" : `${n} members`);

const checkWho = (n: number) => (n === 1 ? "Check it is the same person." : "Check each is the same person.");

/** What stands before the names, and after them. In the order they are said: what she has to do something about first. */
const WORDS: Record<ImportNoteWhy, (n: number) => { before: string; after: string }> = {
  // Her answers, where one could not be saved: the question comes back with these, as it now stands.
  "changed-meanwhile": (n) => ({
    before: `${n === 1 ? "1 name was" : `${n} names were`} changed while you were answering, so nothing was saved for ${n === 1 ? "it" : "them"}:`,
    after: n === 1 ? "Here is the question again." : "Here are the questions again.",
  }),
  "two-rows-one-member": (n) => ({
    before: `Nothing was saved for ${n === 1 ? "1 name" : `${n} names`}, because two rows were set to one member:`,
    after: "If two rows are one person, choose “The same person as” that row.",
  }),
  "answer-together": (n) => ({
    before: `Nothing was saved yet for ${n === 1 ? "1 name" : `${n} names`}, because every row of a name is saved together:`,
    after: "Answer each of its rows.",
  }),
  waits: (n) => ({
    before: `${n === 1 ? "1 row waits" : `${n} rows wait`} for your answer, because another row has the same name:`,
    after: "",
  }),
  inactive: (n) => ({
    before: `${people(n)} not changed and not added, because the member of that name is inactive:`,
    after: `Make ${n === 1 ? "that member" : "them"} active in Members, then import again.`,
  }),
  "left-out": (n) => ({ before: `${n === 1 ? "1 line" : `${n} lines`} left out, because the email is not a valid address:`, after: "" }),
  // QA S5: a handicap ID on three or more people is nobody's. Each is its own sentence.
  "shared-id": () => ({ before: "", after: "" }),
  "number-changed": (n) => ({ before: `Member number changed for ${members(n)}:`, after: checkWho(n) }),
  "id-changed": (n) => ({ before: `Handicap ID changed for ${members(n)}:`, after: checkWho(n) }),
  // QA S4: a first number or ID, filled in from a row known by the name alone, where the club has two or more of it.
  "number-added": (n) => ({ before: `Member number added to ${members(n)}:`, after: checkWho(n) }),
  "id-added": (n) => ({ before: `Handicap ID added to ${members(n)}:`, after: checkWho(n) }),
  // QA S3: every saved move of more than 5.0, however the member was known.
  "big-move": (n) => ({ before: `Handicap moved by more than ${LARGE_MOVE.toFixed(1)} for ${members(n)}:`, after: checkWho(n) }),
  // Finding B: every member of the name is named, with the number that tells them apart.
  "same-name": (n) => ({
    before: `${members(n)} added beside others of the same name:`,
    after: n === 1 ? "Check it is not the same person." : "Check each is not the same person.",
  }),
  "beside-guest": (n) => ({ before: `${members(n)} added beside a guest of the same name:`, after: "" }),
  "no-email": (n) => ({ before: `${members(n)} added without the email, because only one member can have it:`, after: "" }),
  "email-not-saved": (n) => ({ before: `${members(n)} kept the email they had, because somebody else has the one in the file:`, after: "" }),
  renamed: (n) => ({ before: `${members(n)} renamed, because the email and first name are the same:`, after: "" }),
  "email-changed": (n) => ({ before: `Email changed for ${members(n)}, known by member number or handicap ID:`, after: "" }),
  "still-inactive": (n) => ({ before: `${members(n)} updated and still inactive:`, after: "Make them active in Members if they are playing." }),
  "later-line": (n) => ({ before: `${people(n)} in the file more than once on one email, so the last line was used:`, after: "" }),
  repeated: (n) => ({ before: `${people(n)} in the file more than once, word for word, and taken once:`, after: "" }),
  "email-added": (n) => ({ before: `Email added to ${members(n)}.`, after: "" }),
};

/** The notes in the order they are said, with nothing for a reason nobody had. A name had twice is said once, with how many. */
export function importNotes(found: ReadonlyMap<ImportNoteWhy, readonly string[]>): ImportNote[] {
  return (Object.keys(WORDS) as ImportNoteWhy[]).flatMap((why) => {
    const all = found.get(why) ?? [];
    if (all.length === 0) return [];
    const times = new Map<string, number>();
    for (const name of all) times.set(name, (times.get(name) ?? 0) + 1);
    const counted = why === "same-name" || why === "left-out";
    return [{ why, who: [...times].map(([name, n]) => (counted && n > 1 ? `${name} (${n})` : name)) }];
  });
}

/** One note as it is drawn: the words round the names, the names in sight, and how many a press still shows. */
export function importNoteWords(note: ImportNote, all: boolean): { before: string; names: string; after: string; more: number } {
  // Everybody who was given an email is good news in a count: no name of theirs is drawn until it is asked for.
  const inSight = all ? note.who.length : note.why === "email-added" ? 0 : NAMES_IN_SIGHT;
  const shown = note.who.slice(0, inSight);
  return {
    ...WORDS[note.why](note.who.length),
    names: shown.length ? `${shown.join("; ")}.` : "",
    more: note.who.length - shown.length,
  };
}
