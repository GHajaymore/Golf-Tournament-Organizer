import { firstName } from "../format";
import { listWords } from "./final-report";

/**
 * WHAT ENDS WHEN SOMEBODY STOPS BEING CLUB STAFF, IN WORDS (Golf Product Lead, 14 Dec 2026).
 *
 * Removed, made a Member or leaving: every organizer and assistant seat they hold on the club's events ends in the same press
 * (`endStaffAccess`), and an event left with no organizer goes to the person pressing, or to whoever a leaver chooses. The
 * screen says it before the press and after it, with the events named, and these are the only words for it.
 */
export interface SeatsHeld {
  /** The club's events they organize or assist on. */
  running: number;
  /** Those with no other organizer, by name. */
  alone: string[];
}

/** Somebody known only by an address is called by all of it. */
const called = (name: string) => (name.includes("@") ? name : firstName(name));
const eventName = (name: string) => name.trim() || "Untitled";

/** Said under "Remove Sam Oake from Hollow Pines?" and "Make Sam Oake a member?". */
export function seatsEndWords(name: string, seats: SeatsHeld): string {
  const who = called(name);
  const n = seats.alone.length;
  const names = seats.alone.map(eventName).join(", ");
  return [
    seats.running > 0 ? `${who} stops running ${seats.running} ${seats.running === 1 ? "event" : "events"}.` : "",
    n === 0
      ? ""
      : seats.running === 1
        ? `It has no other organizer, so you become its organizer: ${names}.`
        : `${n} of them ${n === 1 ? "has" : "have"} no other organizer, so you become ${n === 1 ? "its" : "their"} organizer: ${names}.`,
    `${who} stays a player where entered.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Said after the press: "Sam Oake removed. You now organize zz Medal and zz Cup." */
export function seatsEndedWords(done: string, handedOver: readonly string[]): string {
  return handedOver.length === 0 ? done : `${done} You now organize ${listWords(handedOver.map(eventName))}.`;
}

/** The refusal a leaver meets until they choose, and what the screen says over the choice. */
export function onlyOrganizerWords(alone: readonly string[]): string {
  return `You are the only organizer of ${listWords(alone.map(eventName))}.`;
}

export const CHOOSE_WHO_TAKES_THEM = "Choose who takes them.";
/** Nobody else at the club runs its events, so there is nobody to choose. */
export const NOBODY_TO_TAKE_THEM = "Nobody else runs this club's events yet. Add an Admin first, and they can take them.";
/** Somebody taking away their own role on the club's list: the choice is made where leaving is. */
export const LEAVE_FROM_YOUR_ACCOUNT =
  "Leave from Your account, where you choose who takes them, or make somebody else an organizer there first.";
