/**
 * Did the lead change when a card came in? (UX-3, the domain half of D4.)
 *
 * Given the board BEFORE and AFTER a refresh, say one of three things:
 *
 *   - "new-leader":  one player is now ALONE at the top, and was not leading before.
 *   - "shares-lead": two or more players now hold the top place, and at least one of
 *                    them was not leading before (somebody has drawn level).
 *   - "no-change":   anything else, including a board with no card in.
 *
 * "Alone at the top" is never said while the lead is shared: a tie is "T1" on the
 * board (`placeText`), and a row printed "T1" is not a leader on its own. Whether a
 * place is shared comes from `sharedRanks` and whether a row holds a place at all
 * from `holdsPosition` (shared-position.ts) — the one rule, not a second copy.
 *
 * It takes the rows of ONE board. Gross and net are two boards: call it once for
 * each. A manual format has no rows (the sink returns `[]`), so it has no leader and
 * the answer is "no-change". No amounts here; the words are the caller's.
 *
 * Decisions for the Golf Pro read:
 *   - The first card in (no leader before) is "no-change": nobody has been displaced.
 *   - A player who was already level at the top and pulls clear is "no-change":
 *     they were leading before, so nobody new is at the top.
 *   - A tie that thins (three level, then two) is "no-change".
 */

import { holdsPosition, sharedRanks } from "./shared-position";

export type LeaderRow = { id: string; rank: number; ranked: boolean; started: boolean };

export type LeaderChange =
  | { kind: "new-leader"; playerId: string }
  | { kind: "shares-lead"; playerIds: string[] }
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
  if (arrivals.length === 0) return { kind: "no-change" };
  if (shared) return { kind: "shares-lead", playerIds: now };
  return { kind: "new-leader", playerId: now[0] };
}
