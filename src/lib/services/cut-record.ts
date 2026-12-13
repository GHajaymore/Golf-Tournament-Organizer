import "server-only";
import type { LockDb } from "./tournament-facts";
import { LEFT_THE_FIELD } from "../domain/left-the-field";
import { cutFieldOf, type RoundsDrawn } from "../domain/cut-field";
import { cutFeederOf, cutIsMadeByTheDraw, hasAnyStroke, tableCutGivesCards } from "../domain/cut-ready";

/**
 * THE RECORD OF A CUT MADE BY GIVING OUT CARDS, AND WHO IT STILL HOLDS A PLACE FOR (12 Dec 2026).
 *
 * A stroke cut is recorded by the press that closes the round (`applyStrokeCut`). A cut on a round robin's table is made by
 * giving out the medal's cards, and is recorded here, in the same `Stage.cutMadeAt`, so `cutHasBeenMade` is one answer.
 */
const CUT_STAGE = { id: true, position: true, type: true, format: true, cutEnabled: true, cutMadeAt: true, closedAt: true } as const;

const stagesOf = (db: LockDb, eventId: string) =>
  db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: CUT_STAGE });

/** The cards of `stageId` have just been given out: where that IS the cut, say it is made. Nothing for any other round. */
export async function recordTableCut(tx: LockDb, eventId: string, stageId: string): Promise<void> {
  if (!tableCutGivesCards(await stagesOf(tx, eventId), stageId)) return;
  await tx.stage.update({ where: { id: stageId }, data: { cutMadeAt: new Date() } });
}

/**
 * THE TABLE A CUT WAS TAKEN ON IS GONE: its round robin was drawn afresh, or cleared whole. The medal after it is
 * everybody's again until its cards are given out again, as a round is when the medal before it is re-opened. A medal
 * somebody has already scored in keeps its field: those players were told they were in it, and played.
 */
export async function forgetTableCutsFrom(tx: LockDb, eventId: string, roundRobinIds: readonly string[]): Promise<void> {
  const stages = await stagesOf(tx, eventId);
  for (const round of stages) {
    if (!round.cutMadeAt || !tableCutGivesCards(stages, round.id)) continue;
    if (!roundRobinIds.includes(cutFeederOf(stages, round.id)?.feeder.id ?? "")) continue;
    const cards = await tx.scorecard.findMany({ where: { eventId, stageId: round.id }, select: { strokes: true } });
    if (cards.some((c) => hasAnyStroke(c.strokes))) continue;
    await tx.stage.update({ where: { id: round.id }, data: { cutMadeAt: null } });
  }
}

/** Every match of the tournaments asked for, and every side with its players, as `cutFieldOf` reads who was drawn. None asked for, none read. */
export async function roundsDrawn(db: LockDb, eventIds: readonly string[]): Promise<RoundsDrawn> {
  if (eventIds.length === 0) return { matches: [], sides: [] };
  const eventId = { in: [...eventIds] };
  const [matches, sides] = await Promise.all([
    db.match.findMany({ where: { eventId }, select: { stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true } }),
    db.team.findMany({ where: { eventId }, select: { id: true, members: { select: { playerId: true } } } }),
  ]);
  return { matches, sides };
}

/**
 * WHO MADE THE CUT INTO THIS ROUND AND HAS SINCE LEFT THE FIELD (hunt H3, F3): withdrawn or disqualified, still holding
 * the card the cut gave them. Making the cut again counts them where their scores put them, so their place is not given
 * to the next player by a press that changed no score, and is there if the committee puts them back in. Whether a place
 * left empty is filled is for the Terms of the Competition (Committee Procedures, 5A): the committee does it by entering
 * that player's card. Before the first cut nobody has made it, so nobody is held a place.
 *
 * The same of a round of MATCHES (the Golf Product Lead, 13 Dec 2026): a player, or a side, who withdraws after the round
 * was drawn keeps the place. Drawn again they are in it still, the opponent has a walkover, and the next is not called up.
 */
export async function madeTheCutAndLeft(
  db: LockDb,
  eventId: string,
  round: { id: string; cutMadeAt: Date | null },
): Promise<ReadonlySet<string>> {
  const stages = await stagesOf(db, eventId);
  const drawn = cutIsMadeByTheDraw(stages, round.id) ? cutFieldOf(stages, [], await roundsDrawn(db, [eventId]), round.id, "made") ?? [] : null;
  if (!drawn && !round.cutMadeAt) return new Set();
  const through = drawn ? [...drawn] : (await db.scorecard.findMany({ where: { eventId, stageId: round.id }, select: { playerId: true } })).map((c) => c.playerId);
  const left = await db.player.findMany({
    where: { eventId, id: { in: through }, status: { in: LEFT_THE_FIELD } },
    select: { id: true },
  });
  return new Set(left.map((p) => p.id));
}
