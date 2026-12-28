import { holeNumber } from "./hole-number";
import { sawThisResult, type MatchStands, type SeenResult } from "./match-started-from";
import type { HoleResult } from "./types";

/**
 * A DESK THAT HAD NOT SEEN THE CONFIRMATION IS ASKED FIRST (Golf Product Lead, 27 Dec 2026).
 *
 * A confirmation is somebody's word on the whole card. Whoever has seen it may change it, and it must then be given again. Whoever
 * has not seen it never goes over it unasked. Desk one drew a match; desk two confirmed it; desk one gave hole 7, and the
 * confirmation came off with nobody told, least of all whoever gave it.
 *
 *  1. Every desk save of a match's holes or its Final result says which confirmation its page has shown (`ConfirmationSeen`): the
 *     result it showed as Confirmed, or the one its person has just been asked about. A page that has shown none says nothing.
 *  2. Over a confirmed match, a save that would change it and does not name that confirmation writes NOTHING. The answer says who
 *     confirmed it, the result, and each hole that differs (`ConfirmedUnseen`), and the desk is asked: Keep the confirmed result,
 *     or Change it. Only a yes sends it again, and the yes is for the confirmation named: another is asked about in its turn.
 *  3. A desk whose page shows Confirmed has seen it, and is not asked. Either way the change leaves one line in Recent changes
 *     (`confirmationOffWords`), as Reopen does, so whoever confirmed it can be told.
 *
 * A result that confirmed itself after its day is nobody's press, and is not asked about. A player's save is refused over a
 * confirmed match before it comes here (`mayWriteMatch`).
 *
 * Pure. The doors are `saveMatchHoles` and `applyMatchResult`; what they ask of the row is `services/confirmation-seen.ts`.
 */
export interface ConfirmationSeen extends SeenResult {
  /** Who gave it, where the page was told: the yes to the question says so, and is for that one. */
  by?: string;
}

/** What a desk is asked, line by line, as the box prints it. `by` and `seen` go back with the yes. */
export interface ConfirmedUnseen {
  by: string;
  seen: SeenResult;
  said: string[];
}

/**
 * WHO IS ASKED: the desk, which is the organizer and an assistant, at both doors by this one test. Nobody else is told who
 * confirmed a match; a player's save over a confirmed match is refused before it comes here.
 */
export const deskIsAsked = (role: string): boolean => role === "admin" || role === "assistant";

/** Whether a save named the confirmation that stands. Whatever was posted: what is no result names none. */
export function sawTheConfirmation(says: unknown, row: Pick<MatchStands, "holes" | "forfeitedBy"> & { confirmedBy: string }): boolean {
  if (!sawThisResult(says, row)) return false;
  const { by } = says as { by?: unknown };
  return by === undefined || by === row.confirmedBy;
}

/** The first line, and what the save is answered where no box is drawn. `result`: what stands, in words, or null. */
export function confirmedSinceWords(by: string, result: string | null): string {
  return `This match was confirmed${by ? ` by ${by}` : ""} after you opened it.${result ? ` The result: ${result}.` : ""} Nothing was saved.`;
}
export const CHANGING_TAKES_THE_CONFIRMATION_OFF = "Changing it takes the confirmation off, and the match has to be confirmed again. Change it?";
export const KEEP_THE_CONFIRMED_RESULT = "Keep the confirmed result";
export const CHANGE_THE_CONFIRMED_RESULT = "Change it";

const holeSaid = (h: HoleResult, names: { a: string; b: string }): string => (h === "A" ? `${names.a} won` : h === "B" ? `${names.b} won` : h === "H" ? "Halved" : "No result");

/** One line for each hole the save would change: "Hole 7. Confirmed: Halved. Entered here: Ben won." */
export function holesChangedLines(
  confirmed: readonly HoleResult[],
  entered: readonly HoleResult[],
  firstHole: number,
  names: { a: string; b: string },
): string[] {
  const lines: string[] = [];
  const holes = Math.max(confirmed.length, entered.length);
  for (let i = 0; i < holes; i += 1) {
    const was = confirmed[i] ?? null;
    const now = entered[i] ?? null;
    if (was !== now) lines.push(`Hole ${holeNumber(i, firstHole)}. Confirmed: ${holeSaid(was, names)}. Entered here: ${holeSaid(now, names)}.`);
  }
  return lines;
}

/** The same for a Final result entered over it: "Confirmed: Ann won 3&2. Entered here: Ben won 1 up." */
export const resultChangedLine = (confirmed: string | null, entered: string): string => `Confirmed: ${confirmed ?? "no result"}. Entered here: ${entered}.`;

/** The holes a save changed, in words: "hole 7", "holes 7 and 8", "holes 7, 8 and 9". */
export function holesInWords(confirmed: readonly HoleResult[], entered: readonly HoleResult[], firstHole: number): string {
  const at: number[] = [];
  const holes = Math.max(confirmed.length, entered.length);
  for (let i = 0; i < holes; i += 1) if ((confirmed[i] ?? null) !== (entered[i] ?? null)) at.push(holeNumber(i, firstHole));
  if (at.length === 0) return "the card";
  if (at.length === 1) return `hole ${at[0]}`;
  return `holes ${at.slice(0, -1).join(", ")} and ${at[at.length - 1]}`;
}

/**
 * THE LINE IN RECENT CHANGES, whichever desk did it: "Ann v Ben: hole 7 changed by Dan. The match was confirmed by Cat and has to be
 * confirmed again." `what`: the holes (`holesInWords`), or "the result" for a Final result.
 */
export function confirmationOffWords(input: { match: string; what: string; who: string; by: string }): string {
  const { match, what, who, by } = input;
  return `${match}: ${what} changed by ${who}. The match was confirmed${by ? ` by ${by}` : ""} and has to be confirmed again.`;
}
/** Its action in the record: a change to a result (`domain/change-kind.ts`). */
export const CONFIRMATION_OFF_ACTION = "match.confirmation-off";
