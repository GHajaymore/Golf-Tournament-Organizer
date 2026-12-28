import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { CARD_CORRECTION_OWED } from "@/lib/domain/change-kind";
import { logAudit, roundWordsFor } from "@/lib/services/action-shared";
import { resultsUnderAwards } from "@/lib/services/confirm-again";
import { playedOnCourse, scoredRoundsOf, scoringCardOf } from "@/lib/services/course-played";
import { scoredFromCardsOn } from "@/lib/services/match-from-cards";
import { sideNamesOf } from "@/lib/services/side-names";

/**
 * WHAT A CORRECTED CARD STILL OWES (H13-2, 18 Dec 2026).
 *
 * Once the new card is saved, a match not yet worked on it cannot be told from one whose result somebody tapped: only the OLD
 * card shows that its holes came from its cards. So which matches are to be worked is written down BEFORE the card is, one
 * record a round, and taken away when that round is settled. A save that stopped part way (a match that failed, or the whole
 * request cut off) leaves the rest on record, and the next save of the same course finishes it.
 *
 * Kept as a line of the tournament's log under its own action, as `score-day.ts` and `skins-holes.ts` keep theirs; it is the
 * app's own note, so `recentChanges` leaves it out.
 */

interface MatchToWork {
  matchId: string;
  holes: string;
}

/**
 * One round the corrected card may reach: its matches worked on the new card, and then its prizes and its draw asked. A medal or
 * a Stableford round has no match to work: its board is added up as it is read, so the prizes and the draw are all there is (N6).
 */
export interface RoundToWork {
  /** Its record, or "" until it has one. */
  id: string;
  eventId: string;
  stageId: string;
  /** What the prizes given stood on before any of it moved (`resultsUnderAwards`). */
  stood: string | null;
  matches: MatchToWork[];
  /** The card it is scored on as this save found it (`scoringCardOf`): the same after the save, and the new card did not reach it. */
  card: string;
  /** An earlier save did not finish it, so its prizes and draw are asked whether or not a match moves now. */
  resumed: boolean;
  tournament: string;
  /** The tournament and the round, as an answer names them. */
  words: string;
  /** Who plays whom, by match. Read before anything is written: the database may be what fails later. */
  names: Map<string, string>;
}

/** The record as it was written, or null for one that cannot be read. */
function readRecord(detail: string): { courseId: string; stood: string | null; matches: MatchToWork[] } | null {
  try {
    const v = JSON.parse(detail) as { courseId?: unknown; stood?: unknown; matches?: unknown };
    if (typeof v.courseId !== "string" || !Array.isArray(v.matches)) return null;
    const matches = (v.matches as Partial<MatchToWork>[]).flatMap((m) =>
      typeof m?.matchId === "string" && typeof m.holes === "string" ? [{ matchId: m.matchId, holes: m.holes }] : [],
    );
    return { courseId: v.courseId, stood: typeof v.stood === "string" ? v.stood : null, matches };
  } catch {
    return null;
  }
}

/** Who plays whom in these matches: the sides where there are sides, the players otherwise. */
async function whoPlays(eventId: string, matchIds: string[]): Promise<Map<string, string>> {
  const matches = await prisma.match.findMany({
    where: { id: { in: matchIds } },
    select: { id: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true },
  });
  const pairs = matches.map((m) => (m.teamAId && m.teamBId ? { id: m.id, a: m.teamAId, b: m.teamBId } : { id: m.id, a: m.playerAId, b: m.playerBId }));
  const ids = pairs.flatMap((p) => [p.a, p.b]);
  const [players, teams] = await Promise.all([
    prisma.player.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
    sideNamesOf(eventId, ids),
  ]);
  const name = new Map<string, string>([...players.map((p) => [p.id, p.name] as const), ...teams]);
  return new Map(pairs.map((p) => [p.id, `${name.get(p.a) ?? "a player"} v ${name.get(p.b) ?? "a player"}`]));
}

const tournamentName = async (eventId: string) =>
  (await prisma.event.findUnique({ where: { id: eventId }, select: { name: true } }))?.name ?? "a tournament";

/**
 * EVERY ROUND A SAVE OF THIS COURSE'S CARD HAS TO WORK: what earlier saves left unfinished and, where this one changes what
 * the card scores, every match whose result came from its cards and every SCORED round of the tournaments played on the course
 * (`playedOnCourse`), matches or none: a medal's winner moves with the card and not a stroke of it does (row N6, 27 Dec 2026).
 * Asked before the card is written. The results of a tournament that is over are final, so its matches are not in the list, and
 * none is where the results are to be kept; a round of one that is over, archived or kept on its old card is taken off again by
 * the save, which knows them only once every tournament is locked (`writeScoringCard`).
 *
 * A round deleted since has nothing left to work, so its record goes with it. Worked, it would compare the prizes' old results
 * with a round that holds none, and take the tournament's prizes back for nothing.
 */
export async function roundsToWork(courseId: string, organizationId: string, scoringChanged: boolean): Promise<RoundToWork[]> {
  const records = await prisma.auditLog.findMany({
    where: { action: CARD_CORRECTION_OWED, event: { organizationId } },
    orderBy: { createdAt: "asc" },
    select: { id: true, eventId: true, matchId: true, detail: true },
  });
  const owed: Pick<RoundToWork, "id" | "eventId" | "stageId" | "stood" | "matches" | "resumed">[] = records.flatMap((r) => {
    const record = readRecord(r.detail);
    if (!r.matchId || record?.courseId !== courseId) return [];
    return [{ id: r.id, eventId: r.eventId, stageId: r.matchId, stood: record.stood, matches: record.matches, resumed: true }];
  });
  const stages = await prisma.stage.findMany({ where: { id: { in: owed.map((r) => r.stageId) } }, select: { id: true } });
  const still = new Set(stages.map((s) => s.id));
  const found = owed.filter((r) => still.has(r.stageId));
  for (const round of owed) if (!still.has(round.stageId)) await takeOffRecord(round);

  const matches = scoringChanged ? (await scoredFromCardsOn(courseId, organizationId)).matches : [];
  for (const { eventId, stageId, matchId, holes } of matches) {
    let round = found.find((r) => r.stageId === stageId);
    if (!round) {
      round = { id: "", eventId, stageId, stood: null, matches: [], resumed: false };
      found.push(round);
    }
    round.matches = [...round.matches.filter((m) => m.matchId !== matchId), { matchId, holes }];
  }
  const played = scoringChanged ? await playedOnCourse(courseId, organizationId) : [];
  for (const { id: eventId } of played) {
    for (const stageId of await scoredRoundsOf(eventId)) {
      if (!found.some((r) => r.stageId === stageId)) found.push({ id: "", eventId, stageId, stood: null, matches: [], resumed: false });
    }
  }

  const rounds: RoundToWork[] = [];
  for (const round of found) {
    const tournament = await tournamentName(round.eventId);
    rounds.push({
      ...round,
      stood: round.stood ?? (await resultsUnderAwards(round.eventId, round.stageId)),
      card: await scoringCardOf(round.eventId, round.stageId),
      tournament,
      words: `${tournament}, ${await roundWordsFor(round.eventId, round.stageId)}`,
      names: await whoPlays(round.eventId, round.matches.map((m) => m.matchId)),
    });
  }
  return rounds;
}

/** Write down what this round still owes, over its own record where it has one. */
export async function keepOnRecord(courseId: string, round: RoundToWork): Promise<void> {
  const detail = JSON.stringify({ courseId, stood: round.stood, matches: round.matches });
  if (round.id && (await prisma.auditLog.updateMany({ where: { id: round.id }, data: { detail } })).count > 0) return;
  const line = { id: randomUUID(), matchId: round.stageId, actor: "system" };
  await logAudit(round.eventId, CARD_CORRECTION_OWED, detail, line);
  round.id = line.id;
}

/** This round owes nothing more. */
export async function takeOffRecord(round: Pick<RoundToWork, "id">): Promise<void> {
  await prisma.auditLog.deleteMany({ where: { id: round.id } });
}
