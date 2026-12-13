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
import { cardCells, storedPickUpMarks } from "@/lib/domain/pick-up-mark";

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

/**
 * THE ROUND'S RESULTS AS THEY ARE STORED, to be compared after a correction, or null when nothing has been awarded: then
 * there is nothing to take back, and a save on the course costs two counts. Holes as the board reads them, so a save that
 * changes none of them is no change: "P" where a pick-up was said, and never who signed the card or when.
 */
export async function resultsUnderAwards(eventId: string, stageId: string): Promise<string | null> {
  const [prizes, champions] = await Promise.all([
    prisma.prize.count({ where: { eventId, winnerId: { not: null } } }),
    prisma.honoursEntry.count({ where: { eventId } }),
  ]);
  if (prizes + champions === 0) return null;
  const list = (json: string): unknown[] => {
    try {
      const parsed: unknown = JSON.parse(json);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const orderBy = { id: "asc" } as const;
  const [cards, sideCards, matches, matchCards] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId, stageId }, orderBy, select: { playerId: true, strokes: true, pickUpMarks: true } }),
    prisma.teamScorecard.findMany({ where: { eventId, stageId }, orderBy, select: { id: true, strokes: true, pickedUp: true } }),
    prisma.match.findMany({ where: { eventId, stageId }, orderBy, select: { id: true, holes: true, forfeitedBy: true } }),
    prisma.matchScorecard.findMany({ where: { eventId, match: { stageId } }, orderBy, select: { id: true, strokes: true } }),
  ]);
  return JSON.stringify([
    cards.map((c) => {
      const strokes = list(c.strokes) as (number | null)[];
      return [c.playerId, cardCells(strokes, storedPickUpMarks(c.pickUpMarks, strokes.length))];
    }),
    sideCards.map((c) => [c.id, list(c.strokes), list(c.pickedUp).map((p) => p === true)]),
    matches.map((m) => [m.id, list(m.holes), m.forfeitedBy]),
    matchCards.map((c) => [c.id, list(c.strokes)]),
  ]);
}

/**
 * A RESULT CORRECTED UNDER AN AWARD TAKES THE AWARD BACK (G4, 13 Dec 2026), as reopening it does: Ann's 70 won low gross and
 * was paid; corrected to 72 without reopening anything, the prize list and the report went on saying Ann. `stood` is
 * `resultsUnderAwards`, read before the write, so it is asked of what the save CHANGED: a group's cards saved again as
 * they were take nothing back. Called after the write by every press that asks the draw again
 * (`a-corrected-card-asks-the-draw-again.test.ts`).
 */
export async function takeBackAwardsIfChanged(eventId: string, stageId: string, stood: string | null, cause: Cause): Promise<void> {
  if (stood === null || stood === (await resultsUnderAwards(eventId, stageId))) return;
  // The result is saved, so a tournament that is busy is asked again before it is said.
  for (let tries = 0; tries < 3; tries += 1) {
    if ((await takeBackAwardsFirst(eventId, cause)).ok) return;
  }
  throw new Error(AWARDS_STILL_STAND);
}
const AWARDS_STILL_STAND =
  "The result is saved, but the prizes given on the old one could not be taken back just now. Check Prizes and award them again.";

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
