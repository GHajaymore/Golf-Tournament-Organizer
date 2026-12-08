/**
 * DID THIS PLAYER START THIS ROUND? One answer, asked here and nowhere else
 * (the Golf Pro's rulings of 8 Dec 2026, "second-cut" and "started-mark").
 *
 * A player started a round when a hole of their card for it is entered, OR the
 * committee has marked the card NR ("no return": started, no card came back).
 * A card with holes already proves the start; the only starter the app cannot
 * see is one with a BLANK card, and a blank card of a starter is a no-return by
 * definition — so NR is the mark, not a separate "started" flag. A blank card
 * with no mark, or no card at all, means "did not start".
 *
 * A percentage cut is sized on the players who started (FV5), so this is the
 * question both cuts ask of the first round of their phase (`cut-base.ts`).
 *
 * The mark is written only by `services/no-return.ts` and read only here:
 * `no-return-has-one-reader.test.ts` refuses a second reader.
 */

/** A card as "started" reads it. BOTH fields required, so no caller can forget the mark. */
export interface StartCard {
  /** JSON array of per-hole gross strokes (number | null). */
  strokes: string;
  /** When the committee marked it NR; null = no mark. */
  noReturnAt: Date | string | null;
}

/**
 * How many holes of a card hold anything. A hole is entered when it is not
 * null — the test `hasAnyHole` has always made of a card and a match's holes
 * (services/tournament.ts calls this), so a cut counts starters exactly as it
 * did before the mark existed. Anything unreadable has none.
 */
export function holesEntered(strokesJson: string): number {
  try {
    const holes = JSON.parse(strokesJson) as unknown;
    return Array.isArray(holes) ? holes.filter((h) => h !== null).length : 0;
  } catch {
    return 0;
  }
}

/** Whether any hole of a card (or a match's holes) is entered. */
export function anyHoleEntered(strokesJson: string): boolean {
  return holesEntered(strokesJson) > 0;
}

/**
 * A card that cannot carry the mark (a match's stroke card): started only by
 * its holes. So the field is never spelled outside this file.
 */
export function withoutMark<T extends { strokes: string }>(card: T): T & StartCard {
  return { ...card, noReturnAt: null };
}

/** Whether the committee has marked this card NR. */
function markedNoReturn(card: StartCard): boolean {
  return card.noReturnAt !== null && card.noReturnAt !== undefined && card.noReturnAt !== "";
}

/**
 * THE ONE "STARTED THE ROUND" PREDICATE: a hole entered, or marked NR.
 * No card at all is "did not start".
 */
export function startedTheRound(card: StartCard | null | undefined): boolean {
  if (!card) return false;
  return anyHoleEntered(card.strokes) || markedNoReturn(card);
}

/**
 * Whether the results sheet reads "NR" for this card: marked, and not every
 * hole entered. A complete card is a returned card (ruling 2), so a mark on a
 * card that later comes back whole stops reading NR with no writer clearing it.
 */
export function isNoReturn(card: StartCard, holes: number): boolean {
  return markedNoReturn(card) && holesEntered(card.strokes) < holes;
}

/**
 * Why a card may NOT be marked NR, in words, or null when it may (ruling 2):
 * a blank, missing or incomplete card that the committee has not approved.
 * An approved card is a result; a complete card is a returned card, which the
 * committee approves or disqualifies through the existing paths.
 */
export function noReturnRefusal(card: { status: string; strokes: string } | null | undefined, holes: number): string | null {
  if (!card) return null;
  if (card.status === "approved") return "That card has been approved, so it was returned. Reopen it first if it is wrong.";
  if (holesEntered(card.strokes) >= holes) return "Every hole of that card is entered, so it was returned. Approve it, or disqualify the player.";
  return null;
}
