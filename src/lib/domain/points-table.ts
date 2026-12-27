import type { PointsTable } from "./card-points";
import { boardKind } from "../formats";
import { isStablefordRound } from "./week-basis";

/*
 * WHICH TABLE A ROUND IS ON is asked of its format, and the list of formats is long. Here and not beside the counting (26 Dec 2026): a
 * player's card is handed its table by the server and only counts on it, and it was carrying the whole list.
 */

/**
 * The Stableford table a round is scored on, or null where it is not won on
 * points: a round the board scores on points (`isStablefordRound`, so a legacy
 * Stroke Play round stored on a "stableford" basis too), on the table its
 * format names.
 */
export function pointsTableOf(scoringBasis: string | null | undefined, format: string | null | undefined): PointsTable | null {
  if (boardKind(format) === "modified-stableford") return "modified";
  return isStablefordRound(scoringBasis, format) ? "standard" : null;
}

/** Whether a round's card offers a Stableford pick-up: either table (Golf Pro, 8 Dec 2026). */
export function offersPickUp(scoringBasis: string | null | undefined, format: string | null | undefined): boolean {
  return pointsTableOf(scoringBasis, format) !== null;
}
