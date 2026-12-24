import "server-only";
import {
  NOT_IN_OPEN_EVENT_WORDS,
  NOT_PUBLISHED_DIGEST,
  SIGNED_OUT_DIGEST,
  ScoreRefused,
  refusedOnPurpose,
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

/**
 * What signing or flagging a card ANSWERS when it is refused on purpose (19 Dec 2026): the sentence, returned. Thrown, a production
 * build sent the browser a stand-in and the player read "Couldn't certify that card" with no reason. A fault is thrown on, as it was.
 */
export function refusalAnswer(e: unknown): { ok: false; error: string } {
  const error = refusedOnPurpose(e);
  if (!error) throw e;
  return { ok: false, error };
}

/**
 * The open event holds no such match, or holds it no more. A refusal like any other, and known by its class: a door that keeps a
 * player's own card answers it in its own way (`noMatchHere`, `actions/tournament.ts`), for a match taken down since.
 */
export class NoSuchMatch extends ScoreRefused {
  constructor() {
    super(NOT_IN_OPEN_EVENT_WORDS.match);
    this.name = "NoSuchMatch";
  }
}

/** Why the match or side a score names is not in the open event: another event is open in this browser, or it is gone. */
export async function notInOpenEvent(eventId: string, what: keyof typeof NOT_IN_OPEN_EVENT_WORDS): Promise<Error> {
  return orOtherEvent(eventId, what === "match" ? new NoSuchMatch() : new ScoreRefused(NOT_IN_OPEN_EVENT_WORDS[what]));
}
