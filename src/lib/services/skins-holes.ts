import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { SKINS_OVER_ALL_EIGHTEEN, isSkinsScope, potsOnNewHoles, skinsGameLabel } from "../domain/skins-pot";

/**
 * A SKINS POT AND ITS ROUND'S HOLES (ruling 10, 14 Dec 2026): the one writer that moves a round's pots when its holes change,
 * and the one reader of which pots that happened to. The rule itself is `potsOnNewHoles` (`domain/skins-pot.ts`).
 *
 * It is open only before the round's first score, so nothing won can move; the app records it and moves no money.
 */

/** The audit line of a pot whose round was made eighteen holes: its pot is played over all of them now (ruling 10). */
const OVER_ALL_EIGHTEEN = "skins.holes";
/** The audit line of a pot whose nine a club set on an eighteen-hole round that was then cut to nine. */
const KEEPS_ITS_NINE = "skins.nine-kept";

/**
 * THE ROUND'S HOLES CHANGE AND ITS POTS WITH THEM (ruling 10), in the one transaction that writes the round, under the event's
 * lock. The rule is `potsOnNewHoles`; this reads the rows and writes the answer, with a name against each. `said` when people
 * are in a pot that is now played over all eighteen.
 */
export async function potsFollowTheRound(
  tx: Prisma.TransactionClient,
  eventId: string,
  round: { id: string; nine: string },
  holes: number,
  actor: string,
): Promise<{ refused: string } | { said: string | null }> {
  const rows = await tx.skinsPot.findMany({
    where: { eventId, stageId: round.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, net: true, scope: true, groupKey: true, buyInCents: true, stakeNote: true, entrants: { select: { playerId: true } } },
  });
  if (rows.length === 0) return { said: null };
  const kept = await tx.auditLog.findMany({ where: { eventId, action: KEEPS_ITS_NINE, matchId: { in: rows.map((r) => r.id) } }, select: { matchId: true } });
  const pots = rows.map((r) => ({
    id: r.id,
    net: r.net,
    scope: r.scope,
    groupKey: r.groupKey,
    live: r.buyInCents > 0 || r.stakeNote.trim() !== "" || r.entrants.length > 0,
    keepsItsNine: kept.some((k) => k.matchId === r.id),
  }));
  const answer = potsOnNewHoles(pots, { holes, nine: round.nine });
  if (answer.refused) return { refused: answer.refused };
  if (answer.drop.length > 0) await tx.skinsPot.deleteMany({ where: { id: { in: answer.drop }, eventId } });
  if (answer.overAll.length > 0) await tx.skinsPot.updateMany({ where: { id: { in: answer.overAll }, eventId }, data: { scope: "full" } });
  const named = (pot: (typeof pots)[number], scope: string) => {
    const label = skinsGameLabel(pot.net, isSkinsScope(scope) ? scope : "full", 18);
    return pot.groupKey ? `${pot.groupKey} — ${label}` : label;
  };
  const played = pots.filter((p) => p.live && answer.overAll.includes(p.id));
  for (const pot of played) {
    const detail = `${named(pot, "full")}: the round was made 18 holes, so it is played over all 18`;
    await tx.auditLog.create({ data: { eventId, matchId: pot.id, actor, action: OVER_ALL_EIGHTEEN, detail } });
  }
  for (const pot of pots.filter((p) => answer.keep.includes(p.id) && !p.keepsItsNine)) {
    const detail = `${named(pot, pot.scope)}: the round was cut to that nine, and the game keeps it`;
    await tx.auditLog.create({ data: { eventId, matchId: pot.id, actor, action: KEEPS_ITS_NINE, detail } });
  }
  return { said: played.length > 0 ? SKINS_OVER_ALL_EIGHTEEN : null };
}

/**
 * The pots that became all eighteen when their round did, for the screens the people in them read. Only while the round IS
 * eighteen: one put back to nine is back on its nine, and there is nothing to say.
 */
export async function potsNowOverEighteen(eventId: string): Promise<ReadonlySet<string>> {
  const lines = await prisma.auditLog.findMany({ where: { eventId, action: OVER_ALL_EIGHTEEN, matchId: { not: null } }, select: { matchId: true } });
  const ids = lines.flatMap((l) => (l.matchId ? [l.matchId] : []));
  if (ids.length === 0) return new Set();
  const pots = await prisma.skinsPot.findMany({ where: { eventId, id: { in: ids }, scope: "full" }, select: { id: true, stageId: true, scope: true, groupKey: true } });
  const rounds = await prisma.stage.findMany({ where: { eventId, id: { in: pots.map((p) => p.stageId) }, holes: 18 }, select: { id: true } });
  return new Set(pots.filter((p) => rounds.some((r) => r.id === p.stageId)).map((p) => p.id));
}
