import { isAttendanceMode, tracksPerRound } from "./attendance";

/**
 * THE ORGANIZER MADE IT A LEAGUE — its kind, its league table or its weekly sign-up (PR 3). One spelling, read by the
 * full batch, by `lockFactsFor` and, since B152-c, by the standings' sink (a league keeps its own rules about a week not
 * played). Pure, here in the domain, so `services/tournament` can ask it without importing `services/tournament-facts`
 * (which imports `services/tournament`); `tournament-facts` re-exports it for the callers that already import it there.
 */
/**
 * EVERY ROUND COUNTS (B152-c): the Committee said the rounds are ONE competition (`Event.standingsOver` is "competition").
 * The one answer the standings' sink asks to unrank a Stableford player with no card for a closed round (Rule 21.1). It
 * reads the stored answer and NOTHING else: not the kind word (`playKind` is copy only, `play-kind.ts`), not `leagueOf`,
 * not the round dates. "" (never asked) and "season" are false, so an event nobody asked keeps what it always did.
 */
export function everyRoundCounts(e: { standingsOver: string }): boolean {
  return e.standingsOver === "competition";
}

/**
 * A LEAGUE TABLE OR A WEEKLY SIGN-UP KEEPS A SEASON (B152-c): the event runs a points table or asks each week who is in, so
 * "one competition" is not offered and `setStandingsOver` / `addStage` refuse it where the press was. These two are facts the
 * Committee set up (never the kind word), so reading them is not the word-branching `play-kind.ts` forbids.
 */
export function keepsASeason(e: { leaguePoints: string; attendanceMode: string }): boolean {
  return e.leaguePoints.trim() !== "" || (isAttendanceMode(e.attendanceMode) && tracksPerRound(e.attendanceMode));
}

/** The refusal for "competition" on an event that keeps a season, in words; "" when the answer may be stored. */
export function standingsOverRefusal(value: string, e: { leaguePoints: string; attendanceMode: string }): string {
  return value === "competition" && keepsASeason(e)
    ? "This tournament keeps a league table, so its rounds are a season. Choose a season."
    : "";
}

export function leagueOf(e: { playKind: string; leaguePoints: string; attendanceMode: string }): boolean {
  return e.playKind === "league" || e.leaguePoints.trim() !== "" || (isAttendanceMode(e.attendanceMode) && tracksPerRound(e.attendanceMode));
}
