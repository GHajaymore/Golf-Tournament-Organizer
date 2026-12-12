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

/** Next's own header, on every server action a page's script sends. */
const ACTION_HEADER = "next-action";

/** The refusal's fixed digest: Next blanks a thrown message in production and keeps this, so the error screen can still say why. */
export const OTHER_EVENT_DIGEST = "shown-event-is-not-open";

/** The refusal, the same words at every press. Names no event: the person may have lost access to the one now open or the one shown. */
export const OTHER_EVENT_WORDS =
  "This screen is out of date. Reload it and try again. Another event is open in this browser now, so nothing was changed.";

/** Is this thrown value that refusal? By its digest, which is all the browser is given. Next may add its own code after it. */
export function isOtherEventError(e: unknown): boolean {
  const digest = (e as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith(OTHER_EVENT_DIGEST);
}

type Send = typeof fetch;

/** `send`, with the event on screen added to every server action. Nothing else is touched, and a page with no marker adds nothing. */
export function sayingShownEvent(send: Send, shownEvent: () => string | null): Send {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (!headers.has(ACTION_HEADER)) return send(input, init);
    const shown = shownEvent();
    if (shown === null) return send(input, init);
    headers.set(SHOWN_EVENT_HEADER, shown);
    return send(input, { ...init, headers });
  };
}
