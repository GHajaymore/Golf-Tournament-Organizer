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

/**
 * True for a guest too, who has no account to sign in to, and for a guest whose link has ended (turned off, replaced, or their entry
 * gone): they were told to open it again, and it does not open. One withdrawn while the phone held the card hears that instead.
 */
export const SIGNED_OUT_WORDS =
  "You are signed out on this device, or your player link has ended, so nothing was saved. Sign in, or open your player link. If it does not open, speak to the committee.";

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

/**
 * WHAT A SAVE ANSWERS WHEN ITS WRITE THREW (19 Dec 2026): the sentence, and whether the club may hold the card all the same.
 *
 * A match card is stored first and the match worked out from it after, so "there is no course card for this round" came back as a
 * plain no with the card IN. The screen took it for a refusal, and a score put back was never sent. Only a refusal made on purpose is
 * thrown before anything is written; anything else may have come after, and the screen then counts the card as one the club may hold
 * (`notOkAnswer`, `domain/club-card.ts`).
 */
export function notTaken(e: unknown, otherwise: string): { ok: false; error: string; mayHold?: true } {
  const error = (e instanceof Error && e.message) || otherwise;
  return refusedOnPurpose(e) ? { ok: false, error } : { ok: false, error, mayHold: true };
}

/** What to say at the score for any thrown value: the refusal's words, its own sentence when it survived, or "". */
export function scoreRefusalWords(e: unknown): string {
  return refusedOnPurpose(e) || refusalWords(e instanceof Error ? e.message : "");
}

/** The button under a Score entry card that sends everything on it the club does not hold (`NotSavedYet`). */
export const SAVE_THEM_NOW = "Save them now";
/** The button under a match kept on a phone, drawn while the last send was refused (`MatchKeeper`). */
export const TRY_SAVING_AGAIN = "Try saving again";
/** Said of a press that failed for no reason the app knows. */
export const CANNOT_TELL_WHY = "Not saved, and the app cannot tell why. Press it again.";
/** Said of a Clear whose answer never came. It may have cleared, and somebody may have scored the match since: never "press again". */
export const CLEAR_ANSWER_LOST = "We cannot tell whether that match was cleared. Reload to see what the club holds before you press Clear again.";

/**
 * A REFUSAL'S WORDS WITH WHAT TO DO NAMED, where "press it again" is the wrong advice (19 Dec 2026).
 *
 * A tapped match hole is a SWITCH: the refused hole is still pressed on the screen, so pressing it again took it OFF, the card went to
 * the club with that hole blank, and the screen said Saved. A scorer lost the hole by doing what the sentence said. So a hole names the
 * button that sends the whole card, and a list that has gone back to the club's answer says to choose again.
 */
export const doing = (words: string, what: string): string =>
  words.replace(/press it again/gi, (said) => (said[0] === "P" ? what[0].toUpperCase() + what.slice(1) : what));

/**
 * WHAT A FAILED SAVE ON SCORE ENTRY SAYS, IN EVERY STATE OF ITS SCREEN (19 Dec 2026).
 *
 * The words are worked out where they are drawn, not when the save failed: the scorer taps on, and a sentence that named
 * "Save them now" stayed up after the button had gone, because the hole was taken off again or a later tap took the whole card.
 * So the words and the button ask the same thing.
 *
 *   `raw`      what the save was told, with "press it again" where it says so
 *   `press`    the button on the screen that sends it again, or null where nothing is waiting to be sent
 *   `settled`  said after it where nothing is: what the card on the screen is, so nobody looks for the button
 *
 * A reason that names no press (a match changed elsewhere, a person signed out) stands as it was given.
 */
export function failedSaveWords(raw: string, press: string | null, settled: string): string {
  const said = raw || CANNOT_TELL_WHY;
  if (press !== null) return doing(said, press);
  const without = doing(said, "go on scoring");
  return without === said ? said : `${without} ${settled}`;
}

/** The cards a save did not take, each reason said ONCE for everybody it holds of ("Ann, Bea: …"), in the order they were met. */
export function reasonsNotSaved(failed: readonly { who: string; why: string }[]): string[] {
  const whose = new Map<string, string[]>();
  for (const { who, why } of failed) whose.set(why, [...(whose.get(why) ?? []), who]);
  return [...whose].map(([why, who]) => `${who.join(", ")}: ${why}`);
}
