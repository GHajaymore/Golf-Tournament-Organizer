import { contactGap, type ContactNeeds } from "./registration-intake";
import { hasLeftTheField } from "./left-the-field";
import { isGuest } from "./entry-standing";
import { hasIndex } from "./handicap-label";
import { addressKey, idKey, personKey, sameEntrant, sameNameAndId } from "./entry-member";
import { AWAITING_APPROVAL } from "../registration";
import { LONGEST_ID } from "./seen-sides";

/**
 * THE WHOLE ROSTER IN ONE PRESS: WHO GOES IN, AND WHO IS LEFT OUT (20 Dec 2026).
 *
 * The secretary's first event cost two presses here, "Select all" and then "Add". One press does it now, so the app and
 * not her ticks decides who goes in, and that has to be one answer: the screen counts it before the press, and the server
 * works it out again under the entry lock before it writes a row. Both read `planWholeRoster`, and each question in it is
 * asked of the function that already owns it (`contactGap`, `hasLeftTheField`, `isGuest`, `sameEntrant`).
 *
 * A name is left out where putting them in is somebody's DECISION, or would be a second entry: an entry waiting for an
 * answer, a withdrawal, a ruling, a guest, an address or a name already used. Each is named with the reason, never dropped.
 */

/** One entry of this event, as far as "are they already in?" needs it. */
export interface FieldEntry {
  memberId: string | null;
  name: string;
  email: string;
  status: string;
  /** The entry's own handicap ID, else its member's; and its member's number. */
  ghin: string;
  /** The entry's own handicap ID alone. */
  ownGhin: string;
  memberNumber: string;
}

/** A roster person, in the fields the plan reads. `entries` is every entry they ever had, for `isGuest`. */
export interface RosterPerson {
  id: string;
  name: string;
  email: string;
  phone: string;
  ghin: string;
  memberNumber: string;
  /** Where the index came from: "none" is nobody's figure yet (`hasIndex`). */
  handicapSource: string;
  entries: readonly { standing: string }[];
}

/** Why somebody on the roster is not put in by the one press. */
export type LeftOutWhy = "waiting" | "withdrawn" | "disqualified" | "same-email" | "same-name" | "twin" | "guest" | "mobile";

export interface LeftOut {
  name: string;
  why: LeftOutWhy;
}

/**
 * Is this member already in the field, by the member link, by the email, or by his name with the handicap ID on the entry? So an entry
 * added before the roster existed (or imported without a link) reads as "already in" and is never entered twice.
 */
export function enteredIn(field: readonly Pick<FieldEntry, "memberId" | "name" | "email" | "ownGhin">[]): (member: Pick<RosterPerson, "id" | "name" | "email" | "ghin">) => boolean {
  const ids = new Set(field.map((p) => p.memberId).filter(Boolean));
  const emails = new Set(field.map((p) => addressKey(p.email)).filter(Boolean));
  const byId = rowsBy(field, (p) => idKey(p.ownGhin));
  return (m) => ids.has(m.id) || (!!addressKey(m.email) && emails.has(addressKey(m.email))) || byId(idKey(m.ghin)).some((p) => sameNameAndId(m, p));
}

/** What an entry of this person's own says: in the field (or on its waiting list), or the reason one press leaves it alone. */
function ownEntry(entries: readonly FieldEntry[]): LeftOutWhy | null {
  if (entries.some((e) => e.status !== AWAITING_APPROVAL && !hasLeftTheField(e.status))) return null;
  if (entries.some((e) => e.status === AWAITING_APPROVAL)) return "waiting";
  return entries.some((e) => e.status === "disqualified") ? "disqualified" : "withdrawn";
}

type Named = Pick<FieldEntry, "name" | "email" | "ghin" | "memberNumber">;

/**
 * ONE NAME, AND NOTHING TO TELL THEM APART (product ruling, 20 Dec 2026): the same name, and no email on one side or the other, so a
 * second entry could be the same person twice: two entries, two tee times. An email each, and different, is two people.
 *
 * "The same name" is the Entries doors' one answer (`sameEntrant`, 24 Dec 2026): capitals, accents and spaces aside, and a handicap ID
 * or a member number that differs makes another person, who goes in. It does not matter that the entry is linked to another roster
 * record: a club may hold two records of one person.
 */
const couldBeOnePerson = (a: Named, b: Named): boolean => sameEntrant(a, b) && (!addressKey(a.email) || !addressKey(b.email));

/** Rows by a key, so a long list is read against a long field once. A blank key is nobody's. */
function rowsBy<R>(rows: readonly R[], key: (row: R) => string): (k: string) => readonly R[] {
  const out = new Map<string, R[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else if (k) out.set(k, [row]);
  }
  return (k) => out.get(k) ?? [];
}

export interface WholeRosterPlan<M> {
  /** Who goes in, in the order they were given (the roster's, by name): the first go into the field, the rest wait. */
  take: M[];
  /** How many are in the field or on its waiting list already. */
  alreadyIn: number;
  leftOut: (LeftOut & { id: string })[];
}

/** Everybody active on the roster, sorted into who the one press puts in and who it leaves out, and why. */
export function planWholeRoster<M extends RosterPerson>(members: readonly M[], field: readonly FieldEntry[], needs: ContactNeeds): WholeRosterPlan<M> {
  const plan: WholeRosterPlan<M> = { take: [], alreadyIn: 0, leftOut: [] };
  const byMember = rowsBy(field, (p) => p.memberId ?? "");
  const byEmail = rowsBy(field, (p) => addressKey(p.email));
  const byName = rowsBy(field, (p) => personKey(p.name));
  for (const m of members) {
    const his = [...byMember(m.id), ...byName(personKey(m.name)).filter((p) => sameNameAndId(m, p))];
    const sameEmail = byEmail(addressKey(m.email));
    // An entry under their address is their own where nobody else's record is on it and nothing on it says another person.
    const own = his.length > 0 ? his : sameEmail.filter((p) => !p.memberId && sameEntrant(p, m));
    const why: LeftOutWhy | null | "in" =
      own.length > 0
        ? (ownEntry(own) ?? "in")
        : sameEmail.length > 0
          ? "same-email"
          : byName(personKey(m.name)).some((p) => couldBeOnePerson(p, m))
            ? "same-name"
            : m.entries.length > 0 && m.entries.every((e) => isGuest(e))
              ? "guest"
              : contactGap(m, needs);
    if (why === "in") plan.alreadyIn += 1;
    else if (why) plan.leftOut.push({ id: m.id, name: m.name, why });
    else plan.take.push(m);
  }
  return oneOfEachName(plan);
}

/**
 * The same question among the people going in: two records of one name on the roster are one entry, unless each has an email, or a
 * handicap ID or member number tells them apart. The one with the email goes in, since it can sign in and be written to. With no email
 * on either, the one with an index does: the other would play off nothing. With nothing between them the first does, so the roster must
 * be handed over in one fixed order (`wholeRosterOn`).
 */
function oneOfEachName<M extends RosterPerson>(plan: WholeRosterPlan<M>): WholeRosterPlan<M> {
  const without = plan.take.filter((m) => !addressKey(m.email));
  // Who goes, by name: everybody with an email, then the rest in the order above, each asked against who goes already.
  const goes = new Map<string, M[]>();
  for (const m of [...plan.take.filter((p) => addressKey(p.email)), ...without.filter(hasIndex), ...without.filter((p) => !hasIndex(p))]) {
    const going = goes.get(personKey(m.name)) ?? [];
    if (!going.some((g) => couldBeOnePerson(g, m))) goes.set(personKey(m.name), [...going, m]);
  }
  const take = plan.take.filter((m) => {
    if (goes.get(personKey(m.name))?.some((g) => g.id === m.id)) return true;
    plan.leftOut.push({ id: m.id, name: m.name, why: "twin" });
    return false;
  });
  return { ...plan, take };
}

/**
 * WHO THE BUTTON SHOWED IT WOULD PUT IN, as the press sent it, made safe: their records' ids in the order the screen counted them. Null
 * for anything else, a page loaded before the press sent names among them. An EMPTY list is refused with the rest: the button is drawn
 * for two or more, so nobody can have been shown it. A list of any length is read, because a roster is longer than a scorecard.
 */
export function shownToGoIn(sent: unknown): readonly string[] | null {
  if (!Array.isArray(sent) || sent.length === 0) return null;
  const list = sent as unknown[];
  return list.every((id): id is string => typeof id === "string" && id.length > 0 && id.length <= LONGEST_ID) ? list : null;
}

/**
 * THE ONE COMPARISON: are these the very people the button showed, in the order it showed them? Asked under the entry lock, of the plan
 * worked out there. By WHO and never by how many (25 Dec 2026): one member made inactive and another added is the same number, and the
 * new one went in unseen. In order too, because the order decides who gets the last places and who waits.
 */
export const asTheButtonShowed = (take: readonly { id: string }[], shown: readonly string[]): boolean =>
  take.length === shown.length && take.every((m, i) => m.id === shown[i]);

const WHY_WORDS: Record<LeftOutWhy, string> = {
  waiting: "Waiting for approval",
  withdrawn: "Withdrew from this tournament",
  disqualified: "Disqualified from this tournament",
  "same-email": "Same email as somebody already entered",
  "same-name": "Same name as somebody already entered, and no email to tell them apart",
  twin: "Same name as another member on the roster, and no email to tell them apart",
  guest: "Has only played here as a guest. Tick them below if they are playing",
  mobile: "Needs a mobile number, which this tournament asks for",
};

/**
 * The same three reasons on the member's own row, where she decides with a tick. Only these reach a row she can tick: a missing mobile
 * has words of its own there, and everybody else left out is in the field's entries already.
 */
const ROW_WORDS: Partial<Record<LeftOutWhy, string>> = {
  "same-name": "Same name as somebody already entered. Tick only if this is a different person.",
  twin: "Same name as another member on the roster. Tick only if this is a different person.",
  guest: "Has only played here as a guest. Tick if they are playing.",
};
export const rowWhy = (why: LeftOutWhy | null): string => (why && ROW_WORDS[why]) || "";

/** Said above "Select all" once the one press is gone: ticking everybody would put these in too, and nothing else would stop it. */
export const sharesAName = (why: LeftOutWhy | null): boolean => why === "same-name" || why === "twin";
export const beforeSelectAll = (n: number): string =>
  n === 1
    ? "1 of these members shares a name with somebody else. Check the row before you select all."
    : `${n} of these members share a name with somebody else. Check their rows before you select all.`;

/** Nobody on the roster can be ticked: some may be left out rather than in, so it never says everybody is in. */
export const NOBODY_LEFT_TO_ADD = "Nobody is left to add from the roster.";
export const notInTheField = (n: number): string => `${n} ${n === 1 ? "is" : "are"} not in the field. See who, and why`;

/**
 * The answer to a press was lost, so it may have gone through. True of both presses: an entry made here is linked to the member, and
 * neither press enters a member who is linked already.
 */
export const PRESS_IT_AGAIN =
  "We cannot tell whether they went in. Press it again when you have a signal: nobody goes in twice.";

/** Who was left out, one line for each reason, every name in full: the names are the next thing she acts on. */
export function leftOutLines(leftOut: readonly LeftOut[]): { why: LeftOutWhy; words: string; names: string }[] {
  return (Object.keys(WHY_WORDS) as LeftOutWhy[])
    .map((why) => ({ why, words: WHY_WORDS[why], names: leftOut.filter((l) => l.why === why).map((l) => l.name).join(", ") }))
    .filter((l) => l.names !== "");
}

const nMembers = (n: number): string => `${n} ${n === 1 ? "member" : "members"}`;
const alreadyInWords = (n: number): string => (n > 0 ? ` ${n} ${n === 1 ? "is" : "are"} already in.` : "");

/** The button: how many one press puts in, and where. */
export const wholeRosterButton = (n: number, eventName: string): string => `Add all ${nMembers(n)} to ${eventName}`;

/**
 * Before the press: how many go in, where, and that nobody is told. `places` is what is left in the field, null where it
 * has no limit.
 */
export function beforeWholeRoster(n: number, places: number | null, alreadyIn: number): string {
  const now = places === null ? n : Math.min(n, Math.max(0, places));
  const where =
    now === n
      ? `One press puts ${nMembers(n)} in the field.`
      : now === 0
        ? `The field is full, so one press puts ${nMembers(n)} on the waiting list.`
        : `One press puts ${nMembers(now)} in the field and ${n - now} on the waiting list, in name order.`;
  return `${where}${alreadyInWords(alreadyIn)} Nobody is sent a message.`;
}

/**
 * After the press: how many it really put in, from the server's own count. `added` is everybody put in, waiting or not. Where it is
 * nobody, "already in" is said only of people who are: the rest were left out, and are named under it.
 */
export function afterWholeRoster({ added, waitlisted, alreadyIn, leftOut }: { added: number; waitlisted: number; alreadyIn: number; leftOut: readonly LeftOut[] }): string {
  if (added === 0) {
    if (alreadyIn > 0) return "Nobody was added. Everybody who can go in is already in.";
    return leftOut.length > 0
      ? "Nobody was added. None of the members can go in, for the reasons below."
      : "Nobody was added. The roster has no active members now.";
  }
  const now = added - waitlisted;
  const where =
    waitlisted === 0
      ? `Added ${nMembers(now)} to the field.`
      : now === 0
        ? `Added ${nMembers(waitlisted)} to the waiting list. The field is full.`
        : `Added ${nMembers(now)} to the field and ${waitlisted} to the waiting list.`;
  return `${where}${alreadyInWords(alreadyIn)}`;
}

/** The roster or the field changed under the screen, whether or not the number did: nothing is added, and the press is asked for again. */
export const wholeRosterChanged = (n: number): string =>
  `Nobody was added, because the roster or the entries changed after this screen was opened. It is ${nMembers(n)} now. Check the list, then press again.`;

/**
 * Once the tournament is published the one press is shut: it could not be undone in one press either. The button is gone by then, so
 * only a screen left open meets this, and it says first that nothing happened (product ruling, 20 Dec 2026).
 */
export const WHOLE_ROSTER_AFTER_PUBLISH =
  "Nobody was added. This tournament is published now, so tick the players who are joining, then add them.";

/** A casual round has a handful of players and no entry list. */
export const WHOLE_ROSTER_CASUAL = "A casual round takes its players by name. Tick the ones who are playing.";
