import type { MatchEnding } from "../domain/match-ending";

/**
 * A MATCH THAT SIMPLY FINISHES ON ITS CARD, for a test whose match nobody conceded, missed or played off. It is written here and
 * never exported from the app: there every reader works its ending out (`matchEndingOf`, `legsEndingOf`), so none can leave one out.
 * It fits a Nassau's ending as well, which holds everything but the play-off.
 */
export const AS_PLAYED: MatchEnding = { concededBy: null, absent: false, levelPlaysOn: false, roundClosed: false, cardStands: false, playOff: null };

/** The same, but for what a test is about. */
export const endingWith = (over: Partial<MatchEnding>): MatchEnding => ({ ...AS_PLAYED, ...over });
