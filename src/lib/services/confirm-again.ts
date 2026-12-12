import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "./round-cards";
import { getSession } from "@/lib/auth";
import {
  CHAMPION_CONFIRM_AGAIN,
  PRIZE_CONFIRM_AGAIN,
  championTakenBackDetail,
  prizeTakenBackDetail,
  scoresDecideThePrize,
  takenBackFrom,
  takenBackPrizeNotes,
  confirmAgainWords,
  type Cause,
} from "@/lib/domain/confirm-again";

/**
 * A RESULT REOPENED TAKES ITS WINNERS BACK TO "CONFIRM AGAIN" (fix group 5, U1). The one writer: the champion on the
 * club's board and every prize a score can decide, each with its line on the record in the same transaction, so an
 * award is never gone without the sentence that says why. See `domain/confirm-again.ts` for the rule and the words.
 *
 * WHAT IT NEVER TOUCHES: a prize measured on the course, a contest's winner, a stake, a fund line, a settlement. The
 * ledger is a record of what happened and no reopening changes it.
 *
 * Runs on the caller's transaction, which holds the Event lock the awards are written under (`setPrizeWinner`).
 * Nothing awarded: two reads and no write.
 */
export async function takeBackAwards(tx: Prisma.TransactionClient, eventId: string, cause: Cause, actor: string): Promise<number> {
  const awarded = await tx.prize.findMany({
    where: { eventId, winnerId: { not: null } },
    orderBy: { position: "asc" },
    select: { id: true, category: true, winnerId: true },
  });
  const prizes = awarded.filter((p) => scoresDecideThePrize(p.category));
  const champions = await tx.honoursEntry.findMany({ where: { eventId }, select: { id: true, championName: true, note: true } });
  if (prizes.length + champions.length === 0) return 0;
  if (prizes.length) await tx.prize.updateMany({ where: { eventId, id: { in: prizes.map((p) => p.id) } }, data: { winnerId: null } });
  if (champions.length) await tx.honoursEntry.deleteMany({ where: { eventId, id: { in: champions.map((c) => c.id) } } });
  await tx.auditLog.createMany({
    data: [
      ...champions.map((c) => ({ eventId, actor, action: CHAMPION_CONFIRM_AGAIN, detail: championTakenBackDetail(c.note ? `${c.championName} (${c.note})` : c.championName, cause) })),
      ...prizes.map((p) => ({ eventId, actor, action: PRIZE_CONFIRM_AGAIN, detail: prizeTakenBackDetail(p.category, p.winnerId ?? "", cause) })),
    ],
  });
  return prizes.length + champions.length;
}

/**
 * The same, for a reopening that is one bare write and holds no transaction of its own. Asked once every check has passed
 * and BEFORE that write, so a tournament busy with another save refuses it in words and no award is left standing under it.
 */
export async function takeBackAwardsFirst(eventId: string, cause: Cause): Promise<{ ok: true } | { ok: false; error: string }> {
  const [prizes, champions] = await Promise.all([
    prisma.prize.count({ where: { eventId, winnerId: { not: null } } }),
    prisma.honoursEntry.count({ where: { eventId } }),
  ]);
  if (prizes + champions === 0) return { ok: true };
  const actor = await actorName();
  const run = () =>
    prisma.$transaction(
      async (tx): Promise<{ ok: true }> => {
        await lockEventFirst(tx, eventId);
        await takeBackAwards(tx, eventId, cause, actor);
        return { ok: true };
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  return refusedIfBusy(run, EVENT_BUSY_REFUSAL);
}

/** Who the line names, as `logAudit` names them. Read before a transaction opens, never inside one. */
export async function actorName(): Promise<string> {
  return (await getSession())?.name || "system";
}

/** What each empty prize line says beside its picker, by prize id. */
export async function prizesToConfirmAgain(
  eventId: string,
  prizes: ReadonlyArray<{ id: string; category: string; winnerId: string | null }>,
): Promise<Map<string, string>> {
  if (prizes.every((p) => p.winnerId)) return new Map();
  const lines = await prisma.auditLog.findMany({
    where: { eventId, action: PRIZE_CONFIRM_AGAIN },
    orderBy: { createdAt: "desc" },
    select: { detail: true },
  });
  if (lines.length === 0) return new Map();
  const players = await prisma.player.findMany({ where: { eventId }, select: { id: true, name: true } });
  const names = new Map(players.map((p) => [p.id, p.name]));
  return takenBackPrizeNotes(prizes, lines.map((l) => l.detail), (id) => names.get(id));
}

/** What each finished tournament waiting for the board says of the champion a reopening took off it, by event id. */
export async function championsToConfirmAgain(eventIds: readonly string[]): Promise<Map<string, string>> {
  const said = new Map<string, string>();
  if (eventIds.length === 0) return said;
  const lines = await prisma.auditLog.findMany({
    where: { eventId: { in: [...eventIds] }, action: CHAMPION_CONFIRM_AGAIN },
    orderBy: { createdAt: "desc" },
    select: { eventId: true, detail: true },
  });
  for (const l of lines) {
    const was = takenBackFrom(l.detail);
    if (was && !said.has(l.eventId)) said.set(l.eventId, confirmAgainWords(was.who, was.cause));
  }
  return said;
}
