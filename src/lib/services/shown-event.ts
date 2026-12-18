import "server-only";
import { getSession, type Session } from "@/lib/auth";
import { OTHER_EVENT_DIGEST, OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import { screenShows } from "./shown-event-header";

/** What a press from a screen showing another event is refused with. Its digest survives a production build; its message does not. */
export class OtherEventOpen extends Error {
  digest = OTHER_EVENT_DIGEST;
  constructor() {
    super(OTHER_EVENT_WORDS);
  }
}

/** `sessionOnScreen` for a door that answers in words: the refusal comes back to be shown beside the press, never thrown. */
export async function sessionOrRefusal(): Promise<{ session: Session | null } | { refused: string }> {
  try {
    return { session: await sessionOnScreen() };
  } catch (e) {
    if (e instanceof OtherEventOpen) return { refused: e.message };
    throw e;
  }
}

/**
 * THE SESSION FOR AN ORGANIZER'S PRESS: `getSession`, refused when the event it resolves to is not the one the screen shows.
 *
 * ONE RULE, ONE PLACE: every organizer action that writes takes its session here, through its file's own gate, and never from a bare
 * `getSession()`. `every-press-says-its-event.test.ts` reads every action and fails for a new one that does not ask. Asked BEFORE the
 * role, so somebody whose screen is out of date is told that, not that they are no organizer. No session is still the caller's to answer.
 *
 * The club's own screens ask too: which club they change is worked out from the open event, so the same two tabs changed another club's.
 */
export async function sessionOnScreen(): Promise<Session | null> {
  const session = await getSession();
  if (session && !(await screenShows(session.eventId))) throw new OtherEventOpen();
  return session;
}
