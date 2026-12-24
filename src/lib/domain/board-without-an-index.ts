import { needsStrokeIndex } from "./card-trust";

/**
 * A STABLEFORD OR NET TABLE IS NOT WORKED OUT OFF A CARD WITH NO STROKE INDEX (the Golf Product Lead, 24 Dec 2026, thirteenth sheet, 3b).
 *
 * Handicap strokes fall on holes by the stroke index (Rules of Handicapping 6.2), so on a card that holds none nobody is given any, and
 * three players who are due 18, 25 and 36 points read 18, 17 and 18: a wrong result shown as an ordinary one. The words stand where the
 * table would. A gross table needs par only and is not asked; nor is one that is over, which stays as it was published.
 */

/** Has this card its pars and no stroke index? A card that holds neither is no card, and other words are said of that. */
export function givesNoStrokes(card: { pars: readonly number[]; strokeIndex: readonly number[] }): boolean {
  return card.pars.length > 0 && card.strokeIndex.length > 0 && needsStrokeIndex(card.strokeIndex);
}

/** What stands in place of the table. `course`: "" where the tournament's own course has no name. */
export function boardWaitsWords({ round, course, points }: { round: string; course: string; points: boolean }): string {
  return `${round}'s ${points ? "points" : "net scores"} can't be worked out yet: ${course || "the tournament's own course"} has no stroke index on its card. The scores entered are kept.`;
}
