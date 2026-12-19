import { isOtherEventError, OTHER_EVENT_WORDS } from "./shown-event";
import { refusalWords } from "./pending-card";

/**
 * WHY A SCORE WAS NOT TAKEN, said at the hole (S2 and F-1769-3, 12 Dec 2026; every refusal, 19 Dec 2026).
 *
 * A server action's thrown sentence does not survive a production build, so a score refused for a reason a person can fix
 * came back as "Not sent" with nothing beside it (`refusalWords` drops the framework's stand-in, rightly), or worse, as a
 * connection that had dropped. What does survive is the error's `digest`, so that is what a refusal is carried in:
 *
 *   - the tournament has not been published to players yet (`ScoreBeforePublish`, thrown by `requireScoreEntry`);
 *   - another event is open in this browser (`OtherEventOpen`, `domain/shown-event.ts`);
 *   - nobody is signed in (`SignedOutOfScoring`);
 *   - anything else the server refuses ON PURPOSE (`ScoreRefused`): its digest is the sentence itself.
 *
 * Anything else thrown is a fault of ours or a lost answer: it keeps the old rule, its own sentence when it survived and
 * nothing when it did not. A fault's message is never put in a digest: it may name what nobody should read.
 */
export const NOT_PUBLISHED_DIGEST = "score-before-publish";

/** Said by the digest of a refusal thrown with nobody signed in. Its message stays the guards' own "Not authenticated". */
export const SIGNED_OUT_DIGEST = "score-signed-out";

/** What a deliberate refusal's digest opens with; the sentence follows it. */
const REFUSED_DIGEST = "score-refused:";

/**
 * A score, or a signature on a card, refused ON PURPOSE, in a sentence written for the person who pressed. The sentence is its
 * message and its digest, so it arrives in a production build too. Never for a fault, and never round a caught error's message.
 */
export class ScoreRefused extends Error {
  readonly digest: string;
  constructor(words: string) {
    super(words);
    this.digest = REFUSED_DIGEST + words;
  }
}

const digestOf = (e: unknown): string => {
  const digest = (e as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" ? digest : "";
};

/** Next may put a code of its own after a digest ("…@E123"): never part of the sentence. */
const withoutNextsCode = (digest: string): string => digest.replace(/@E\d+$/, "");

export function isNotPublishedError(e: unknown): boolean {
  return digestOf(e).startsWith(NOT_PUBLISHED_DIGEST);
}

/**
 * The sentence for play before publishing. It is the machine's own (`playRefusal`); this file may not ask the machine's old
 * module (`the-tournament-is-asked-one-way`), so `score-refusal.test.ts` holds the two equal instead.
 */
export const NOT_PUBLISHED_WORDS = "This tournament hasn’t been published to players yet, so play hasn’t started. An organizer can publish it from the dashboard.";

/** A guest has no account to sign in to: their player link is their way back. */
export const SIGNED_OUT_WORDS =
  "You are signed out on this device, so nothing was saved. Sign in again, or open your player link again.";

/**
 * The match or side a score names is not in the open event, and the screen shows that event (or did not say). Hedged, because
 * that is all the server may say: which of these it was, and whether the row exists anywhere else, is not for this person.
 */
export const NOT_IN_OPEN_EVENT_WORDS = {
  match:
    "This match is not in the event that is open, so nothing was saved. It may have been deleted or drawn again. Write down what you entered, then reload the screen.",
  side: "This side is not in the event that is open, so nothing was saved. It may have been deleted or drawn again. Write down what you entered, then reload the screen.",
} as const;

/**
 * A round this person cannot reach. ONE sentence whether it was deleted or is simply not theirs: told apart, anybody could ask
 * whether a round exists in a club they have nothing to do with.
 */
export const ROUND_NOT_OPEN_WORDS =
  "This round is not open to you any more, so nothing was saved. It may have been deleted, or you may no longer be in its event. Ask the organizer if that is not right.";

/** Taken out of the field while a phone still held their card. Said only about this person's own entry (`services/left-the-field.ts`). */
export const WITHDRAWN_WORDS =
  "You have been withdrawn from this tournament, so nothing was saved. Speak to the committee if that is not right.";
export const DISQUALIFIED_WORDS =
  "You have been disqualified from this tournament, so nothing was saved. Speak to the committee if that is not right.";

export const leftTheFieldWords = (status: string): string => (status === "disqualified" ? DISQUALIFIED_WORDS : WITHDRAWN_WORDS);

/**
 * The words of a refusal the server made on purpose, or "" for anything else: a lost answer and a fault both say "".
 * For a screen that must tell "the club said no" from "we cannot tell".
 */
export function refusedOnPurpose(e: unknown): string {
  if (isOtherEventError(e)) return OTHER_EVENT_WORDS;
  if (isNotPublishedError(e)) return NOT_PUBLISHED_WORDS;
  const digest = digestOf(e);
  if (digest.startsWith(SIGNED_OUT_DIGEST)) return SIGNED_OUT_WORDS;
  return digest.startsWith(REFUSED_DIGEST) ? withoutNextsCode(digest.slice(REFUSED_DIGEST.length)).trim() : "";
}

/** What to say at the score for any thrown value: the refusal's words, its own sentence when it survived, or "". */
export function scoreRefusalWords(e: unknown): string {
  return refusedOnPurpose(e) || refusalWords(e instanceof Error ? e.message : "");
}

/** The cards a save did not take, each reason said ONCE for everybody it holds of ("Ann, Bea: …"), in the order they were met. */
export function reasonsNotSaved(failed: readonly { who: string; why: string }[]): string[] {
  const whose = new Map<string, string[]>();
  for (const { who, why } of failed) whose.set(why, [...(whose.get(why) ?? []), who]);
  return [...whose].map(([why, who]) => `${who.join(", ")}: ${why}`);
}
