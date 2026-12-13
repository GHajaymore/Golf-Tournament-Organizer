/**
 * THE CARD ON THE SCREEN SAYS WHICH ROUND IT WAS DRAWN FOR, AND THE SERVER ASKS (H9 F1, 13 Dec 2026).
 *
 * A save names the round it is for; the holes in it were entered on a card drawn for one round, and a screen that has
 * been drawn again over the top, or a tab left open while another code was typed in the next one, can hold one round's
 * holes and name another's. The cards are keyed to their round so that it cannot happen; this is the second guard, so
 * that a screen which forgets costs a refusal and never a round of scores stored and signed as another.
 *
 * `drawnFor` is kept beside the holes, in state, from the moment the card is drawn: never read from the props at the
 * press, which is the very thing that can have changed.
 */
export type DrawnFor = { stageId: string; playerId: string };

export const DRAWN_FOR_ANOTHER_ROUND =
  "This card is from a different round, so nothing was saved. Open your card again: the scores you saved are on it.";

/** The refusal, or null. A page from before this sends nothing, and is not refused. Anything else that does not match is. */
export function drawnForAnother(drawnFor: unknown, writing: DrawnFor): string | null {
  if (drawnFor === undefined || drawnFor === null) return null;
  const d = drawnFor as Partial<DrawnFor>;
  return d.stageId === writing.stageId && d.playerId === writing.playerId ? null : DRAWN_FOR_ANOTHER_ROUND;
}
