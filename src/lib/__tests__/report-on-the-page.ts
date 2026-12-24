import type { PrismaClient } from "@prisma/client";
import { reportShown, type ReportShown } from "@/lib/domain/drawn-as-seen";

/**
 * WHAT A PAGE LOADED THIS MOMENT SHOWS OF THE REPORT WAITING ON A TIE, as Approve and Turn down send it (24 Dec 2026): for a row that is
 * about something else, and whose desk has just loaded the page. A row about a page that is behind writes down what it showed itself
 * (`two-desks-on-one-tie.audit.test.ts`).
 */
export async function reportOnThePage(db: Pick<PrismaClient, "bracketReport">, eventId: string, key: string): Promise<ReportShown> {
  return reportShown(await db.bracketReport.findFirstOrThrow({ where: { eventId, key }, select: { reportedById: true, winnerId: true, result: true } }));
}
