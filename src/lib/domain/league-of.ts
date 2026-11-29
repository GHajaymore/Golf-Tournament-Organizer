import { isAttendanceMode, tracksPerRound } from "./attendance";

/**
 * THE ORGANIZER MADE IT A LEAGUE — its kind, its league table or its weekly sign-up (PR 3). One spelling, read by the
 * full batch, by `lockFactsFor` and, since B152-c, by the standings' sink (a league keeps its own rules about a week not
 * played). Pure, here in the domain, so `services/tournament` can ask it without importing `services/tournament-facts`
 * (which imports `services/tournament`); `tournament-facts` re-exports it for the callers that already import it there.
 */
export function leagueOf(e: { playKind: string; leaguePoints: string; attendanceMode: string }): boolean {
  return e.playKind === "league" || e.leaguePoints.trim() !== "" || (isAttendanceMode(e.attendanceMode) && tracksPerRound(e.attendanceMode));
}
