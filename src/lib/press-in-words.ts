import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { noSignal, NO_SIGNAL_PRESS_AGAIN } from "@/lib/domain/pending-card";
import { OTHER_EVENT_WORDS, isOtherEventError } from "@/lib/domain/shown-event";

/**
 * A PRESS THAT FAILS KEEPS THE SCREEN, AND SAYS WHY (H9 F7, 13 Dec 2026; widened 18 Dec from the break hunt's set-up attempts).
 *
 * A server action that THROWS inside a transition takes the whole screen away ("This screen didn't load") with everything typed on
 * it. Actions refuse in words by returning them, so a throw is what is left: no signal, signed out in another tab, the event deleted
 * on another device, or a fault. `inWords` is the ONE place those become words; the caller draws them where it draws any refusal.
 *
 * In production Next blanks a thrown message, so the browser cannot tell signed out from gone. After a failure, and only then, it
 * asks (`/api/press-check`): two yes or no facts.
 *
 * THE ANSWER THAT NEVER CAME BACK IS ITS OWN CASE. The browser reports "never sent" and "sent, and the answer was lost" the same
 * way. Only a phone that had no signal when it was PRESSED is told Not saved: nothing can have left it. Any other lost answer may have
 * been stored, the signal that went while the press was on its way most of all, so it is never called not done.
 *
 * A redirect or a not-found is thrown too, and belongs to Next: it is passed on first, untouched.
 */

/**
 * Why a press failed. After `lost` (the club can be reached), `no-answer` (it cannot) and `unknown`, what was pressed may have been done.
 * `old-screen`: the app was updated under an open screen, so the server no longer knows the press and never ran it.
 */
export type PressFailure = "no-signal" | "signed-out" | "gone" | "other-event" | "old-screen" | "lost" | "no-answer" | "unknown";

/** After this failure the press may have been done all the same, so a screen with words of its own may not call it not done. */
export const mayHaveGoneThrough = (failed: PressFailure | undefined): boolean => failed === "lost" || failed === "no-answer" || failed === "unknown";

export interface PressSays {
  /** What did not happen, as the sentence opens: "Not created". "Not saved" when left out. */
  not?: string;
  /** Nothing was typed for this press (a Delete, a Manage), so nothing is said about keeping it. */
  nothingTyped?: boolean;
  /** The event the press names, where it names one: asked after, so an event deleted elsewhere is said to be gone. */
  event?: string;
  /**
   * The press is accepted whichever event this browser has open (Create, and a row of the Events list). Left out, the person signed
   * out is told to open this event again too: signing in forgets which event was open, and a press from a screen showing another one
   * is refused.
   */
  anyEventOpen?: boolean;
}

const STILL_HERE = " What you entered is still on this screen.";

/** The sentence for each reason. Plain, in the order a person needs it: what did not happen, why, what to do. */
export function pressFailureWords(why: PressFailure, { not = "Not saved", nothingTyped = false, anyEventOpen = false }: PressSays = {}): string {
  const kept = nothingTyped ? "" : STILL_HERE;
  switch (why) {
    case "no-signal":
      return nothingTyped
        ? `${not}, because there is no signal. Press it again when the signal is back.`
        : NO_SIGNAL_PRESS_AGAIN.replace("Not saved", not);
    case "signed-out":
      return `${not}, because you are signed out.${kept} Sign in again in another tab${anyEventOpen ? "" : " and open this event there"}, then come back here and press it again.`;
    case "gone":
      return "The event has already been deleted, or you can no longer open it. Reload the screen to see what is there now.";
    case "other-event":
      return OTHER_EVENT_WORDS;
    case "old-screen":
      return `${not}. TourneyHQ was updated after you opened this screen. Copy anything you need from it, then reload it and do this again.`;
    case "lost":
      return `The connection dropped before the answer came back, so this may already have gone through.${kept} Check in another tab before you press it again.`;
    case "no-answer":
      return `No answer came back, so we cannot tell whether this went through.${kept} When the signal is back, check in another tab before you press it again.`;
    case "unknown":
      return `Something went wrong, and it may not have gone through.${kept} Wait a moment, then press it again.`;
  }
}

/** Where the browser asks, after a failure, what it cannot tell from the error. */
export const PRESS_CHECK = "/api/press-check";
const PRESS_CHECK_PATIENCE_MS = 6000;

type Checked = { signedIn: boolean; reaches: boolean };

/** The club's answer; "unclear" where it answered with something else; null where it could not be reached at all. */
async function askTheClub(event: string | undefined): Promise<Checked | "unclear" | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PRESS_CHECK_PATIENCE_MS);
  try {
    const res = await fetch(event ? `${PRESS_CHECK}?event=${encodeURIComponent(event)}` : PRESS_CHECK, { cache: "no-store", signal: stop.signal });
    if (!res.ok) return "unclear";
    const body = (await res.json()) as Partial<Checked>;
    return typeof body.signedIn === "boolean" ? { signedIn: body.signedIn, reaches: body.reaches === true } : "unclear";
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const offlineNow = () => typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * Why this press failed, asking the club where the error cannot say. `offlineWhenPressed`: whether the phone had no signal BEFORE the
 * press was sent, read by the caller then; after the failure it is too late to know whether anything left the phone.
 */
export async function whyThePressFailed(e: unknown, offlineWhenPressed: boolean, event?: string): Promise<PressFailure> {
  if (unstable_isUnrecognizedActionError(e)) return "old-screen";
  if (offlineWhenPressed && noSignal(e)) return "no-signal";
  // The event now open is another one, and the press named none of its own: the refusal already says all of it.
  if (!event && isOtherEventError(e)) return "other-event";
  const club = offlineNow() ? null : await askTheClub(event);
  // The request itself failed: never sent, or sent and the answer lost. Nobody can say which, so neither is called not done.
  if (noSignal(e)) return club === null ? "no-answer" : "lost";
  if (club && club !== "unclear") {
    if (!club.signedIn) return "signed-out";
    if (event && !club.reaches) return "gone";
  }
  return isOtherEventError(e) ? "other-event" : "unknown";
}

/**
 * Run a press; its answer where it gave one, a refusal in words where it threw. `failed` says which, for a caller that puts words of
 * its own in front. `lock` is never set: a scoped lock is an answer, not a throw.
 *
 * `unknown` and `lost` are written to the browser's console, as the error page wrote them: a fault of our own in a press is one of the two,
 * and would otherwise read as a dropped connection and leave no trace.
 */
export async function inWords<T extends { ok: boolean; error?: string }>(
  fn: () => Promise<T>,
  says: PressSays = {},
): Promise<T | { ok: false; error: string; lock?: undefined; failed: PressFailure }> {
  const offlineWhenPressed = offlineNow();
  try {
    return await fn();
  } catch (e) {
    unstable_rethrow(e);
    const failed = await whyThePressFailed(e, offlineWhenPressed, says.event);
    if (failed === "unknown" || failed === "lost") console.error(e);
    return { ok: false, error: pressFailureWords(failed, says), failed };
  }
}
