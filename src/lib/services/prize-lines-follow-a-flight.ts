import "server-only";
import { prisma } from "@/lib/db";
import { flightLabel } from "@/lib/domain/flight-label";
import { PRIZE_CATEGORY_MAX } from "@/lib/domain/prize-amount";
import { prizeLineRenamed } from "@/lib/domain/prize-line";

/**
 * THE PRIZE LINES THAT TAKE A FLIGHT'S NEW NAME WITH IT (H12-2, 18 Dec 2026).
 *
 * A prize line is tied to its flight by the flight's name and by nothing else, so "Flight C — Winner" was nobody's prize once
 * Flight C was called "Seniors": its winner list opened on the winner of the tournament. Renaming a flight renames its lines.
 *
 * NOT WHERE TWO FLIGHTS GO BY ONE NAME on the way: to swap A and B a committee calls A "B" first, and lines that followed it
 * could not be told from B's own a press later. The lines stay as they were typed, and are right again when the swap is done.
 */
export async function prizeLinesToRename(eventId: string, groupId: string, name: string): Promise<{ id: string; category: string }[]> {
  const [flights, prizes] = await Promise.all([
    prisma.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true, name: true } }),
    prisma.prize.findMany({ where: { eventId }, select: { id: true, category: true } }),
  ]);
  const at = flights.findIndex((f) => f.id === groupId);
  if (at < 0) return [];
  const labels = flights.map((f, i) => flightLabel(f.name, i));
  const was = labels[at];
  const now = flightLabel(name, at);
  const another = new Set(labels.filter((_, i) => i !== at).map((l) => l.toLowerCase()));
  if (was === now || another.has(was.toLowerCase()) || another.has(now.toLowerCase())) return [];
  return prizes.flatMap((p) => {
    const category = prizeLineRenamed(p.category, labels, was, now, PRIZE_CATEGORY_MAX);
    return category === null ? [] : [{ id: p.id, category }];
  });
}
