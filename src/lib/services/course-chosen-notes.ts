import "server-only";
import type { Match } from "@prisma/client";
import { prisma } from "../db";
import {
  MATCH_WORKED_AGAIN,
  ROUND_COURSE_CHOSEN,
  matchLeft,
  matchOnRecord,
  roundOnRecord,
  sideGamesWorkedAgainWords,
  standingOf,
  standingWords,
  strokesOnRecord,
  yourMatchWords,
  yourStrokesWords,
} from "../domain/course-put-right";
import { dayAtClubForEvent } from "./club-clock";
import { holesOf } from "./match-from-cards";
import { matchStartsFor } from "./match-start";
import { gamesShownTo, type MoneyViewer } from "./money-shown";
import { agreedUnderTheName } from "../domain/pot-audience";
import { golfTermsForEvent } from "./organization";

/**
 * WHAT CHOOSING A ROUND'S COURSE AFTERWARDS CHANGED, TOLD TO THE PEOPLE IT CHANGED IT FOR (the golf ruling of 19 Dec 2026).
 *
 * No message is sent. A player is told on his own card, and only of what moved for him; a side game says it over the round's
 * games, to whoever is shown them. Every word is read off the record the press wrote (`domain/course-put-right.ts`), and only
 * while that record is still the last word: a round cleared and scored afresh, a figure the committee has set since, or a match
 * approved or changed since says nothing.
 */

/** The newest line each subject has: a round's, or a match's. */
function newest<T extends { matchId: string | null }>(lines: readonly T[]): T[] {
  const seen = new Set<string | null>();
  return lines.filter((l) => !seen.has(l.matchId) && seen.add(l.matchId));
}

/** The players of a round whose strokes its line moved, less any whose figure has been frozen or ruled on since. */
async function stillMoved(line: { eventId: string; matchId: string | null; detail: string; createdAt: Date }, only?: string) {
  const moved = strokesOnRecord(line.detail);
  if (only !== undefined) for (const id of [...moved.keys()]) if (id !== only) moved.delete(id);
  if (moved.size === 0 || !line.matchId) return new Map<string, { was: number; now: number }>();
  const rows = await prisma.roundHandicap.findMany({
    where: { eventId: line.eventId, stageId: line.matchId, playerId: { in: [...moved.keys()] }, override: null, frozen: { not: null }, frozenAt: { lt: line.createdAt } },
    select: { playerId: true },
  });
  return new Map(rows.map((r) => [r.playerId, moved.get(r.playerId)!]));
}

/**
 * ONE PLAYER'S LINES, for his card of a round or of a match in it. Empty for nearly everybody, and one read at most says so: a
 * round put right always has a course of its own (`roundCourseId`), so one without is not asked at all.
 */
export async function courseChosenNotes(of: { eventId: string; stageId: string; roundCourseId: string | null; playerId: string; match?: Match | null }): Promise<string[]> {
  const { eventId, stageId, playerId, match } = of;
  if (!of.roundCourseId) return [];
  const lines = newest(
    await prisma.auditLog.findMany({
      where: { eventId, action: { in: [ROUND_COURSE_CHOSEN, MATCH_WORKED_AGAIN] }, matchId: { in: match ? [stageId, match.id] : [stageId] } },
      orderBy: { createdAt: "desc" },
      select: { eventId: true, matchId: true, detail: true, createdAt: true },
    }),
  );
  const said: string[] = [];
  const round = lines.find((l) => l.matchId === stageId);
  if (round) {
    const his = (await stillMoved(round, playerId)).get(playerId);
    if (his) said.push(yourStrokesWords(roundOnRecord(round.detail), his.was, his.now, (await golfTermsForEvent(eventId)).organizer));
  }
  const result = match ? lines.find((l) => l.matchId === match.id) : undefined;
  const record = result ? matchOnRecord(result.detail) : null;
  // One still in dispute is told as well: its players see the result that moved, and not that they may approve it.
  if (match && record && (match.scoreStatus === "pending" || match.scoreStatus === "disputed")) {
    const holes = holesOf(match.holes);
    const { startHole } = (await matchStartsFor(eventId))(match, holes);
    const stands = standingWords(standingOf(holes, startHole), record.a, record.b);
    if (stands === record.now) {
      const ids = `${record.a} & ${record.b}`.split(" & ");
      const people = await prisma.player.findMany({ where: { eventId, id: { in: ids } }, select: { id: true, name: true } });
      const named = (words: string) => people.reduce((out, p) => out.split(p.id).join(p.name), words);
      const left = matchLeft({ holes, scoreStatus: match.scoreStatus, forfeitedBy: match.forfeitedBy }, startHole, record.ended);
      said.push(yourMatchWords(named(record.was), named(record.now), [named(record.a), named(record.b)], left));
    }
  }
  return said;
}

/**
 * THE SIDE GAMES A ROUND'S NEW STROKES REACHED, one line for each round, for a reader who is shown one of them (`gamesShownTo`).
 *
 * A game is reached where it is worked on net scores (net skins, low net) and somebody in it has new strokes, or is a bet on a
 * match whose result came out different. Games played gross are not, and say nothing.
 */
export async function sideGamesWorkedAgain(viewer: MoneyViewer, eventId: string, stageId?: string): Promise<string[]> {
  const lines = await prisma.auditLog.findMany({
    where: { eventId, action: { in: [ROUND_COURSE_CHOSEN, MATCH_WORKED_AGAIN] } },
    orderBy: { createdAt: "desc" },
    select: { eventId: true, matchId: true, action: true, detail: true, createdAt: true },
  });
  const rounds = newest(lines.filter((l) => l.action === ROUND_COURSE_CHOSEN && l.matchId !== null && (stageId === undefined || l.matchId === stageId)));
  if (rounds.length === 0) return [];
  const [stages, matches, confirmed, dayOf] = await Promise.all([
    prisma.stage.findMany({ where: { eventId, id: { in: rounds.map((r) => r.matchId!) } }, orderBy: { position: "asc" }, select: { id: true, teeSheet: true } }),
    prisma.match.findMany({ where: { eventId, stageId: { in: rounds.map((r) => r.matchId!) } }, select: { id: true, stageId: true } }),
    prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } }),
    dayAtClubForEvent(eventId),
  ]);
  const said: string[] = [];
  for (const stage of stages) {
    const line = rounds.find((r) => r.matchId === stage.id)!;
    const strokes = await stillMoved(line);
    if (strokes.size === 0) continue;
    const ofRound = new Set(matches.filter((m) => m.stageId === stage.id).map((m) => m.id));
    const inMoved = new Set(
      lines
        .filter((l) => l.action === MATCH_WORKED_AGAIN && l.matchId !== null && ofRound.has(l.matchId))
        .flatMap((l) => matchOnRecord(l.detail) ?? [])
        .flatMap((m) => `${m.a} & ${m.b}`.split(" & ")),
    );
    const entrants = { entrants: { select: { playerId: true } } } as const;
    const fieldIds = confirmed.map((p) => p.id);
    const [skins, games, agreedRows, shown] = await Promise.all([
      prisma.skinsPot.findMany({ where: { eventId, stageId: stage.id, net: true }, select: { groupKey: true, ...entrants } }),
      prisma.sideGame.findMany({
        where: { eventId, stageId: stage.id, kind: { in: ["low-net", "nassau", "match"] } },
        select: { groupKey: true, kind: true, entryMode: true, agreedWith: true, ...entrants },
      }),
      // Every side game of the round under a name, of any kind: who a skins game under that name follows (`agreedUnderTheName`).
      prisma.sideGame.findMany({ where: { eventId, stageId: stage.id, groupKey: { not: "" } }, select: { stageId: true, groupKey: true, agreedWith: true } }),
      gamesShownTo(viewer, eventId, stage.teeSheet ?? "", fieldIds),
    ]);
    const reached = [
      ...skins.map((g) => ({
        ...g,
        entryMode: "opt-in",
        agreedWith: agreedUnderTheName(agreedRows, { stageId: stage.id, groupKey: g.groupKey }, fieldIds).people,
        movers: new Set(strokes.keys()),
      })),
      ...games.map((g) => ({ ...g, movers: g.kind === "low-net" ? new Set(strokes.keys()) : inMoved })),
    ].some((g) => {
      const ids = g.entrants.map((e) => e.playerId);
      // Everybody is in an opt-out game unless he said not, so anybody's new strokes reach it.
      const touched = g.entryMode === "opt-out" ? g.movers.size > 0 : ids.some((id) => g.movers.has(id));
      return touched && shown.shows({ groupKey: g.groupKey, entryMode: g.entryMode, entrantIds: ids, agreedWith: g.agreedWith });
    });
    if (reached) said.push(sideGamesWorkedAgainWords(roundOnRecord(line.detail), dayOf(line.createdAt)));
  }
  return said;
}
