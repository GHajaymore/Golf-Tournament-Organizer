import { hasKnockoutStage } from "../stage-types";
import { ROUND_WINDOW_DAYS, spanInDays } from "./close-terms";
import { keepsASeason } from "./league-of";

/** What is read off an event to say whether it runs over weeks. Every fact is REQUIRED, so no caller can leave the question out. */
export interface LongEventFacts {
  shape: string;
  leaguePoints: string;
  attendanceMode: string;
  /** Has it been published to players (`isLaunched`)? A knockout still being set up is taken at its word. */
  published: boolean;
  rounds: readonly { type: string; playedOn: string }[];
}

/**
 * A KNOCKOUT OR A LEAGUE: THE LONG EVENT THAT DOES NOT COUNT AGAINST "ONE TOURNAMENT AT A TIME"
 * (Ajay, 2026-12-06: "Don't count them"), so a club can run its weekly medal beside it.
 *
 * It reads FACTS the organizer set up, never the kind word (`playKind` is copy only, `play-kind.ts`):
 *  - `shape === "knockout"`: a bracket, played a round at a time over weeks. While it is being set up the bracket may still be
 *    to come, after a qualifying round, and it is taken at its word (ruling 14, 14 Dec 2026); once published it is one only with a
 *    bracket among its rounds, and publishing is where the limit is asked of one without (`services/publish-to-players.ts`);
 *  - a league table (`leaguePoints`);
 *  - a weekly sign-up (`attendanceMode`) over rounds whose days are more than a week apart. The sign-up alone is a setting, which a
 *    club may make its standard for every event, and a medal that asks who is playing is a medal (ruling 15, 14 Dec 2026).
 * `keepsASeason` is NOT this question: it says whether the rounds are one competition or a season, and reads the sign-up alone.
 * A team cup is deliberately NOT here: the schema has no field that says a cup runs over weeks (a cup is a
 * few days, usually one weekend), so it stays counted. A medal, a stableford and a series of rounds with no
 * table are counted as they always were.
 *
 * THE ONE ANSWER to "does it count": the count (`activeEvents`), a create, a copy, a publish, every change that can end a long
 * event (`services/event-limit.ts`) and the create screen's choices all ask here.
 */
export function runsOverWeeks(e: LongEventFacts): boolean {
  if (e.shape === "knockout" && (!e.published || hasKnockoutStage(e.rounds))) return true;
  if (e.leaguePoints.trim() !== "") return true;
  return keepsASeason(e) && spanInDays(e.rounds.map((r) => r.playedOn)) > ROUND_WINDOW_DAYS;
}
