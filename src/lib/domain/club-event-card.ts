import { parseDeadlineIso } from "../deadline";
import { PLAY_WORDS, type PlayPhase } from "./play-day";
import type { TournamentStep } from "./tournament-step";

/**
 * How one tournament reads on a member's list of their club's tournaments.
 *
 * Pure, so every rule here is tested without a database, and derived from the
 * same `registrationStatus` the organizer's screen and the public entry form
 * read — this only decides how to SAY it, never whether entries are open.
 */

/** The coloured band across the top of the card. */
export type EventBand = "entered" | "waiting" | "open" | "soon" | "live" | "finished" | "closed";

export const BAND_LABEL: Record<EventBand, string> = {
  entered: "You’re in",
  waiting: "On the waiting list",
  open: "Open for entries",
  soon: "Opens soon",
  live: "On now",
  finished: "Finished",
  closed: "Entries closed",
};

/**
 * WHAT TO CALL THE BAND, and "Closed" on its own was four situations wearing
 * one word.
 *
 * `closed` is the catch-all: full with no waiting list, past the deadline, shut
 * by the organizer, or never opened to self entry. A member reading "Closed"
 * cannot tell whether to come back later, ask for a place, or give up — and the
 * distinction was never missing from the data. `registrationStatus` has told us
 * which of them it is all along, in seven states, and the band discarded six of
 * them.
 *
 * Ajay, 2026-09-21: "not all tournaments have a waiting list so we may have to
 * use the status label differently — like Registration closed, On the waiting
 * list."
 *
 * So the BAND still decides colour and order — those are about how much the
 * card matters to this member — and the label says WHY the door is shut. TWO
 * words for it, not four, because a member only ever needs to know which of two
 * things to do:
 *
 *     Full             the field is full and nobody is taking names.
 *                      Worth asking about — a place or a waiting list can
 *                      appear, and "closed" is the word that tells somebody not
 *                      to ask.
 *     Entries closed   everything else: past the deadline, stopped by the club,
 *                      or never opened to self entry. Nothing to do but wait
 *                      for the next one, and splitting that into three
 *                      shades of the same answer is detail without a decision
 *                      attached.
 */
export function bandLabelFor(band: EventBand, regState: string, play: PlayPhase | null): string {
  if (band !== "closed") return BAND_LABEL[band];
  // Launched, begun and not played today: the card says where it is. "Entries closed" is what it said before its first day.
  if (play === "between-rounds") return PLAY_WORDS[play];
  if (play === "play-over") return "Play complete";
  return regState === "full" ? "Full" : "Entries closed";
}

/**
 * Which band, in priority order.
 *
 * FINISHED beats everything: a result is what a member opens a finished
 * tournament for, whether or not they played in it. Then ENTERED, then WAITING,
 * because the member's own place is the fact they care about most. Then ON NOW,
 * OPEN, OPENS SOON, and CLOSED for everything else — full with no waiting list,
 * past the deadline, shut by the organizer, or never opened to self entry.
 *
 * WAITING IS ITS OWN BAND, and it was not. `club-events.ts` worked out that the
 * member was on the waiting list, used it to decide they could not enter again,
 * and then never passed it here — so they fell through every branch to CLOSED,
 * the catch-all that means "nothing here for you". The card underneath said
 * "You're on the waiting list — the organizer will confirm your place" while
 * the band above it said the opposite. Reported by Ajay from the player app on
 * 2026-09-21, off his own entry in the Am-Am scramble.
 *
 * It is the collapse #524 fixed one screen along, where `!entered` swept the
 * APPLICANT in with the STRANGER: a waiting-list place is not an entry, and it
 * is emphatically not nothing.
 */
export function eventBand(i: {
  eventStatus: string;
  /** `registrationStatus(...).state`. */
  regState: string;
  canEnter: boolean;
  entered: boolean;
  /** On the list, waiting for the organizer. Not entered, and not nothing. */
  waiting?: boolean;
  /** Whether golf is being played today, for an event launched and not over (`playOfRow`); null for any other. */
  play: PlayPhase | null;
}): EventBand {
  if (i.eventStatus === "completed") return "finished";
  if (i.entered) return "entered";
  if (i.waiting) return "waiting";
  // "On now" is a day of play, never merely launched (the Golf Product Lead, 11 Dec 2026).
  if (i.play === "live") return "live";
  if (i.canEnter) return "open";
  if (i.regState === "not-open-yet") return "soon";
  return "closed";
}

/**
 * The order a member reads the list in: their own first, then what is being
 * played, then what they can enter, what opens next, and last what is shut or
 * over. Within a band the server's order stands (newest first). It was
 * newest-created only, which put a finished tournament at the top of the list
 * and the member's own entry at the bottom — found by looking at it.
 */
// `waiting` sits with `entered`, because both are the member's own standing and
// that is what this list is sorted to put first.
export const BAND_ORDER: readonly EventBand[] = ["entered", "waiting", "live", "open", "soon", "closed", "finished"];

//
// And within the member's own bands, what is being PLAYED comes before what
// has not started — the same rule one level down. "You're in" held five live
// tournaments and one in November, newest-created first, so on medal day the
// November one led the list above the round the member had his card open on.
// Rows without a `when` keep the old order.
export function byBand<T extends { band: EventBand; when?: string }>(rows: readonly T[]): T[] {
  const onNow = (r: T) => (r.when === "now" ? 0 : 1);
  return rows
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        BAND_ORDER.indexOf(a.r.band) - BAND_ORDER.indexOf(b.r.band) || onNow(a.r) - onNow(b.r) || a.i - b.i,
    )
    .map(({ r }) => r);
}

/**
 * Which "When" filter a tournament belongs under — from ITS status, not the
 * band.
 *
 * It was read off the band, and the band puts the member's own standing first:
 * a tournament they are in is `entered` whether it starts in November or is
 * being played today. So every live tournament a member was IN filed under
 * "upcoming", and "On now" listed only the ones they were NOT in. Measured on
 * the seeded club, 2026-09-27: a member in five live tournaments, one of them
 * with his card open at the 12th, chose "On now" and was shown nothing.
 *
 * The band answers "what is this to me"; this answers "when is it", which is a
 * fact about the tournament and the same for everybody.
 */
export function whenOf(eventStatus: string, play: PlayPhase | null): "upcoming" | "now" | "finished" {
  if (eventStatus === "completed" || play === "play-over") return "finished";
  return play === "live" ? "now" : "upcoming";
}

/**
 * WHETHER A MEMBER HAS SOMETHING TO DO WITH IT NOW: he can enter it, is in it or waiting, or it is being played today. Such a
 * card is never behind a season line (`seasonSections` in `club-season.ts`; the Golf Product Lead, 18 Dec 2026). "Opens soon",
 * "Entries closed" and "Finished" do not count. One he withdrew from on this visit does, so the answer to his press stays on
 * the screen.
 */
export function needsMember(
  e: { when: string; band: EventBand; canEnter: boolean; entered: boolean; waiting: boolean },
  withdrewNow: boolean,
): boolean {
  if (withdrewNow) return true;
  if (e.when === "finished") return false;
  return e.canEnter || e.entered || e.waiting || e.band === "live";
}

/** The play answer a card reads from the machine's step: null unless the event is launched (or being played before launch) and not over. */
export function playOfRow(step: Pick<TournamentStep, "journey" | "play"> | null | undefined): PlayPhase | null {
  return step?.journey === "play" ? step.play : null;
}

/** Whole days from `fromIso` to `toIso`, both yyyy-mm-dd. */
function daysBetween(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

function inDays(n: number, what: string): string {
  if (n <= 0) return `${what} today`;
  if (n === 1) return `${what} tomorrow`;
  return `${what} in ${n} days`;
}

/**
 * The line that makes the dates urgent: "Closes in 9 days", "Entries open
 * tomorrow". Only for a date that parses, only for the band it is about, and
 * "" otherwise — a countdown to a date nobody set is worse than none.
 */
export function entryWindowNote(i: { band: EventBand; opens: string; closes: string; today: string }): string {
  if (i.band === "soon") {
    const o = parseDeadlineIso(i.opens);
    return o ? inDays(daysBetween(i.today, o), "Entries open") : "";
  }
  if (i.band === "open") {
    const c = parseDeadlineIso(i.closes);
    if (!c) return "";
    const n = daysBetween(i.today, c);
    // Past the date and still open is the organizer's extension — the band
    // already says Open, so there is no countdown to give.
    return n < 0 ? "" : inDays(n, "Closes");
  }
  return "";
}

/**
 * How far through the entry window today is, 0 to 1 — or null when the window
 * has no two real ends to measure between. Drawn as the bar under the dates.
 */
export function entryProgress(opens: string, closes: string, today: string): number | null {
  const o = parseDeadlineIso(opens);
  const c = parseDeadlineIso(closes);
  if (!o || !c) return null;
  const span = daysBetween(o, c);
  if (span <= 0) return null;
  return Math.min(1, Math.max(0, daysBetween(o, today) / span));
}

/**
 * "18 of 32 places left", "Full — waiting list open", or "" for a field with
 * no limit (capacity 0 or less) — there is no count to give.
 */
export function placesNote(capacity: number, confirmed: number, waitlisting: boolean): string {
  if (capacity <= 0) return "";
  if (waitlisting) return "Full — waiting list open";
  const left = Math.max(0, capacity - confirmed);
  return `${left} of ${capacity} places left`;
}
