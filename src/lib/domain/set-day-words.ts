/**
 * THE ONE WORDING OF "SET A ROUND'S DAY" (the Golf Product Lead's A4 follow-up, 10 Dec 2026; the PE's review of #1732).
 *
 * A league's next week with no day and a launched event's later round with no date are the same job, so one function says it:
 * "Set Round 2’s day" (the noun is the league's, the apostrophe the typographic one). `tournament-status.ts` words the league's
 * `schedule` action with it and `event-next.ts` the track's job. Setting a round's day is `setStagePlayedOn`, which asks the
 * `rounds` verdict `{ kind: "day" }`: open while the tournament runs and refused only once it is completed, never by the launch lock.
 */
export const setRoundDayAction = (label: string): string => `Set ${label}’s day`;
