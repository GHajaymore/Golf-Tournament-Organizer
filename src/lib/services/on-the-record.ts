import "server-only";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/services/action-shared";

/** One line of a match for Recent changes: once since its result was dated (a concession keeps its day), however often the same thing is sent. */
export async function onTheRecordOnce(match: { id: string; eventId: string; scoredAt: Date | null }, action: string, line: string, actor?: string): Promise<void> {
  const there = await prisma.auditLog.findFirst({
    where: { eventId: match.eventId, matchId: match.id, action, detail: line, ...(match.scoredAt ? { createdAt: { gte: match.scoredAt } } : {}) },
    select: { id: true },
  });
  if (!there) await logAudit(match.eventId, action, line, { matchId: match.id, actor });
}
