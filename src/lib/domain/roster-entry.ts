import { contactGap, type ContactNeeds } from "./registration-intake";
import { hasLeftTheField } from "./left-the-field";
import { isGuest } from "./entry-standing";
import { hasIndex } from "./handicap-label";
import { AWAITING_APPROVAL } from "../registration";

/**
 * THE WHOLE ROSTER IN ONE PRESS: WHO GOES IN, AND WHO IS LEFT OUT (20 Dec 2026).
 *
 * The secretary's first event cost two presses here, "Select all" and then "Add". One press does it now, so the app and
 * not her ticks decides who goes in, and that has to be one answer: the screen counts it before the press, and the server
 * works it out again under the entry lock before it writes a row. Both read `planWholeRoster`, and each question in it is
 * asked of the function that already owns it (`contactGap`, `hasLeftTheField`, `isGuest`).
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
}

/** A roster person, in the fields the plan reads. `entries` is every entry they ever had, for `isGuest`. */
export interface RosterPerson {
  id: string;
  name: string;
  email: string;
  phone: string;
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

const key = (s: string): string => s.trim().toLowerCase();

/**
 * Is this member already in the field, by the member link or by the email? By the email too, so an entry added before
 * the roster existed (or imported without a link) reads as "already in" and is never entered twice.
 */
export function enteredIn(field: readonly Pick<FieldEntry, "memberId" | "email">[]): (member: { id: string; email: string }) => boolean {
  const ids = new Set(field.map((p) => p.memberId).filter(Boolean));
  const emails = new Set(field.map((p) => key(p.email)).filter(Boolean));
  return (m) => ids.has(m.id) || (!!key(m.email) && emails.has(key(m.email)));
}

/** What an entry of this person's own says: in the field (or on its waiting list), or the reason one press leaves it alone. */
function ownEntry(entries: readonly FieldEntry[]): LeftOutWhy | null {
  if (entries.some((e) => e.status !== AWAITING_APPROVAL && !hasLeftTheField(e.status))) return null;
  if (entries.some((e) => e.status === AWAITING_APPROVAL)) return "waiting";
  return entries.some((e) => e.status === "disqualified") ? "disqualified" : "withdrawn";
}

/**
 * ONE NAME, AND NOTHING TO TELL THEM APART (product ruling, 20 Dec 2026): the same name, and no email on one side or the other, so a
 * second entry could be the same person twice: two entries, two tee times. An email each, and different, is two people.
 *
 * It does not matter that the entry is linked to another roster record. A name typed on Entries makes a record of the name alone, and
 * the club's list brought in later makes a second one with the email (`importCsvMembers` matches an emailed row by email only).
 */
const couldBeOnePerson = (a: { name: string; email: string }, b: { name: string; email: string }): boolean =>
  key(a.name) === key(b.name) && (!key(a.email) || !key(b.email));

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
  for (const m of members) {
    const linked = field.filter((p) => p.memberId === m.id);
    const sameEmail = key(m.email) ? field.filter((p) => key(p.email) === key(m.email)) : [];
    // An entry under their address is their own where nobody else's record is on it and the name is theirs.
    const own = linked.length > 0 ? linked : sameEmail.filter((p) => !p.memberId && key(p.name) === key(m.name));
    const why: LeftOutWhy | null | "in" =
      own.length > 0
        ? (ownEntry(own) ?? "in")
        : sameEmail.length > 0
          ? "same-email"
          : field.some((p) => couldBeOnePerson(p, m))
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
 * The same question among the people going in: two records of one name on the roster are one entry, unless each has an email. The one
 * with the email goes in, since it can sign in and be written to. With no email on either, the one with an index does: the other would
 * play off nothing. With nothing between them the first does, so the roster must be handed over in one fixed order (`wholeRosterOn`).
 */
function oneOfEachName<M extends RosterPerson>(plan: WholeRosterPlan<M>): WholeRosterPlan<M> {
  const withEmail = new Set(plan.take.filter((m) => key(m.email)).map((m) => key(m.name)));
  const without = plan.take.filter((m) => !key(m.email));
  const goes = new Map<string, string>();
  for (const m of [...without.filter(hasIndex), ...without]) if (!goes.has(key(m.name))) goes.set(key(m.name), m.id);
  const take = plan.take.filter((m) => {
    if (key(m.email) || (!withEmail.has(key(m.name)) && goes.get(key(m.name)) === m.id)) return true;
    plan.leftOut.push({ id: m.id, name: m.name, why: "twin" });
    return false;
  });
  return { ...plan, take };
}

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

/** The roster or the field changed under the screen: nothing is added, and the press is asked for again with the number as it is now. */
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
