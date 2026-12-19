import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { ScoresShown } from "@/lib/domain/clear-scores";

/**
 * CLEAR SCORES EMPTIES ONLY WHAT ITS PAGE SHOWED (19 Dec 2026).
 *
 * `clearRoundScores` took whatever was stored when it ran. An older open page, or a second press after a lost answer, took scores
 * entered since, with no undo. So the page is drawn with one mark for each score it stands on, the press hands them back, and the
 * action makes the marks of the rows it is about to take, here too. One it was not handed, and nothing is cleared.
 *
 * ONE MARK A SCORE, not one for the round: clearing one player's card in a round being played is not refused because another group
 * has entered a hole. A score already taken away is no reason either: nothing unseen goes.
 *
 * The row's id is in its mark, so a card cleared and entered again with the same scores is another card. A match keeps its row
 * through a clear, so when it was scored is in its mark.
 */
type Db = Prisma.TransactionClient;

/** The rows asked about, a filter for each table a clear takes scores from. `playoffs: null` asks for none: a selection leaves them. */
export interface ScoresWhere {
  cards: Prisma.ScorecardWhereInput;
  sideCards: Prisma.TeamScorecardWhereInput;
  matches: Prisma.MatchWhereInput;
  matchCards: Prisma.MatchScorecardWhereInput;
  playoffs: Prisma.LeaguePlayoffHoleWhereInput | null;
}

/** Whether a stored list holds anything. One that cannot be read is something: never called blank. */
function holdsSomething(json: string | null): boolean {
  if (!json) return false;
  try {
    const raw: unknown = JSON.parse(json);
    return !Array.isArray(raw) || raw.some((v) => v !== null && v !== false && v !== "");
  } catch {
    return true;
  }
}

const markOf = (...what: (string | boolean | null)[]): string => createHash("sha256").update(JSON.stringify(what)).digest("hex").slice(0, 16);

/** The marks of every score in those rows, each with its round. A row holding no score has none. */
export async function scoreMarks(where: ScoresWhere, db: Db = prisma): Promise<{ stageId: string; mark: string }[]> {
  const cards = await db.scorecard.findMany({
    where: where.cards,
    select: { id: true, stageId: true, strokes: true, pickUpMarks: true, certifiedBy: true, status: true },
  });
  const sideCards = await db.teamScorecard.findMany({ where: where.sideCards, select: { id: true, stageId: true, strokes: true, pickedUp: true } });
  const matches = await db.match.findMany({
    where: where.matches,
    select: { id: true, stageId: true, holes: true, resultOnly: true, forfeitedBy: true, absentSide: true, scoreStatus: true, attestedBy: true, scoredAt: true },
  });
  const matchCards = await db.matchScorecard.findMany({ where: where.matchCards, select: { id: true, strokes: true, match: { select: { stageId: true } } } });
  const playoffs = where.playoffs
    ? await db.leaguePlayoffHole.findMany({ where: where.playoffs, select: { id: true, stageId: true, clubLowId: true, clubHighId: true, winnerId: true, note: true, decidedAt: true } })
    : [];
  return [
    // Reopening an approved card keeps who signed it, so the organizer's own step just before a clear leaves the mark as it was.
    ...cards
      .filter((c) => holdsSomething(c.strokes) || holdsSomething(c.pickUpMarks) || c.certifiedBy !== "")
      .map((c) => ({ stageId: c.stageId, mark: markOf("card", c.id, c.strokes, c.pickUpMarks, c.certifiedBy, c.status === "disputed") })),
    ...sideCards
      .filter((c) => holdsSomething(c.strokes) || holdsSomething(c.pickedUp))
      .map((c) => ({ stageId: c.stageId, mark: markOf("side card", c.id, c.strokes, c.pickedUp) })),
    ...matches
      .filter((m) => holdsSomething(m.holes) || holdsSomething(m.attestedBy) || m.resultOnly !== "" || m.forfeitedBy !== "" || m.absentSide !== "" || m.scoreStatus !== "pending")
      .map((m) => ({
        stageId: m.stageId,
        mark: markOf("match", m.id, m.holes, m.resultOnly, m.forfeitedBy, m.absentSide, m.scoreStatus === "disputed", m.attestedBy, m.scoredAt?.toISOString() ?? null),
      })),
    ...matchCards.filter((c) => holdsSomething(c.strokes)).map((c) => ({ stageId: c.match.stageId, mark: markOf("match card", c.id, c.strokes) })),
    ...playoffs.map((p) => ({ stageId: p.stageId, mark: markOf("play-off", p.id, p.clubLowId, p.clubHighId, p.winnerId, p.note, p.decidedAt.toISOString()) })),
  ];
}

/**
 * Every row a clear may take from this round, held until it ends. A save on a row already there waits for no Event lock, so one on
 * its way when the marks are made would land after them and be taken unseen. Players' cards are held by the action itself, before
 * these. In the order the clear writes them, so it can meet no other writer the wrong way round.
 */
export async function holdScores(tx: Db, eventId: string, stageId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "TeamScorecard" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Match" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT c.id FROM "MatchScorecard" c JOIN "Match" m ON m.id = c."matchId" WHERE m."eventId" = ${eventId} AND m."stageId" = ${stageId} ORDER BY c.id FOR UPDATE OF c`;
  await tx.$queryRaw`SELECT id FROM "LeaguePlayoffHole" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
}

/** What a page hands its Clear scores. Read BEFORE the page reads its scores: one saved in between is then drawn and not marked, and a clear of it is refused. */
export async function scoresShownByRound(eventId: string): Promise<ScoresShown> {
  const all = await scoreMarks({ cards: { eventId }, sideCards: { eventId }, matches: { eventId }, matchCards: { eventId }, playoffs: { eventId, overrode: false } });
  const shown: Record<string, string[]> = {};
  for (const { stageId, mark } of all) (shown[stageId] ??= []).push(mark);
  return shown;
}

/** More than any round holds: a list longer than this did not come from the page. */
const MOST_MARKS = 20_000;

/** What a press handed over, read at the door; null where it is not marks, which a page from before this rule sends. */
export function readScoresShown(raw: unknown): ReadonlySet<string> | null {
  if (!Array.isArray(raw) || raw.length > MOST_MARKS) return null;
  return raw.every((m) => typeof m === "string" && /^[0-9a-f]{16}$/.test(m)) ? new Set<string>(raw) : null;
}
