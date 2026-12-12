import { prisma } from "@/lib/db";
import type { StakedNetPots } from "@/lib/domain/best-ball-side-rework";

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
}/**
 * Which of the round's pots have a stake and are worked on NET scores: low net, and a net skins pot. A re-work moves net
 * scores, so each may change; the re-work's confirm names it only when it is there (`netPotsMayChange`).
 */
export async function stakedNetPotsOn(eventId: string, stageId: string): Promise<StakedNetPots> {
  const where = { eventId, stageId, buyInCents: { gt: 0 } };
  const [lowNet, netSkins] = await Promise.all([
    prisma.sideGame.count({ where: { ...where, kind: "low-net" } }),
    prisma.skinsPot.count({ where: { ...where, net: true } }),
  ]);
  return { lowNet: lowNet > 0, netSkins: netSkins > 0 };
}
