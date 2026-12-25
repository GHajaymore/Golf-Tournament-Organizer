import type { Prisma } from "@prisma/client";
import { isPotEntryMode, potMembership, type PotDecision } from "@/lib/domain/pot-entry";
import { shownWinners } from "@/lib/domain/who-is-in";

/**
 * WHO HAS WON A CONTEST, AS A REFUSAL NAMES THEM; the one question both doors that take somebody OUT of its pot ask (`setContestEntrants`
 * and `setPotExcluded`; the Golf Product Lead, 24 Dec 2026, PT-9); and the one the winner's door asks of the pot (`outOfThePot`). Read on
 * the client handed over, behind the Event lock. Never writes.
 */
type Db = Pick<Prisma.TransactionClient, "contestEntry" | "player">;
const FIELD_ORDER = [{ seed: "asc" }, { id: "asc" }] satisfies Prisma.PlayerOrderByWithRelationInput[];

/** These players in the field's order, which is the order a sentence names them in. */
export async function inFieldOrder(db: Pick<Prisma.TransactionClient, "player">, eventId: string, ids: string[]): Promise<{ id: string; name: string }[]> {
  return await db.player.findMany({ where: { eventId, id: { in: ids } }, orderBy: FIELD_ORDER, select: { id: true, name: true } });
}

/**
 * Of the names a press ADDS as winners, the first in the field's order that its page showed as IN the pot and that is not in it now (the
 * Golf Product Lead, 24 Dec 2026, ninth sheet, 1): named, they are paid a pot they have no stake in. ANY list shown counts. Null where there
 * is none, or where the press says nothing of who was in (`shownIn` null). In the pot is `potMembership`, so a stake kept by somebody who
 * has left is in and an ask is not; whether they PLAYED is not asked, because a prize can be named before the cards are in.
 */
export async function outOfThePot(
  db: Pick<Prisma.TransactionClient, "player">,
  eventId: string,
  pot: { entryMode: string; entrants: readonly PotDecision[] },
  added: readonly string[],
  shownIn: readonly (readonly string[])[] | null,
): Promise<{ name: string; inTheField: boolean } | null> {
  const asked = added.filter((id) => (shownIn ?? []).some((ids) => ids.includes(id)));
  if (asked.length === 0) return null;
  const players = await db.player.findMany({ where: { eventId }, orderBy: FIELD_ORDER, select: { id: true, name: true, status: true } });
  const field = players.filter((p) => p.status === "confirmed").map((p) => p.id);
  const mode = isPotEntryMode(pot.entryMode) ? pot.entryMode : "opt-in";
  const isIn = potMembership(mode, field, pot.entrants, players.map((p) => p.id)).entrants;
  const first = players.find((p) => asked.includes(p.id) && !isIn.includes(p.id));
  return first ? { name: first.name, inTheField: field.includes(first.id) } : null;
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
