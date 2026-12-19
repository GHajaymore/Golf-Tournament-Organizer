import "server-only";
import { parseFlightPlan } from "@/lib/domain/bracket-flights";
import { flightLabel } from "@/lib/domain/flight-label";
import { PRIZE_CATEGORY_MAX } from "@/lib/domain/prize-amount";
import { prizeLineRenamed } from "@/lib/domain/prize-line";
import type { LockDb } from "@/lib/services/tournament-facts";

/** A flight of the field (a `Group`), or a flight of the knockout's own draw, by its place in the draw. */
export type RenamedFlight = { groupId: string } | { draw: number };

/**
 * THE PRIZE LINES THAT TAKE A FLIGHT'S NEW NAME WITH IT (H12-2, 18 Dec 2026).
 *
 * A prize line is tied to its flight by the flight's name and by nothing else, so "Flight C — Winner" was nobody's prize once
 * Flight C was called "Seniors": its winner list opened on the winner of the tournament. Renaming a flight renames its lines,
 * whichever kind of flight it is. Read on the client the caller gives, which is its transaction's own when it writes them.
 *
 * NOT WHERE TWO FLIGHTS GO BY ONE NAME on the way: to swap A and B a committee calls A "B" first, and lines that followed it
 * could not be told from B's own a press later. The lines stay as they were typed, and are right again when the swap is done.
 *
 * A NAME THE FIELD AND THE DRAW SHARE IS THE DRAW'S, as `prizeFieldFor` reads it: renaming the field's flight leaves the lines
 * with the draw, and they go with the draw's flight when that is renamed, to the field's new name if that is what it is given.
 * One flight alone is the whole field, with no line of its own to carry.
 */
export async function prizeLinesToRename(
  db: LockDb,
  eventId: string,
  flight: RenamedFlight,
  name: string,
): Promise<{ was: string; now: string; lines: { id: string; from: string; to: string }[] }> {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { bracketMode: true, bracketDraw: true } });
  const groups = await db.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true, name: true } });
  const ofTheField = groups.map((g, i) => flightLabel(g.name, i));
  const ofTheDraw = event?.bracketMode === "flights" ? (parseFlightPlan(event.bracketDraw)?.brackets.map((b) => b.name) ?? []) : [];
  const inTheDraw = "draw" in flight;
  const own = inTheDraw ? ofTheDraw : ofTheField;
  const at = inTheDraw ? flight.draw : groups.findIndex((g) => g.id === flight.groupId);
  const was = own[at] ?? "";
  const now = inTheDraw ? name.trim() : flightLabel(name, at);
  const same = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase();
  const others = own.filter((_, i) => i !== at);
  const notItsOwn = inTheDraw ? others : [...others, ...ofTheDraw];
  if (!was || was === now || own.length < 2 || notItsOwn.some(same(was)) || notItsOwn.some(same(now))) return { was, now, lines: [] };
  const labels = [...ofTheDraw, ...ofTheField.filter((l) => !ofTheDraw.some(same(l)))];
  const prizes = await db.prize.findMany({ where: { eventId }, select: { id: true, category: true } });
  return {
    was,
    now,
    lines: prizes.flatMap((p) => {
      const to = prizeLineRenamed(p.category, labels, was, now, PRIZE_CATEGORY_MAX);
      return to === null ? [] : [{ id: p.id, from: p.category, to }];
    }),
  };
}
