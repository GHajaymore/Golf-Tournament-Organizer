import "server-only";
import type { Prisma } from "@prisma/client";
import { drawIsPublished } from "../domain/bracket";
import { isLaunched } from "../domain/lifecycle-state";

/** The rounds the record says were closed at some time, and when last marked, by id: a re-opened one had published its draw. */
export async function roundsOnceClosed(eventId: string, db: Prisma.TransactionClient): Promise<Map<string, Date>> {
  const lines = await db.auditLog.findMany({ where: { eventId, action: "round-closed", matchId: { not: null } }, select: { matchId: true, createdAt: true } });
  return new Map(lines.map((l) => [l.matchId ?? "", l.createdAt]));
}

/**
 * WHETHER THE PLAYERS HAVE EVER BEEN SHOWN THE DRAW (review of 24 Dec 2026, M1): it is published now, or it was, and a round before the
 * knockout has been opened again since, which takes nothing back (G1). So whoever left after that keeps the place, and the tie is a
 * walkover. The ONE answer, for the page that draws the flights (`loadEventState`) and for every write that fixes or re-opens a draw
 * (`knockout-result.ts`): with a memory in one and none in the other, the page offered to move a player the draw had given a walkover.
 *
 * It reads the record only while the draw is not published, which is where the memory is needed.
 */
export async function drawWasEverPublished(
  db: Prisma.TransactionClient,
  eventId: string,
  event: { status: string },
  /** Every stage, in order. */
  stages: ReadonlyArray<{ id: string; type: string; closedAt: Date | string | null }>,
): Promise<boolean> {
  if (drawIsPublished(event, stages)) return true;
  // Before the launch no player has been shown anything, whatever was closed.
  if (!isLaunched(event.status)) return false;
  const closedBefore = await roundsOnceClosed(eventId, db);
  const shown = drawIsPublished(event, stages.map((s) => ({ type: s.type, closedAt: s.closedAt ?? closedBefore.get(s.id) ?? null })));
  return shown;
}
