import { prisma } from "@/lib/db";

/**
 * TWO FACTS A CONFIRM MAY SAY ABOUT MONEY, asked once (T5). Reads only: nothing here writes, and nothing moves money.
 */

/** Payments recorded ("Mark settled") on this tournament. A clear leaves them; the confirm says so when there are some. */
export async function paymentsRecorded(eventId: string): Promise<number> {
  return prisma.settlement.count({ where: { eventId } });
}

/**
 * Whether the round holds a low net pot with a stake. A re-work moves net scores, so the pot may change; the re-work's
 * confirm says so only when this is true (`STAKED_LOW_NET_MAY_CHANGE`).
 */
export async function lowNetStakedOn(eventId: string, stageId: string): Promise<boolean> {
  const n = await prisma.sideGame.count({ where: { eventId, stageId, kind: "low-net", buyInCents: { gt: 0 } } });
  return n > 0;
}
