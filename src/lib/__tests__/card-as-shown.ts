import type { PrismaClient } from "@prisma/client";
import { shownCard, strokesAsShown, type ShownCard } from "@/lib/domain/card-approval";

/**
 * THE CARD AS SCORE ENTRY SHOWS IT, for a test that presses [[Approve anyway]] (D19-IMPORT-ONLY): `approveScorecard` approves
 * only the card its screen showed, so a test sends the card as it is stored, exactly as the approval panel is drawn with it.
 * No card: the revision of no strokes, which a card that exists never matches.
 */
export async function cardAsShown(prisma: PrismaClient, stageId: string, playerId: string): Promise<ShownCard> {
  const row = await prisma.scorecard.findFirst({ where: { stageId, playerId }, select: { strokes: true, status: true } });
  return row ? shownCard(strokesAsShown(row.strokes), row.status) : shownCard([], "entered");
}
