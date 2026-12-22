import type { AskWhy, Choice, Who } from "./who-is-who";

/**
 * HER ANSWERS TO THE MEMBER IMPORT'S QUESTIONS: READ STRICTLY, AND SETTLED ONLY WHOLE (design of 20 Dec 2026, 3.2 and 3.3).
 *
 * Nothing is kept between presses. The browser holds the file and sends it again with her answers; each answer carries
 * the digest the server made of the WHOLE question it answers. The server works everything out again inside the club's
 * lock and believes nothing it was sent: an answer is used only if its question is still the same, every open row of
 * that name is answered, and its choice is one just worked out. `importCsvMembers` is a public endpoint, so what it is
 * sent is read here first, whole, and refused whole if any of it is not of the shape.
 *
 * The digest (made by the import, on the server) is a check for change. It is not a secret and not a permission: a forged one gives nobody anything the
 * Members screen's own Edit does not.
 */

/** "Leave this row out" is always hers to answer, so it is an answer and never one of the choices offered. */
export type Answer = Choice | "leave";

export interface ImportAnswers {
  /** The first press found the club gave out new numbers. It can only make the import ask more, so it is believed. */
  renumbered: boolean;
  rows: { row: number; asked: string; choice: Answer }[];
}

/** One question, as the screen is given it. */
export interface ImportQuestion {
  /** The row her spreadsheet shows, the heading being row 1. */
  row: number;
  /** The name as the file has it. */
  name: string;
  /** The digest of the whole question, sent back with her answer. */
  asked: string;
  why: AskWhy;
  /** One of the rows the one question for the whole list may answer (the product ruling, section 1). */
  inList: boolean;
  couldBe: Choice[];
  /** What the row says. */
  says: Shown;
  /** Each member among the choices, as the club holds him. */
  members: (Shown & { id: string; name: string; active: boolean })[];
}

/** What is shown of a row or a member: the three signs and the handicap, as written. */
export interface Shown {
  memberNumber: string;
  ghin: string;
  email: string;
  handicap: string;
}

/** The most rows a member file may have (Security, 22 Dec). More is refused in words. */
export const MOST_IMPORT_ROWS = 5000;

/** The most a file and her answers may weigh together: the framework refuses a body over 1 MB before it arrives. */
export const MOST_IMPORT_BYTES = 1_000_000;

/** First in every digest, so a change to what is hashed is a changed question, never a match by luck. */
export const DIGEST_VERSION = "1";
/** How much of the SHA-256 is kept, in hex: 128 bits. */
export const DIGEST_HEX = 32;
const ASKED = new RegExp(`^${DIGEST_VERSION}[0-9a-f]{${DIGEST_HEX}}$`);
/** A member's id as the database makes them, and never longer. */
const MEMBER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const ANSWERS_REFUSED =
  "Your answers could not be read, so nothing was saved. Import the file again and answer the questions it asks.";
export const TOO_MANY_ROWS = `This file has more than ${MOST_IMPORT_ROWS.toLocaleString("en-US")} rows. Split it in two and import each part.`;
export const TOO_LARGE_WITH_ANSWERS = "This file is too large to save with so many answers. Split it in two and import each part.";

const plain = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x));

const keysAre = (o: Record<string, unknown>, keys: readonly string[]) => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => own.includes(k));
};

/** A spreadsheet row below the heading: a whole number from 2. */
const isRow = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 2 && x <= 10_000_000;

function choiceOf(x: unknown): Answer | null {
  if (x === "new" || x === "two-people" || x === "leave") return x;
  if (!plain(x)) return null;
  if (keysAre(x, ["member"])) return typeof x.member === "string" && MEMBER_ID.test(x.member) ? { member: x.member } : null;
  if (keysAre(x, ["sameAsRow"])) return isRow(x.sameAsRow) ? { sameAsRow: x.sameAsRow } : null;
  return null;
}

/**
 * What she sent, read whole: `null` if any part of it is not of the shape. Each row at most once; never more answers
 * than the most rows a file may have (the file's own count is asked once it is read: `answersFitFile`).
 */
export function readAnswers(x: unknown): ImportAnswers | null {
  if (!plain(x) || !keysAre(x, ["renumbered", "rows"])) return null;
  if (typeof x.renumbered !== "boolean" || !Array.isArray(x.rows) || x.rows.length > MOST_IMPORT_ROWS) return null;
  const rows: ImportAnswers["rows"] = [];
  const seen = new Set<number>();
  for (const r of x.rows as unknown[]) {
    if (!plain(r) || !keysAre(r, ["row", "asked", "choice"])) return null;
    if (!isRow(r.row) || seen.has(r.row)) return null;
    if (typeof r.asked !== "string" || !ASKED.test(r.asked)) return null;
    const choice = choiceOf(r.choice);
    if (choice === null) return null;
    seen.add(r.row);
    rows.push({ row: r.row, asked: r.asked, choice });
  }
  return { renumbered: x.renumbered, rows };
}

/** Every answer is for a row the file has, and there are no more answers than rows. */
export function answersFitFile(answers: ImportAnswers, rowNumbers: readonly number[]): boolean {
  const rows = new Set(rowNumbers);
  return answers.rows.length <= rowNumbers.length && answers.rows.every((a) => rows.has(a.row));
}

const sameChoice = (a: Answer, b: Choice) => JSON.stringify(a) === JSON.stringify(b);

type Own = Settled | { sameAs: number } | null;
const isSameAs = (x: Own): x is { sameAs: number } => !!x && typeof x === "object" && "sameAs" in x;

/** What a row of an answered name comes to. */
export type Settled = { member: string } | "new" | "leave";

export type NameSettled =
  | { ok: true; rows: Map<number, Settled> }
  /** `changed`: a choice that is not one of those just worked out; `two-people`: an answer that leads to a question. */
  | { ok: false; why: "unanswered" | "changed" | "two-people" | "two-rows-one-member" };

/**
 * One name's answers, settled whole or not at all (3.3): every open row answered, each with a choice just worked out;
 * "the same person as row 12" leaves its row out and keeps row 12; the rows that waited for the question are carried
 * out as they were sure; and no member is given two rows.
 *
 * `rows`: the name's rows (their places in the file) with what `whoIsWho` answers for each; `rowOf`: a place's
 * spreadsheet row; `answers`: hers, by spreadsheet row, digests already compared.
 */
export function settleName(
  rows: readonly { at: number; who: Who }[],
  rowOf: (at: number) => number,
  answers: ReadonlyMap<number, Answer>,
): NameSettled {
  const atRow = new Map(rows.map(({ at }) => [rowOf(at), at]));
  const whoAt = new Map(rows.map(({ at, who }) => [at, who]));
  const open = rows.filter(({ who }) => who.is === "ask");
  if (open.some(({ at }) => !answers.has(rowOf(at)))) return { ok: false, why: "unanswered" };
  for (const { at, who } of open) {
    const a = answers.get(rowOf(at))!;
    if (who.is === "ask" && a !== "leave" && !who.couldBe.some((c) => sameChoice(a, c))) return { ok: false, why: "changed" };
  }
  if (open.some(({ at }) => answers.get(rowOf(at)) === "two-people")) return { ok: false, why: "two-people" };

  /** What a row comes to on its own: her answer, what it waited to be, or what it was sure of. */
  const ownOf = (at: number): Own => {
    const w = whoAt.get(at)!;
    if (w.is === "ask") {
      const a = answers.get(rowOf(at))!;
      if (a === "leave" || a === "new") return a;
      if (a === "two-people") return null;
      return "member" in a ? { member: a.member } : { sameAs: a.sameAsRow };
    }
    if (w.is === "waits") return w.then;
    if (w.is === "member") return { member: w.id };
    if (w.is === "new") return "new";
    if (w.is === "again") return { sameAs: w.row };
    return null; // unchanged: nothing is written
  };

  const settled = new Map<number, Settled>();
  const given = new Map<string, number>();
  for (const { at, who } of rows) {
    if (who.is === "again" || who.is === "unchanged") continue;
    let own = ownOf(at);
    // "The same person as row 12": this row is left out, and row 12 stands for both. A chain is followed to its end.
    if (isSameAs(own)) {
      const seen = new Set<number>([at]);
      let to: number | undefined = atRow.get(own.sameAs);
      for (;;) {
        // A row not of this name, or a ring of rows each the same as another: nothing settles it.
        if (to === undefined || seen.has(to)) return { ok: false, why: "changed" };
        seen.add(to);
        const next = ownOf(to);
        if (!isSameAs(next)) break;
        to = atRow.get(next.sameAs);
      }
      own = "leave";
    }
    if (own === null) continue;
    settled.set(at, own);
    if (typeof own === "object") {
      if (given.has(own.member)) return { ok: false, why: "two-rows-one-member" };
      given.set(own.member, at);
    }
  }
  return { ok: true, rows: settled };
}
