import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { findFormat } from "@/lib/formats";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { sidesOfRound } from "@/lib/round-allowance";

/**
 * WHEN A BEST BALL SIDE BEGAN A ROUND (A062, GPL ruling 10 Dec 2026): the one writer and the one clearer.
 *
 * A side has begun a round when a hole score is saved in that round for one of its members WHILE HE IS ON
 * THE SIDE (or on the side's own card). Nothing else starts it: not the round's first card from another
 * group, not when the side was created, not a score its members entered before they were put on it. A side
 * emptied of every member starts again, and so does a round the committee clears as a whole.
 *
 * This file is the only place that writes `SideInRound` (besides `purge.ts`, which deletes a round's rows);
 * `a-side-begins-in-one-place.test.ts` holds it there. Slice 1 RECORDS only: no figure reads the stamp yet.
 */

/** A client a card write can run on: the shared one, or the transaction `scoreWrite` opened. */
export type ScoreDb = Prisma.TransactionClient | typeof prisma;

/**
 * WHAT A CARD WRITE WAS FOR, as the writer needs it to decide which side began.
 *
 *   - a player's own card (`Scorecard`): `teamId: null`, `playerIds: [player]` — the side he is on NOW begins;
 *   - a partner's card filed under a side (`TeamScorecard` with a player): `teamId: side`, `playerIds: [player]` —
 *     that side begins only while he is still a member of it;
 *   - a side's own one card (`TeamScorecard`, no player): `teamId: side`, `playerIds: []` — that side begins
 *     while it has a member.
 *
 * `card` is the strokes written: an empty save (no stroke above 0, `isReturnedCard`) starts nothing.
 */
export type ScoredBy = {
  teamId: string | null;
  playerIds: readonly string[];
  card: readonly (number | null)[];
};

/** Whether a round's format is one whose sides are stamped (Best Ball). Every other format pays nothing. */
export function stampsSides(format: string): boolean {
  return findFormat(format).name === "Best Ball";
}

/**
 * THE ONE WRAP OF EVERY CARD WRITE (`Scorecard`, `TeamScorecard`).
 *
 * Not Best Ball: `write(prisma)` and return — no transaction, no extra query. Every argument is required, so a
 * caller cannot ask without saying the round's format.
 *
 * Best Ball: the card write and the stamp run in ONE transaction, so a refused or failed write can never leave
 * a stamp beside it, and a stamp is never missing beside a card that landed. `write` answers whether its write
 * LANDED (a compare-and-swap that matched nothing, or a first card the unique key refused, did not), and only a
 * landed, returned card stamps. A player on no side stamps nothing; the membership is asked here, at the sink,
 * so a card filed for a removed member cannot start a side. A side already stamped is left exactly as it is:
 * the insert skips a row that exists and the update matches only an unstamped one, so two saves at once leave
 * one row and the first instant.
 *
 * `freezeRoundHandicaps` stays the caller's, after this returns, in the order it always ran.
 */
export async function scoreWrite<T>(
  eventId: string,
  round: { id: string; format: string },
  scored: ScoredBy,
  write: (db: ScoreDb) => Promise<{ landed: boolean; result: T }>,
): Promise<T> {
  if (!stampsSides(round.format)) return (await write(prisma)).result;
  return prisma.$transaction(async (tx) => {
    const done = await write(tx);
    if (done.landed && isReturnedCard(scored.card)) await stampSidesBegun(tx, eventId, round.id, scored);
    return done.result;
  });
}

/**
 * The sides this card begins (`ScoredBy`), among the round's sides as they are NOW (`sidesOfRound`, the one
 * answer). Pure, so the rule can be read and tested apart from the database.
 */
export function sidesThisCardBegins(
  sides: ReadonlyArray<{ id: string; members: ReadonlyArray<{ playerId: string }> }>,
  scored: Pick<ScoredBy, "teamId" | "playerIds">,
): string[] {
  return sides
    .filter((s) => scored.teamId === null || s.id === scored.teamId)
    .filter((s) =>
      scored.playerIds.length === 0
        ? scored.teamId !== null && s.members.length > 0
        : s.members.some((m) => scored.playerIds.includes(m.playerId)),
    )
    .map((s) => s.id);
}

/** Inside the card's own transaction: stamp every side this card begins that has not begun. */
async function stampSidesBegun(tx: Prisma.TransactionClient, eventId: string, stageId: string, scored: ScoredBy): Promise<void> {
  // One read: the round's sides with their members now, and each side's row for this round.
  const teams = await tx.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    select: { id: true, stageId: true, members: { select: { playerId: true } }, rounds: { where: { stageId }, select: { beganAt: true } } },
  });
  const begins = new Set(sidesThisCardBegins(sidesOfRound(teams, stageId), scored));
  const fresh = teams.filter((t) => begins.has(t.id) && !t.rounds.some((r) => r.beganAt !== null)).map((t) => t.id);
  if (fresh.length === 0) return;
  const beganAt = new Date();
  await tx.sideInRound.createMany({
    data: fresh.map((teamId) => ({ eventId, stageId, teamId, beganAt })),
    skipDuplicates: true,
  });
  // A row the freeze made first (`thereAtFreeze`) has no start yet: given one, never overwriting a start.
  await tx.sideInRound.updateMany({ where: { eventId, stageId, teamId: { in: fresh }, beganAt: null }, data: { beganAt } });
}

/**
 * WHAT THE FREEZE RECORDS (`freezeRoundHandicaps`): the sides with a member when a Best Ball round first froze,
 * as statements for the freeze's own transaction. A recorded fact that cannot be rebuilt later (as `frozenPar`,
 * A055), read only behind `A_SIDE_THERE_AT_THE_FREEZE_HAS_BEGUN`. Never touches `beganAt`. Empty (no statement)
 * for any other format, or when no side has a member.
 */
export async function sidesThereAtFreeze(
  eventId: string,
  round: { id: string; format: string },
): Promise<Prisma.PrismaPromise<Prisma.BatchPayload>[]> {
  if (!stampsSides(round.format)) return [];
  const stageId = round.id;
  const teams = await prisma.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    select: { id: true, stageId: true, _count: { select: { members: true } } },
  });
  const there = sidesOfRound(teams, stageId)
    .filter((t) => t._count.members > 0)
    .map((t) => t.id);
  if (there.length === 0) return [];
  return [
    prisma.sideInRound.createMany({ data: there.map((teamId) => ({ eventId, stageId, teamId, thereAtFreeze: true })), skipDuplicates: true }),
    prisma.sideInRound.updateMany({ where: { eventId, stageId, teamId: { in: there } }, data: { thereAtFreeze: true } }),
  ];
}

/**
 * A SIDE STARTS AGAIN: its record for every round (a side emptied of every member), or every side's record for
 * one round (the committee cleared the whole round). Its old cards then start nobody who refills it.
 */
export async function sideStartsAgain(
  db: ScoreDb,
  where: { eventId: string; teamId: string } | { eventId: string; stageId: string },
): Promise<void> {
  await db.sideInRound.deleteMany({ where });
}
