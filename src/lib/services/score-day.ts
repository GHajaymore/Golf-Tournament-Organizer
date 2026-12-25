import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { clubToday } from "@/lib/domain/club-clock";
import { logAudit } from "@/lib/services/action-shared";
import { isKnockoutRound, isPlayingRound } from "@/lib/stage-types";

/**
 * THE DAYS A ROUND'S SCORES WENT ON (N-NOTCLOSED; the Golf Product Lead, 11 Dec 2026): the one writer and the one reader.
 *
 * "Live" is said on a round's set day, or on a club day a score went onto one of its cards (`playDayOf`). The cards hold no time of their
 * own, so the first score of each club day leaves one line in the event's record: the round, and when. Nothing is added to the schema, the
 * line goes with the event when it is deleted, and Recent changes does not draw it (`recentChanges`): it is the app's own note.
 *
 * At most one line per round per club day. This process remembers the rounds it has marked today, so a busy round pays one read and one
 * write for the day and nothing for any later hole. Two servers marking at once leave two lines that say the same thing.
 *
 * A mark never fails a score: a card that landed has landed, whatever becomes of the note about it.
 */
export const SCORE_DAY_ACTION = "score-day";

const marked = new Map<string, { zone: string; day: string }>();

/** Whether this process has already marked this round today, in its club's zone. Costs nothing. */
export function scoreDayMarked(stageId: string): boolean {
  const m = marked.get(stageId);
  return m !== undefined && clubToday(m.zone) === m.day;
}

/** A score went onto a card of this round just now. Called after the write, never inside its transaction. */
export async function markScoreDay(eventId: string, stageId: string): Promise<void> {
  if (scoreDayMarked(stageId)) return;
  try {
    const [event, last] = await Promise.all([
      prisma.event.findUnique({ where: { id: eventId }, select: { organization: { select: { timeZone: true } } } }),
      prisma.auditLog.findFirst({
        where: { eventId, action: SCORE_DAY_ACTION, detail: stageId },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
    ]);
    if (!event) return;
    const zone = event.organization?.timeZone ?? "";
    const day = clubToday(zone);
    if (!last || clubToday(zone, last.createdAt) !== day) {
      await logAudit(eventId, "score-day", stageId, { actor: "TourneyHQ" });
    }
    marked.set(stageId, { zone, day });
  } catch {
    // The score is saved. Without the mark the round reads by its set day, and the next hole tries again.
  }
}

/** A knockout result names its tie, not its round: the event's open knockout rounds are marked. */
export async function markKnockoutScoreDay(eventId: string): Promise<void> {
  const stages = await prisma.stage.findMany({ where: { eventId, closedAt: null }, select: { id: true, type: true } }).catch(() => []);
  for (const s of stages.filter((x) => isKnockoutRound(x.type))) await markScoreDay(eventId, s.id);
}

/**
 * Play resumed (Rule 5.7b): the round under way is being played again today, before anybody has saved a hole. The latest open round with
 * results is the one that was stopped; an earlier round nobody closed is not.
 */
export async function markResumedDay(eventId: string, withResult: ReadonlySet<string>): Promise<void> {
  const stages = await prisma.stage
    .findMany({ where: { eventId, closedAt: null }, orderBy: { position: "asc" }, select: { id: true, type: true } })
    .catch(() => []);
  const stopped = stages.filter((s) => isPlayingRound(s.type) && withResult.has(s.id)).pop();
  if (stopped) await markScoreDay(eventId, stopped.id);
}

/**
 * The last instant a score went on, by round, for each of these events. The caller turns it into the CLUB's day (`clubToday(zone, at)`).
 * `db`: the transaction it is asked on, where the caller holds one. Read on the shared client from behind a lock, a tee press waited
 * for a second connection while everybody who needed that tournament waited for the press (row 51).
 */
export async function lastScoredAt(eventIds: readonly string[], db: Pick<Prisma.TransactionClient, "auditLog"> = prisma): Promise<Map<string, Date>> {
  const rows = await db.auditLog.groupBy({
    by: ["detail"],
    where: { eventId: { in: [...eventIds] }, action: SCORE_DAY_ACTION },
    _max: { createdAt: true },
  });
  return new Map(rows.flatMap((r) => (r._max.createdAt ? [[r.detail, r._max.createdAt] as const] : [])));
}
