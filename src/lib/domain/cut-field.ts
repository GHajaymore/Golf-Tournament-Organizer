import { cutHasBeenMade, cutIsRecorded, type CutStage } from "./cut-ready";

/**
 * WHO IS IN A ROUND A CUT WAS MADE INTO: the one answer (hunt H7, 13 Dec 2026).
 *
 * A cut gives a card to each player it lets through and to nobody else, so the round's field is whoever holds one. That was
 * written out again at nine places, and three more had no rule at all: a sheet saved before the cut was published after it,
 * so five players who had missed it were told a tee time, printed a card and shown as partners.
 *
 * TWO MOMENTS, because the round before can be opened again to correct a card:
 *
 *   "made"      the cut as it stands: null while the round before is open, when who plays is not settled and the sheet, the
 *               board and the pots read the round as everybody's.
 *   "recorded"  the cut as the players were told it, whatever the round before is doing today. What a PLAYER is let start,
 *               told or handed is asked on this: somebody who was told they missed the cut tapped three holes while Round 1
 *               was open for a correction, and was in Round 2 for good.
 *
 * Null: no cut decides this round, so it is the whole field's.
 */
export type CutMoment = "made" | "recorded";

export function cutFieldOf(
  stages: ReadonlyArray<CutStage>,
  cards: ReadonlyArray<{ stageId: string; playerId: string }>,
  roundId: string,
  moment: CutMoment,
): Set<string> | null {
  const decided = moment === "made" ? cutHasBeenMade(stages, roundId) : cutIsRecorded(stages, roundId);
  if (!decided) return null;
  return new Set(cards.filter((c) => c.stageId === roundId).map((c) => c.playerId));
}
