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

/**
 * THE HOLES A LIVE TOTAL LEAVES OUT, said beside it (`TeamStanding.notCounted`, ruling 3, 12 Dec 2026): the side has no
 * score there yet, so the figures are the other holes'. Empty when there are none, and once the side has no score for the
 * round at all, which says more.
 */
export function holesNotCountedWords(side: { notCounted?: readonly number[]; noScore?: boolean }): string {
  const holes = side.notCounted ?? [];
  if (holes.length === 0 || side.noScore) return "";
  if (holes.length === 1) return `Hole ${holes[0]} has no score for the side yet and is not counted.`;
  return `Holes ${holes.slice(0, -1).join(", ")} and ${holes[holes.length - 1]} have no score for the side yet and are not counted.`;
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
  side: SideFigures & { played: number; cardIn?: boolean; noScore?: boolean; notCounted?: readonly number[] },
  stableford: boolean,
): string {
  if (side.noScore) return SIDE_HAS_NO_SCORE;
  const where = side.cardIn ? "Your side's card is in" : `Your side is thru ${side.played}`;
  return [`${where}: ${sideFiguresWords(side, stableford)}.`, holesNotCountedWords(side)].filter(Boolean).join(" ");
}

/** The week sheet's gross cell. */
export function sideGrossCell(side: Pick<SideFigures, "gross" | "grossKnown">): number | string {
  return side.grossKnown === false ? DASH : side.gross;
}
