import { firstName } from "../format";
import { handicapIdKey } from "./entry-standing";
import { entryIndex, type EntryIndex } from "./lower-index";
import { askedInEighteens, type IndexKind } from "./stored-index";

/**
 * WHO IS THIS ENTRANT ON THE CLUB'S MEMBERS LIST? THE ENTRIES DOORS' ONE ANSWER (22 Dec 2026).
 *
 * Every door that puts somebody in a tournament also finds them on the members list (`upsertMember`), and the entry
 * list and Add player also ask whether they are already in the field. Each of those had its own finding: by email
 * without looking at the name, or by the name alone, taking whichever member of the name the database gave first. So a
 * club holding a father and a son of one name had one written over by an entry that was the other's, an entry list
 * dropped the second person of a name as a "duplicate", and somebody on a shared family address was filed on the other
 * person's record. This file is the one place those doors ask now. Pure: no database, no clock.
 *
 * The rule is the members import's (product ruling 4a to 4d, 20 Dec): the name first (capitals and accents aside), then
 * the handicap ID, the email and the member number, each compared as same, different or silent; and where the import
 * would ASK, a door that cannot ask answers "unsure": the entry stands, and no member is written, linked or made
 * (design 6.2). A PUBLIC door (the entry link) never finds anybody by name: it links only the member who holds the
 * address it has proved, and makes a member only when nobody holds it (Security, 22 Dec, 4.1 and 7).
 *
 * THE MEMBERS IMPORT ASKS IT TOO (Golf, 24 Dec 2026): `judgeMemberFile` (`member-import.ts`) puts every line of a file to
 * `whoIsEntering`, and then leaves out more than a door does, because an import writes on a member and an entry stands either
 * way. For the first clubs it asks nothing: "unsure" is left out and named. `entry-member.test.ts` holds the answers here,
 * `entries-doors-*.audit.test.ts` the doors, and `member-import-names-what-it-leaves.audit.test.ts` the import.
 */

/** A handicap ID longer than this is not one (Security, 22 Dec, 7a): said, never stored. */
export const HANDICAP_ID_MAX = 40;

/** What a spreadsheet writes in a cell that holds none: blank, as the ruling has it (4c). */
const SAYS_NOTHING = new Set(["na", "n/a", "none", "nil", "-", "--", "tbc", "tba"]);
/** "1.23E+11": a number Excel has turned into a figure nobody can read back. Blank (4c). */
const SPREADSHEET_FIGURE = /^\d+(\.\d+)?e\+\d+$/i;

/** A cell that says there is nothing in it. ONE list, for every cell of a file but the name and the handicap (Golf, 24 Dec 2026). */
export function saysNothing(raw: string): boolean {
  const t = (raw ?? "").trim();
  return !t || SAYS_NOTHING.has(t.toLowerCase()) || SPREADSHEET_FIGURE.test(t);
}

/**
 * How many rows of ONE name a file may hold (22 Dec 2026). More is a slip in the file and not a family: the member import leaves the
 * name out and names it, and the entry list is refused in words.
 */
export const ROWS_OF_ONE_NAME_MAX = 20;

/** What follows a name and is no part of it. These may stand after it with no comma, "Hale, Ann Jr". */
const AFTER_A_NAME = new Set(["jr", "sr", "ii", "iii", "iv", "esq"]);
const AFTER_A_FIRM = new Set(["ltd", "inc", "llc", "plc"]);
const undotted = (word: string): string => word.replace(/\.$/, "");

/**
 * A NAME AS A KEY: capitals, accents and spaces aside ("José  Núñez" is "jose nunez"), and one way round (28 Dec 2026).
 *
 * A club system writes "Hale, Ann" where a person writes "Ann Hale", and the two were two people: on Members twice, and in the field
 * twice. Two parts either side of a comma are turned round. What follows a name is set aside first and put last, so "Smith, Jr" is
 * "smith jr" and never "jr smith". With more commas than that nobody can say which part is which, so it stands as typed. The marks
 * round a nickname are no letters of it, straight or curly, and the mark in O'Brien is one mark however it was typed. The name STORED
 * is always the one typed: this only says whether two are one.
 */
export function personKey(name: string): string {
  const typed = (name ?? "").normalize("NFD").replace(/[\p{M}"“”]/gu, "").replace(/[’‘ʼ`´]/g, "'").toLowerCase().replace(/\s+/g, " ").trim();
  const after: string[] = [];
  const parts: string[] = [];
  for (const part of typed.split(",").map((p) => p.trim()).filter(Boolean)) {
    if (AFTER_A_NAME.has(undotted(part)) || AFTER_A_FIRM.has(undotted(part))) {
      after.push(undotted(part));
      continue;
    }
    const words = part.split(" ");
    const last = undotted(words[words.length - 1]);
    const follows = words.length > 1 && AFTER_A_NAME.has(last);
    if (follows) after.push(last);
    parts.push((follows ? words.slice(0, -1) : words).join(" "));
  }
  if (parts.length === 0 || parts.length > 2) return typed;
  return [...parts.reverse(), ...after].join(" ");
}

/** A handicap ID as a key: without spaces, dots, hyphens or the zeros a spreadsheet puts in front ("007 002" is "7002"). */
export function idKey(raw: string): string {
  const t = (raw ?? "").trim();
  if (saysNothing(t)) return "";
  return handicapIdKey(t).replace(/^0+/, "");
}

/** A member number as a key: as written, except the zeros in front, which never make another number (Golf, Q4). */
export function numberKey(raw: string): string {
  const t = (raw ?? "").trim().toLowerCase();
  if (saysNothing(t) || /^0+$/.test(t)) return "";
  return t.replace(/^0+/, "");
}

/** An email as a key: as the club stores it. */
export function addressKey(email: string): string {
  return (email ?? "").trim().toLowerCase();
}
/** A first name as a key: the one `firstName` (format.ts), of the name as a key, so "ANN Hale" and "Ann Smith" share it. */
const firstNameKey = (name: string) => firstName(personKey(name));

/**
 * How far a typed index is from one held: how near this line is to that member (4b's "moves by more than 5.0", design
 * 1.4's "nearer the other member"). A distance, never an order: two players are put in handicap order only by
 * `lower-index.ts`. Infinite where either has no figure, so a missing index never reads as near.
 */
const indexGap = (typed: number | null, heldFigure: number | null): number =>
  typed === null || heldFigure === null || !Number.isFinite(typed) || !Number.isFinite(heldFigure) ? Number.POSITIVE_INFINITY : Math.abs(typed - heldFigure);

/** What the person at the door gave. */
export interface EntrantSays {
  name: string;
  email: string;
  ghin: string;
  memberNumber: string;
  /** The index typed, or null where none was. */
  handicap: number | null;
}

/** A member the club holds. */
export interface MemberHeld {
  id: string;
  name: string;
  email: string;
  ghin: string;
  memberNumber: string;
  handicap: number | null;
}

export type EntrantIs =
  /** This member: the entry is filed under them, and what may be written on them is. */
  | { is: "member"; id: string }
  /** Somebody new: a member of their own, carrying `email` (blank where another member holds the address). */
  | { is: "new"; email: string }
  /** Nothing settles it: the entry stands, filed under nobody, and no member is written or made. */
  | { is: "unsure" };

/** Who is at the door: the club's staff, or the public at the entry link. */
export type EntryDoor = "staff" | "public";

type Sign = "same" | "different" | "silent";
const compare = (a: string, b: string): Sign => (!a || !b ? "silent" : a === b ? "same" : "different");

/** The three things that tell people of one name apart, in the order the table reads them. */
type Signs = Record<"email" | "number" | "id", Sign>;
/** What two of them say of each other: a line and a member, or two lines of one file. */
export function signsBetween(a: Pick<EntrantSays, "email" | "memberNumber" | "ghin">, b: Pick<EntrantSays, "email" | "memberNumber" | "ghin">): Signs {
  return {
    email: compare(addressKey(a.email), addressKey(b.email)),
    number: compare(numberKey(a.memberNumber), numberKey(b.memberNumber)),
    id: compare(idKey(a.ghin), idKey(b.ghin)),
  };
}

/**
 * One line against one member of the same name (product ruling 4b): email, number, ID. "or ask" asks where the index
 * moves by more than 5.0. Its 27 rows, in its order.
 */
type Verdict = "same" | "same-or-ask" | "ask" | "new";
const TABLE: Record<string, Verdict> = {
  "same same same": "same", "same same silent": "same", "same same different": "same-or-ask",
  "same silent same": "same", "same silent silent": "same", "same silent different": "same-or-ask",
  "same different same": "same", "same different silent": "same-or-ask", "same different different": "ask",
  "silent same same": "same", "silent same silent": "same", "silent same different": "ask",
  "silent silent same": "same", "silent silent silent": "same", "silent silent different": "ask",
  "silent different same": "same", "silent different silent": "ask", "silent different different": "ask",
  "different same same": "same", "different same silent": "same-or-ask", "different same different": "new",
  "different silent same": "same", "different silent silent": "ask", "different silent different": "new",
  "different different same": "ask", "different different silent": "new", "different different different": "new",
};

const JUMP = 5.0;
/** The index moves by more than 5.0. Only where both figures are there, and to the hundredth: 8.3 less 3.3 is 5.0, not a hair over. */
export function movesTooFar(typed: number | null, heldFigure: number | null): boolean {
  const gap = indexGap(typed, heldFigure);
  return Number.isFinite(gap) && Math.round(gap * 100) / 100 > JUMP;
}

interface Weighed {
  m: MemberHeld;
  email: Sign;
  number: Sign;
  id: Sign;
  verdict: "same" | "ask" | "new";
  /** A "SAME, said" row without the ID (3, 6, 8, 20): it holds only while no other member of the name could be the one. */
  loose: boolean;
}

/** 4d steps 2 to 4, as one figure to compare: two things one of them the ID; nothing against; how many agree. */
const rank = (w: Weighed): number[] => {
  const agree = [w.email, w.number, w.id].filter((s) => s === "same").length;
  const against = [w.email, w.number, w.id].some((s) => s === "different");
  return [w.id === "same" && agree >= 2 ? 1 : 0, against ? 0 : 1, agree];
};
function compareRank(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/**
 * WHO THIS ENTRANT IS: a member, somebody new, or unsure. `taken` is members this press has already filed an entry under
 * (an earlier line of the same list, or somebody already in the field): never chosen twice.
 */
export function whoIsEntering(says: EntrantSays, held: readonly MemberHeld[], door: EntryDoor, taken: ReadonlySet<string> = new Set()): EntrantIs {
  const name = personKey(says.name);
  if (!name) return { is: "unsure" };
  const email = addressKey(says.email);
  const holder = email ? held.find((m) => addressKey(m.email) === email) : undefined;

  // THE PUBLIC DOOR: by the proved address only, and never onto an address somebody else of the club holds.
  if (door === "public") {
    if (!email) return { is: "unsure" };
    if (!holder) return { is: "new", email };
    return personKey(holder.name) === name && !taken.has(holder.id) ? { is: "member", id: holder.id } : { is: "unsure" };
  }

  // Somebody new, for a staff door: the address only where nobody else holds it (4c, Security 4.4).
  const somebodyNew = (): EntrantIs => {
    // The address is another first name's (a family's): a person of their own, without it (4a). The same first name with
    // another surname on that address might be the one member married: not settled here, so nothing is written.
    if (holder && personKey(holder.name) !== name && firstNameKey(holder.name) === firstNameKey(says.name)) return { is: "unsure" };
    return { is: "new", email: holder ? "" : email };
  };

  const namesakes = held.filter((m) => personKey(m.name) === name);
  const weighed: Weighed[] = namesakes.map((m) => {
    const signs = signsBetween(says, m);
    const row = TABLE[`${signs.email} ${signs.number} ${signs.id}`];
    const verdict = row === "same-or-ask" ? (movesTooFar(says.handicap, m.handicap) ? "ask" : "same") : row;
    return { m, ...signs, verdict, loose: row === "same-or-ask" };
  });
  const live = weighed.filter((w) => w.verdict !== "new");
  if (live.length === 0) return somebodyNew();

  const ordered = [...live].sort((a, b) => compareRank(rank(b), rank(a)));
  const best = ordered[0];
  // A tie is asked (4d step 5), and "ask" beats "same": either way, nothing is settled.
  if (ordered.length > 1 && compareRank(rank(best), rank(ordered[1])) === 0) return { is: "unsure" };
  if (best.verdict !== "same") return { is: "unsure" };
  if (best.loose && ordered.length > 1) return { is: "unsure" };
  // A NUMBER ALONE (design 1.4): for a name held twice or more, it does not settle a line whose index is nearer another
  // member of the name. Families share numbers, and a club renumbers.
  const onlyTheNumber = best.number === "same" && best.id !== "same" && best.email !== "same";
  if (onlyTheNumber && namesakes.length > 1 && says.handicap !== null && Number.isFinite(says.handicap)) {
    const gap = (m: MemberHeld): number => indexGap(says.handicap, m.handicap);
    if (namesakes.some((m) => m.id !== best.m.id && gap(m) < gap(best.m))) return { is: "unsure" };
  }
  if (taken.has(best.m.id)) return { is: "unsure" };
  return { is: "member", id: best.m.id };
}

/** Somebody already in the field, or a member of the club: their name and what tells them apart. */
export interface EntrantKeys {
  name: string;
  ghin: string;
  memberNumber: string;
}

/**
 * NOTHING TELLS THESE TWO APART (Golf, 22 Dec, Q3): the same name (capitals and accents aside), and no handicap ID or
 * member number that differs. A differing ID or number makes another person, who enters; zeros in front never do.
 */
export function sameEntrant(a: EntrantKeys, b: EntrantKeys): boolean {
  const name = personKey(a.name);
  if (!name || name !== personKey(b.name)) return false;
  return compare(idKey(a.ghin), idKey(b.ghin)) !== "different" && compare(numberKey(a.memberNumber), numberKey(b.memberNumber)) !== "different";
}

/**
 * THE SAME NAME, WITH THE SAME HANDICAP ID ON THE ENTRY ITSELF (Golf, 30 Dec 2026): he is in, whatever email or number is new. Asked by
 * the ticks, the whole roster, Members and Add someone new. `ownGhin` is never the ID the entry's member lends it.
 */
export function sameNameAndId(says: Pick<EntrantKeys, "name" | "ghin">, entry: { name: string; ownGhin: string }): boolean {
  return compare(idKey(says.ghin), idKey(entry.ownGhin)) === "same" && personKey(says.name) === personKey(entry.name);
}

/* ── AN ENTRY LIST AGAINST THE FIELD (Golf Product Lead, 28 Dec 2026; the design of that day) ────────────────────────────────── */

/** What two of one name can agree on, in the words a sentence names it by. */
export type Proof = "handicap ID" | "member number" | "email";

/** A line of the list, as keys ("" where it gives none). `email` is "" for a guest: his is never kept, so he is compared without it. */
export interface OnTheList {
  /** His name, as a key (`personKey`). */
  who: string;
  ghin: string;
  memberNumber: string;
  email: string;
  /** The figure the line gives; null for none, or one nobody can read. */
  handicap: number | null;
  /** What its 9/18 cell says; null where it says nothing. */
  handicapType: IndexKind | null;
}

/** An entry of that name, as keys. What is on the entry and what its member has are kept apart: the member's is lent, and proves less. */
export interface Entered extends EntryIndex {
  ghin: string;
  email: string;
  /** The member it is filed under as Members has him now. A member number is on no entry: it is always his. Null: filed under nobody. */
  member: Pick<MemberHeld, "ghin" | "memberNumber" | "email"> | null;
  /** Withdrawn or disqualified; null while he is not. */
  left: "withdrawn" | "disqualified" | null;
  /** He has a place: not waiting for one, nor for an approval, and not `left`. */
  inField: boolean;
}

/** What Members holds of each name: the handicap IDs, the emails, and how many people are on each member number. By `personKey`, as keys. */
export type OnMembers = ReadonlyMap<string, { ids: ReadonlySet<string>; emails: ReadonlySet<string>; numbers: ReadonlyMap<string, number> }>;
export function onMembers(held: ReadonlyArray<Pick<MemberHeld, "name" | "ghin" | "memberNumber" | "email">>): OnMembers {
  const by = new Map<string, { ids: Set<string>; emails: Set<string>; numbers: Map<string, number> }>();
  for (const m of held) {
    const of = by.get(personKey(m.name)) ?? { ids: new Set<string>(), emails: new Set<string>(), numbers: new Map<string, number>() };
    by.set(personKey(m.name), of);
    of.emails.add(addressKey(m.email));
    const [id, number] = [idKey(m.ghin), numberKey(m.memberNumber)];
    if (id) of.ids.add(id);
    if (number) of.numbers.set(number, (of.numbers.get(number) ?? 0) + 1);
  }
  return by;
}

/** Handicaps this far apart or less are one person's: 1.0, in whole tenths, because 8.3 less 7.3 is not exactly 1 to a machine. */
const ONE_PERSON_WITHIN = 10;

/** The line's index over eighteen holes. A figure with no word of its holes, and the one `held` has, is that same index (`kindOfFigure`). */
export function lineIndex(line: Pick<OnTheList, "handicap" | "handicapType">, held: EntryIndex | null): number | null {
  const figure = askedInEighteens({ handicap: line.handicap ?? undefined, handicapType: line.handicapType ?? undefined }, held && { handicap: held.handicap, handicapType: held.handicapType ?? "18" });
  return figure === undefined ? null : entryIndex({ handicap: figure, handicapType: "18", handicapSource: "manual" });
}
/** How many tenths of a stroke the line is from the ENTRY, never from its member. Null where either has no handicap. */
function tenthsApart(line: OnTheList, entry: Entered): number | null {
  const [his, says] = [entryIndex(entry), lineIndex(line, entry)];
  return his === null || says === null ? null : Math.abs(Math.round(says * 10) - Math.round(his * 10));
}
/** 1.0 or less apart, or a blank, which is not against. */
const near = (line: OnTheList, entry: Entered): boolean => (tenthsApart(line, entry) ?? 0) <= ONE_PERSON_WITHIN;

/** Why the two are one: the entry's own ID; its member's, and it is his for certain; its member's, by the handicap; by the handicap alone. */
export type SameBy = "own" | "linked" | "member" | "not Members'";
/** Why they may be: the two are too far apart, or on another value than Members has; it is another member's; and what it turned on. */
export type MayBe = "apart" | "other value" | "another's" | "emails" | "shared" | "name";
export type SameOrAnother = { is: "same"; by: SameBy; on: Proof } | { is: "may be"; why: MayBe; on: Proof | null } | { is: "another" };

/**
 * IS THIS LINE THAT ENTRY, OF THE SAME NAME (Golf, 28 Dec 2026)? The one comparison of a line and the field; `planCsvSignups` alone
 * asks it, and everything it decides follows from it. The first row that applies decides:
 *
 *   1   the entry's own ID, the same          same, whatever else differs
 *   2   the ID its member holds now, the same linked, or near: same. Else may be, apart
 *   3   its own ID differs, not its member's  another
 *   4   its member's ID differs               given to another of the name: row 10; near: same; else may be. With two emails: may be, or
 *                                             another where the member numbers differ too
 *   5   two emails of their own that differ   may be, at any handicap. Where the member numbers differ too, another if the entry has left
 *                                             or Members holds the line's number, email or ID on another of the name
 *   6   the email only its member has         as row 2
 *   7   a number Members gives to two         may be, shared: `pairOnSharedNumber` decides
 *   8   the member's number                   the same: as row 2. Differs: as row 4
 *   9   nothing both give                     may be, by the name
 *   10  Members says there are two men        may be, where the entry has no ID on it and is near; else another
 *
 * Add player and the whole roster ask the wider `sameEntrant`.
 */
export function sameOrAnother(line: OnTheList, entry: Entered, members: OnMembers): SameOrAnother {
  const his = entry.member ?? { ghin: "", memberNumber: "", email: "" };
  const of = members.get(line.who);
  const linked = compare(entry.ghin, his.ghin) === "same" || compare(entry.email, his.email) === "same";
  const asHisMember = (on: Proof): SameOrAnother =>
    linked || near(line, entry) ? { is: "same", by: linked ? "linked" : "member", on } : { is: "may be", why: "apart", on };
  const notMembers = (on: Proof): SameOrAnother => (near(line, entry) ? { is: "same", by: "not Members'", on } : { is: "may be", why: "other value", on });
  const anothers = (on: Proof): SameOrAnother => (!entry.ghin && near(line, entry) ? { is: "may be", why: "another's", on } : { is: "another" });

  const hisId = compare(line.ghin, his.ghin);
  const number = compare(line.memberNumber, his.memberNumber);
  const twoEmails = compare(line.email, entry.email) === "different";
  const emails: SameOrAnother = { is: "may be", why: "emails", on: "email" };

  if (compare(line.ghin, entry.ghin) === "same") return { is: "same", by: "own", on: "handicap ID" };
  if (hisId === "same") return asHisMember("handicap ID");
  if (compare(line.ghin, entry.ghin) === "different" && compare(entry.ghin, his.ghin) !== "same") return { is: "another" };
  if (hisId === "different") return of?.ids.has(line.ghin) ? anothers("handicap ID") : !twoEmails ? notMembers("handicap ID") : number === "different" ? { is: "another" } : emails;
  const onNumber = of?.numbers.get(line.memberNumber) ?? 0;
  const heldApart = onNumber > 0 || of?.ids.has(line.ghin) || (of?.emails.has(line.email) && line.email !== his.email);
  if (twoEmails) return number === "different" && (entry.left || heldApart) ? { is: "another" } : emails;
  if (!entry.email && compare(line.email, his.email) === "same") return asHisMember("email");
  if (onNumber > 1 && number !== "different") return { is: "may be", why: "shared", on: "member number" };
  if (number === "same") return asHisMember("member number");
  if (number === "different") return onNumber > 0 ? anothers("member number") : notMembers("member number");
  return { is: "may be", why: "name", on: null };
}

/**
 * Two lines of ONE file: one ID is one golfer, and so is one number at any handicap, unless each has an email of his own or Members
 * gives it to two. Null: two people. "name": nothing says so, and nothing against. An email on both is asked before this.
 */
export function sameLineOfTheList(a: OnTheList, b: OnTheList, members: OnMembers): "handicap ID" | "member number" | "name" | null {
  const [id, number] = [compare(a.ghin, b.ghin), compare(a.memberNumber, b.memberNumber)];
  if (id === "same") return "handicap ID";
  if (id === "different" || number === "different") return null;
  const shared = (members.get(a.who)?.numbers.get(a.memberNumber) ?? 0) > 1;
  if (number === "silent" || shared) return "name";
  return a.email && b.email ? null : "member number";
}

type Values = ReadonlyArray<string | number>;
/** An order made of what the lines and the entries say, never of the place they came in: not the file's, nor the database's. */
function byValues(a: Values, b: Values): number {
  const at = a.findIndex((v, i) => v !== b[i]);
  return at < 0 ? 0 : a[at] < b[at] ? -1 : 1;
}
const LAST = Number.POSITIVE_INFINITY;
const lineValues = (l: SharedLine): Values => [lineIndex(l, null) ?? LAST, l.ghin, l.email, l.written];
const entryValues = (e: Entered): Values => [entryIndex(e) ?? LAST, e.ghin, e.email, e.member?.ghin ?? "", e.member?.memberNumber ?? "", e.member?.email ?? ""];

/** Which line and entry are paired first: an entry still in, then the nearest, then by the values. */
const pairRank = (l: SharedLine, e: Entered): Values => [e.left ? 1 : 0, tenthsApart(l, e) ?? LAST, ...lineValues(l), ...entryValues(e)];

/** The entries, those still in first, then the nearest to the line, one with no handicap last. */
export function nearestFirst<E extends Entered>(line: OnTheList, entries: readonly E[]): E[] {
  const rankOf = (e: E): Values => [e.left ? 1 : 0, e.inField ? 0 : 1, tenthsApart(line, e) ?? LAST, ...entryValues(e)];
  return [...entries].sort((a, b) => byValues(rankOf(a), rankOf(b)));
}

/** The entry of his name this line is, and by what: by his email, or by `sameOrAnother`. One still in answers before one who left. */
export interface HeIs<E extends Entered> {
  entry: E;
  by: "email" | SameBy | "paired";
  on: Proof;
}
export function alreadyIn<E extends Entered>(line: OnTheList, entries: readonly E[], members: OnMembers): HeIs<E> | null {
  const inOrder = nearestFirst(line, entries);
  const at = inOrder.find((e) => compare(line.email, e.email) === "same");
  if (at) return { entry: at, by: "email", on: "email" };
  const same = inOrder.flatMap((entry) => {
    const answer = sameOrAnother(line, entry, members);
    return answer.is === "same" ? [{ entry, by: answer.by, on: answer.on }] : [];
  });
  return same.find((s) => s.by === "own" && !s.entry.left) ?? same[0] ?? null;
}

/**
 * AN ENTRY FILED UNDER A MEMBER IT IS NOT (Golf, 30 Dec 2026): the lines of ONE name that are such an entry. It was made from the name
 * alone, its member's handicap ID is on a line or an entry more than 1.0 from it, and no line is it. Then the line 1.0 away or less, a
 * blank is not, whose ID Members gives another of the name is it, and so is every line with that ID. One ID for one entry, the nearest
 * first, equal ones by the values and never by the file's order. Two different emails are two people still.
 */
export function filedUnderAnother<L extends SharedLine, E extends Entered>(lines: readonly L[], entries: readonly E[], held: OnMembers): Map<L, E> {
  const isIn = lines.map((l) => alreadyIn(l, entries, held));
  const answered = new Set(isIn.map((him) => him?.entry));
  const open = lines.filter((_l, i) => !isIn[i]);
  const others = entries.map((e): OnTheList => ({ who: lines[0].who, ghin: e.ghin, memberNumber: "", email: e.email, handicap: entryIndex(e), handicapType: "18" }));
  const mayBeById = (l: OnTheList, e: E): MayBe | null => {
    const answer = sameOrAnother(l, e, held);
    return answer.is === "may be" && answer.on === "handicap ID" ? answer.why : null;
  };
  const notHis = entries.filter((e) => [...lines, ...others].some((o) => mayBeById(o, e) === "apart"));
  const pairs = open
    .flatMap((line) => notHis.map((entry) => ({ line, entry })))
    .filter(({ line, entry }) => mayBeById(line, entry) === "another's" && tenthsApart(line, entry) !== null && compare(line.email, entry.email) !== "different")
    .map((p) => ({ ...p, rank: pairRank(p.line, p.entry) }))
    .sort((a, b) => byValues(a.rank, b.rank));
  const found = new Map<L, E>();
  for (const { line, entry } of pairs) {
    if (found.has(line) || answered.has(entry)) continue;
    answered.add(entry);
    for (const l of open) if (l.ghin === line.ghin) found.set(l, entry);
  }
  return found;
}

/** A line as it is paired: how it is written, to know a copy, and whether it lacks the mobile this club asks for. */
export interface SharedLine extends OnTheList {
  written: string;
  noMobile: boolean;
}
/** He is that entry; or he goes in; or Members has no more people of that name and number. */
export type OnShared<E extends Entered> = { is: "him"; entry: E } | { is: "goes in" } | { is: "past"; held: number };

/**
 * A MEMBER NUMBER THAT MEMBERS GIVES TO TWO OF ONE NAME, A FATHER AND A SON (Golf, 28 Dec 2026, the last page, no. 2). All the lines and
 * all the entries of ONE name. Each entry on that number, or on none we know of, is paired with one line at most, the nearest at 1.0 or
 * less. The lines left go in while fewer are in than Members has. No two lines of the file pair, and two different emails never do.
 *
 * The order of the file and of the field never decides (`byValues`). A line with an ID that no entry there has is another golfer, whatever
 * the count, and is counted first; a line with no mobile takes nobody's place, because it will not go in. A line without an answer gives
 * no such number, is an entry by his ID or email or in `filed` (`filedUnderAnother`), or is a copy of a line that goes in.
 *
 * A line left out by the handicap alone, on an ID that is not the entry's, uses up nobody's entry: a line of his own may still come for it.
 */
export function pairOnSharedNumber<L extends SharedLine, E extends Entered>(lines: readonly L[], entries: readonly E[], held: OnMembers, filed: ReadonlyMap<L, E> = new Map()): Map<L, OnShared<E>> {
  const answers = new Map<L, OnShared<E>>();
  const numbers = lines.length > 0 ? held.get(lines[0].who)?.numbers : undefined;
  if (!numbers || !lines.some((l) => (numbers.get(l.memberNumber) ?? 0) > 1)) return answers;

  const answered = new Set<E>(filed.values());
  const open = lines.filter((l) => {
    const him = alreadyIn(l, entries, held);
    if (him && him.by !== "not Members'") answered.add(him.entry);
    return !him && !filed.has(l);
  });
  for (const [number, people] of [...numbers].filter(([, n]) => n > 1).sort(byValues)) {
    const there = entries.filter((e) => !e.member?.memberNumber || e.member.memberNumber === number);
    // A copy is one line with the first of them: word for word, one ID, or one email.
    const first = new Map<string, L>();
    const copies = new Map<L, L>();
    const kept: L[] = [];
    const keptFirst = (l: L): Values => [l.noMobile ? 1 : 0, l.email ? 0 : 1, ...lineValues(l)];
    for (const l of open.filter((o) => o.memberNumber === number).sort((a, b) => byValues(keptFirst(a), keptFirst(b)))) {
      const marks = [`written ${l.written}`, ...(l.ghin ? [`id ${l.ghin}`] : []), ...(l.email ? [`email ${l.email}`] : [])];
      const of = marks.flatMap((m) => first.get(m) ?? [])[0];
      if (of) copies.set(l, of);
      else {
        kept.push(l);
        for (const m of marks) first.set(m, l);
      }
    }
    const pairs = kept
      .flatMap((line) => there.filter((entry) => !answered.has(entry)).map((entry) => ({ line, entry, answer: sameOrAnother(line, entry, held) })))
      .filter(({ line, entry, answer }) => answer.is === "may be" && answer.why === "shared" && near(line, entry))
      .map((p) => ({ ...p, rank: pairRank(p.line, p.entry) }))
      .sort((a, b) => byValues(a.rank, b.rank));
    for (const { line, entry } of pairs) {
      if (answers.has(line) || answered.has(entry)) continue;
      answers.set(line, { is: "him", entry });
      answered.add(entry);
    }
    const playing = there.filter((e) => !e.left);
    const anotherGolfer = (l: L): boolean => l.ghin !== "" && playing.every((e) => compare(l.ghin, e.ghin) === "different");
    const howFar = (l: L): number => {
      const known = playing.flatMap((e) => tenthsApart(l, e) ?? []);
      return known.length > 0 ? Math.min(...known) : -1;
    };
    const rankOf = (l: L): Values => [anotherGolfer(l) ? 0 : 1, -howFar(l), ...lineValues(l)];
    let places = people - playing.length;
    for (const l of kept.filter((k) => !answers.has(k)).sort((a, b) => byValues(rankOf(a), rankOf(b)))) {
      const goesIn = anotherGolfer(l) || places > 0;
      answers.set(l, goesIn ? { is: "goes in" } : { is: "past", held: people });
      if (goesIn && !l.noMobile) places -= 1;
    }
    for (const [copy, of] of copies) {
      const answer = answers.get(of);
      if (answer && answer.is !== "goes in") answers.set(copy, answer);
    }
  }
  return answers;
}

/**
 * An entry already made, as Add player asks about it: `inMembers` is whether it is filed under a member. `ghin` is its handicap ID, or
 * its member's where it has none of its own; `ownGhin` is the one on the entry alone.
 */
export interface EnteredAs extends Pick<EntrantKeys, "ghin" | "memberNumber"> {
  ownGhin: string;
  email: string;
  inMembers: boolean;
}

/**
 * A WITHDRAWN ENTRY NOTHING IS KNOWN OF DOES NOT HOLD THE NAME (Golf, 24 Dec 2026): filed under nobody in Members, with no handicap ID
 * and no email. Somebody with a handicap ID goes in beside it. Under way an entry cannot be removed, only withdrawn, and it stopped
 * every later Add of the name, so two of one name could never both be put in. With no handicap ID the Add is refused as before, and
 * Put back still puts the withdrawn one back.
 */
export function leavesTheNameFree(says: Pick<EntrantKeys, "ghin">, entered: Pick<EnteredAs, "ghin" | "email" | "inMembers"> & { status: string }): boolean {
  const nothingKnown = !entered.inMembers && !idKey(entered.ghin) && !addressKey(entered.email);
  return entered.status === "withdrawn" && nothingKnown && idKey(says.ghin) !== "";
}

/**
 * WITHDRAWN, ONE MORE ENTERED, AND PUT BACK: WOULD THE ONE ENTERED HAVE HIS PLACE AGAIN (24 Dec 2026)? Put back takes what is free
 * then. So not in a full field, where the new one is given his place and he waits; nor where somebody waiting is moved in while he is
 * out. A reserve takes no place. And only a player in the field is kept as withdrawn: off the waiting list, the entry is gone.
 */
export function keepsHisPlace(f: {
  status: string;
  /** The field's limit; nought is an open field. */
  limit: number;
  /** In the field now, he among them. */
  inField: number;
  /** On the waiting list, where a place that opens is given to them. */
  waitingMovesIn: number;
  /** The new one goes on the waiting list on purpose. */
  reserve: boolean;
}): boolean {
  if (f.status !== "confirmed") return false;
  return f.limit <= 0 || f.inField + f.waitingMovesIn + (f.reserve ? 0 : 1) <= f.limit;
}

/** How things stand as the second of a name is added. */
export interface AddingNow {
  /** Added as a guest, whose form has no Email box: no sentence for one says email. */
  guest: boolean;
  /** The handicap ID typed on this one; "" where none was. */
  ghin: string;
  /** Launched: there is no Remove, only Withdraw, and Put back. */
  underWay: boolean;
  /** The one entered can be taken out while this one is added and lose nothing (`keepsHisPlace`, and his matches in a round robin). */
  keepsPlace: boolean;
}

/**
 * WHAT ADD PLAYER SAYS WHEN THE NAME IS ALREADY IN THE FIELD AND NOTHING TELLS THE TWO APART (Golf, 22 Dec, Q3; reworded 24 Dec,
 * 4c): a way out that can be followed. The one entered has a handicap ID: another on this one is another person. He has none: one
 * goes on him first, in Members, because Entries has no box for it.
 *
 * With only a member number on him it is the second as well: Add has no box for a number, and a handicap ID on this one alone has
 * nothing to be compared with, so "add a handicap ID, then add them again" would bring the same refusal back.
 *
 * And the one entered may be filed under nobody in Members (`inMembers` false: it was not clear which member he was, or his record
 * has gone). A handicap ID put on somebody in Members never reaches his entry, so he is not sent there. An email on the new one is
 * enough, because an entry with one is known by it. With no email, before launch the two go in again, each with a handicap ID.
 *
 * UNDER WAY HE IS WITHDRAWN, THIS ONE ADDED WITH A HANDICAP ID, AND HE IS PUT BACK (Golf, 24 Dec, C3): his card, his flight and his
 * stakes are on his own entry, which "add both" left behind. Said only where it costs him nothing (`keepsPlace`), and never where he
 * is entered with an email, because a withdrawn entry with one still holds the name (`leavesTheNameFree`) and before launch one that
 * is kept does too. There, a name that is not the same is what goes in, whoever is added.
 *
 * THIS ONE HAS A HANDICAP ID AND IS STILL REFUSED (Golf, 28 Dec 2026, no. 14): the ID is the one entered's own, and that is said; or it
 * is only what Members gives his name. Typed again it brings the same refusal back, so an email tells this one apart, or "their own"
 * handicap ID: one that is not his.
 */
export function namesakeInFieldWords(
  enteredName: string,
  typedName: string,
  entered: EnteredAs,
  now: AddingNow,
): string {
  const lead = `${enteredName} is already in the field under that name.`;
  const typedHis = idKey(now.ghin) !== "" && idKey(now.ghin) === idKey(entered.ghin);
  if (typedHis && idKey(entered.ownGhin)) return `${enteredName} is already in the field with handicap ID ${now.ghin.trim()}.`;
  if (idKey(entered.ghin) && !typedHis) return `${lead} If this is a different ${typedName}, add a handicap ID, then add them again.`;
  if (entered.inMembers && !typedHis) {
    return `${lead} If this is a different ${typedName}, first put a handicap ID on the one already entered, in Members. Then add this one with a handicap ID.`;
  }
  const anId = `${typedHis ? "their own" : "a"} handicap ID`;
  const outAndIn = now.underWay
    ? `withdraw the one already entered, add this one with ${anId}, then press Put back beside the first.`
    : `remove the one already entered and add both, each with ${anId}.`;
  const canGoOut = now.keepsPlace && !addressKey(entered.email);
  const noEmail = canGoOut ? outAndIn : "make this one's name different, such as with a middle initial, then add them again.";
  const known = typedHis ? `${enteredName} is already in the field under that name, and Members gives handicap ID ${now.ghin.trim()} to that name.` : lead;
  const different = `${known} If this is a different ${typedName}, `;
  return now.guest ? `${different}${noEmail}` : `${different}add their email, then add them again. With no email, ${noEmail}`;
}

/**
 * WHAT EDIT SAYS OF A HANDICAP ID ANOTHER MEMBER HOLDS (Golf, 22 Dec, Q2; Security 7b): not saved, on the entry or on
 * anybody. The other person of the entry's name is named as such; somebody of another name is not named.
 */
export function heldIdWords(typed: string, entryName: string, holderName: string): string {
  return personKey(holderName) === personKey(entryName)
    ? `${typed} is the handicap ID of the other ${entryName} on your members list, so it was not saved. If this entry is the other ${entryName}, remove it and add the right one with that handicap ID.`
    : `${typed} is the handicap ID of another member on your members list, so it was not saved.`;
}
