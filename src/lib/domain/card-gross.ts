/**
 * A CARD'S GROSS TOTAL, OR NONE (golf ruling 6, 12 Dec 2026): the one answer.
 *
 * A gross total is a stroke play score, and a stroke play score is the strokes of a ball HOLED OUT on every hole (Rule
 * 3.3c). A player who picked up did not finish that hole, so the card has no gross total, whatever figure is written
 * there: in Stableford a pick-up is recorded as net double bogey so that the card is complete and the hole is worth
 * nothing (Rule 21.1b), and that figure is a figure, not strokes anybody played. The card still has its points.
 *
 *   picked up on any hole ...... null. Never the sum with that hole left out, and never with the recorded figure in it.
 *   nothing holed yet .......... null. There is no total of no holes.
 *   otherwise .................. the strokes of the holes holed, and how many those are.
 *
 * `holed` goes with the total because a total of fourteen holes is not a score to set beside one of eighteen: whether a
 * card that stopped short holds a place or wins a pot is each reader's own question, and it cannot be asked of a bare sum.
 *
 * `pickedUp` is REQUIRED and is the answer of `pickUpsOf` (`pickedUpHoles`, `cardPickUps`), or of a side's card
 * (`TeamScorecard.pickedUp`). Never worked out here from a figure: a holed 7 and a pick-up recorded as 7 are two
 * different cards (`pick-up-mark.ts`).
 */
export interface CardGross {
  total: number;
  /** How many holes that is the strokes of. Short of the round, the card is not finished. */
  holed: number;
}

export function cardGrossTotal(card: {
  strokes: readonly (number | null)[];
  pickedUp: readonly boolean[];
  /** The holes the round is played over: nothing past them is on the card. */
  holes: number;
}): CardGross | null {
  let total = 0;
  let holed = 0;
  for (let i = 0; i < card.holes; i += 1) {
    if (card.pickedUp[i] === true) return null;
    const s = card.strokes[i];
    if (typeof s !== "number" || s <= 0) continue;
    total += s;
    holed += 1;
  }
  return holed === 0 ? null : { total, holed };
}
