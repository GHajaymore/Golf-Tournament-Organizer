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
 * through a clear, so when it was scored is in its mark. And so is a result kept under the scores that went over it (`Match.under`,
 * `domain/entry-under.ts`): a clear ends it as well, whatever the match itself shows.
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

/** A mark, and the round its score is in. */
type Marked = { stageId: string; mark: string };

/*
 * EACH KIND OF SCORE IS A READ AND THE MARKS OF ROWS ALREADY READ, apart: the door reads the rows it is about to take, on its own
 * transaction, and a page marks the very rows it was drawn from.
 */
const MARKED_CARD = { id: true, stageId: true, strokes: true, pickUpMarks: true, certifiedBy: true, status: true } as const satisfies Prisma.ScorecardSelect;
type MarkedCard = Prisma.ScorecardGetPayload<{ select: typeof MARKED_CARD }>;
const cardRows = (where: Prisma.ScorecardWhereInput, db: Db): Promise<MarkedCard[]> => db.scorecard.findMany({ where, select: MARKED_CARD });
// Reopening an approved card keeps who signed it, so the organizer's own step just before a clear leaves the mark as it was.
const cardMarks = (cards: readonly MarkedCard[]): Marked[] =>
  cards
    .filter((c) => holdsSomething(c.strokes) || holdsSomething(c.pickUpMarks) || c.certifiedBy !== "")
    .map((c) => ({ stageId: c.stageId, mark: markOf("card", c.id, c.strokes, c.pickUpMarks, c.certifiedBy, c.status === "disputed") }));

const MARKED_SIDE_CARD = { id: true, stageId: true, strokes: true, pickedUp: true } as const satisfies Prisma.TeamScorecardSelect;
type MarkedSideCard = Prisma.TeamScorecardGetPayload<{ select: typeof MARKED_SIDE_CARD }>;
const sideCardRows = (where: Prisma.TeamScorecardWhereInput, db: Db): Promise<MarkedSideCard[]> => db.teamScorecard.findMany({ where, select: MARKED_SIDE_CARD });
const sideCardMarks = (cards: readonly MarkedSideCard[]): Marked[] =>
  cards
    .filter((c) => holdsSomething(c.strokes) || holdsSomething(c.pickedUp))
    .map((c) => ({ stageId: c.stageId, mark: markOf("side card", c.id, c.strokes, c.pickedUp) }));

const MARKED_MATCH = {
  id: true, stageId: true, holes: true, resultOnly: true, forfeitedBy: true, absentSide: true, scoreStatus: true, attestedBy: true, scoredAt: true, under: true,
} as const satisfies Prisma.MatchSelect;
/** A match's stored row, as far as its mark needs it. */
export type MarkedMatch = Prisma.MatchGetPayload<{ select: typeof MARKED_MATCH }>;

const matchMarks = (matches: readonly MarkedMatch[]): Marked[] =>
  matches
    .filter((m) => holdsSomething(m.holes) || holdsSomething(m.attestedBy) || m.resultOnly !== "" || m.forfeitedBy !== "" || m.absentSide !== "" || m.under !== "" || m.scoreStatus !== "pending")
    .map((m) => ({
      stageId: m.stageId,
      mark: markOf("match", m.id, m.holes, m.resultOnly, m.forfeitedBy, m.absentSide, m.scoreStatus === "disputed", m.attestedBy, m.scoredAt?.toISOString() ?? null, m.under),
    }));

/** A match's card, and the round its MATCH is in: the row itself names no round. */
type MarkedMatchCard = { id: string; stageId: string; strokes: string };
const matchCardRows = async (where: Prisma.MatchScorecardWhereInput, db: Db): Promise<MarkedMatchCard[]> =>
  (await db.matchScorecard.findMany({ where, select: { id: true, strokes: true, match: { select: { stageId: true } } } })).map((c) => ({ id: c.id, stageId: c.match.stageId, strokes: c.strokes }));
const matchCardMarks = (cards: readonly MarkedMatchCard[]): Marked[] =>
  cards.filter((c) => holdsSomething(c.strokes)).map((c) => ({ stageId: c.stageId, mark: markOf("match card", c.id, c.strokes) }));

const playoffMarks = async (where: Prisma.LeaguePlayoffHoleWhereInput, db: Db): Promise<Marked[]> =>
  (await db.leaguePlayoffHole.findMany({ where, select: { id: true, stageId: true, clubLowId: true, clubHighId: true, winnerId: true, note: true, decidedAt: true } })).map((p) => ({
    stageId: p.stageId,
    mark: markOf("play-off", p.id, p.clubLowId, p.clubHighId, p.winnerId, p.note, p.decidedAt.toISOString()),
  }));

/** The marks of every score in those rows, each with its round. A row holding no score has none. One read after another: a transaction has one connection. */
export async function scoreMarks(where: ScoresWhere, db: Db = prisma): Promise<Marked[]> {
  return [
    ...cardMarks(await cardRows(where.cards, db)),
    ...sideCardMarks(await sideCardRows(where.sideCards, db)),
    ...matchMarks(await db.match.findMany({ where: where.matches, select: MARKED_MATCH })),
    ...matchCardMarks(await matchCardRows(where.matchCards, db)),
    ...(where.playoffs ? await playoffMarks(where.playoffs, db) : []),
  ];
}

/**
 * Every row a clear may take from this round, held until it ends. A save on a row already there waits for no Event lock, so one on
 * its way when the marks are made would land after them and be taken unseen. Players' cards are held by the action itself, before
 * these. The Event lock the clear took first is what keeps it from meeting a card's save the wrong way round; the order below is the
 * one `lockRoundRows` takes them in all the same.
 */
export async function holdScores(tx: Db, eventId: string, stageId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Match" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT c.id FROM "MatchScorecard" c JOIN "Match" m ON m.id = c."matchId" WHERE m."eventId" = ${eventId} AND m."stageId" = ${stageId} ORDER BY c.id FOR UPDATE OF c`;
  await tx.$queryRaw`SELECT id FROM "TeamScorecard" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "LeaguePlayoffHole" WHERE "eventId" = ${eventId} AND "stageId" = ${stageId} ORDER BY id FOR UPDATE`;
}

/** The event's cards of every kind, AS STORED and all of them (`EventState.scoreRows`): the round of a match's card is its match's. */
export interface StoredCards {
  cards: readonly MarkedCard[];
  sideCards: readonly MarkedSideCard[];
  matchCards: readonly { id: string; matchId: string; strokes: string }[];
}

/**
 * What a page hands its Clear scores, of the rounds it draws one for. `matches` and `stored`: THE ROWS THE PAGE'S STATE WAS READ WITH,
 * so a score is marked as the page has it (the layout around the page may have read them long before). A card the page reads for
 * itself it reads AFTER them: one saved in between is not marked, drawn or not, and a clear of it is refused. Only the play-off
 * holes, which the state does not carry, are read here, and only where there can be one (`playoffs`: `EventState.mayHavePlayoffHoles`).
 */
export async function scoresShownByRound(
  eventId: string,
  { rounds, playoffs, matches }: { rounds: readonly string[]; playoffs: boolean; matches: readonly MarkedMatch[] },
  stored: StoredCards,
): Promise<ScoresShown> {
  const inThem = <T extends { stageId: string }>(rows: readonly T[]): T[] => rows.filter((r) => rounds.includes(r.stageId));
  const roundOf = new Map(matches.map((m) => [m.id, m.stageId]));
  // Of a match that came after the matches were read, nothing is known: its card is left unmarked.
  const matchCards = stored.matchCards.flatMap(({ id, matchId, strokes }) => {
    const stageId = roundOf.get(matchId);
    return stageId === undefined ? [] : [{ id, stageId, strokes }];
  });
  const all = [
    ...cardMarks(inThem(stored.cards)),
    ...sideCardMarks(inThem(stored.sideCards)),
    ...matchMarks(inThem(matches)),
    ...matchCardMarks(inThem(matchCards)),
    ...(playoffs ? await playoffMarks({ eventId, stageId: { in: [...rounds] }, overrode: false }, prisma) : []),
  ];
  const shown: Record<string, string[]> = {};
  for (const { stageId, mark } of all) (shown[stageId] ??= []).push(mark);
  return shown;
}

/** How many of a round's cards hold a score, for the confirm: the ones a clear is asked about, so a blank card is counted by neither. */
export async function cardsHoldingScores(round: { eventId: string; stageId: string }): Promise<{ sideCards: number; playerCards: number }> {
  const [sideCards, playerCards] = await Promise.all([sideCardRows(round, prisma), cardRows(round, prisma)]);
  return { sideCards: sideCardMarks(sideCards).length, playerCards: cardMarks(playerCards).length };
}

/** More than any round holds: a list longer than this did not come from the page. */
const MOST_MARKS = 20_000;

/** What a press handed over, read at the door; null where it is not marks, which a page from before this rule sends. */
export function readScoresShown(raw: unknown): ReadonlySet<string> | null {
  if (!Array.isArray(raw) || raw.length > MOST_MARKS) return null;
  return raw.every((m) => typeof m === "string" && /^[0-9a-f]{16}$/.test(m)) ? new Set<string>(raw) : null;
}
