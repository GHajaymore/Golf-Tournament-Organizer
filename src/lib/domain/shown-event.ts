/**
 * WHICH EVENT A SCREEN IS SHOWING (12 Dec 2026, the break hunt's group B).
 *
 * The open event is ONE cookie for the whole browser. A second tab that opened another event, or an event deleted on another device,
 * moved it under the first tab, and every press there (Launch, Save event, Add to field) acted on whatever the cookie named by then. So
 * each shell writes the event it drew on its own wrapper (`SHOWN_EVENT_ATTRIBUTE`), every server action the browser sends carries it
 * (`SHOWN_EVENT_HEADER`, added in `instrumentation-client.ts`), and the server refuses a press from a screen showing another event
 * (`services/shown-event.ts`). No press was added for anybody, and no caller has to remember to say it.
 *
 * Pure, and read by both halves: no directive, no cookie, no database.
 */

/** On the console's and the player app's wrapper: the event that layout drew, "" where none is open. */
export const SHOWN_EVENT_ATTRIBUTE = "data-shown-event";

/** The same id on a server action's request. Says what the SCREEN shows, never what may be written: access is still the session's. */
export const SHOWN_EVENT_HEADER = "x-shown-event";

/** What a page with no event on it says. Not silence: that is a tab opened before 12 Dec 2026, whose script does not say (`screenShows`). */
export const NO_EVENT_ON_PAGE = "none";

/** Next's own header, on every server action a page's script sends. */
const ACTION_HEADER = "next-action";

/** The refusal's fixed digest: Next blanks a thrown message in production and keeps this, so the error screen can still say why. */
export const OTHER_EVENT_DIGEST = "shown-event-is-not-open";

/**
 * The refusal, the same words at every press. Names no event: the person may have lost access to the one now open or the one shown.
 *
 * NEVER "RELOAD IT AND TRY AGAIN" (19 Dec 2026): the screen still holds what was typed, a reload drops that and draws the OTHER event, so
 * trying again was not possible either. Opening this event again in another tab makes the same press good. Reload is for an event nobody
 * can go back to (deleted, or no longer theirs), after copying.
 */
export const OTHER_EVENT_WORDS =
  "Another event is open in this browser now, so nothing was changed. Open this event again in another tab, then come back here and press it again. If you can no longer open it, copy anything you need from this screen, then reload it.";

/** The same refusal where the press took the whole screen with it (the app's error page): nothing is left to copy, so reload is the way on. */
export const OTHER_EVENT_SCREEN_GONE_WORDS =
  "Another event is open in this browser now, so nothing was changed. Reload this screen to see the event that is open.";

/** Is this thrown value that refusal? By its digest, which is all the browser is given. Next may add its own code after it. */
export function isOtherEventError(e: unknown): boolean {
  const digest = (e as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith(OTHER_EVENT_DIGEST);
}

/**
 * What to say beside a press whose action THREW: that refusal in its own words, or the screen's own sentence for anything else. For a
 * screen with a catch of its own; without it "Check the connection" was said over a press that had arrived and been refused.
 */
export function pressFailure(e: unknown, fallback: string): string {
  return isOtherEventError(e) ? OTHER_EVENT_WORDS : fallback;
}

/**
 * A press from a page older than the app. Kept here and not beside the other failures' words (`press-in-words.ts`): that file asks Next what
 * only a browser may ask, so an action that says this itself cannot import it.
 */
export const oldScreenWords = (not = "Not saved"): string =>
  `${not}. TourneyHQ was updated after you opened this screen. Copy anything you need from it, then reload it and do this again.`;

type Send = typeof fetch;

/** `send`, with the event on screen added to every server action, or that there is none on it. Nothing else is touched. */
export function sayingShownEvent(send: Send, shownEvent: () => string | null): Send {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (!headers.has(ACTION_HEADER)) return send(input, init);
    headers.set(SHOWN_EVENT_HEADER, shownEvent() ?? NO_EVENT_ON_PAGE);
    return send(input, { ...init, headers });
  };
}
