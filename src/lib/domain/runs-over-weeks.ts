import { keepsASeason } from "./league-of";

/**
 * A KNOCKOUT OR A LEAGUE: THE LONG EVENT THAT DOES NOT COUNT AGAINST "ONE TOURNAMENT AT A TIME"
 * (Ajay, 2026-12-06: "Don't count them"), so a club can run its weekly medal beside it.
 *
 * It reads FACTS the organizer set up, never the kind word (`playKind` is copy only, `play-kind.ts`):
 *  - `shape === "knockout"`: a bracket, played a round at a time over weeks;
 *  - a league table (`leaguePoints`) or a weekly sign-up (`attendanceMode`), which is `keepsASeason`.
 * A team cup is deliberately NOT here: the schema has no field that says a cup runs over weeks (a cup is a
 * few days, usually one weekend), so it stays counted. A medal, a stableford and a series of rounds with no
 * table are counted as they always were.
 */
export function runsOverWeeks(e: { shape: string; leaguePoints: string; attendanceMode: string }): boolean {
  return e.shape === "knockout" || keepsASeason(e);
}
