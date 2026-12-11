/**
 * THE WORDS OF A JOB THE TRACK OFFERS AFTER LAUNCH (the Golf Product Lead's ruling A4 follow-up, 10 Dec 2026).
 *
 * A later round with no date does not stop launch; once launched, the secretary's track offers the one job that puts
 * it right, named for the round itself ("Set Round 2's date"). Setting a round's day is `setStagePlayedOn`
 * (`actions/tournament.ts`), which asks the `rounds` verdict `{ kind: "day" }`: open while the tournament runs (it
 * says "Players' schedules show the new day" after scores) and refused only once the event is completed, never by the
 * launch lock. Said here once, read by `domain/event-next.ts`.
 */

/** The button: the round's own name, never "the next round". */
export const setRoundDateAction = (label: string): string => `Set ${label}'s date`;

/** Where the date is set: that round on the Rounds screen. */
export const setRoundDateHref = (roundId: string): string => `/stages?round=${roundId}`;
