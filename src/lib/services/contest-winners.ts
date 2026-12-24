import type { Prisma } from "@prisma/client";
import { shownWinners } from "@/lib/domain/who-is-in";

/**
 * WHO HAS WON A CONTEST, AS A REFUSAL NAMES THEM, and the one question both doors that take somebody OUT of its pot ask (`setContestEntrants`
 * and `setPotExcluded`; the Golf Product Lead, 24 Dec 2026, PT-9). Read on the client handed over, behind the Event lock. Never writes.
 */
type Db = Pick<Prisma.TransactionClient, "contestEntry" | "player">;

/** These players in the field's order, which is the order a sentence names them in. */
export async function inFieldOrder(db: Pick<Prisma.TransactionClient, "player">, eventId: string, ids: string[]): Promise<{ id: string; name: string }[]> {
  return await db.player.findMany({ where: { eventId, id: { in: ids } }, orderBy: [{ seed: "asc" }, { id: "asc" }], select: { id: true, name: true } });
}

/**
 * Somebody this press takes out of the pot who holds its prize, where the press says what it showed as the winner and NO list of it has
 * them: named since the page was opened, so taking them out would take the win with it and nobody would be told. Null where there is no
 * such person, or where the press says nothing of who had won. `winnerIds`: everybody who holds it now, for the page to show.
 */
export async function wonUnseen(db: Db, eventId: string, contestId: string, takenOut: readonly string[], press: unknown): Promise<{ name: string; winnerIds: string[] } | null> {
  const shown = shownWinners(press);
  if (shown === null || takenOut.length === 0) return null;
  const held = await db.contestEntry.findMany({ where: { contestId, won: true }, select: { playerId: true } });
  const unseen = held.map((e) => e.playerId).filter((id) => takenOut.includes(id) && !shown.some((ids) => ids.includes(id)));
  if (unseen.length === 0) return null;
  const named = await inFieldOrder(db, eventId, held.map((e) => e.playerId));
  const first = named.find((p) => unseen.includes(p.id));
  return first ? { name: first.name, winnerIds: named.map((p) => p.id) } : null;
}
