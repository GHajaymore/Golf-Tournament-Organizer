/**
 * THE FIGURES OF A TEAM SIDE, AS A SCREEN PRINTS THEM, with a dash for each the card could not work (P44-B1b).
 * One place for the player's Today line and the week sheet's cells, so neither can print a partial figure the board
 * leaves unplaced. Absent flags are known; only `false` is a refusal (`TeamStanding`).
 */
export interface SideFigures {
  gross: number;
  net: number;
  points: number;
  grossKnown?: boolean;
  netKnown?: boolean;
  pointsKnown?: boolean;
}

/** What a side with a hole it has no score on is told once its round is over (`sideHasNoScore`, Rule 3.3c). */
export const SIDE_HAS_NO_SCORE = "No score for the round: your side has a hole with no score.";

const DASH = "—";

/** "90 gross, — net", or "33 points": the player's own line for their side. */
export function sideFiguresWords(side: SideFigures, stableford: boolean): string {
  if (stableford) return `${side.pointsKnown === false ? DASH : side.points} points`;
  return `${side.grossKnown === false ? DASH : side.gross} gross, ${side.netKnown === false ? DASH : side.net} net`;
}

/**
 * WHERE THE PLAYER'S OWN SIDE'S CARD HAS GOT TO, in one line: in with its figures, thru N with the figures so far, or
 * no score for the round. My card said "Your side's card is in" from the first hole, because it asked only whether
 * the side had begun.
 */
export function sideCardWords(
  side: SideFigures & { played: number; cardIn?: boolean; noScore?: boolean },
  stableford: boolean,
): string {
  if (side.noScore) return SIDE_HAS_NO_SCORE;
  return `${side.cardIn ? "Your side's card is in" : `Your side is thru ${side.played}`}: ${sideFiguresWords(side, stableford)}.`;
}

/** The week sheet's gross cell. */
export function sideGrossCell(side: Pick<SideFigures, "gross" | "grossKnown">): number | string {
  return side.grossKnown === false ? DASH : side.gross;
}
