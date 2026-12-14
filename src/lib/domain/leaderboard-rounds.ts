import { boardKindForRound, isPlayingRound, roundIsStroke } from "@/lib/stage-types";
import { roundNameFor } from "./round-label";
import { isBesideACup } from "./default-board-is";
import { OVERALL_VIEW, overallHasItsOwnTable, type OverallRounds, type OverallStage } from "./overall-rounds";

/**
 * THE SAME PICKER ON A TEAM CUP (ruling 5 of RD-08, 14 Dec 2026): the cup, and each round beside it. The sessions are not in it: they
 * are the cup, every one of them on its board at once. [] for a cup of sessions alone, which has nothing to pick.
 */
export function cupRounds(stages: readonly { id: string; type: string; format: string }[]): { stageId: string; label: string }[] {
  const beside = stages.filter((s) => isBesideACup(stages, s.type));
  if (beside.length === 0) return [];
  return [{ stageId: OVERALL_VIEW, label: "The cup" }, ...beside.map((s) => ({ stageId: s.id, label: roundNameFor(stages, s) }))];
}

/**
 * WHICH ROUNDS THE CONSOLE LEADERBOARD CAN BE ASKED FOR (Ajay, 2026-09-26).
 *
 * The board shows one round's board — `state.boardStage` — and had no way to
 * show another. So a tournament whose LAST round is scored by hand showed that
 * round alone: on the seeded Festival of Formats the dashboard, the leaderboard
 * and Reports all read "scored by hand" and rounds 1–10 could not be reached.
 *
 * Offered only where choosing CHANGES WHAT IS SHOWN. Stroke and match rounds
 * share one board — the tournament's standings, built across all of them — so
 * a plain two-round medal or a seven-week league has nothing to pick, and a
 * picker there would be a control that looks live and does nothing. A round
 * with a board of its own (a team round, skins, a Nassau, Modified Stableford,
 * a round scored by hand) is a separate board, and that is when there is a
 * choice.
 *
 * AND WHERE THE ROUNDS ARE SCORED IN DIFFERENT WAYS (ruling 1, 13 Dec 2026): a round is read in its own unit, so picking
 * one opens its own table, and "Overall" opens the total of the rounds that make it. `overall` is REQUIRED
 * (`state.overallRounds`): a league with one medal week could not open its three Stableford weeks anywhere.
 *
 * `onMatchPoints` is REQUIRED too (`overallIsMatchPoints`): in a season its matches decide, the overall is the table of match
 * points and not a total of cards, and a medal night in it had every round to pick and no way back to the season.
 *
 * Returns [] when there is no choice, so a caller renders nothing.
 */
export function leaderboardRounds(
  stages: readonly { id: string; type: string; format: string }[],
  overall: OverallRounds<OverallStage>,
  onMatchPoints: boolean,
): { stageId: string; label: string }[] {
  const playing = stages.filter((s) => isPlayingRound(s.type));
  if (playing.length < 2) return [];

  // What each round's board IS: the shared standings (split only by whether
  // it ranks strokes or match points), or a board of the round's own.
  const boards = new Set(
    playing.map((s) => {
      const kind = boardKindForRound(s.format, s.type);
      return kind === "standard" ? `standings:${roundIsStroke(s.type, s.format)}` : `own:${s.id}`;
    }),
  );
  if (boards.size < 2 && !overall.opensEachRound) return [];

  const rounds = playing.map((s) => ({ stageId: s.id, label: roundNameFor(stages, s) }));
  return onMatchPoints || overallHasItsOwnTable(overall) ? [{ stageId: OVERALL_VIEW, label: "Overall" }, ...rounds] : rounds;
}
