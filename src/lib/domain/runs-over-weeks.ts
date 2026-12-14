import { hasKnockoutStage } from "../stage-types";
import { keepsASeason } from "./league-of";

/** What is read off an event to say whether it runs over weeks. `rounds` is REQUIRED, so no caller can leave the question out. */
export interface LongEventFacts {
  shape: string;
  leaguePoints: string;
  attendanceMode: string;
  rounds: readonly { type: string }[];
}

/**
 * A KNOCKOUT OR A LEAGUE: THE LONG EVENT THAT DOES NOT COUNT AGAINST "ONE TOURNAMENT AT A TIME"
 * (Ajay, 2026-12-06: "Don't count them"), so a club can run its weekly medal beside it.
 *
 * It reads FACTS the organizer set up, never the kind word (`playKind` is copy only, `play-kind.ts`):
 *  - `shape === "knockout"` with a knockout draw among its rounds, or no rounds yet: a bracket, played a round at a time
 *    over weeks. One whose rounds are all something else is stroke play by another name, and counts (14 Dec 2026, ruling 6);
 *  - a league table (`leaguePoints`) or a weekly sign-up (`attendanceMode`), which is `keepsASeason`.
 * A team cup is deliberately NOT here: the schema has no field that says a cup runs over weeks (a cup is a
 * few days, usually one weekend), so it stays counted. A medal, a stableford and a series of rounds with no
 * table are counted as they always were.
 *
 * THE ONE ANSWER to "does it count": the count (`activeEvents`), a create, a copy, every change that can end a long event
 * (`services/event-limit.ts`) and the create screen's choices all ask here.
 */
export function runsOverWeeks(e: LongEventFacts): boolean {
  if (e.shape === "knockout" && (e.rounds.length === 0 || hasKnockoutStage(e.rounds))) return true;
  return keepsASeason(e);
}
