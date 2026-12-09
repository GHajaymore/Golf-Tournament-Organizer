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

const DASH = "—";

/** "90 gross, — net", or "33 points": the player's own line for their side. */
export function sideFiguresWords(side: SideFigures, stableford: boolean): string {
  if (stableford) return `${side.pointsKnown === false ? DASH : side.points} points`;
  return `${side.grossKnown === false ? DASH : side.gross} gross, ${side.netKnown === false ? DASH : side.net} net`;
}

/** The week sheet's gross cell. */
export function sideGrossCell(side: Pick<SideFigures, "gross" | "grossKnown">): number | string {
  return side.grossKnown === false ? DASH : side.gross;
}
