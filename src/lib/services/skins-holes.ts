import "server-only";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { ROUND_IS_THE_BACK_NINE, SKINS_OVER_ALL_EIGHTEEN, isSkinsScope, potsOnNewHoles, skinsGameLabel } from "../domain/skins-pot";
import { moneyBookOf } from "./money-book";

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

/** The round's pots: whether anybody has agreed each one, and whether a club set it to its nine. */
async function potsOn(tx: Prisma.TransactionClient, eventId: string, stageId: string) {
  const rows = await tx.skinsPot.findMany({
    where: { eventId, stageId },
    orderBy: { createdAt: "asc" },
    select: { id: true, net: true, scope: true, groupKey: true, buyInCents: true, stakeNote: true, entrants: { select: { playerId: true } } },
  });
  if (rows.length === 0) return [];
  const kept = await tx.auditLog.findMany({ where: { eventId, action: KEEPS_ITS_NINE, matchId: { in: rows.map((r) => r.id) } }, select: { matchId: true } });
  return rows.map((r) => ({
    id: r.id,
    net: r.net,
    scope: r.scope,
    groupKey: r.groupKey,
    live: r.buyInCents > 0 || r.stakeNote.trim() !== "" || r.entrants.length > 0,
    keepsItsNine: kept.some((k) => k.matchId === r.id),
  }));
}

/**
 * THE ROUND'S HOLES CHANGE AND ITS POTS WITH THEM (ruling 10), in the one transaction that writes the round, under the event's
 * lock. The rule is `potsOnNewHoles`; this reads the rows and writes the answer, with a name against each. `said` when people
 * are in a pot that is now played over all eighteen, or when the round took the nine its game is on.
 *
 * `nine` is the nine the round is then on. An eighteen-hole round keeps none ("full"), and which nine it is cut to is asked only
 * once it IS nine: with every named game on the back, it is the back. Read as the front, the cut was refused for good.
 */
export async function potsFollowTheRound(
  tx: Prisma.TransactionClient,
  eventId: string,
  round: { id: string; nine: string },
  holes: number,
  actor: string,
): Promise<{ refused: string } | { said: string | null; nine: string }> {
  const pots = await potsOn(tx, eventId, round.id);
  if (pots.length === 0) return { said: null, nine: round.nine };
  // Games on both nines, and it is the front, where the one on the back has no holes: refused as ruled.
  const on = new Set(pots.filter((p) => p.live && p.scope !== "full").map((p) => p.scope));
  const nine = holes === 9 && round.nine === "full" && on.size === 1 && on.has("back") ? "back" : round.nine;
  const answer = potsOnNewHoles(pots, { holes, nine });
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
  return { said: played.length > 0 ? SKINS_OVER_ALL_EIGHTEEN : nine !== round.nine ? ROUND_IS_THE_BACK_NINE : null, nine };
}

/**
 * WHY A NINE-HOLE ROUND MAY NOT BE MOVED TO THE OTHER NINE, or null: a game whose nine a club set has no holes there (ruling
 * 10). A nine-hole night's own game, stored under the nine the round was on, goes with the round as it always has.
 */
export async function nineRefusal(tx: Prisma.TransactionClient, eventId: string, stageId: string, nine: string): Promise<string | null> {
  const pots = (await potsOn(tx, eventId, stageId)).filter((p) => p.live && p.keepsItsNine);
  return potsOnNewHoles(pots, { holes: 9, nine }).refused;
}

/**
 * The pots that became all eighteen when their round did, for the screens the people in them read. Only while the round IS
 * eighteen: one put back to nine is back on its nine, and there is nothing to say.
 *
 * Read once a draw, with its pots and rounds from the money book. Only a tournament that has a pot asks for the audit lines.
 */
export const potsNowOverEighteen: (eventId: string) => Promise<ReadonlySet<string>> = cache(async (eventId: string) => {
  const { pots, stages } = await moneyBookOf(eventId);
  if (pots.length === 0) return new Set<string>();
  const lines = await prisma.auditLog.findMany({ where: { eventId, action: OVER_ALL_EIGHTEEN, matchId: { not: null } }, select: { matchId: true } });
  const ids = new Set(lines.map((l) => l.matchId));
  const rounds = new Set(stages.filter((s) => s.holes === 18).map((s) => s.id));
  return new Set(pots.filter((p) => ids.has(p.id) && p.scope === "full" && rounds.has(p.stageId)).map((p) => p.id));
});
