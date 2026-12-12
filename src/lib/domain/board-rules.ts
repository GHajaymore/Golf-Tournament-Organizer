import { isFinished } from "./lifecycle-state";

/**
 * AN EVENT ALREADY COMPLETED KEEPS THE BOARD IT WAS PUBLISHED ON (ruling 1, 12 Dec 2026): THE ONE DATE.
 *
 * A board's places are worked out when they are read, not stored, so a corrected placing rule would move the places of
 * an event whose prizes were given months ago. In stroke play the result is final when the competition is closed (Rule
 * 20.2e(2)), and after that only the Committee changes it. So the question is asked of the moment the result became
 * final, `Event.completedAt`, and of nothing else:
 *
 *   completed before this line ....... "as-published": the places it was read on that day.
 *   in play, reopened, or since ...... "corrected". Reopening clears the day, so a Committee that reopens and makes
 *                                      the results final again is correcting its own result.
 *
 * >>> THE MAIN SESSION SETS THIS TO THE DAY THE BOARD AND CUT GROUP MERGES (00:00 UTC). It is the only date in the group. <<<
 */
export const BOARD_RULES_FROM = new Date("2026-12-12T00:00:00Z");

/**
 * Which rules an event's boards are read by. Every function that owns one of the corrected rules takes this as a
 * REQUIRED argument and holds the old arithmetic beside the new, so a reader cannot forget it and no reader copies it:
 * the numbering of a tie (`placesOnCountback`), the round and the holes a countback reads (`countbackOnBoard`,
 * `countbackRoundsOver`, `roundsOfTheCompetition`), a side's order (`compareTeamRows`), whether a side's card is a score
 * (`sideHasNoScore`, `ballsAHoleNeeds`), a pair's total (`pairTotals`) and who has a gross total (`hasAStrokeTotal`).
 */
export type BoardRules = "corrected" | "as-published";

/** Completed with no day kept means long before. */
export function boardRulesFor(event: { status: string; completedAt: Date | null }): BoardRules {
  if (!isFinished(event.status)) return "corrected";
  return event.completedAt && event.completedAt.getTime() >= BOARD_RULES_FROM.getTime() ? "corrected" : "as-published";
}
