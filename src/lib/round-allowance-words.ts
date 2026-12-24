import { findFormat } from "./formats";
import { bestBallAllowanceSaid, effectiveCountBest, recommendedAllowance, teamAllowanceShort, type BestBallSheetPriced } from "./round-allowance";

/**
 * A ROUND'S ALLOWANCE IN THE WORDS OF ITS CARD, ITS BUTTONS AND A REFUSAL (D19-UNTOUCHED-BOX piece D). Words only: every figure here
 * is `round-allowance.ts`'s, which works out what a round plays at and is held by the mutation ratchet. Nothing here works one out.
 */

/**
 * THE SHARES A ROUND'S "HANDICAP SPLIT" LINE SHOWS, best player first: the committee's own where one is stored for the format's
 * side, else the format's for its side (greensomes' 60 / 40); null for a round priced by one figure. Teams & pairs, Rounds &
 * formats and the allowance door all read it, so the line, its Back button and a refusal cannot name different splits.
 */
export function roundSplitShares(s: { format: string; allowanceWeights: readonly number[] }): number[] | null {
  const f = findFormat(s.format);
  return s.allowanceWeights.length === f.sideSize ? [...s.allowanceWeights] : (f.weightsBySideSize?.[f.sideSize] ?? null);
}

/**
 * THE WORDS AFTER "Back to" ON A ROUND'S ALLOWANCE BUTTON (the Golf Product Lead, "The allowance refusal on Best Ball and split
 * rounds", 23 Dec 2026, question 3): a round scored by a split goes back to "the split"; a Best Ball round to its sides' own
 * (`bestBallAllowanceSaid(...).ownFigures`: "each side's own figure", or the one figure a round kept at its first figure plays);
 * any other round to its one recommended figure. Read by both buttons (`RoundAllowance`, `RoundTeamScoring`) and by the door's
 * refusal ("You pressed Back to the split"), so the refusal always names a button the person can find.
 */
export function allowanceBackWords(r: { shares: readonly number[] | null; bestBall: { ownFigures: string } | null; recommended: number }): string {
  if (r.shares) return "the split";
  if (r.bestBall) return r.bestBall.ownFigures;
  return `${r.recommended}%`;
}

/**
 * THE SPLIT'S OWN BACK BUTTON (the Golf Product Lead, 24 Dec 2026, third sheet, 2: "Back to 60 / 40"): the format's own shares.
 * Never "the split", which is the flat allowance's way back. Read by the button and by the door's refusal, whole.
 */
export const splitBackWords = (own: readonly number[] | null, recommended: number): string => `Back to ${own ? own.join(" / ") : `${recommended}%`}`;

/** HOW MANY SCORES COUNT, as the list on Teams & pairs says it: "best 2 of 4". The door's refusal names the count this way. */
export const countWords = (count: number, most: number): string => `best ${count} of ${most}`;
/** That list's Back button, whole: the format's own count. */
export const countBackWords = (format: string): string => `Back to best ${effectiveCountBest(format, 0)}`;

/**
 * THE ALLOWANCE A ROUND PLAYS NOW, AS ITS CARD SAYS IT (the same ruling, rule 1): the first half of "Changed to … on another
 * screen" and both halves of Recent changes. Never a figure no side plays: with no committee figure a split round plays its split
 * ("the 60 / 40 split", as `roundSplitShares` gives it), never the flat figure its format stores and never uses; a Best Ball round
 * each side's own (`teamAllowanceShort` of its sheet), or, before any side is drawn, "each side's own figure", since no size is
 * known yet. `shares` is `roundSplitShares`; `bestBall` is `bestBallSheetFacts` (null for any other round, or before the draw).
 */
export function allowanceInForceWords(
  s: { format: string; type: string; handicapAllowance: number },
  shares: readonly number[] | null,
  bestBall: BestBallSheetPriced | null,
): string {
  if (s.handicapAllowance > 0) return `${s.handicapAllowance}%`;
  if (shares) return `the ${shares.join(" / ")} split`;
  // A Best Ball round before its sides are drawn: no size is known, so no side's figure is either.
  const sides = bestBallAllowanceSaid(s, bestBall);
  if (sides) return bestBall !== null && bestBall.sizes.length > 0 ? teamAllowanceShort(s, bestBall) : sides.ownFigures;
  return `${recommendedAllowance(s.format, s.type)}%`;
}
