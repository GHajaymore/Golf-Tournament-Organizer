import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { findFormat } from "@/lib/formats";
import { isReturnedCard } from "@/lib/domain/round-handicap";
import { sidesOfRound } from "@/lib/round-allowance";
import { whileSidesStand } from "@/lib/services/round-cards";
import { markScoreDay, scoreDayMarked } from "@/lib/services/score-day";

/**
 * WHEN A BEST BALL SIDE BEGAN A ROUND (A062, GPL ruling 10 Dec 2026): the one writer and the one clearer.
 *
 * A side has begun a round when a hole score is saved in that round for one of its members WHILE HE IS ON
 * THE SIDE (or on the side's own card). Nothing else starts it: not the round's first card from another
 * group, not when the side was created, not a score its members entered before they were put on it, not the same
 * card sent again. A side emptied of every member starts again, so does a side whose cards are all cleared, and
 * so does a round the committee clears as a whole.
 *
 * This file is the only place that writes `SideInRound` (besides `purge.ts`, which deletes a round's rows);
 * `a-side-begins-in-one-place.test.ts` holds it there. One reader asks it (`bestBallSideHasBegun`, N-BBSTART): a side
 * that has begun keeps its figure, so a start lost here would re-price a side in play. Hence `oneSaveASide` below.
 */

/** A client a card write can run on: the shared one, or the transaction `scoreWrite` opened. */
export type ScoreDb = Prisma.TransactionClient | typeof prisma;

/** A card's strokes, hole by hole (null: not played yet). */
export type Card = readonly (number | null)[];

/**
 * WHAT A CARD WRITE WAS FOR, as the writer needs it to decide which side began.
 *
 *   - a player's own card (`Scorecard`): `teamId: null`, `playerIds: [player]` — the side he is on NOW begins;
 *   - a partner's card filed under a side (`TeamScorecard` with a player): `teamId: side`, `playerIds: [player]` —
 *     that side begins only while he is still a member of it;
 *   - a side's own one card (`TeamScorecard`, no player): `teamId: side`, `playerIds: []` — that side begins
 *     while it has a member.
 *
 * `card` is the strokes written. `before` answers what the row held before this write (null: no card was
 * stored). It is called only in Best Ball, inside the card's own transaction and before the write, so every
 * other format still pays nothing. A compare-and-swap answers the strokes it compared (the write lands only
 * while the row still holds them). Every upsert reads its own row on the `db` it is handed (held by
 * `a-side-begins-in-one-place.test.ts`). Required, so no caller can leave it out and have a re-sent card start a side
 * (F1 of the second read of #1721).
 *
 * THREE WINDOWS COULD LOSE A START (PE review of #1726), CLOSED 12 Dec 2026 by `oneSaveASide`, before any read:
 *   N1. `writeScorecard`'s plain save read the stored card, then opened the transaction. An empty save of the same
 *       card committing in between left it comparing against a stale card: the old strokes re-sent saved "no hole",
 *       and the side held a card with no start. It reads the row in the transaction now, as the others do.
 *   N2. An empty save racing a partner's first save: neither saw the other, and the side held a hole and no start.
 *   N3. The committee's clear of chosen players (`clearRoundScores`, Event locked first) beside a partner's save.
 */
export type ScoredBy = {
  teamId: string | null;
  playerIds: readonly string[];
  card: Card;
  before: (db: ScoreDb) => Promise<Card | null>;
  /**
   * The card is one of a match's: what the match keeps, or the entry put back, is written with it or not at all
   * (`ruleOnTheCard`), so the write runs in a transaction in every format.
   */
  overAMatch?: boolean;
};

/** Whether a round's format is one whose sides are stamped (Best Ball). Every other format pays nothing. */
export function stampsSides(format: string): boolean {
  return findFormat(format).name === "Best Ball";
}

/**
 * WHETHER A WRITE SAVED A HOLE SCORE (GPL ruling 10 Dec 2026, G2): some hole now holds a stroke that the row did
 * not hold before. The same card sent again (an offline queue replaying, the screen that saves and certifies
 * together, a file imported twice) saves no hole, so it starts no side; nor does a write that only CLEARS holes.
 * Changing a hole's score is saving one. Pure; `before` null is "no card was stored".
 */
export function savesAHole(before: Card | null, after: Card): boolean {
  return after.some((s, i) => typeof s === "number" && s > 0 && s !== (before?.[i] ?? null));
}

/** A stored card's strokes (`strokes` JSON), read leniently: anything not a number is no score. Null for no row. */
export function cardOfRow(row: { strokes: string } | null): Card | null {
  if (!row) return null;
  try {
    const raw: unknown = JSON.parse(row.strokes);
    return Array.isArray(raw) ? raw.map((s) => (typeof s === "number" ? s : null)) : [];
  } catch {
    return [];
  }
}

/**
 * THE TRANSACTION A BEST BALL SAVE RUNS IN, with its limits said rather than left to Prisma's defaults (2 s to get a
 * connection, 5 s to finish). F3 of the second read of #1721: the save is a few statements (the stored card, the
 * write, the round's sides, at most two stamp writes) and is measured on real rows by
 * `a-side-is-stamped-at-its-first-score.audit.test.ts`, which prints the figure; production reaches its database through
 * a pooled endpoint, one round trip a statement. A save that is only slow must not fail on a default limit, so the
 * finish is the redraw's 10 s (`teams.ts`), and the wait for a connection 5 s, for a burst of saves at the turn.
 */
export const SCORE_WRITE_TRANSACTION = { maxWait: 5_000, timeout: 10_000 } as const;

/**
 * THE SAVES OF ONE SIDE GO ONE AT A TIME, and none beside a press that holds the Event (N1 to N3 above, 12 Dec 2026).
 *
 * The Event row FOR KEY SHARE first (LOCK ORDER B140: Event, then everything else): it waits for a join, a removal, a draw
 * or a clear in hand (`lockEventFirst`) and then sees what it wrote; two cards landing together do not wait for each
 * other on it. Then the rows of the sides this card belongs to, in id order, so two partners' saves are taken in turn and
 * the second sees the first. Other sides' saves pass. FOR NO KEY UPDATE: a side's card being inserted elsewhere
 * (the foreign key's own lock) is not held up.
 */
async function oneSaveASide(tx: Prisma.TransactionClient, eventId: string, stageId: string, scored: Pick<ScoredBy, "teamId" | "playerIds">): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} FOR KEY SHARE`;
  const players = [...scored.playerIds];
  await tx.$queryRaw`
    SELECT t."id" FROM "Team" t
    WHERE t."eventId" = ${eventId} AND (t."stageId" = ${stageId} OR t."stageId" IS NULL)
      AND (t."id" = ${scored.teamId}::text
        OR (${scored.teamId}::text IS NULL AND EXISTS (SELECT 1 FROM "TeamMember" m WHERE m."teamId" = t."id" AND m."playerId" = ANY(${players}::text[]))))
    ORDER BY t."id" FOR NO KEY UPDATE OF t`;
}

/**
 * THE ONE WRAP OF EVERY CARD WRITE (`Scorecard`, `TeamScorecard`).
 *
 * Not Best Ball: `write(prisma)` and return — no transaction, unless the card is a match's (`overAMatch`). Every argument is
 * required, so a caller cannot ask without saying the round's format.
 *
 * THE DAY IS MARKED HERE TOO (N-NOTCLOSED, 11 Dec 2026): the round's first hole saved on a club day says the round is being played that day
 * (`markScoreDay`). Only until it is marked is the stored card read first, so a card merely sent again marks nothing; every later hole of
 * the day pays nothing at all.
 *
 * Best Ball: the card write and the stamp run in ONE transaction (`SCORE_WRITE_TRANSACTION`), so a refused or
 * failed write can never leave a stamp beside it, and a stamp is never missing beside a card that landed. `write`
 * answers whether its write LANDED (a compare-and-swap that matched nothing, or a first card the unique key
 * refused, did not), and only a landed write that SAVED A HOLE (`savesAHole`, against `scored.before`) stamps. A
 * player on no side stamps nothing; the membership is asked here, at the sink, so a card filed for a removed
 * member cannot start a side. A side already stamped is left exactly as it is: the insert skips a row that exists
 * and the update matches only an unstamped one, so two saves at once leave one row and the first instant.
 *
 * A landed write that EMPTIES a card which held a score (a mis-keyed hole cleared by an empty save) starts its
 * side again when the side then holds no returned card at all (`sidesLeftWithoutACardStartAgain`; F2 of the same
 * read). What stays open is the design's named residual: a side still holding a card a member entered before he
 * joined keeps its stamp, which is the committee's re-work to settle.
 *
 * `freezeRoundHandicaps` stays the caller's, after this returns, in the order it always ran.
 */
export async function scoreWrite<T>(
  eventId: string,
  round: { id: string; format: string },
  scored: ScoredBy,
  write: (db: ScoreDb) => Promise<{ landed: boolean; result: T }>,
): Promise<T> {
  if (!stampsSides(round.format)) {
    const unmarked = !scoreDayMarked(round.id);
    const save = async (db: ScoreDb) => {
      const before = unmarked ? await scored.before(db) : null;
      return { before, done: await write(db) };
    };
    const { before, done } = scored.overAMatch ? await whileSidesStand(eventId, save) : await save(prisma);
    if (unmarked && done.landed && savesAHole(before, scored.card)) await markScoreDay(eventId, round.id);
    return done.result;
  }
  let saved = false;
  const result = await prisma.$transaction(async (tx) => {
    await oneSaveASide(tx, eventId, round.id, scored);
    const before = await scored.before(tx);
    const done = await write(tx);
    if (done.landed) {
      saved = savesAHole(before, scored.card);
      if (saved) await stampSidesBegun(tx, eventId, round.id, scored);
      else if (before !== null && isReturnedCard(before) && !isReturnedCard(scored.card)) await sidesLeftWithoutACardStartAgain(tx, eventId, round, scored);
    }
    return done.result;
  }, SCORE_WRITE_TRANSACTION);
  // After the transaction, on its own connection: a mark that fails can never take the card with it.
  if (saved) await markScoreDay(eventId, round.id);
  return result;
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
 * The sides a card BELONGS to now, among the round's sides: the side it is filed under (`teamId`), or, for a
 * player's own card, every side he is on. Wider than `sidesThisCardBegins`: a card filed under a side for a
 * member since removed still belongs to that side, and clearing it can leave the side with nothing. Pure.
 */
export function sidesOfThisCard<S extends { id: string; members: ReadonlyArray<{ playerId: string }> }>(
  sides: ReadonlyArray<S>,
  scored: Pick<ScoredBy, "teamId" | "playerIds">,
): S[] {
  return sides.filter((s) => (scored.teamId !== null ? s.id === scored.teamId : s.members.some((m) => scored.playerIds.includes(m.playerId))));
}

/**
 * THE SIDES THAT HOLD A RETURNED CARD IN A ROUND: a card filed under the side (any player, or the side's own), or
 * a current member's own card, with a stroke above 0 (`isReturnedCard`). The one answer to "has this side a card
 * in", asked by the save path here and by `sidePlayedIn` (`round-handicap.ts`). Two reads, in turn (a transaction
 * runs its statements one at a time anyway).
 */
export async function sidesHoldingACard(
  db: ScoreDb,
  eventId: string,
  stageId: string,
  sides: ReadonlyArray<{ id: string; memberIds: readonly string[] }>,
): Promise<Set<string>> {
  const holding = new Set<string>();
  if (sides.length === 0) return holding;
  const returned = (strokes: string) => isReturnedCard(cardOfRow({ strokes }) ?? []);
  const filed = await db.teamScorecard.findMany({ where: { eventId, stageId, teamId: { in: sides.map((s) => s.id) } }, select: { teamId: true, strokes: true } });
  for (const c of filed) if (returned(c.strokes)) holding.add(c.teamId);
  const memberIds = [...new Set(sides.flatMap((s) => s.memberIds))];
  if (memberIds.length === 0) return holding;
  const own = await db.scorecard.findMany({ where: { eventId, stageId, playerId: { in: memberIds } }, select: { playerId: true, strokes: true } });
  const playedBy = new Set(own.filter((c) => returned(c.strokes)).map((c) => c.playerId));
  for (const s of sides) if (s.memberIds.some((id) => playedBy.has(id))) holding.add(s.id);
  return holding;
}

/**
 * A SIDE WHOSE SCORES WERE CLEARED STARTS AGAIN (F2 of the second read of #1721): after a card that held a score is
 * emptied (an empty save, inside `scoreWrite`'s transaction; or the committee clearing chosen players' cards,
 * `clearRoundScores`), every side the card belongs to (`sidesOfThisCard`) that had begun and now holds no returned
 * card at all (`sidesHoldingACard`) loses its start. Only the start: `thereAtFreeze` is a fact about the freeze and
 * stays. A side still holding any card keeps its stamp. Best Ball only; any other format asks nothing.
 */
export async function sidesLeftWithoutACardStartAgain(
  db: ScoreDb,
  eventId: string,
  round: { id: string; format: string },
  scored: Pick<ScoredBy, "teamId" | "playerIds">,
): Promise<void> {
  if (!stampsSides(round.format)) return;
  const stageId = round.id;
  const teams = await db.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    select: { id: true, stageId: true, members: { select: { playerId: true } }, rounds: { where: { stageId }, select: { beganAt: true } } },
  });
  const begun = sidesOfThisCard(sidesOfRound(teams, stageId), scored).filter((t) => t.rounds.some((r) => r.beganAt !== null));
  if (begun.length === 0) return;
  const holding = await sidesHoldingACard(db, eventId, stageId, begun.map((t) => ({ id: t.id, memberIds: t.members.map((m) => m.playerId) })));
  const empty = begun.filter((t) => !holding.has(t.id)).map((t) => t.id);
  if (empty.length === 0) return;
  await db.sideInRound.updateMany({ where: { eventId, stageId, teamId: { in: empty } }, data: { beganAt: null } });
}

/**
 * WHAT THE FREEZE RECORDS (`freezeRoundHandicaps`): the sides with a member when a Best Ball round first froze,
 * as statements for the freeze's own transaction, read on it too (`db`), so the sides recorded are the sides its
 * figures were worked from. A recorded fact that cannot be rebuilt later (as `frozenPar`,
 * A055), read only behind `A_SIDE_THERE_AT_THE_FREEZE_HAS_BEGUN`. Never touches `beganAt`. Empty (no statement)
 * for any other format, or when no side has a member.
 */
export async function sidesThereAtFreeze(
  db: ScoreDb,
  eventId: string,
  round: { id: string; format: string },
): Promise<Prisma.PrismaPromise<Prisma.BatchPayload>[]> {
  if (!stampsSides(round.format)) return [];
  const stageId = round.id;
  const teams = await db.team.findMany({
    where: { eventId, OR: [{ stageId }, { stageId: null }] },
    select: { id: true, stageId: true, _count: { select: { members: true } } },
  });
  const there = sidesOfRound(teams, stageId)
    .filter((t) => t._count.members > 0)
    .map((t) => t.id);
  if (there.length === 0) return [];
  return [
    db.sideInRound.createMany({ data: there.map((teamId) => ({ eventId, stageId, teamId, thereAtFreeze: true })), skipDuplicates: true }),
    db.sideInRound.updateMany({ where: { eventId, stageId, teamId: { in: there } }, data: { thereAtFreeze: true } }),
  ];
}

/** The round's freeze was released (`handicapsFollowAgain`): no side was there at a freeze that no longer stands. */
export async function noFreezeToBeThereAt(db: ScoreDb, eventId: string, stageId: string): Promise<void> {
  await db.sideInRound.updateMany({ where: { eventId, stageId, thereAtFreeze: true }, data: { thereAtFreeze: false } });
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
