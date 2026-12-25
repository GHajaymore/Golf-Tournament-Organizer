/**
 * Open (self-service) registration: the rules, with no database and no clock.
 *
 * A stranger on a shared link is about to be written into a tournament's field.
 * Two questions decide what happens, and both are the kind that must be
 * answered on the server and are only worth testing in isolation:
 *
 *   1. Is this person's input even usable? (validation)
 *   2. Given capacity, the deadline and the organizer's mode, do they land
 *      confirmed, on the waitlist, pending — or is the door shut? (placement)
 *
 * The action in src/app/actions/register.ts is a thin caller: it counts the
 * confirmed field, reads the event, and hands the numbers here. Keeping the
 * decision pure is what lets the awkward cases — full field, passed deadline,
 * approve mode, a handicap of "-1.4" vs "abc" — be pinned by unit tests rather
 * than discovered in production against a real club's members.
 */

import { entriesOpen, type RegistrationInput } from "../registration";
import { readHandicapIndex } from "./handicap-label";
import { saysNothing } from "./entry-member";
import { EMAIL_RE } from "./typed-limits";

export type ApprovalMode = "auto" | "approve";

/** Anything other than the explicit "approve" is auto — the safe default is the
 *  one that doesn't silently park every entry in a queue nobody is watching. */
export function approvalModeOf(value: string | null | undefined): ApprovalMode {
  return value === "approve" ? "approve" : "auto";
}

/** Where an accepted entry is placed. Mirrors Player.status values exactly, so
 *  the caller writes this straight through with no translation table. */
export type IntakeStatus = "confirmed" | "waitlisted" | "pending";

export type IntakeDecision =
  | { accepted: true; status: IntakeStatus; waitlisted: boolean }
  | { accepted: false };

export interface IntakeInput {
  /** The organizer's master switch. False means the link isn't live. */
  registrationOpen: boolean;
  approvalMode: ApprovalMode;
  /** Deadline / capacity / current confirmed count / override / now. The same
   *  shape the organizer screen already computes its status from, so open
   *  registration and the console can never disagree about whether entries are
   *  being taken. */
  reg: RegistrationInput;
}

/**
 * Confirmed, waitlisted, pending, or refused — decided on the server.
 *
 * Order matters. The switch is checked first: a closed link accepts nobody,
 * whatever the capacity says. Then the shared open/closed/full rule. Only once
 * an entry is being accepted at all does the mode decide its resting place:
 *
 *   - approve mode  → pending, ALWAYS. The organizer accepts each entry by
 *     hand, and capacity is applied then, not now. Landing an approve-mode
 *     entry straight into a full field's waitlist would pre-empt the decision
 *     the organizer turned this mode on to make.
 *   - auto mode     → confirmed while there's room, waitlisted once full. The
 *     "full" judgement is the shared one from registrationStatus, so an
 *     unlimited field (capacity 0) never waitlists.
 */
export function decideIntake(input: IntakeInput): IntakeDecision {
  // The link and the dates are joined once, in `entriesOpen`.
  const entries = entriesOpen({ ...input.reg, registrationOpen: input.registrationOpen });
  if (!entries.open) return { accepted: false };

  if (input.approvalMode === "approve") {
    return { accepted: true, status: "pending", waitlisted: false };
  }
  const waitlisted = entries.status.waitlisting;
  return { accepted: true, status: waitlisted ? "waitlisted" : "confirmed", waitlisted };
}

/**
 * When an organizer accepts a pending entry, where does it go?
 *
 * The same capacity rule as auto mode, decided at accept time rather than at
 * sign-up time — which is the whole point of approve mode. Separated out so the
 * approve action and this reasoning are tested together.
 */
export function placementOnApproval(capacity: number, confirmedCount: number): IntakeStatus {
  const unlimited = capacity <= 0;
  return unlimited || confirmedCount < capacity ? "confirmed" : "waitlisted";
}

/* ── Validation ───────────────────────────────────────────────────────────
 *
 * This runs against input from an unauthenticated public form, so it trusts
 * nothing. Every field is bounded: an open text box on a public endpoint is an
 * invitation to paste a megabyte of junk into a name column, and a handicap is
 * a number with a real-world range, not free text.
 */

// The app's one shape of an address — `typed-limits.ts` says what it refuses.

export type HandicapParse =
  | { ok: true; value: number; source: "manual" }
  /** Left blank. Not a zero — a scratch handicap is a claim, and an empty box
   *  is the absence of one. */
  | { ok: true; value: 0; source: "none" }
  /** `why` is for a screen that says it in its own words: `error` is written to
   *  the PLAYER ("your handicap"), and an organizer is typing somebody else's. */
  | { ok: false; error: string; why: "not-a-number" | "out-of-range" };

/**
 * The same two refusals, said to an ORGANIZER about somebody else's handicap.
 * One wording for the Members form and both boxes on Registration.
 */
export const STAFF_HANDICAP_REFUSAL: Record<"not-a-number" | "out-of-range", string> = {
  "not-a-number": "Enter the handicap as a number, like 12.4 — or +2.4 for a plus handicap.",
  "out-of-range": "A handicap index runs from +10 to 54.",
};

/**
 * Read a handicap the way a golfer writes one.
 *
 * D4 of the 2026-08-12 audit. The public form has always done this correctly
 * and the two importers used bare `parseFloat`, which gets the SIGN WRONG on
 * the one notation where it matters: `parseFloat("+2.4")` is 2.4, and a plus
 * handicap is 2.4 strokes BETTER than scratch, i.e. -2.4. Every scratch-and-
 * better player imported as a mid-handicapper and was then GIVEN the strokes
 * they should have been giving — a silent error in the direction that decides
 * matches, on the players most likely to be in the final.
 *
 * `parseFloat` also takes "12.4abc" as 12.4, and nothing downstream
 * range-checked, so "999", "-500" and "1e9" all landed on the roster.
 *
 * Extracted here so there is one answer. The importers had their own, the form
 * had another, and the difference was invisible until a plus-handicapper
 * entered.
 */
export function parseHandicapInput(raw: string | null | undefined): HandicapParse {
  // The one reading of a typed index, shared with every other box that takes
  // one (`readHandicapIndex`): "12,4" as half of Europe writes it, "+2.4" for a
  // plus handicap, and no "12.4abc". THIS box's decisions are what follow: a
  // blank is no index, and a typo or an impossible figure is refused.
  const read = readHandicapIndex(raw);
  if (read.kind === "blank") return { ok: true, value: 0, source: "none" };
  if (read.kind === "unreadable") return { ok: false, error: "Enter your handicap as a number, like 12.4.", why: "not-a-number" };
  if (read.kind === "out-of-range") {
    return { ok: false, error: "That handicap doesn't look right — it should be between +10 and 54.", why: "out-of-range" };
  }
  return { ok: true, value: read.value, source: "manual" };
}

/**
 * Whether a handicap column's "type" cell says NINE holes.
 *
 * A nine-hole index is doubled before it is used, so this decides how many
 * strokes somebody receives. The two importers each had a reading — the field
 * importer took exactly "9", the roster importer "9" or a 9 standing on its
 * own — so one club export with "9 holes" in the column gave the same member
 * a nine-hole index on the roster and an eighteen-hole one in the tournament.
 *
 * A 9 on its own, or the word: "9", "9 holes", "9-hole", "9H", "Nine". Never
 * the 9 inside another number — 19, 90, 29, 0.9 — and blank is eighteen.
 */
export function parseHandicapType(raw: string | null | undefined): "9" | "18" {
  const value = (raw ?? "").trim().toLowerCase();
  if (/\bnine\b/.test(value)) return "9";
  return /(^|[^\d.])9(?![\d.])/.test(value) ? "9" : "18";
}

/**
 * The kind a 9/18 cell SAYS, or null where the file has no such column, the cell is blank, or it says there is nothing in it ("N/A",
 * by the one list, `saysNothing`): that is not "18", it is nothing. Read as 18, it halved a nine-hole member's strokes (24 Dec 2026).
 */
export function saidHandicapType(raw: string | null | undefined): "9" | "18" | null {
  return saysNothing(raw ?? "") ? null : parseHandicapType(raw);
}

const NAME_MAX = 80;
const PHONE_MAX = 40;
const TEE_MAX = 40;

export interface RegistrationForm {
  name: string;
  email: string;
  /** As typed. Blank is allowed — not everyone signing up knows their index,
   *  and a missing handicap is a 0 to be corrected later, not a rejection. */
  handicap?: string;
  handicapType?: string;
  phone?: string;
  preferredTee?: string;
}

export interface CleanRegistration {
  name: string;
  email: string;
  handicap: number;
  handicapType: "9" | "18";
  /** none when they left it blank, so it reads as "unknown" rather than a real
   *  scratch handicap on the roster. */
  handicapSource: "manual" | "none";
  phone: string;
  preferredTee: string;
}

export type ValidationResult =
  | { ok: true; value: CleanRegistration }
  | { ok: false; error: string };

/**
 * Clean and check one registration.
 *
 * Returns a single human-readable error rather than a field map: this is a
 * short form, and the first thing wrong with it is the thing to say. Messages
 * name what to fix and never hint at anything about the event.
 */
/**
 * Is this a usable phone number?
 *
 * Deliberately loose. Golf clubs have members abroad, members who write their
 * number with spaces, dots, brackets or a leading +, and members on a landline.
 * A strict pattern here would reject real numbers, and rejecting a real number
 * on a registration form loses an entry — so this only asks whether there are
 * enough digits to be a number at all. Whether it can actually receive a text
 * is answered by the carrier at send time, not guessed here.
 */
export function looksLikePhone(raw: string): boolean {
  const digits = (raw ?? "").replace(/\D/g, "");
  // Seven is the shortest real subscriber number; fifteen is E.164's maximum.
  return digits.length >= 7 && digits.length <= 15;
}

/**
 * Which contact details a tournament requires of every member it enters.
 *
 * NO EMAIL ANY MORE (Ajay, 2026-11-07: a member may enter without one). An
 * email-only tournament given a member without an address turns Round Codes on
 * (`codesOnForAnEntryWithoutEmail`) instead of refusing them, so an email is
 * never a gap.
 */
export interface ContactNeeds {
  phone: boolean;
}

/**
 * What a roster member is MISSING to be entered in a tournament, or null.
 *
 * ONE ANSWER, TWO READERS. `addMembersToEvent` refuses a member for this, and
 * the roster picker now shows it beside the member BEFORE anybody ticks them.
 * Found walking the app as a new organizer (2026-09-26): eight members ticked,
 * "Add 8 members" pressed, and the reply was "Added 0 · no mobile for …" — a
 * that tournament collected a mobile from every entrant (then every free club's
 * did; since 2026-10-21 only one whose organizer asks), and the roster had none. The
 * rule is right; finding out after the click is the fault. Both readers call
 * this, so the warning and the refusal cannot disagree.
 *
 * Only a mobile, since 2026-11-07: see `ContactNeeds`.
 */
export function contactGap(
  member: { phone: string },
  needs: ContactNeeds,
): "mobile" | null {
  if (needs.phone && !looksLikePhone(member.phone ?? "")) return "mobile";
  return null;
}

export function cleanRegistration(input: RegistrationForm, requirePhone = false): ValidationResult {
  const name = (input.name ?? "").trim();
  if (!name) return { ok: false, error: "Enter your name." };
  if (name.length > NAME_MAX) return { ok: false, error: "That name is too long." };

  const email = (input.email ?? "").trim().toLowerCase();
  if (!email) return { ok: false, error: "Enter your email — it's how the organizer reaches you." };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address." };

  // The shared reading — this path's own version of it is what the importers
  // were supposed to have been using all along.
  const hcp = parseHandicapInput(input.handicap);
  if (!hcp.ok) return { ok: false, error: hcp.error };
  const handicap = hcp.value;
  const handicapSource = hcp.source;

  const handicapType = input.handicapType === "9" ? "9" : "18";
  const phone = (input.phone ?? "").trim().slice(0, PHONE_MAX);
  // Only when this tournament asks for it. Most don't: a phone number is not
  // needed to run a competition, and a field that costs entries has to earn
  // its place per event rather than be imposed on every club. The ones that
  // turn it on are the ones that ring stragglers off a shotgun start.
  if (requirePhone) {
    if (!phone) return { ok: false, error: "Enter a mobile number — this tournament needs one to reach you on the day." };
    if (!looksLikePhone(phone)) return { ok: false, error: "That doesn't look like a phone number." };
  }
  const preferredTee = (input.preferredTee ?? "").trim().slice(0, TEE_MAX);

  return {
    ok: true,
    value: { name, email, handicap, handicapType, handicapSource, phone, preferredTee },
  };
}
