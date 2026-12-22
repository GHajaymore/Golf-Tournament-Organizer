import { firstName } from "@/lib/format";
import { handicapIdKey } from "./entry-standing";
import { eighteenHoleFigure } from "./stored-index";
import { norm } from "./name-norm";

/**
 * WHO IS WHO, FOR A LIST OF PEOPLE FROM OUTSIDE: THIS MEMBER, SOMEBODY NEW, OR ASK (design of 20 Dec 2026, with the
 * product ruling of that day, QA's GO of 22 Dec, and the security review).
 *
 * A father and son of one name were one member, a club that gave out new numbers was doubled, and a line nobody could
 * place was listed with advice. This is the ONE place that says, for every line of a file, who it is: a member (and what
 * is said of the change), somebody new (beside EVERY member of the name), the same person as another row, a member left
 * unchanged, a sure line that waits for the name's question, or a question with the choices it may be answered with.
 * Pure: no database, no clock. The import only carries out its answer, and asks the secretary what it says to ask.
 *
 * THE RULE, for each name (capitals, accents, spaces, a curly apostrophe and "Hale, Tom" aside):
 *   1. CLEAN. "N/A", "-", "none", all zeros and a figure a spreadsheet wrote as 1.23E+11 are blank. A handicap ID on three
 *      or more different names, file and club together, is blank for this import. A line repeated word for word is one.
 *   2. ONE ID ON TWO ROWS is one person: the later row is used. If their numbers or emails differ, ask which (case F).
 *   3. ONE EMAIL ON TWO ROWS with nothing against is one person, the later row used, while the handicaps are within 5.0
 *      and no other member of the name could be one of them. More than 5.0 apart: asked (S05), or only the bare row asked
 *      where the other carries his number (C, with one Tom held).
 *   4. EXACT FIRST: rows that say exactly what the club holds of one member, each the other's only such, are that member
 *      (QA 3.1). Peeled in rounds, each round all at once, so no order of rows or members decides.
 *   5. WEIGH each row against each member, sign by sign (email, member number, handicap ID: same, different or silent; an
 *      ID another member of the name holds is different). The ruling's table says SAME, ASK or NEW for one row and one
 *      member; a row is settled on a member only where the table says SAME and that member fits it strictly better than
 *      every other member of the name. A row carrying a namesake's ID is settled on him or asked, never on anybody else
 *      (QA S2). For a name held twice or more, a number alone does not settle a row whose handicap is nearer another of
 *      the name, nor any row at all in a club that has been renumbered (design 1.4).
 *   6. WHAT IS LEFT: told apart from every member it could be, somebody new; otherwise asked. A row with nothing but the
 *      name, whose every member a better row took, is somebody new; a row with a sign of its own is told apart only from a
 *      row that is its member exactly (QA's Q3: a son joining on a new number is asked once).
 *   7. WHILE A NAME HAS A QUESTION OPEN nothing of that name is written and nobody of it is added: the sure rows wait.
 *   8. WOULD THE SAME FILE ASK THE SAME? The name's sure rows are saved in memory, in every order of its rows (the file's
 *      order and its reverse past MOST_ROWS_IN_EVERY_ORDER), and steps 1 to 7 run again. If anything would then ask,
 *      wait, add or write again, nothing of the name is sure: every row that would write is asked. So the same file asks
 *      the same question however often it is sent, and the question's digest does not move.
 * Never counted: handicap (it only makes us more careful past 5.0), phone, home club, gender, tee, notes.
 */

/** More than this is a move worth saying, and on some rows a reason to ask. In strokes. */
export const LARGE_MOVE = 5.0;

/** Compared in tenths, as an index is written: 17.1 less 12.1 is 5.000000000000002 to the machine. */
export function movedFar(from: number, to: number): boolean {
  return Math.abs(Math.round(from * 10) - Math.round(to * 10)) > Math.round(LARGE_MOVE * 10);
}

/** More rows than this of one name are every one of them asked, none paired (22 Dec). */
export const MOST_ROWS_OF_ONE_NAME = 20;

/** Somebody the club holds. */
export interface HeldPerson {
  id: string;
  name: string;
  email: string;
  memberNumber: string;
  /** Their handicap ID, whoever issued it. */
  ghin: string;
  active: boolean;
  /** On the books only as a guest: every entry they have is a guest's. Not a member, so never one a line is. */
  guestOnly: boolean;
  /** The index held; `null`: none. */
  handicap: number | null;
  handicapType: string;
}

/** One row of the file. */
export interface FileLine {
  /** The row her spreadsheet shows, the heading being row 1. */
  row: number;
  name: string;
  email: string;
  memberNumber: string;
  ghin: string;
  /** The handicap, where the cell held one that can be read. */
  figure: number | null;
  /** 9 or 18: the kind the file says, else an eighteen's. */
  kind: "9" | "18";
  /** The file said the kind; otherwise an unchanged figure keeps the kind held. */
  kindSaid?: boolean;
  /** The whole row as it was written, to know a row repeated word for word. */
  asWritten: string;
  /** It will not be stored, whatever is decided, because its email cannot be read. It still counts as one of the name. */
  refused: boolean;
}

/** What she may answer a question with. "Leave this row out" is always offered, so it is not in the list. */
export type Choice = { member: string } | { sameAsRow: number } | "new" | "two-people";

export type AskWhy =
  /** One member of the name, with another member number or handicap ID (the list question, where it may be). */
  | "changed"
  /** Two or more members, or rows, fit equally well. */
  | "not-told-apart"
  /** The member this row could be is another row's, and nothing tells the two rows apart. */
  | "member-taken"
  /** Two rows of one name with one handicap ID, and their numbers or emails differ (F). */
  | "one-id-two-rows"
  /** Two rows of one name on one email, more than 5.0 apart (S05). */
  | "one-email-far-apart"
  /** Same first name, other surname, and the ID or the number of a member (she may have married). */
  | "married-name"
  /** A number alone, where the handicap is nearer another member of the name, or the club gave out new numbers. */
  | "number-handed-on"
  /** The email is not the member's, and nothing else says he is the same person. */
  | "email-changes-hands"
  /** More rows of one name than are paired. */
  | "too-many"
  /** She said the rows sharing an ID are two people: each asked by itself, the shared ID set aside. */
  | "two-people";

/** What is said of a saved row, even when it is sure. */
export type Said =
  | "number-changed"
  | "number-added"
  | "id-changed"
  | "id-added"
  | "email-changed"
  | "email-added"
  | "email-not-saved"
  | "big-move"
  | "renamed"
  | "still-inactive"
  | "later-line"
  | "unreadable-number"
  | "one-of-two"
  | "id-of-another-name"
  | "no-email";

export type Who =
  | { is: "member"; id: string; by: "id" | "email" | "number" | "name" | "exact"; said: Said[] }
  | {
      is: "new";
      /** EVERY member of the name, whatever their status (finding B). */
      beside: string[];
      /** A guest's record has the name too. */
      besideGuest: boolean;
      /** Who has the email on this row, so it is not stored here. `null`: nobody else. */
      emailHeldBy: string | null;
      said: Said[];
    }
  /** The same person as row `row` (the one used), or that very row again. */
  | { is: "again"; row: number; wordForWord: boolean }
  /** An inactive member known only by the name: not changed, not added. */
  | { is: "unchanged"; id: string; why: "inactive" }
  /** Sure, but the name has a question open, so it is saved with her answer. `then`: what it is. */
  | { is: "waits"; why: "name-has-a-question"; then: { member: string } | "new" }
  | { is: "ask"; why: AskWhy; inList: boolean; couldBe: Choice[] };

/** What may be said besides the file: rows she has said are two people (their shared ID set aside), and a renumbered club. */
export interface WhoMore {
  /** The club gave out new numbers (the first press says so, and the browser sends it back). It only makes us ask more. */
  renumbered?: boolean;
  /** Rows she said are two people: each asked by itself, without the ID they shared. */
  apart?: readonly number[];
}

const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/;

/** A name as it is compared. */
export function nameKey(name: string): string {
  const folded = norm((name ?? "").replace(/[\u2018\u2019\u02BC\u0060\u00B4]/g, "'"));
  const parts = folded.split(",").map((p) => p.trim());
  return parts.length === 2 && parts[0] && parts[1] && !SUFFIX.test(parts[1]) ? `${parts[1]} ${parts[0]}` : folded;
}

/** What a spreadsheet writes in a number cell that holds none (ruling 4c). */
const SAYS_NOTHING = new Set(["", "na", "n/a", "none", "nil", "-", "--", "tbc", "tba"]);
/** "1.23E+11": a number Excel has turned into a figure nobody can read back. */
const SPREADSHEET_FIGURE = /^\d+(\.\d+)?e\+\d+$/i;

/** A number cell a spreadsheet has turned into a figure: blank, and said. */
function unreadableNumber(raw: string): boolean {
  return SPREADSHEET_FIGURE.test((raw ?? "").trim());
}

function saysNoNumber(raw: string): boolean {
  const t = (raw ?? "").trim().toLowerCase();
  return SAYS_NOTHING.has(t) || SPREADSHEET_FIGURE.test(t) || /^0+$/.test(t);
}

/** A member number as it is compared: as written ("101-1" and "1011" are two), without the zeros a spreadsheet drops. */
export function numberKey(value: string): string {
  if (saysNoNumber(value)) return "";
  const key = value.trim().toLowerCase();
  return /^\d+$/.test(key) ? key.replace(/^0+(?=\d)/, "") : key;
}

/** A handicap ID as it is compared: without spaces, dots, hyphens or the zeros in front ("007 002" is "7002"). */
export function idKey(value: string): string {
  if (saysNoNumber(value)) return "";
  return handicapIdKey(value).replace(/^0+/, "");
}

/** What is stored of a number or an ID when a file says `said`: the one held, unless the file's is another or is longer. */
export function numberToKeep(held: string, said: string): string {
  return numberKey(held) === numberKey(said) && said.length <= held.length ? held : said;
}

export type Sign = "same" | "different" | "silent";
const signOf = (a: string, b: string): Sign => (!a || !b ? "silent" : a === b ? "same" : "different");
const emailKey = (e: string) => (e ?? "").trim().toLowerCase();


// ─── The table (product ruling 4b, as typed in part a: row 20 always asked, row 22 asked past 5.0) ─────────────────────

/** Row n of the table is at n - 1. S same, _ silent, D different, in the order email, member number, handicap ID. */
const TABLE = [
  /*  1 SSS */ "SAME", /*  2 SS_ */ "SAME", /*  3 SSD */ "SAME-OR", /*  4 S_S */ "SAME", /*  5 S__ */ "SAME",
  /*  6 S_D */ "SAME-OR", /*  7 SDS */ "SAME", /*  8 SD_ */ "SAME-OR", /*  9 SDD */ "ASK", /* 10 _SS */ "SAME",
  /* 11 _S_ */ "SAME", /* 12 _SD */ "LIST", /* 13 __S */ "SAME", /* 14 ___ */ "SAME", /* 15 __D */ "LIST",
  /* 16 _DS */ "SAME", /* 17 _D_ */ "LIST", /* 18 _DD */ "LIST", /* 19 DSS */ "SAME", /* 20 DS_ */ "ASK",
  /* 21 DSD */ "NEW", /* 22 D_S */ "SAME-OR", /* 23 D__ */ "ASK", /* 24 D_D */ "NEW", /* 25 DDS */ "ASK",
  /* 26 DD_ */ "NEW", /* 27 DDD */ "NEW",
] as const;
const cat = (s: Sign) => (s === "same" ? 0 : s === "silent" ? 1 : 2);

type Verdict = "SAME" | "ASK" | "LIST" | "NEW" | "UNCHANGED";

/** One row and one member, alone: the table, the "or ASK" past 5.0, and the inactive member's paragraph. */
function verdictOf(n: number, active: boolean, far: boolean): Verdict {
  const word = TABLE[n - 1];
  if (!active) {
    if (n === 14) return "UNCHANGED";
    if (n === 15 || n === 17 || n === 18 || n === 23) return "NEW";
    if (n === 9 || n === 12 || n === 20 || n === 25) return "ASK";
    if (word === "SAME-OR") return far ? "ASK" : "SAME";
    return word === "NEW" ? "NEW" : "SAME";
  }
  if (word === "SAME-OR") return far ? "ASK" : "SAME";
  return word;
}

// ─── The function ─────────────────────────────────────────────────────────────────────────────────────────────────────

interface Pair {
  e: Sign;
  n: Sign;
  d: Sign;
  same: number;
  against: number;
  row: number;
  verdict: Verdict;
  far: boolean;
}

/** `a` fits strictly better than `b`: no fewer signs the same, no more against, and better in one. */
const beats = (a: Pair, b: Pair) => a.same >= b.same && a.against <= b.against && (a.same > b.same || a.against < b.against);

/**
 * Who every line is, in the file's order. A file that reads as a renumbered club (`readsAsRenumbered`) is worked as
 * one, so a number alone settles nobody of a name held twice (design 1.4).
 */
export function whoIsWho(lines: readonly FileLine[], held: readonly HeldPerson[], more?: WhoMore): Who[] {
  const told = more?.renumbered === true;
  const first = matchAll(lines, held, told, more?.apart ?? []);
  if (told || !readsAsRenumbered(first)) return first;
  return matchAll(lines, held, true, more?.apart ?? []);
}

/**
 * A club that gave out new numbers: two or more rows in the list question. The first press finds it, and its answer
 * carries it back with her answers, so the press with them works the same questions out after the other names are
 * saved. Working the file as renumbered keeps every row of the list question in it (a name held once is never vetoed).
 */
export function readsAsRenumbered(who: readonly Who[]): boolean {
  return who.filter((w) => w.is === "ask" && w.inList).length >= 2;
}

/**
 * Handicap IDs on three or more different names, file and club together, with how many names have each: nobody's ID
 * for this import (QA S5), and said so.
 */
export function idsOnManyNames(lines: readonly { name: string; ghin: string }[], held: readonly { name: string; ghin: string }[]): Map<string, number> {
  const namesOfId = new Map<string, Set<string>>();
  for (const p of [...lines, ...held]) {
    const id = idKey(p.ghin);
    if (!id) continue;
    namesOfId.set(id, (namesOfId.get(id) ?? new Set<string>()).add(nameKey(p.name)));
  }
  return new Map([...namesOfId].filter(([, names]) => names.size >= 3).map(([id, names]) => [id, names.size]));
}

function matchAll(lines: readonly FileLine[], held: readonly HeldPerson[], renumbered: boolean, apart: readonly number[]): Who[] {
  const who: (Who | undefined)[] = lines.map(() => undefined);
  const L = lines.length;
  const key = lines.map((l) => nameKey(l.name));
  const e = lines.map((l) => (l.refused ? "" : emailKey(l.email)));
  const n = lines.map((l) => numberKey(l.memberNumber));
  const setAside = new Set(apart);
  const d = lines.map((l) => (setAside.has(l.row) ? "" : idKey(l.ghin)));
  const hKey = held.map((h) => nameKey(h.name));
  const hE = held.map((h) => emailKey(h.email));
  const hN = held.map((h) => numberKey(h.memberNumber));
  const hD = held.map((h) => idKey(h.ghin));
  const hFig = held.map((h) => (h.handicap === null ? null : eighteenHoleFigure({ handicap: h.handicap, handicapType: h.handicapType })));

  // 1. An ID on three or more names, file and club together, is nobody's ID here (QA S5: 0000, "the club's").
  const many = idsOnManyNames(
    lines.filter((l) => !setAside.has(l.row)),
    held,
  );
  for (let i = 0; i < L; i += 1) if (many.has(d[i])) d[i] = "";
  for (let k = 0; k < held.length; k += 1) if (many.has(hD[k])) hD[k] = "";

  const holderOf = new Map<string, number>();
  held.forEach((_, k) => {
    if (hE[k]) holderOf.set(hE[k], k);
  });

  // 1. The same row again, word for word: the first in the spreadsheet is used, whichever order the rows came in.
  const firstWritten = new Map<string, number>();
  for (let i = 0; i < L; i += 1) {
    const at = firstWritten.get(lines[i].asWritten);
    if (at === undefined || lines[i].row < lines[at].row) firstWritten.set(lines[i].asWritten, i);
  }
  for (let i = 0; i < L; i += 1) {
    const at = firstWritten.get(lines[i].asWritten)!;
    if (at !== i) who[i] = { is: "again", row: lines[at].row, wordForWord: true };
  }

  const rawOfName = new Map<string, number>();
  for (let i = 0; i < L; i += 1) rawOfName.set(key[i], (rawOfName.get(key[i]) ?? 0) + 1);
  const membersOf = new Map<string, number[]>();
  const guestsOf = new Set<string>();
  held.forEach((h, k) => {
    if (h.guestOnly) guestsOf.add(hKey[k]);
    else membersOf.set(hKey[k], [...(membersOf.get(hKey[k]) ?? []), k]);
  });
  const fileNames = new Set(key);

  const rowsOf = new Map<string, number[]>();
  for (let i = 0; i < L; i += 1) if (!who[i]) rowsOf.set(key[i], [...(rowsOf.get(key[i]) ?? []), i]);

  /** Rows a cross-name answer has placed on a member of another name: no second row may take him. */
  const takenAcross = new Set<number>();

  const across: Across = { held, hE, hN, hD, hKey, holderOf, fileNames, takenAcross };
  for (const [name, rowsHere] of rowsOf) {
    const ks = membersOf.get(name) ?? [];
    const local: Local = {
      held: ks.map((k) => held[k]),
      hE: ks.map((k) => hE[k]),
      hN: ks.map((k) => hN[k]),
      hD: ks.map((k) => hD[k]),
      hFig: ks.map((k) => hFig[k]),
      /** Who has an address: a member of this name (by his place here), or somebody of another name. */
      holder: (address: string) => {
        const k = holderOf.get(address);
        if (k === undefined) return undefined;
        const at = ks.indexOf(k);
        return at >= 0 ? { local: at } : { local: -1 };
      },
    };
    const c: NameCtx = { name, rows: rowsHere, lines, e, n, d, raw: rawOfName.get(name) ?? 0, renumbered, apart: setAside, besideGuest: guestsOf.has(name), across };
    for (const [i, w] of settleName(c, local)) who[i] = w;
  }

  // Who has the email on a new row: one person in a club has it. Whoever holds it keeps it, then the earliest row.
  const claimed = new Map<string, string>();
  for (let i = 0; i < L; i += 1) {
    const w = who[i]!;
    if (w.is !== "new" || !e[i]) continue;
    const k = holderOf.get(e[i]);
    if (k !== undefined) w.emailHeldBy = held[k].name;
  }
  const order = lines.map((_, i) => i).sort((a, b) => lines[a].row - lines[b].row);
  for (const i of order) {
    const w = who[i]!;
    if (w.is !== "new" || !e[i] || w.emailHeldBy !== null) continue;
    const earlier = claimed.get(e[i]);
    if (earlier !== undefined) w.emailHeldBy = earlier;
    else claimed.set(e[i], lines[i].name);
  }
  for (const w of who) if (w?.is === "new" && w.emailHeldBy !== null && !w.said.includes("no-email")) w.said.push("no-email");
  return who as Who[];
}

/** The whole club, for a row whose name nobody holds (renamed, married, another first name). */
interface Across {
  held: readonly HeldPerson[];
  hE: string[];
  hN: string[];
  hD: string[];
  hKey: string[];
  holderOf: ReadonlyMap<string, number>;
  fileNames: ReadonlySet<string>;
  takenAcross: Set<number>;
}

/** The members of one name, by their place in `held`, as they stand (or as a save would leave them, for step 8). */
interface Local {
  held: HeldPerson[];
  hE: string[];
  hN: string[];
  hD: string[];
  hFig: (number | null)[];
  /** `local`: the member of this name who has the address; -1: somebody of another name has it. */
  holder: (address: string) => { local: number } | undefined;
}

interface NameCtx {
  name: string;
  rows: number[];
  lines: readonly FileLine[];
  e: string[];
  n: string[];
  d: string[];
  raw: number;
  renumbered: boolean;
  apart: ReadonlySet<number>;
  besideGuest: boolean;
  across: Across;
}

/** A name of more rows than this is tried in the file's order and its reverse, not in every order. */
const MOST_ROWS_IN_EVERY_ORDER = 4;

/** Every order of a few rows. */
const permutationsOf = (xs: readonly number[]): number[][] =>
  xs.length <= 1 ? [[...xs]] : xs.flatMap((x, at) => permutationsOf([...xs.slice(0, at), ...xs.slice(at + 1)]).map((rest) => [x, ...rest]));

/**
 * Step 8 of the design: WOULD THE SAME FILE ASK THE SAME? The name's sure rows are put into memory as a save would leave
 * them, and the name is worked again. If anything would then be asked, added or written again, nothing is sure for the
 * name: it is asked now. So the same file sent after the save never asks what it did not ask before.
 */
function settleName(c: NameCtx, local: Local): Map<number, Who> {
  // A member of another name taken by a row here (renamed) is taken once: each working starts from the same.
  const taken = c.across.takenAcross;
  const takenBefore = [...taken];
  const startAgain = (from: readonly number[]) => {
    taken.clear();
    for (const k of from) taken.add(k);
  };
  const first = matchName(c, local, false);
  if (c.rows.length < 2 || [...first.values()].some((w) => w.is === "ask" || w.is === "waits")) return first;
  /** Would the answer for row i write: a new member, or something on a member of the name (another name's: as it was). */
  const writesOn = (club: Local, i: number, w: Who) => {
    if (c.lines[i].refused) return false;
    if (w.is === "new") return true;
    if (w.is !== "member" || w.by === "exact") return false;
    const k = club.held.findIndex((h) => h.id === w.id);
    return k >= 0 && patched(c, club, i, k);
  };
  const takenAfterFirst = [...taken];
  // The file in each order of the name's rows: worked, saved in that order and sent again in it. The order of a file is
  // not who the people in it are, so the name is steady only if it is steady in every order.
  const rowNos = c.rows.map((i) => c.lines[i].row).sort((a, b) => a - b);
  const steadyIn = (way: readonly number[]) => {
    const lines = [...c.lines];
    way.forEach((i, at) => {
      lines[i] = { ...c.lines[i], row: rowNos[at] };
    });
    const inWay: NameCtx = { ...c, lines };
    startAgain(takenBefore);
    const answers = matchName(inWay, local, false);
    if ([...answers.values()].some((w) => w.is === "ask" || w.is === "waits")) return false;
    if (![...answers].some(([i, w]) => writesOn(local, i, w))) return true;
    const after = savedInMemory(inWay, local, answers, way);
    startAgain(takenBefore);
    return [...matchName(inWay, after, false)].every(([i, w]) => w.is !== "ask" && w.is !== "waits" && !writesOn(after, i, w));
  };
  const ways = c.rows.length > MOST_ROWS_IN_EVERY_ORDER ? [c.rows, [...c.rows].reverse()] : permutationsOf(c.rows);
  if (ways.every(steadyIn)) {
    startAgain(takenAfterFirst);
    return first;
  }
  startAgain(takenBefore);
  return matchName(c, local, true);
}

/** Whether a save of row i on member k would change anything (table 4c): the row used, over what the club holds. */
function patched(c: NameCtx, local: Local, i: number, k: number): boolean {
  if (k < 0) return true;
  const l = c.lines[i];
  const own = c.e[i];
  if (own && own !== local.hE[k]) {
    const h = local.holder(own);
    if (!h || h.local === k) return true;
  }
  if (c.n[i] && c.n[i] !== local.hN[k]) return true;
  if (c.d[i] && c.d[i] !== local.hD[k] && !local.hD.some((x, o) => o !== k && x === c.d[i])) return true;
  const h = local.held[k];
  return l.figure !== null && (h.handicap === null || Math.round(l.figure * 10) !== Math.round(h.handicap * 10));
}

/** The members of the name as the sure rows would leave them, saved in `order`. */
function savedInMemory(c: NameCtx, local: Local, answers: ReadonlyMap<number, Who>, order: readonly number[]): Local {
  const held = local.held.map((h) => ({ ...h }));
  const hE = [...local.hE];
  const hN = [...local.hN];
  const hD = [...local.hD];
  const hFig = [...local.hFig];
  const holder = (address: string) => {
    const at = hE.indexOf(address);
    if (at >= 0) return { local: at };
    const before = local.holder(address);
    return before && before.local >= 0 && hE[before.local] !== address ? undefined : before;
  };
  for (const i of order) {
    const w = answers.get(i)!;
    const l = c.lines[i];
    // A row whose email cannot be read is never stored, whatever it is (it still counts as one of the name).
    if (l.refused) continue;
    if (w.is === "member") {
      const k = held.findIndex((h) => h.id === w.id);
      if (k < 0) continue;
      const own = c.e[i];
      if (own && own !== hE[k]) {
        const h = holder(own);
        if (!h || h.local === k) {
          hE[k] = own;
          held[k].email = own;
        }
      }
      if (c.n[i] && c.n[i] !== hN[k]) hN[k] = c.n[i];
      if (c.d[i] && c.d[i] !== hD[k] && !hD.some((x, o) => o !== k && x === c.d[i])) hD[k] = c.d[i];
      const was = held[k].handicap;
      if (l.figure !== null && (was === null || Math.round(l.figure * 10) !== Math.round(was * 10))) {
        held[k].handicap = l.figure;
        hFig[k] = eighteenHoleFigure({ handicap: l.figure, handicapType: held[k].handicapType });
      }
    } else if (w.is === "new") {
      const own = c.e[i] && !holder(c.e[i]) ? c.e[i] : "";
      const id = `\u0000new-${l.row}`;
      held.push({ id, name: l.name, email: own, memberNumber: c.n[i], ghin: c.d[i], active: true, guestOnly: false, handicap: l.figure, handicapType: l.kind });
      hE.push(own);
      hN.push(c.n[i]);
      hD.push(c.d[i]);
      hFig.push(l.figure === null ? null : eighteenHoleFigure({ handicap: l.figure, handicapType: l.kind }));
    }
  }
  return { held, hE, hN, hD, hFig, holder };
}

/** The answers for the rows of one name. `unsure`: step 8 found the name unsteady, so every row that would change is asked. */
function matchName(c: NameCtx, local: Local, unsure: boolean): Map<number, Who> {
  const { lines, e, n, d } = c;
  const { held, hE, hN, hD, hFig } = local;
  const members = held.map((_, k) => k);
  const out = new Map<number, Who>();
  const done = (i: number) => out.has(i);

  /** The figure of a row, as an eighteen's, beside member k (an unchanged figure keeps his kind). */
  const fig18 = (i: number, k?: number): number | null => {
    const l = lines[i];
    if (l.figure === null) return null;
    const h = k === undefined ? undefined : held[k];
    const kind = l.kindSaid || !h || h.handicap !== l.figure ? l.kind : h.handicapType;
    return eighteenHoleFigure({ handicap: l.figure, handicapType: kind });
  };

  /** The rows used for each row: itself, or itself (first) and those merged into it. */
  const mergedInto = new Map<number, number[]>();
  const pairs = new Map<number, Pair>();
  const merge = (used: number, rs: readonly number[]) => {
    const group = [used, ...(mergedInto.get(used) ?? [used]).filter((j) => j !== used), ...rs.filter((j) => j !== used).flatMap((j) => mergedInto.get(j) ?? [j])];
    mergedInto.set(used, group);
    for (const j of group) {
      if (j === used) continue;
      mergedInto.delete(j);
      out.set(j, { is: "again", row: lines[used].row, wordForWord: false });
    }
    pairs.clear();
  };
  /** A row's three signs, with what the rows merged into it add where it is blank (`own`: the row's alone). */
  const groupOf = (i: number, own = false) => (own ? [i] : (mergedInto.get(i) ?? [i]));
  const sign = (i: number, own = false) => {
    const rowsOfI = groupOf(i, own);
    const pick = (vals: string[]) => rowsOfI.map((j) => vals[j]).find((v) => v) ?? "";
    return { e: pick(e), n: pick(n), d: pick(d) };
  };
  const otherHoldsId = (id: string, k: number) => !!id && members.some((o) => o !== k && hD[o] === id);
  const holdersOf = (id: string) => (id ? members.filter((k) => hD[k] === id) : []);

  const workPair = (i: number, k: number, own: boolean): Pair => {
    const s = sign(i, own);
    const se = signOf(s.e, hE[k]);
    const sn = signOf(s.n, hN[k]);
    let sd = signOf(s.d, hD[k]);
    if (sd === "silent" && otherHoldsId(s.d, k)) sd = "different";
    const all = [se, sn, sd];
    const far = groupOf(i, own).some((j) => {
      const f = fig18(j, k);
      return f !== null && hFig[k] !== null && movedFar(hFig[k] as number, f);
    });
    const row = 1 + cat(se) * 9 + cat(sn) * 3 + cat(sd);
    return {
      e: se,
      n: sn,
      d: sd,
      same: all.filter((x) => x === "same").length,
      against: all.filter((x) => x === "different").length,
      row,
      verdict: verdictOf(row, held[k].active, far),
      far,
    };
  };
  const slots = held.length + 1;
  const pairOf = (i: number, k: number): Pair => {
    const cached = pairs.get(i * slots + k);
    if (cached) return cached;
    const made = workPair(i, k, false);
    pairs.set(i * slots + k, made);
    return made;
  };
  /** The row by itself, never with what a merged row adds: a merged row must hold on each of its rows too. */
  const ownPairs = new Map<number, Pair>();
  const rowPair = (i: number, k: number): Pair => {
    const cached = ownPairs.get(i * slots + k);
    if (cached) return cached;
    const made = workPair(i, k, true);
    ownPairs.set(i * slots + k, made);
    return made;
  };

  /** Says only what the club holds of member k: it would change nothing. */
  const exact = (i: number, k: number): boolean => {
    if (lines[i].refused) return false;
    const s = sign(i);
    if (s.n && s.n !== hN[k]) return false;
    if (s.d && (s.d !== hD[k] || otherHoldsId(s.d, k))) return false;
    // An email he cannot be given, because a member of ANOTHER name has it, adds nothing; a namesake's email says who it is.
    if (s.e && s.e !== hE[k] && !(hE[k] === "" && local.holder(s.e)?.local === -1)) return false;
    const l = lines[i];
    if (l.figure === null) return true;
    const h = held[k];
    if (h.handicap === null || Math.round(h.handicap * 10) !== Math.round(l.figure * 10)) return false;
    return !l.kindSaid || l.kind === (h.handicapType === "9" ? "9" : "18");
  };

  const rowNo = (i: number) => lines[i].row;
  const later = (rs: readonly number[]) => rs.reduce((a, b) => (rowNo(b) > rowNo(a) ? b : a));

  /** Members a row could be: the table does not say NEW (with one row, an inactive member known by nothing is not one). */
  const candidates = (i: number): number[] => {
    const all = members.filter((k) => pairOf(i, k).verdict !== "NEW");
    if (c.raw > 1) return all;
    const kept = all.filter((k) => held[k].active || pairOf(i, k).same > 0);
    return kept.length ? kept : all;
  };
  /** The members a row is weighed against: everybody of the name, except, with one row, an inactive one known by nothing. */
  const weighedAgainst = (i: number): number[] => {
    if (c.raw > 1) return members;
    const kept = members.filter((k) => held[k].active || pairOf(i, k).same > 0);
    return kept.length ? kept : members;
  };

  const ask = (i: number, why: AskWhy, couldBe: Choice[], inList = false) => {
    const seen = new Set<string>();
    const unique = couldBe.filter((ch) => {
      const k = JSON.stringify(ch);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    out.set(i, { is: "ask", why, inList, couldBe: unique });
  };
  const idHeldByNamesake = (i: number) => {
    const s = sign(i);
    return !!s.d && members.some((k) => hD[k] === s.d);
  };
  const memberChoices = (i: number, ks: readonly number[]): Choice[] => ks.map((k) => ({ member: held[k].id }));
  const newChoice = (i: number): Choice[] => (idHeldByNamesake(i) ? [] : ["new"]);

  // ── Too many rows of one name: every one asked, none paired. ──
  if (c.rows.length > MOST_ROWS_OF_ONE_NAME) {
    for (const i of c.rows) ask(i, "too-many", [...memberChoices(i, members), "new"]);
    return out;
  }

  // ── Rows she has said are two people: each by itself, the shared ID set aside. ──
  for (const i of c.rows) {
    if (!c.apart.has(rowNo(i))) continue;
    ask(i, "two-people", [...memberChoices(i, members.filter((k) => pairOf(i, k).verdict !== "NEW")), "new"]);
  }

  // ── Nobody of the name held: a member of another name may be her under a new surname, or a married name. ──
  if (members.length === 0) {
    for (const i of c.rows) {
      if (done(i)) continue;
      const across = acrossNames(c, i);
      if (across) out.set(i, across);
    }
  }

  // ── 2. One ID on two or more rows. ──
  const open = () => c.rows.filter((i) => !done(i));
  const byId = new Map<string, number[]>();
  for (const i of open()) if (d[i]) byId.set(d[i], [...(byId.get(d[i]) ?? []), i]);
  for (const [id, rs] of byId) {
    if (rs.length < 2) continue;
    const clash = (vals: string[]) => new Set(rs.map((i) => vals[i]).filter(Boolean)).size > 1;
    if (clash(n) || clash(e)) {
      const holders = members.filter((k) => hD[k] === id);
      for (const i of rs) {
        ask(i, "one-id-two-rows", [
          ...memberChoices(i, holders),
          ...rs.filter((j) => j !== i).map((j): Choice => ({ sameAsRow: rowNo(j) })),
          "two-people",
          ...(holders.length ? [] : (["new"] as Choice[])),
        ]);
      }
      continue;
    }
    merge(later(rs), rs);
  }

  // ── 3. One email on two or more rows. ──
  const byEmail = new Map<string, number[]>();
  for (const i of open()) {
    const em = sign(i).e;
    if (em) byEmail.set(em, [...(byEmail.get(em) ?? []), i]);
  }
  for (const [, rs] of byEmail) {
    if (rs.length < 2) continue;
    const told = (f: "n" | "d") => new Set(rs.map((i) => sign(i)[f]).filter(Boolean)).size > 1;
    if (told("n") || told("d")) continue; // their numbers or IDs tell them apart: weighed one by one
    const figs = rs.map((i) => fig18(i)).filter((f): f is number => f !== null);
    const far = figs.length > 1 && movedFar(Math.min(...figs), Math.max(...figs));
    const couldBe = (i: number) => candidates(i);
    if (far) {
      const numbered = rs.filter((i) => sign(i).n || sign(i).d);
      const bare = rs.filter((i) => !numbered.includes(i));
      const asked = numbered.length && bare.length ? bare : rs;
      for (const i of asked) {
        ask(i, "one-email-far-apart", [
          ...rs.filter((j) => j !== i).map((j): Choice => ({ sameAsRow: rowNo(j) })),
          ...memberChoices(i, couldBe(i)),
          ...newChoice(i),
        ]);
      }
      continue;
    }
    // Near: one person, unless another member of the name could be one of them.
    const elsewhere = (k: number) => open().some((j) => !rs.includes(j) && exact(j, k));
    const fits = new Set(rs.flatMap((i) => members.filter((k) => !elsewhere(k) && pairOf(i, k).against === 0 && pairOf(i, k).verdict !== "NEW")));
    if (fits.size > 1) continue;
    merge(later(rs), rs);
  }

  // ── 4. Exact first: a row and a member that are each the other's only exact one. ──
  const settled = new Map<number, number>(); // member -> row
  const settledExactly = new Set<number>();
  const doubt = new Set<number>();
  {
    // Peeled in rounds, each round all at once, so no order of rows or members decides: a row exact on one member only,
    // and the only such row for him; or a member exact for one row only, and the only such member for it.
    const exactOf = new Map(open().filter((i) => !lines[i].refused).map((i) => [i, members.filter((k) => exact(i, k))]));
    const exactPairs: [number, number][] = [];
    const rowsLeft = new Set(exactOf.keys());
    const membersLeft = new Set(members);
    for (let grew = true; grew; ) {
      grew = false;
      const found: [number, number][] = [];
      const exactLeft = (i: number) => exactOf.get(i)!.filter((k) => membersLeft.has(k));
      const rowsFor = (k: number) => [...rowsLeft].filter((i) => exactOf.get(i)!.includes(k));
      for (const k of membersLeft) {
        const only = rowsFor(k).filter((i) => exactLeft(i).length === 1);
        if (only.length === 1) found.push([only[0], k]);
      }
      for (const i of rowsLeft) {
        const ks = exactLeft(i).filter((k) => rowsFor(k).length === 1);
        if (ks.length === 1 && !found.some(([r, k]) => r === i || k === ks[0])) found.push([i, ks[0]]);
      }
      const clash = (x: number, y: number) => found.filter(([r, k]) => r === x || k === y).length > 1;
      for (const [i, k] of found) {
        if (clash(i, k) || !rowsLeft.has(i) || !membersLeft.has(k)) continue;
        exactPairs.push([i, k]);
        rowsLeft.delete(i);
        membersLeft.delete(k);
        grew = true;
      }
    }
    {
      for (const [i, k] of exactPairs) {
        settled.set(k, i);
        settledExactly.add(k);
        // An inactive member known by nothing but the name is left as he is, said as such (H10), even when nothing differs.
        if (pairOf(i, k).verdict === "UNCHANGED") out.set(i, { is: "unchanged", id: held[k].id, why: "inactive" });
        else out.set(i, { is: "member", id: held[k].id, by: "exact", said: saidFor(c, local, i, k, mergedInto.get(i), pairOf(i, k)).said });
      }
    }
  }

  // ── 5. Weigh. ──
  const wants = new Map<number, number[]>(); // member -> rows whose best he is
  const vetoed = new Set<number>();
  for (const i of open()) {
    const against = weighedAgainst(i);
    // A row carrying a namesake's ID is his or asked (QA S2); held by two of the name, it is nobody's to settle.
    const holders = holdersOf(sign(i).d);
    if (holders.length > 1) continue;
    const group = mergedInto.get(i) ?? [i];
    /** SAME, and strictly the best fit of the name: for the rows taken together, and for each of them by itself. */
    const bestFor = (k: number) =>
      [(x: number) => pairOf(i, x), ...group.map((g) => (x: number) => rowPair(g, x))].every((fit) => {
        const p = fit(k);
        return p.verdict === "SAME" && against.every((o) => o === k || beats(p, fit(o)));
      });
    let best: number | undefined;
    for (const k of against) {
      if (settled.has(k)) continue;
      if (holders.length === 1 && holders[0] !== k) continue;
      if (bestFor(k)) best = k;
    }
    if (best === undefined) continue;
    const p = pairOf(i, best);
    // "SAME, said" without the ID holds only alone (rows 3, 6, 8).
    if ((p.row === 3 || p.row === 6 || p.row === 8) && against.length > 1) continue;
    // A number alone, for a name held twice or more (design 1.4).
    if (p.n === "same" && p.e !== "same" && p.d !== "same" && members.length >= 2 && !exact(i, best)) {
      const mine = hFig[best];
      const nearer = group.some((g) => {
        const f = fig18(g, best);
        return f !== null && mine !== null && members.some((o) => o !== best && hFig[o] !== null && Math.abs(f - (hFig[o] as number)) < Math.abs(f - mine));
      });
      if (c.renumbered || nearer) {
        vetoed.add(i);
        doubt.add(best);
        continue;
      }
    }
    wants.set(best, [...(wants.get(best) ?? []), i]);
  }
  for (const [k, rs] of wants) {
    if (doubt.has(k)) continue;
    let winner: number | undefined;
    if (rs.length === 1) winner = rs[0];
    else {
      const strong = rs.filter((i) => rs.every((j) => j === i || beats(pairOf(i, k), pairOf(j, k))));
      if (strong.length === 1) winner = strong[0];
      else {
        // The row that can be nobody else: every other member it might be is told apart from it.
        const forced = rs.filter((i) => members.every((o) => o === k || pairOf(i, o).against > 0));
        if (forced.length === 1) winner = forced[0];
      }
    }
    if (winner === undefined) {
      doubt.add(k);
      continue;
    }
    settled.set(k, winner);
    const p = pairOf(winner, k);
    const by = p.d === "same" ? "id" : p.e === "same" ? "email" : p.n === "same" ? "number" : "name";
    out.set(winner, { is: "member", id: held[k].id, by, said: saidFor(c, local, winner, k, mergedInto.get(winner), p).said });
  }

  // ── 6. What is left. ──
  for (const i of open()) {
    const cands = candidates(i);
    const s = sign(i);
    if (cands.length === 0) {
      out.set(i, { is: "new", beside: members.map((k) => held[k].id), besideGuest: c.besideGuest, emailHeldBy: null, said: [] });
      continue;
    }
    if (vetoed.has(i)) {
      ask(i, "number-handed-on", [...memberChoices(i, cands), ...newChoice(i)]);
      continue;
    }
    // An inactive member alone, known by nothing: left as he is.
    if (cands.length === 1 && c.raw === 1 && pairOf(i, cands[0]).verdict === "UNCHANGED" && !settled.has(cands[0])) {
      out.set(i, { is: "unchanged", id: held[cands[0]].id, why: "inactive" });
      continue;
    }
    const untaken = cands.filter((k) => !settled.has(k));
    const taken = cands.filter((k) => settled.has(k));
    // Every row of the person she may say it is, so the choices do not hang on which of them came later.
    const takenChoices = taken.flatMap((k) => (mergedInto.get(settled.get(k)!) ?? [settled.get(k)!]).map((r): Choice => ({ sameAsRow: rowNo(r) })));
    // The ruling's 4d: a row carrying nothing but the name, whose every member a better row took, is somebody new, and
    // said (H08 limit, H02), whether or not that row was his exactly. A row with a number, ID or email of its own is told
    // apart only from a row that is his exactly; otherwise it is asked (QA's Q3). "The one member left" is not taken from
    // a name alone: it fits every member of the name as well, so it is asked (promise 4).
    const nameOnly = !s.e && !s.n && !s.d;
    if (untaken.length === 0) {
      // Every member it could be is another row's. Told apart from each, and from each one's row: somebody new.
      const apartFrom = taken.every((k) => {
        if (!settledExactly.has(k) && !nameOnly) return false;
        const r = settled.get(k)!;
        const theirs = [
          [hE[k], sign(r).e],
          [hN[k], sign(r).n],
          [hD[k], sign(r).d],
        ];
        const mine = [s.e, s.n, s.d];
        return mine.every((v, x) => !v || (v !== theirs[x][0] && v !== theirs[x][1]));
      });
      if (apartFrom && !idHeldByNamesake(i)) {
        out.set(i, { is: "new", beside: members.map((k) => held[k].id), besideGuest: c.besideGuest, emailHeldBy: null, said: [] });
      } else ask(i, "member-taken", [...takenChoices, ...newChoice(i)]);
      continue;
    }
    if (untaken.length === 1 && taken.length === 0 && members.length === 1) {
      const p = pairOf(i, untaken[0]);
      const k = untaken[0];
      if (p.verdict === "LIST" || p.verdict === "ASK") {
        const inList = p.verdict === "LIST" && c.raw === 1 && held[k].active && p.e === "silent" && !p.far && !lines[i].refused;
        ask(i, p.e === "different" ? "email-changes-hands" : "changed", [...memberChoices(i, [k]), ...newChoice(i)], inList);
        continue;
      }
      if (p.verdict === "SAME") {
        // The table's SAME, only kept from settling by another row of the name.
        ask(i, "member-taken", [...memberChoices(i, [k]), ...c.rows.filter((j) => j !== i).map((j): Choice => ({ sameAsRow: rowNo(j) })), ...newChoice(i)]);
        continue;
      }
    }
    ask(i, "not-told-apart", [...memberChoices(i, untaken), ...takenChoices, ...newChoice(i)]);
  }

  // ── 8. Unsteady (see settleName): a row that would write or add is not sure, so it is asked. ──
  if (unsure) {
    for (const i of c.rows) {
      const w = out.get(i);
      if (!w || w.is === "again" || w.is === "ask" || (w.is === "member" && w.by === "exact")) continue;
      if (w.is === "member" && !held.some((h) => h.id === w.id)) continue; // a member of another name (renamed)
      ask(i, "not-told-apart", [
        ...memberChoices(i, members.filter((k) => pairOf(i, k).verdict !== "NEW")),
        ...c.rows.filter((j) => !groupOf(i).includes(j)).map((j): Choice => ({ sameAsRow: rowNo(j) })),
        ...newChoice(i),
      ]);
    }
  }

  // ── 7. While the name has a question open, nothing of it is written and nobody of it is added: the sure rows wait. ──
  const asks = [...out.values()].some((w) => w.is === "ask");
  if (asks) {
    for (const [i, w] of out) {
      if (w.is === "new") out.set(i, { is: "waits", why: "name-has-a-question", then: "new" });
      else if (w.is === "member" && w.by !== "exact") out.set(i, { is: "waits", why: "name-has-a-question", then: { member: w.id } });
    }
  }
  // A merged row used points its others at itself already; one asked leaves them pointing at a question, which is right.
  return out;
}

/** What is said of row i saved on member k (merged with `rows`), from what the row changes. */
function saidFor(c: NameCtx, local: Local, i: number, k: number, rows: readonly number[] | undefined, p: Pair): { said: Said[] } {
  const said: Said[] = [];
  const h = local.held[k];
  const l = c.lines[i];
  const all = rows ?? [i];
  const pick = (vals: string[]) => all.map((j) => vals[j]).find((v) => v) ?? "";
  const e = pick(c.e);
  const n = pick(c.n);
  const d = pick(c.d);
  if (e && e !== local.hE[k]) {
    const holder = local.holder(e);
    if (holder !== undefined && holder.local !== k) said.push("email-not-saved");
    else said.push(local.hE[k] ? "email-changed" : "email-added");
  }
  if (n && n !== local.hN[k]) said.push(local.hN[k] ? "number-changed" : "number-added");
  if (all.some((j) => unreadableNumber(c.lines[j].memberNumber))) said.push("unreadable-number");
  if (d && d !== local.hD[k]) said.push(local.hD[k] ? "id-changed" : "id-added");
  if (p.far) said.push("big-move");
  if (all.length > 1) said.push("later-line");
  const writes =
    said.some((s) => s !== "email-not-saved" && s !== "unreadable-number") ||
    (l.figure !== null && (h.handicap === null || Math.round(h.handicap * 10) !== Math.round(l.figure * 10)));
  if (!h.active && writes) said.push("still-inactive");
  // Known by the name alone where the club holds two or more of it, and something is filled in (row 14).
  if (p.same === 0 && (local.held.length > 1 || p.far) && (said.includes("email-added") || said.includes("number-added") || said.includes("id-added"))) {
    said.push("one-of-two");
  }
  return { said };
}

/** A row whose name nobody holds: her under a new surname, a married name, or another first name with the same ID. */
function acrossNames(c: NameCtx, i: number): Who | null {
  const { e, n, d } = c;
  const { held, hE, hN, hD, hKey, holderOf, fileNames, takenAcross } = c.across;
  const first = firstName(c.name);
  // Renamed: the same email and first name, number and ID not different, the old name not in the file (H16).
  const k = e[i] ? holderOf.get(e[i]) : undefined;
  if (k !== undefined && !held[k].guestOnly && firstName(hKey[k]) === first && !fileNames.has(hKey[k])) {
    const apart = (!!n[i] && !!hN[k] && n[i] !== hN[k]) || (!!d[i] && !!hD[k] && d[i] !== hD[k]);
    if (!apart && !takenAcross.has(k)) {
      const sameEmailRows = c.rows.filter((j) => e[j] === e[i]);
      if (sameEmailRows.length === 1) {
        takenAcross.add(k);
        const said: Said[] = ["renamed"];
        if (n[i] && n[i] !== hN[k]) said.push(hN[k] ? "number-changed" : "number-added");
        if (d[i] && d[i] !== hD[k]) said.push(hD[k] ? "id-changed" : "id-added");
        const f = c.lines[i].figure;
        const hf = held[k].handicap;
        if (f !== null && hf !== null && movedFar(hf, f)) said.push("big-move");
        return { is: "member", id: held[k].id, by: "email", said };
      }
    }
    // Another number or ID: somebody new, without the email (F4).
  }
  // A member who married: the same first name, another surname, the email not the same, and her ID or number (4a).
  const married = held
    .map((_, x) => x)
    .filter(
      (x) =>
        !held[x].guestOnly &&
        firstName(hKey[x]) === first &&
        hKey[x] !== c.name &&
        (!e[i] || e[i] !== hE[x]) &&
        ((!!d[i] && d[i] === hD[x]) || (!!n[i] && n[i] === hN[x])),
    );
  if (married.length) return { is: "ask", why: "married-name", inList: false, couldBe: [...married.map((x): Choice => ({ member: held[x].id })), "new"] };
  // Another first name with the same ID: always somebody new, and said.
  if (d[i] && held.some((h, x) => !h.guestOnly && hD[x] === d[i])) {
    return { is: "new", beside: [], besideGuest: c.besideGuest, emailHeldBy: null, said: ["id-of-another-name"] };
  }
  return null;
}
