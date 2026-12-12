import type { BoardRules } from "./board-rules";

/**
 * WHO HAS A STROKE SCORE IN A STABLEFORD EVENT (ruling 6, 12 Dec 2026), and so who can be placed for best gross or best
 * net there.
 *
 * A gross or net prize is won on strokes, and strokes are a score only when the ball was holed out at every hole (Rule
 * 3.3c). Stableford lets a player pick up where no point can be scored (Rule 21.1b): the card stands, has its points, and
 * has no gross. The figure recorded for the pick-up is a net double bogey, strokes nobody played, so ranking on it let a
 * card with three pick-ups beat a card holed out to the last green.
 */
export interface StrokeCardForTotal {
  strokes: readonly (number | null)[];
  /** Hole by hole, the answer of `pickedUpHoles`. */
  pickedUp: readonly boolean[];
  /** The holes the round is played over. */
  holes: number;
  /** No more of this card is coming: its round is closed, or the event completed. */
  over: boolean;
}

/**
 * ONE CARD'S GROSS TOTAL, OR NONE. >>> AT THE JOIN WITH GROUP CARDS: this body is `cardGrossTotal(card)` of
 * `domain/card-gross.ts`, the one owner of the rule, and is replaced by that call. <<<
 */
export function grossTotalOf(card: Pick<StrokeCardForTotal, "strokes" | "pickedUp" | "holes">): { total: number; holed: number } | null {
  const played = card.strokes.slice(0, card.holes);
  if (played.some((_, i) => card.pickedUp[i])) return null;
  const holed = played.filter((s): s is number => typeof s === "number" && s > 0);
  return holed.length === 0 ? null : { total: holed.reduce((a, s) => a + s, 0), holed: holed.length };
}

/**
 * Has this player a stroke total over these cards? No, where one of them holds a pick-up, or is over with a hole blank. A
 * card still in play is provisional, as on any board; a card with nothing on it says nothing here (whether a round not
 * played costs the total is `noReturnRound`'s question). An event completed before the line ranked the figures as typed.
 */
export function hasAStrokeTotal(cards: readonly StrokeCardForTotal[], rules: BoardRules): boolean {
  if (rules === "as-published") return true;
  return cards.every((card) => {
    if (!card.strokes.slice(0, card.holes).some((s) => typeof s === "number" && s > 0)) return true;
    const gross = grossTotalOf(card);
    return gross !== null && (!card.over || gross.holed >= card.holes);
  });
}
