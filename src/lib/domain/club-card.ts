import { notAtTheClub, readInDoubt, type KeptCell } from "@/lib/domain/kept-typing";
import { MAX_STARTING_CARDS } from "@/lib/domain/pending-card";
import { refusedOnPurpose } from "@/lib/domain/score-refusal";

/**
 * WHAT A SCORE CARD KNOWS THE CLUB HAS (19 Dec 2026): the one rule for every card that sends scores.
 *
 * Each card compared a figure with what the club last SAID. So a 5 that was stored with its answer lost, and the 4 then put
 * back, read as nothing to send: the card showed 4, the club kept 5, and nobody was told. It was cured on one screen and left
 * on four, because each had a comparison of its own. A card now says only what happened to it:
 *
 *   clubHolds     the club's card is known: drawn with the page, read back after a save, or the one a person chose
 *   cardSent      a save goes. From here until it is answered the club may hold it
 *   cardAnswered  taken (the card it read back), refused (nothing was written), or lost (it may hold it still). An answer that
 *                 was not ok is one of the last two, and the server says which (`notOkAnswer`)
 *
 * and asks `cardToSend` what is waiting and what a save names as read. A hole the club may have changed is always waiting,
 * so it is always sent, and the screen never calls it saved. One the club says somebody else changed is put to the person.
 */
export interface ClubCard<C extends KeptCell> {
  /** The card as the club last said it held it. */
  readonly read: readonly (C | null)[];
  /** The cards sent and not answered, oldest first: the club may hold any of them. */
  readonly unanswered: readonly (readonly (C | null)[])[];
}

/** What a save came to. */
export type CardAnswer<C extends KeptCell> = { is: "taken"; stored: readonly (C | null)[] } | { is: "refused" } | { is: "lost" };

export const clubHolds = <C extends KeptCell>(read: readonly (C | null)[]): ClubCard<C> => ({ read, unanswered: [] });

/** A save goes. `sent` is kept as the thing itself, so `cardAnswered` is handed the same one back. */
export const cardSent = <C extends KeptCell>(club: ClubCard<C>, sent: readonly (C | null)[]): ClubCard<C> => ({
  read: club.read,
  unanswered: [...club.unanswered, sent].slice(-MAX_STARTING_CARDS),
});

/**
 * Taken, it answers for every card sent before it too. Refused, that ONE SENDING is not at the club; an older one may be, the same
 * card sent before it and never answered among them. Lost, nothing is known.
 */
export function cardAnswered<C extends KeptCell>(club: ClubCard<C>, sent: readonly (C | null)[], answer: CardAnswer<C>): ClubCard<C> {
  if (answer.is === "lost") return club;
  if (answer.is === "refused") {
    const last = club.unanswered.lastIndexOf(sent);
    return { read: club.read, unanswered: club.unanswered.filter((_, i) => i !== last) };
  }
  return { read: answer.stored, unanswered: club.unanswered.slice(club.unanswered.lastIndexOf(sent) + 1) };
}

/** A save answered "not ok": nothing was written; or the club may hold it, where the server says it failed once the card was in (`notTaken`). */
export const notOkAnswer = (res: { mayHold?: boolean }): { is: "refused" } | { is: "lost" } => ({ is: res.mayHold === true ? "lost" : "refused" });

/** A save that threw: refused in words, nothing was written; anything else is an answer that never came. */
export const thrownAnswer = (e: unknown): { is: "refused" } | { is: "lost" } => ({ is: refusedOnPurpose(e) ? "refused" : "lost" });

/**
 * THIS CARD AGAINST THE CLUB'S: what a save names as read, and the holes waiting to go. Both come from here and from the one
 * card on the screen, so a card cannot name as read a score it never showed (a side drawn late was wiped that way).
 */
export function cardToSend<C extends KeptCell>(now: readonly (C | null)[], club: ClubCard<C>): { read: (C | null)[]; waits: number[] } {
  const read = readInDoubt<C>(now, club.read, club.unanswered);
  return { read, waits: notAtTheClub<C | null>(now, read) };
}
