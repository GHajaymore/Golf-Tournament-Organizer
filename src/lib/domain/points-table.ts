import type { PointsTable } from "./card-points";
import type { BlankHoleCost } from "./card-review";
import { boardKind, usesStandardBoard } from "../formats";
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

/**
 * WHAT A HOLE WITH NO SCORE COSTS A CARD IN THIS ROUND, for the approval row (`shortCardCost`): points on the round's
 * table where it is won on points; the card's "total" where the ordinary board ranks it on strokes (Rule 3.3c); null
 * where neither is so (skins, a Nassau, a team's or a hand-kept round), and the row then says no cost (the code review's
 * L1, 28 Dec 2026). Asked of the format and the scoring alone: Score entry's round does not carry its type. So a match
 * round switched by hand to cards still reads "no total"; known, and left.
 */
export function blankHoleCostOf(scoringBasis: string | null | undefined, format: string | null | undefined): BlankHoleCost {
  return pointsTableOf(scoringBasis, format) ?? (usesStandardBoard(format) ? "total" : null);
}

/** Whether a round's card offers a Stableford pick-up: either table (Golf Pro, 8 Dec 2026). */
export function offersPickUp(scoringBasis: string | null | undefined, format: string | null | undefined): boolean {
  return pointsTableOf(scoringBasis, format) !== null;
}
