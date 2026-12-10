/**
 * Did the lead change when a card came in? (UX-3, the domain half of D4.)
 *
 * Given the board BEFORE and AFTER a refresh, say one of four things:
 *
 *   - "new-leader":  one player is now ALONE at the top, and was not at the top before.
 *   - "leads-alone": one player is alone now, was at the top before, and the top was
 *                    SHARED before (they went clear of a tie). Named for the state,
 *                    not "takes the lead": the other may simply have dropped a shot.
 *   - "shares-lead": two or more hold the top place and at least one was not there
 *                    before; `joined` names only those arrivals, `playerIds` all.
 *   - "no-change":   anything else, including a board with no card in.
 *
 * "Alone at the top" is never said while the lead is shared: a tie is "T1" on the
 * board (`placeText`). Whether a place is shared comes from `sharedRanks` and whether
 * a row holds a place at all from `holdsPosition` (shared-position.ts): the one rule.
 *
 * It takes the rows of ONE board. Gross and net are two boards: call it once for
 * each. A manual format has no rows (the sink returns `[]`), so it has no leader and
 * the answer is "no-change". No amounts here; the words are the caller's.
 *
 * Ruled by the Golf Product Lead, 9 Dec 2026:
 *   - The first card in (no leader before) is "no-change": nobody was passed.
 *   - Level at the top, then one goes clear, is "leads-alone" (never "new-leader":
 *     they were already at the top). Alone before and alone now, the same player, is
 *     "no-change".
 *   - A tie that thins but is still shared (three level, then two) is "no-change".
 */

import { holdsPosition, sharedRanks } from "./shared-position";

export type LeaderRow = { id: string; rank: number; ranked: boolean; started: boolean };

export type LeaderChange =
  | { kind: "new-leader"; playerId: string }
  | { kind: "leads-alone"; playerId: string }
  | { kind: "shares-lead"; playerIds: string[]; joined: string[] }
  | { kind: "no-change" };

/** The players holding the top place, in board order. Empty when no card is in. */
function topPlace(rows: readonly LeaderRow[]): string[] {
  return rows.filter((r) => holdsPosition(r) && r.rank === 1).map((r) => r.id);
}

export function leaderChange(before: readonly LeaderRow[], after: readonly LeaderRow[]): LeaderChange {
  const now = topPlace(after);
  if (now.length === 0) return { kind: "no-change" };
  const was = new Set(topPlace(before));
  if (was.size === 0) return { kind: "no-change" };

  // Shared is the field's fact, read by the one helper that prints "T1".
  const shared = sharedRanks(after).has(1);
  const arrivals = now.filter((id) => !was.has(id));
  if (shared) {
    return arrivals.length === 0 ? { kind: "no-change" } : { kind: "shares-lead", playerIds: now, joined: arrivals };
  }
  if (arrivals.length === 0) return was.size > 1 ? { kind: "leads-alone", playerId: now[0] } : { kind: "no-change" };
  return { kind: "new-leader", playerId: now[0] };
}
