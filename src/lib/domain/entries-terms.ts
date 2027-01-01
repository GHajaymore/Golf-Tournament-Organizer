import { formatDeadline, parseDeadlineIso, type EntriesOpen } from "@/lib/registration";
import { closingDayFor } from "./create-answers";

/**
 * THE ENTRIES LINE, CUSTOMISE AND THE FOLDS AFTER PUBLISHING, IN WORDS (S3 of K7, piece E5; the UI/UX Lead's design of 27 Dec 2026,
 * sections 1, 2 D and G, 4 and 5).
 *
 * No rule of the field is here. Whether entries are open is `entriesOpen`'s one answer (`registration.ts`), asked with the CLUB's
 * day; the closing day's standard is `closingDayFor` (`create-answers.ts`). What is here is how the room's one line reads that
 * answer, where the public link is drawn, and which folds a published event has. Held by `__tests__/entries-terms.test.ts`.
 */

/** The line's name to the card. */
export const ENTRIES_ROW = "entries";
export const ENTRIES_LABEL = "Entries";

/** "Open until Fri 15 Jan"; with no day, that there is none; otherwise the rule's own word ("Closed", "Not open", "Opens soon", "Extended"). */
export function entriesAnswer(entries: EntriesOpen, deadline: string, locale?: string): string {
  if (!entries.open || entries.state === "open-extended") return entries.label;
  return parseDeadlineIso(deadline) ? `Open until ${formatDeadline(deadline, locale)}` : "Open, with no closing date";
}

/**
 * Under the answer: where the closing day came from when it is the standard (never claimed for a day of their own), the size of
 * the field, and the rule's sentence whenever entries are anything but plainly open.
 */
export function entriesDetail(entries: EntriesOpen, terms: { deadline: string; startOn: string; capacity: number }): string {
  const closes = parseDeadlineIso(terms.deadline);
  const standard = closes !== "" && terms.startOn !== "" && closes === closingDayFor(terms.startOn, "");
  const field = terms.capacity > 0 ? `field of ${terms.capacity}` : "unlimited field";
  const facts = [standard ? "The day before the first day" : null, field].filter(Boolean).join(" · ");
  return entries.state === "open" ? facts : `${facts}. ${entries.line}`;
}

const CLOSING_DAY_PASSED = "The closing date has passed.";
const NO_CLOSING_DATE = "Entries are open with no closing date.";

/**
 * Is closing entries the room's job now? Its Dock line when it is, else null: entries are open and no day will close them (none
 * was set, or it has gone by and they were kept open). While a closing day is ahead the room only waits.
 */
export function closeIsTheJob(entries: EntriesOpen, deadline: string): string | null {
  if (!entries.open) return null;
  if (entries.state === "open-extended") return CLOSING_DAY_PASSED;
  return parseDeadlineIso(deadline) ? null : NO_CLOSING_DATE;
}

/** What the Dock's press is told to say of a press that did not land. */
export const CLOSE_PRESS = { not: "Entries were not closed", nothingTyped: true };
export const ENTRIES_CLOSED = "Entries closed.";
export const OPEN_PRESS = { not: "Entries were not opened", nothingTyped: true };
export const ENTRIES_OPENED = "Entries are open.";

/**
 * Is Change drawn on the line? Only while something inside can be pressed: the one open-or-close button (any staff; none once the
 * tournament has finished), or the terms (an Organizer, while the field is not fixed). An archived event offers nothing.
 */
export function termsOffered(who: { entries: EntriesOpen; locked: boolean; isAdmin: boolean; archived: boolean }): boolean {
  if (who.archived) return false;
  return who.entries.action !== null || (!who.locked && who.isAdmin);
}

/**
 * WHERE THE PUBLIC LINK IS DRAWN. With nobody in and entries open it stands above Customise, so the walk that copies it from the
 * page gains no press (design, section 5). Once somebody is in, or while the link turns people away, it is inside.
 */
export function linkStandsAbove(room: { nobodyIn: boolean; entries: EntriesOpen; link: string }): boolean {
  return room.nobodyIn && room.entries.open && room.link !== "";
}

export const ENTRIES_CUSTOMISE_HOLDS = "How players get in, the sign-up link, the poster, inviting players";
export const ENTRIES_CUSTOMISE_OPENED = "Change only what you need.";
export const PUBLIC_LINK = "Public sign-up link";

type EntriesFold = "withdrawn" | "ruling" | "changes";

/**
 * The folds under the list, in order. None before publishing. "Withdrawn" only while somebody is withdrawn, and for as long as it
 * is open after the last one is put back: what Put back did is said inside it.
 */
export function foldsAfterPublishing(field: { published: boolean; withdrawn: number; withdrawnOpen: boolean }): EntriesFold[] {
  if (!field.published) return [];
  return field.withdrawn > 0 || field.withdrawnOpen ? ["withdrawn", "ruling", "changes"] : ["ruling", "changes"];
}

export const withdrawnTitle = (count: number): string => `Withdrawn (${count})`;
export const COMMITTEE_RULING = "Committee ruling";
export const RECENT_FIELD_CHANGES = "Recent changes to the field";
export const NO_FIELD_CHANGES = "No entries or withdrawals recorded yet.";
