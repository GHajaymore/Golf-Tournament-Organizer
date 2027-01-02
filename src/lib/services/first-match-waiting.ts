import { effectiveScoreStatus, type EventState } from "./tournament";
import { isCupSession } from "../domain/cup-lineup";
import { matchIsOver } from "../domain/match";
import type { HoleResult } from "../domain/types";
import { matchKeptBy } from "../domain/match-kept-by";
import type { MatchPlace } from "../domain/needs-you-now";

/** The first match that waits to be signed off, by the review queue's rule (`reviewQueue`): finished, and nobody has signed it. */
export function firstMatchWaiting(state: Pick<EventState, "matches" | "stages">, autoConfirm: boolean): MatchPlace | undefined {
  const m = state.matches.find((row) => {
    try {
      return matchIsOver(JSON.parse(row.holes) as HoleResult[], row.startHole) && effectiveScoreStatus(row, autoConfirm) === "pending";
    } catch {
      return false;
    }
  });
  const stage = m && state.stages.find((s) => s.id === m.stageId);
  if (!m || !stage) return undefined;
  // Score entry marks the sign-off of every match of two sides, and of a cup's singles kept by tapping.
  return { id: m.id, stageId: stage.id, marked: !!m.teamAId || (isCupSession(stage) && matchKeptBy(stage) === "holes") };
}
