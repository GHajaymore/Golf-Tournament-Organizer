import { cardOfRow, scoreWrite } from "../services/side-in-round";

/**
 * A HOLE SAVED FOR ONE MEMBER OF A BEST BALL SIDE, through the one wrap every card write goes through, so the side has
 * BEGUN by the record (`SideInRound.beganAt`). A `TeamScorecard` row made straight on the database is a card nobody
 * saved: no side began by it, and a side that has not begun is priced again at every change to it (N-BBSTART). For the
 * audits, whose fixtures need a side that has started. It does not freeze the round; the caller does.
 */
export async function scoreForASide(at: { eventId: string; stageId: string; teamId: string; playerId: string }, strokes: (number | null)[] = new Array(18).fill(5)): Promise<void> {
  const { eventId, stageId, teamId, playerId } = at;
  const key = { stageId_matchId_teamId_playerId: { stageId, matchId: "", teamId, playerId } };
  const card = JSON.stringify(strokes);
  await scoreWrite(
    eventId,
    { id: stageId, format: "Best Ball" },
    { teamId, playerIds: [playerId], card: strokes, before: async (db) => cardOfRow(await db.teamScorecard.findUnique({ where: key, select: { strokes: true } })) },
    async (db) => ({
      landed: true,
      result: await db.teamScorecard.upsert({ where: key, update: { strokes: card }, create: { eventId, stageId, matchId: "", teamId, playerId, strokes: card } }),
    }),
  );
}
