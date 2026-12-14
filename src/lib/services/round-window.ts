import "server-only";
import { prisma } from "@/lib/db";
import { roundWindowRefusal } from "@/lib/domain/close-terms";
import { wipesOnCloseFor } from "@/lib/services/close-terms";

/**
 * A Par tournament's rounds fall within `ROUND_WINDOW_DAYS` (Ajay, 2026-09-29):
 * the reason a date is refused, or null. Only where the Par terms apply — the
 * same `wipesOnCloseFor` that decides whether completing deletes it — so a
 * grandfathered club, a paid one and a held tournament date rounds freely.
 *
 * A service (RD-08) because two actions ask it: the day on its own (`setStagePlayedOn`) and a whole round (`saveRound`).
 */
export async function parRoundWindowRefusal(
  eventId: string,
  newDates: string[],
  exceptStageId?: string,
): Promise<string | null> {
  const dated = newDates.filter(Boolean);
  if (dated.length === 0 || !(await wipesOnCloseFor(eventId))) return null;
  const others = (
    await prisma.stage.findMany({
      where: { eventId, ...(exceptStageId ? { id: { not: exceptStageId } } : {}) },
      select: { playedOn: true },
    })
  ).map((s) => s.playedOn);
  return roundWindowRefusal(dated[0], [...others, ...dated.slice(1)]);
}
