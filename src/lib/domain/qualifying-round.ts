/**
 * WHICH ROUND QUALIFIES THE FIELD FOR WHAT COMES NEXT, and whether it is read on its CARDS or its match table.
 *
 * The LAST round the field plays before the draw or the final, in its own unit: a medal then a knockout (or a final)
 * is seeded from the medal's cards, a round robin then a final from its table, whatever the tournament itself is set
 * to. A single match or a bracket is not a qualifier: two players, or a draw, and not a round the field turns up for
 * (`isStructuralStage`). A hand-scored round is never read on cards: the app holds no score for it.
 *
 * Decided for the knockout on 2026-10-08 (`services/tournament.ts`) and asked by a final seeded "from the standings"
 * since 12 Dec 2026, so the two can never read one tournament two ways. Until then the final asked the TOURNAMENT's
 * format, so a medal in a match-play tournament seeded nobody, and a round robin of matches in a stroke-play one
 * seeded its final off strokes while the board printed the match table.
 *
 * `before`: the rounds before the draw or the final, in play order. Null when none of them is played by the field.
 */
import { isStructuralStage, roundIsStroke } from "../stage-types";
import { isManualFormat } from "../formats";

export function qualifyingRoundOf<R extends { type: string; format: string }>(
  before: readonly R[],
): { round: R; onCards: boolean } | null {
  const round = [...before].reverse().find((s) => !isStructuralStage(s.type)) ?? null;
  return round ? { round, onCards: roundIsStroke(round.type, round.format) && !isManualFormat(round.format) } : null;
}
