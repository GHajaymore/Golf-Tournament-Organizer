import "server-only";
import {
  NOT_IN_OPEN_EVENT_WORDS,
  NOT_PUBLISHED_DIGEST,
  SIGNED_OUT_DIGEST,
  ScoreRefused,
} from "@/lib/domain/score-refusal";
import { OtherEventOpen } from "./shown-event";
import { screenShows } from "./shown-event-header";

/**
 * A score pressed before the tournament was published to players. Its digest survives a production build, its message does not, so
 * the scoring screen can say why (`scoreRefusalWords`) instead of leaving "Not sent" bare.
 */
export class ScoreBeforePublish extends Error {
  digest = NOT_PUBLISHED_DIGEST;
}

/** Scoring with nobody signed in. The message is every other gate's; the words a person reads are `SIGNED_OUT_WORDS`. */
export class SignedOutOfScoring extends Error {
  digest = SIGNED_OUT_DIGEST;
  constructor() {
    super("Not authenticated");
  }
}

/**
 * `refusal`, unless the screen it came from shows ANOTHER event than the open one: then the open event's own reason (not published,
 * completed, scores kept by staff) is about an event this person is not looking at, and the true reason is the other tab.
 *
 * ASKED ONLY ONCE SOMETHING IS BEING REFUSED. Asked up front it would refuse a card kept offline (`every-press-says-its-event.test.ts`).
 * It compares two ids the browser and the session already hold, and reads nothing about the event on screen, so it tells nobody
 * whether that event, or the match named in it, exists.
 */
export async function orOtherEvent(eventId: string, refusal: Error): Promise<Error> {
  return (await screenShows(eventId)) ? refusal : new OtherEventOpen();
}

/** Why the match or side a score names is not in the open event: another event is open in this browser, or it is gone. */
export async function notInOpenEvent(eventId: string, what: keyof typeof NOT_IN_OPEN_EVENT_WORDS): Promise<Error> {
  return orOtherEvent(eventId, new ScoreRefused(NOT_IN_OPEN_EVENT_WORDS[what]));
}
