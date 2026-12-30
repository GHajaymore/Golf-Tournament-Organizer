import { isPlayingRound } from "../stage-types";
import { holesToComplete } from "./completed-round";
import { roundLabel } from "./round-label";
import { holeReturned, returnedRound } from "./stroke-agg";
import { isStablefordRound } from "./week-basis";

/** A round as the question reads it: what it is, how it is scored, where it sits, and whether the Committee closed it. */
export interface RoundToReturn {
  id: string;
  type: string;
  format: string;
  scoringBasis: string;
  holes: number | null;
  position: number;
  closedAt: Date | null;
}

/** A player's card for a round, hole by hole, as stored (`Scorecard.strokes`, a JSON array). */
export interface CardToReturn {
  playerId: string;
  stageId: string;
  strokes: string;
}

/**
 * THE CLOSED PLAYING ROUNDS EACH PLAYER HAS NOT RETURNED, labelled as the window labels them ("Round 1") — the rounds the
 * question on Entries and the audit line name (B152-b, B152-c QA W2), and since B161 F-h asked of the board's own per-round
 * test (`returnedRound`, which `noReturnRound` asks), never a test of its own. So a STROKE player with a SHORT card in a
 * closed round is named here as the board unranks him (Rule 3.3a, 3.3c), and is never told he "has a total as usual"; a
 * STABLEFORD short card is a return, as the board ranks it (Rule 21.1). Whether a missed Stableford round costs the total is
 * the Committee's answer (`everyRoundCounts`), which the question reads separately (`staysRanked`).
 *
 * Each round is judged by its own format and length (`isStablefordRound`, `holesToComplete`). Pure; a card that cannot be
 * read is no card, as `parseStrokeCards` skips it.
 */
export function closedRoundsNotReturned(
  rounds: readonly RoundToReturn[],
  cards: readonly CardToReturn[],
  playerIds: readonly string[],
): Map<string, string[]> {
  // Holes with a score, by player and round, counted the way the board counts them (summed, as a round robin files several).
  const returned = new Map<string, number>();
  for (const c of cards) {
    const key = `${c.playerId}\u0000${c.stageId}`;
    returned.set(key, (returned.get(key) ?? 0) + holesWithAScore(c.strokes));
  }
  const closed = rounds.filter((r) => isPlayingRound(r.type) && r.closedAt);
  return new Map(
    playerIds.map((id) => [
      id,
      closed
        .filter((r) => !returnedRound(returned.get(`${id}\u0000${r.id}`) ?? 0, holesToComplete(r), { stableford: isStablefordRound(r.scoringBasis, r.format) }))
        .map((r) => roundLabel(rounds, r.id) || "a round"),
    ]),
  );
}

/**
 * THE HOLES WITH A SCORE ON A STORED CARD (`Scorecard.strokes`), counted as the board counts them (`holeReturned`). The one
 * count: the question on Entries above, the cards a close closes over (`cardsAtTheClose`) and the list of cards returned
 * (`cardsReturned`) all ask it, so none can call a card short that another calls whole. A card that cannot be read holds none.
 */
export function holesWithAScore(strokes: string): number {
  try {
    const holes: unknown = JSON.parse(strokes);
    return Array.isArray(holes) ? holes.filter(holeReturned).length : 0;
  } catch {
    return 0;
  }
}
