import type { BlankHoleCost } from "./card-review";
import { pointsTableOf } from "./points-table";
import { usesStandardBoard } from "../formats";

/**
 * WHAT A HOLE WITH NO SCORE COSTS A CARD IN THIS ROUND, for the approval row (`shortCardCost`): points on the round's
 * table where it is won on points (`pointsTableOf`); the card's "total" where the ordinary board ranks it on strokes
 * (Rule 3.3c); null where neither is so (skins, a Nassau, a team's or a hand-kept round), and the row then says no cost
 * (the code review's L1, 28 Dec 2026). Asked of the format and the scoring alone: Score entry's round does not carry its
 * type. So a match round switched by hand to cards still reads "no total"; known, and left.
 *
 * In a file of its own: it works out no figure, and the file that says which table a round is on is arithmetic.
 */
export function blankHoleCostOf(scoringBasis: string | null | undefined, format: string | null | undefined): BlankHoleCost {
  return pointsTableOf(scoringBasis, format) ?? (usesStandardBoard(format) ? "total" : null);
}
