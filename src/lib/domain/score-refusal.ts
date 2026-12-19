import { isOtherEventError, OTHER_EVENT_WORDS } from "./shown-event";
import { refusalWords } from "./pending-card";

/**
 * WHY A SCORE WAS NOT TAKEN, said at the hole (S2 and F-1769-3, 12 Dec 2026).
 *
 * A server action's thrown sentence does not survive a production build, so a score refused for a reason a person can fix
 * came back as "Not sent" with nothing beside it (`refusalWords` drops the framework's stand-in, rightly). What does survive
 * is the error's `digest`. So each refusal worth saying carries a fixed digest, and the words live HERE, on the browser's side:
 *
 *   - the tournament has not been published to players yet (`ScoreBeforePublish`, thrown by `requireScoreEntry`);
 *   - another event is open in this browser (`OtherEventOpen`, `domain/shown-event.ts`).
 *
 * Anything else keeps the old rule: its own sentence when it survived, nothing when it did not.
 */
export const NOT_PUBLISHED_DIGEST = "score-before-publish";

export function isNotPublishedError(e: unknown): boolean {
  const digest = (e as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith(NOT_PUBLISHED_DIGEST);
}

/**
 * The sentence for play before publishing. It is the machine's own (`playRefusal`); this file may not ask the machine's old
 * module (`the-tournament-is-asked-one-way`), so `score-refusal.test.ts` holds the two equal instead.
 */
export const NOT_PUBLISHED_WORDS = "This tournament hasn’t been published to players yet, so play hasn’t started. An organizer can publish it from the dashboard.";

export function scoreRefusalWords(e: unknown): string {
  if (isOtherEventError(e)) return OTHER_EVENT_WORDS;
  if (isNotPublishedError(e)) return NOT_PUBLISHED_WORDS;
  return refusalWords(e instanceof Error ? e.message : "");
}
