import { firstName } from "../format";
import { handicapIdKey } from "./entry-standing";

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
 * round a nickname are no letters of it. The name STORED is always the one typed: this only says whether two are one.
 */
export function personKey(name: string): string {
  const typed = (name ?? "").normalize("NFD").replace(/[\p{M}"]/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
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

/** Somebody already in the field, or an earlier line of the same list: their name and what tells them apart. */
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

/** What two of one name can agree on, in the words a sentence names it by. */
export type Proof = "handicap ID" | "member number";
/** The same name, and proof of it: which of the two is the same on both, where neither differs. Null: nothing but the name agrees. */
export function provedBy(a: EntrantKeys, b: EntrantKeys): Proof | null {
  if (!sameEntrant(a, b)) return null;
  if (compare(idKey(a.ghin), idKey(b.ghin)) === "same") return "handicap ID";
  return compare(numberKey(a.memberNumber), numberKey(b.memberNumber)) === "same" ? "member number" : null;
}

/** An entry already made, as Add player asks about it: `inMembers` is whether it is filed under a member. */
export interface EnteredAs extends Pick<EntrantKeys, "ghin" | "memberNumber"> {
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
 * nothing to be compared with, so "add a handicap ID and press Add again" would bring the same refusal back.
 *
 * And the one entered may be filed under nobody in Members (`inMembers` false: it was not clear which member he was, or his record
 * has gone). A handicap ID put on somebody in Members never reaches his entry, so he is not sent there. An email on the new one is
 * enough, because an entry with one is known by it. With no email, before launch the two go in again, each with a handicap ID.
 *
 * UNDER WAY HE IS WITHDRAWN, THIS ONE ADDED WITH A HANDICAP ID, AND HE IS PUT BACK (Golf, 24 Dec, C3): his card, his flight and his
 * stakes are on his own entry, which "add both" left behind. Said only where it costs him nothing (`keepsPlace`), and never where he
 * is entered with an email, because a withdrawn entry with one still holds the name (`leavesTheNameFree`) and before launch one that
 * is kept does too. There, a name that is not the same is what goes in, whoever is added.
 */
export function namesakeInFieldWords(
  enteredName: string,
  typedName: string,
  entered: EnteredAs,
  now: AddingNow,
): string {
  const lead = `${enteredName} is already in the field under that name.`;
  if (idKey(entered.ghin)) return `${lead} If this is a different ${typedName}, add a handicap ID and press Add again.`;
  if (entered.inMembers) {
    return `${lead} If this is a different ${typedName}, first put a handicap ID on the one already entered, in Members. Then add this one with a handicap ID.`;
  }
  const outAndIn = now.underWay
    ? "withdraw the one already entered, add this one with a handicap ID, then press Put back beside the first."
    : "remove the one already entered and add both, each with a handicap ID.";
  const canGoOut = now.keepsPlace && !addressKey(entered.email);
  const noEmail = canGoOut ? outAndIn : "make this one's name different, such as with a middle initial, and press Add again.";
  const different = `${lead} If this is a different ${typedName}, `;
  return now.guest ? `${different}${noEmail}` : `${different}add their email and press Add again. With no email, ${noEmail}`;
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
