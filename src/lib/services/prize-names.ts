import "server-only";
import type { PrizeNames } from "@/lib/domain/prize-line";
import { prizeNamesOf } from "@/lib/domain/prize-names";
import type { LockDb } from "@/lib/services/tournament-facts";

/**
 * Every name a tournament has (`prizeNamesOf`), for a press that has to know whose prize a line is. Read on the client the caller
 * gives, which is its transaction's own: a flight may be renamed while the press waits its turn. The prize pages have the same
 * names from the tournament they have already loaded (`prizeFieldFor`).
 */
export async function prizeNamesNow(db: LockDb, eventId: string): Promise<PrizeNames> {
  const event = await db.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { name: true, playKind: true, leaguePoints: true, attendanceMode: true, bracketMode: true, bracketDraw: true },
  });
  const groups = await db.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { name: true } });
  const stages = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, position: true, description: true } });
  const sides = await db.team.findMany({ where: { eventId }, select: { name: true } });
  return prizeNamesOf({ event, groups, stages, sides: sides.map((s) => s.name) });
}
