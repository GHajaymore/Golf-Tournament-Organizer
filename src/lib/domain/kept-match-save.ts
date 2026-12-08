import { matchIsSettledAtClub } from "./pending-card";
import type { HoleResult } from "./types";

/**
 * A PHONE'S MATCH CARD DOES NOT SEND ITSELF OVER A MATCH THE CLUB HAS SETTLED (QA gate on #1554, 7-8 Dec 2026, TOP).
 *
 * The tap card (`MatchKeeper`: `/me/match`, the round code's `/play`, the cup's Score entry) keeps every tap on the
 * phone and sends it by itself: a moment after the tap, again when the signal returns, and again when the card is
 * opened later and finds a copy left on the phone. Its save names no starting card, and the server used to refuse
 * such a save only over a STORED "confirmed". Over a match the committee had disputed, a side had conceded, the
 * clock had signed off (auto-confirmed) or the club's card had already decided, it wrote: back to pending, the
 * signatures wiped and, outside a cup, the concession cleared, with nobody pressing anything.
 *
 * So a tap-card save is refused at the sink (`saveMatchHoles`, `savePlayMatchHoles`) whenever the club's copy is
 * settled (`matchIsSettledAtClub`, the one rule; asked here, never copied) UNLESS the person pressed it on a card
 * that was already settled when it was drawn (`pressedOnSettled`): the committee or a player correcting a finished
 * match on purpose, which is how a card is put right before it is signed off. The phone says that only for a tap
 * made on such a card; a resend, a retry after no signal, a page from before this and a bare request do not, and
 * are refused. The flag can only let through what a press always could: it never widens a door. And since QA gate
 * 1575/1578 a PLAYER's press no longer undoes a dispute, a concession or a sign-off by the clock either; the staff card
 * (`ScoreEntryClient`) sends the same flag, so its retries are held at this sink too.
 *
 * `status` is the EFFECTIVE status (`effectiveScoreStatus` under the tournament's approval setting), so a result
 * signed off by the clock is held like one signed off by a person; `holes` is the club's card as stored.
 */
export const KEPT_MATCH_SETTLED_REFUSAL = "The club already has this match finished, conceded, signed off or disputed.";

/** How a tap card says a save was pressed. Anything but `{ pressedOnSettled: true }` reads as not pressed so. */
export interface KeptMatchSaveHow {
  /** The person tapped this on a card that was already settled when it was drawn, or already over on the screen. */
  pressedOnSettled?: boolean;
}

/** Read at the boundary: a "use server" argument is whatever was posted. */
export function pressedOnSettled(how: unknown): boolean {
  return typeof how === "object" && how !== null && (how as KeptMatchSaveHow).pressedOnSettled === true;
}

/**
 * The refusal in words, or null when the save may be written. Asked by every match-holes writer, anchored or not.
 *
 *   not pressed on a settled card    refused over ANY settled match: a resend, a retry, a kept copy (both cards)
 *   pressed, by a PLAYER             refused over a match a person or the clock settled — disputed, conceded, signed
 *                                    off, auto-confirmed. Only a card that is merely FINISHED (the closeout on it,
 *                                    awaiting approval) may be corrected from a phone. "The committee resolves that,
 *                                    not a phone" (QA gate 1575/1578, 8 Dec 2026, TOP finding 2).
 *   pressed, by STAFF                the committee resolving a dispute or putting a concession right on Score entry:
 *                                    nothing added here (a stored "confirmed" is refused where it always was).
 *
 * "Settled by a person or the clock" is the same rule asked of no holes (`matchIsSettledAtClub(status, forfeitedBy,
 * [], …)`): with nothing on the card, only the status and the concession can settle it. Never a second list.
 */
export function keptMatchSaveRefusal(
  club: { status: string; forfeitedBy: string | null | undefined; holes: ReadonlyArray<HoleResult | null>; holeCount: number },
  how: unknown,
  by: "player" | "staff",
): string | null {
  if (!matchIsSettledAtClub(club.status, club.forfeitedBy, club.holes, club.holeCount)) return null;
  if (!pressedOnSettled(how)) return KEPT_MATCH_SETTLED_REFUSAL;
  if (by === "staff") return null;
  return settledByPersonOrClock(club.status, club.forfeitedBy) ? KEPT_MATCH_SETTLED_REFUSAL : null;
}

/**
 * Settled by a PERSON or the CLOCK — disputed, conceded, signed off, auto-confirmed — whatever the card says: the
 * one rule (`matchIsSettledAtClub`) asked of no holes. What no player's write may undo, by any door: the holes, the
 * "Final result", the stroke card (`mayWriteMatch`, Security Lead on #1578, 8 Dec 2026). `status` is EFFECTIVE.
 */
export function settledByPersonOrClock(status: string, forfeitedBy: string | null | undefined): boolean {
  return matchIsSettledAtClub(status, forfeitedBy, [], 1);
}

/** Who is writing, for `keptMatchSaveRefusal`: anybody signed in as a player, or a round code, is a player. */
export function writerKind(role: string | null | undefined): "player" | "staff" {
  return role === "admin" || role === "assistant" ? "staff" : "player";
}
