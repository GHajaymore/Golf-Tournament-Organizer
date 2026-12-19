/**
 * A ROUND NOBODY HAS CHOSEN A COURSE FOR, in words (the Golf Product Lead's ruling, 19 Dec 2026).
 *
 * `round` is the round as its own tournament names it: "Round 2", "Week 3". Two people read these. Whoever runs the tournament is
 * told what to do about it; a player cannot do it, so he is told who can, and to keep his scores.
 */
export type CourselessReader = "staff" | "player";

/** Said where a first score is refused. Nothing has been scored, so the course can simply be chosen. */
export function scoresNeedACourse(round: string, reader: CourselessReader): string {
  return reader === "staff"
    ? `${round} has no course yet, so scores can't go in. Choose its course on Rounds & formats first.`
    : `Scores can't go in yet, because no course has been chosen for ${round}. Ask the organizer to choose it. Write your scores down until then.`;
}

/** The link beside it, which opens that round. */
export const chooseItsCourse = (round: string) => `Choose ${round}'s course`;

/** Said where the tournament has its course and tees now, and the round's strokes were worked out before it had both. */
export function scoredBeforeItsCourse(round: string): string {
  return `${round} was scored before its course and tees were known, so its handicap strokes may be wrong. Choose the course it was played on.`;
}

/** Said of a round that has been scored without one. A gross round has no handicap strokes to be wrong. */
export function scoredWithNoCourse(round: string, gross: boolean): string {
  return `${round} was scored with no course chosen${gross ? "" : ", so its handicap strokes may be wrong"}. Choose the course it was played on.`;
}
