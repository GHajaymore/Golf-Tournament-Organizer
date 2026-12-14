import type { CutLineRow } from "./cut";

/**
 * A CUT OF SIDES OUT OF A ROUND ROBIN OF SIDES (H7 F1, 13 Dec 2026), as plain rows: the pairs' table as a cut reads it,
 * and which side of the next round each side that goes through plays as. Pure; `services/draw-sides.ts` reads the rows.
 */
export interface CutSide {
  id: string;
  name: string;
  /** Its players who are still in the field. A side with nobody left is not in the cut. */
  playerIds: readonly string[];
  /** The flights those players are in, one entry a player; null for a player in none. */
  flights: readonly (string | null)[];
}

/**
 * THE PAIRS' TABLE AS A CUT READS IT, or why it cannot be read. The place and the points are the table's own
 * (`teamMatchStandings`: points, then holes won less holes lost, level sides sharing a place), so the sides that go through
 * are the ones at the top of the board everybody has seen. A side's flight is the flight its players share; a cut taken
 * flight by flight has no answer for a side whose players are in different flights, so it is refused and not guessed.
 */
export function sideCutRows(
  table: ReadonlyArray<{ teamId: string; rank: number; points: number }>,
  sides: ReadonlyArray<CutSide>,
  scope: "overall" | "perFlight",
): { rows: CutLineRow[] } | { refused: string } {
  const byId = new Map(sides.map((s) => [s.id, s]));
  const rows: CutLineRow[] = [];
  for (const r of table) {
    const side = byId.get(r.teamId);
    if (!side || side.playerIds.length === 0) continue;
    const flights = new Set(side.flights);
    if (scope === "perFlight" && flights.size > 1) {
      return {
        refused: `${side.name || "A side"} has players in different flights, so a cut taken in each flight cannot place it. Set the cut to Overall, or put both players in one flight.`,
      };
    }
    rows.push({ id: side.id, groupId: flights.size === 1 ? [...flights][0] : null, rank: r.rank, score: r.points });
  }
  return { rows };
}

/**
 * WHICH SIDES OF THE NEXT ROUND THE SIDES THAT GO THROUGH ARE. A tournament's sides are either the same rows in every round
 * or a set for each round, and the next round plays its own. So a side is found by its id, else by its players: the one
 * side with the same players, else the one side holding any of them (a partner replaced between the rounds). A side that
 * is in neither way there is named, never dropped and never swapped for another.
 */
export function sidesInNextRound(
  through: ReadonlyArray<CutSide>,
  next: ReadonlyArray<{ id: string; playerIds: readonly string[] }>,
): { ids: string[] } | { missing: CutSide } {
  const ids = new Set<string>();
  for (const side of through) {
    const same = next.filter((n) => n.playerIds.length === side.playerIds.length && n.playerIds.every((p) => side.playerIds.includes(p)));
    const sharing = next.filter((n) => n.playerIds.some((p) => side.playerIds.includes(p)));
    const found = next.find((n) => n.id === side.id) ?? (same.length === 1 ? same[0] : sharing.length === 1 ? sharing[0] : null);
    if (!found || ids.has(found.id)) return { missing: side };
    ids.add(found.id);
  }
  // In the round's own order, so the schedule is the one the same sides would be given by "Generate matches".
  return { ids: next.filter((n) => ids.has(n.id)).map((n) => n.id) };
}
