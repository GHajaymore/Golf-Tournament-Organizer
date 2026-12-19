import { MAX_EXPENSE_CENTS } from "./expenses";
import { money } from "./money-format";
import { isoYearInRange } from "./round-dates";

/**
 * A RECORDED PAYMENT AND WHERE IT STANDS: the one rule (R1 of the record-only money design, 8 Dec 2026).
 *
 * TourneyHQ records money and never moves it (Hard rule 7). Ajay, 8 Dec 2026: "Record only", and five rules:
 *
 *   1. The receiver's "Got it" settles at once.
 *   2. A payer's record waits for the receiver to confirm.
 *   3. An organizer can record a payment as settled (one, or a batch at the desk in R2).
 *   4. "Not received" settles nothing; an organizer resolves it, and the history is kept.
 *   5. Nothing is ever confirmed by itself, and no bank or payment account is read.
 *
 * Every status change in the app is a cell of `TRANSITIONS`, asked through `nextStatus`. Rule 5 is held by
 * construction: the only actors are a payer, a receiver and an organizer (`ACTING_SIDES`), worked out from the
 * session by `sideOf`; no cell moves a record on time alone (this file reads no clock); and
 * `nothing-confirms-a-payment-by-itself.test.ts` refuses any cron, API route or script that reaches the writer.
 *
 * Pure: the writer is `services/payment-records.ts`, the only file that writes `PaymentRecord` or, for these
 * records, `Settlement`.
 */

/** How it was paid, from fixed options. Words: `PAYMENT_METHOD_WORDS`. */
export const PAYMENT_METHODS = ["cash", "bank", "card", "app", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_WORDS: Readonly<Record<PaymentMethod, string>> = {
  cash: "Cash",
  bank: "Bank transfer",
  card: "Card",
  app: "Payment app",
  other: "Other",
};

/**
 * Where a record stands. Only `settled` changes anybody's figure (a player-to-player one writes the `Settlement`
 * row the figures read); every other status is a record that reduces nothing.
 */
export const PAYMENT_STATUSES = ["waiting", "settled", "not-received", "withdrawn", "undone", "not-paid"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** What somebody can DO to a record. There is no act a clock, a job or a feed performs. */
export const PAYMENT_ACTS = [
  "record",
  "got-it",
  "not-received",
  "edit",
  "withdraw",
  "resolve-paid",
  "resolve-not-paid",
  "correct",
  "undo",
] as const;
export type PaymentAct = (typeof PAYMENT_ACTS)[number];

/** Who the person acting is, to this record. `other` may do nothing. */
export type PaymentSide = "payer" | "receiver" | "staff" | "other";

/** The sides that may act at all: three people, and nothing that is not a person. */
export const ACTING_SIDES = ["payer", "receiver", "staff"] as const;

/** The side a record was recorded as (`PaymentRecord.recordedAs`). */
export type RecordedAs = (typeof ACTING_SIDES)[number];

export const PARTY_KINDS = ["player", "club"] as const;
export type PartyKind = (typeof PARTY_KINDS)[number];

export const PAYMENT_NOTE_MAX = 140;

export interface PaymentParties {
  fromKind: PartyKind;
  fromPlayerId: string;
  toKind: PartyKind;
  toPlayerId: string;
}

/**
 * Who is looking or acting: their player in THIS tournament (from the session's address against the field,
 * never from a payload) and whether they run it. No display name: no rule here matches on a name.
 */
export interface PaymentViewer {
  playerId: string | null;
  isStaff: boolean;
}

/**
 * Which side of this record the person is.
 *
 * Being one of the two people comes FIRST, before being an organizer: an organizer who owes another player is
 * that payment's payer, and their own record waits for the receiver like anybody's (rule 2). They cannot settle
 * their own debt, or resolve a dispute they are part of, by being staff.
 *
 * The club as a party: its organizers ARE that side (the receiver of a payment to the club, the payer of one from
 * it). Club rows are refused by the parser until R2; the side is answered now so the table never needs a branch.
 */
export function sideOf(r: PaymentParties, v: PaymentViewer): PaymentSide {
  const me = v.playerId ?? "";
  if (me && r.fromKind === "player" && r.fromPlayerId === me) return "payer";
  if (me && r.toKind === "player" && r.toPlayerId === me) return "receiver";
  if (v.isStaff) {
    if (r.toKind === "club") return "receiver";
    if (r.fromKind === "club") return "payer";
    return "staff";
  }
  return "other";
}

interface Transition {
  from: PaymentStatus | "new";
  act: PaymentAct;
  by: readonly RecordedAs[];
  to: PaymentStatus;
}

/**
 * THE TABLE. Ajay's five rules, cell by cell. A move that is not a cell here does not happen.
 */
export const TRANSITIONS: readonly Transition[] = [
  // Rule 1: the receiver's word settles at once. Rule 3: so does an organizer's.
  { from: "new", act: "record", by: ["receiver", "staff"], to: "settled" },
  // Rule 2: a payer's record waits for the receiver.
  { from: "new", act: "record", by: ["payer"], to: "waiting" },
  { from: "waiting", act: "got-it", by: ["receiver"], to: "settled" },
  // Rule 4: not received settles nothing, and an organizer resolves it.
  { from: "waiting", act: "not-received", by: ["receiver"], to: "not-received" },
  { from: "waiting", act: "edit", by: ["payer"], to: "waiting" },
  { from: "waiting", act: "withdraw", by: ["payer"], to: "withdrawn" },
  { from: "not-received", act: "resolve-paid", by: ["staff"], to: "settled" },
  { from: "not-received", act: "resolve-not-paid", by: ["staff"], to: "not-paid" },
  { from: "not-received", act: "edit", by: ["payer"], to: "waiting" },
  // A settled payment can be corrected or undone by whoever's word settled it: the receiver, or an organizer.
  { from: "settled", act: "correct", by: ["receiver", "staff"], to: "settled" },
  { from: "settled", act: "undo", by: ["receiver", "staff"], to: "undone" },
];

const STATUS_WORDS: Readonly<Record<PaymentStatus, string>> = {
  waiting: "waiting for the other person to confirm",
  settled: "settled",
  "not-received": "marked not received",
  withdrawn: "withdrawn",
  undone: "undone",
  "not-paid": "resolved as not paid",
};

/** Said when the person is the wrong side for a move the record's status allows. */
const WHO_MAY: Readonly<Record<PaymentAct, string>> = {
  record: "Only the two people involved, or an organizer, can record a payment.",
  "got-it": "Only the person who was paid can say it arrived.",
  "not-received": "Only the person who was paid can say it did not arrive.",
  edit: "Only the person who paid can change it while it waits.",
  withdraw: "Only the person who paid can withdraw it.",
  "resolve-paid": "Only an organizer who is not one of the two people can resolve it.",
  "resolve-not-paid": "Only an organizer who is not one of the two people can resolve it.",
  correct: "Only the person who was paid, or an organizer, can correct a settled payment.",
  undo: "Only the person who was paid, or an organizer, can undo a settled payment.",
};

export interface Refused {
  refused: string;
}

export function isRefused(x: unknown): x is Refused {
  return typeof x === "object" && x !== null && typeof (x as Refused).refused === "string";
}

/**
 * Where a record goes when this person does this, or why not. Every argument is REQUIRED and none is a time:
 * a record cannot move because a day passed.
 */
export function nextStatus(current: PaymentStatus | "new", act: PaymentAct, side: PaymentSide): PaymentStatus | Refused {
  const cells = TRANSITIONS.filter((t) => t.from === current && t.act === act);
  if (cells.length === 0) {
    if (current === "new") return { refused: "That payment isn't in this tournament." };
    if (act === "record") return { refused: "That payment is already recorded." };
    return { refused: `That cannot be done to a payment that is ${STATUS_WORDS[current]}.` };
  }
  const cell = side === "other" ? undefined : cells.find((t) => (t.by as readonly string[]).includes(side));
  return cell ? cell.to : { refused: WHO_MAY[act] };
}

/** Whether a status reduces what is owed. Only `settled` does. */
export function settles(status: PaymentStatus): boolean {
  return status === "settled";
}

/** Whether a settled record of these parties writes a `Settlement` row: player to player only. */
export function writesSettlement(r: PaymentParties): boolean {
  return r.fromKind === "player" && r.toKind === "player";
}

// ---------------------------------------------------------------------------------------------------------------
// The boundary: a payload is whatever the caller likes (a "use server" export is a public endpoint).
// ---------------------------------------------------------------------------------------------------------------

export interface PaymentDetails {
  cents: number;
  method: PaymentMethod;
  paidOn: string;
  note: string;
}

export interface CleanPaymentRecord extends PaymentDetails {
  parties: PaymentParties;
}

type Cleaned<T> = { ok: true; value: T } | { ok: false; error: string };

const RECORD_KEYS = ["from", "to", "cents", "method", "paidOn", "note"] as const;
const PARTY_KEYS = ["kind", "playerId"] as const;
const CHANGE_KEYS = ["cents", "method", "paidOn", "note"] as const;
const ID_MAX = 64;

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;
}

function extraKey(o: Record<string, unknown>, allowed: readonly string[]): string | null {
  return Object.keys(o).find((k) => !allowed.includes(k)) ?? null;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** A real calendar day written yyyy-mm-dd, inside the years the app accepts anywhere. */
export function isCalendarDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !isoYearInRange(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

/** Control characters out (a note is one line on a screen and in a CSV), then trimmed. */
function cleanNote(raw: unknown): Cleaned<string> {
  if (raw === undefined) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, error: "A note is words." };
  let out = "";
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f || (code >= 0x80 && code < 0xa0) ? " " : ch;
  }
  out = out.replace(/ {2,}/g, " ").trim();
  if (out.length > PAYMENT_NOTE_MAX) return { ok: false, error: `Keep the note to ${PAYMENT_NOTE_MAX} characters.` };
  return { ok: true, value: out };
}

function cleanCents(raw: unknown): Cleaned<number> {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > MAX_EXPENSE_CENTS) {
    return { ok: false, error: "Enter the amount that was paid." };
  }
  return { ok: true, value: raw };
}

function cleanMethod(raw: unknown): Cleaned<PaymentMethod> {
  if (typeof raw !== "string" || !(PAYMENT_METHODS as readonly string[]).includes(raw)) {
    return { ok: false, error: "Choose how it was paid." };
  }
  return { ok: true, value: raw as PaymentMethod };
}

/** The day it was paid: a real day, and never after the club's today (which the caller is TOLD, `clubToday(zone)`). */
function cleanPaidOn(raw: unknown, clubToday: string): Cleaned<string> {
  if (typeof raw !== "string" || !isCalendarDay(raw)) return { ok: false, error: "Choose the day it was paid." };
  if (!isCalendarDay(clubToday)) return { ok: false, error: "The club's day could not be worked out. Try again." };
  if (raw > clubToday) return { ok: false, error: "The day it was paid cannot be after today." };
  return { ok: true, value: raw };
}

function cleanParty(raw: unknown): Cleaned<{ kind: PartyKind; playerId: string }> {
  if (!isPlainObject(raw) || extraKey(raw, PARTY_KEYS)) return { ok: false, error: "Choose who paid and who was paid." };
  if (raw.kind !== "player") {
    // R2 brings the club as a party (entry fees, prizes, refunds). Until then a club row is refused here, so
    // nothing writes one before its rules exist.
    return { ok: false, error: "A payment to or from the club cannot be recorded yet." };
  }
  const id = raw.playerId;
  if (typeof id !== "string" || !id.trim() || id.length > ID_MAX) {
    return { ok: false, error: "Choose who paid and who was paid." };
  }
  return { ok: true, value: { kind: "player", playerId: id.trim() } };
}

/**
 * A new record's payload. Refuses any key it does not name, so a payload cannot set the status, the currency,
 * the side it was recorded as, or who recorded it: those come from the session and the event.
 */
export function cleanPaymentRecord(raw: unknown, args: { clubToday: string }): Cleaned<CleanPaymentRecord> {
  if (!isPlainObject(raw)) return { ok: false, error: "That payment could not be read." };
  if (extraKey(raw, RECORD_KEYS)) return { ok: false, error: "That payment could not be read." };
  const from = cleanParty(raw.from);
  if (!from.ok) return from;
  const to = cleanParty(raw.to);
  if (!to.ok) return to;
  if (from.value.playerId === to.value.playerId) return { ok: false, error: "A payment is between two different people." };
  const cents = cleanCents(raw.cents);
  if (!cents.ok) return cents;
  const method = cleanMethod(raw.method);
  if (!method.ok) return method;
  const paidOn = cleanPaidOn(raw.paidOn, args.clubToday);
  if (!paidOn.ok) return paidOn;
  const note = cleanNote(raw.note);
  if (!note.ok) return note;
  return {
    ok: true,
    value: {
      parties: {
        fromKind: from.value.kind,
        fromPlayerId: from.value.playerId,
        toKind: to.value.kind,
        toPlayerId: to.value.playerId,
      },
      cents: cents.value,
      method: method.value,
      paidOn: paidOn.value,
      note: note.value,
    },
  };
}

/** A change to an existing record (edit while waiting, correct once settled): only the details, at least one. */
export function cleanPaymentChange(raw: unknown, args: { clubToday: string }): Cleaned<Partial<PaymentDetails>> {
  if (!isPlainObject(raw) || extraKey(raw, CHANGE_KEYS)) return { ok: false, error: "That change could not be read." };
  const out: Partial<PaymentDetails> = {};
  if (raw.cents !== undefined) {
    const c = cleanCents(raw.cents);
    if (!c.ok) return c;
    out.cents = c.value;
  }
  if (raw.method !== undefined) {
    const m = cleanMethod(raw.method);
    if (!m.ok) return m;
    out.method = m.value;
  }
  if (raw.paidOn !== undefined) {
    const p = cleanPaidOn(raw.paidOn, args.clubToday);
    if (!p.ok) return p;
    out.paidOn = p.value;
  }
  if (raw.note !== undefined) {
    const n = cleanNote(raw.note);
    if (!n.ok) return n;
    out.note = n.value;
  }
  if (Object.keys(out).length === 0) return { ok: false, error: "Nothing was changed." };
  return { ok: true, value: out };
}

/**
 * NEVER SETTLE MORE THAN IS OWED (the design's F3). Entering `settled`, or correcting a settled amount upwards,
 * adds `addCents` to what has changed hands between the two. It may not be more than the payer still owes in
 * total, nor more than the receiver is still owed in total, by the figures as they stand (which already hold
 * only FINAL side-game money: `gameNets` is the sink). Lowering an amount never over-settles.
 */
export function settleCapRefusal(a: {
  addCents: number;
  payerOwesCents: number;
  receiverIsOwedCents: number;
  currency: string;
}): string | null {
  if (a.addCents <= 0) return null;
  const room = Math.min(a.payerOwesCents, a.receiverIsOwedCents);
  if (room <= 0) return "Nothing final is owed between them, so there is nothing to settle.";
  if (a.addCents > room) return `That is more than is still owed. At most ${money(room, a.currency)} can be settled.`;
  return null;
}

/** The details a history row keeps, before and after (`PaymentRecordChange.before` / `.after`). */
export function detailsSnapshot(d: PaymentDetails): string {
  return JSON.stringify({ cents: d.cents, method: d.method, paidOn: d.paidOn, note: d.note });
}
