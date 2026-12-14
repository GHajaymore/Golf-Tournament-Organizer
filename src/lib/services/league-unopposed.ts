import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { matchResultStored } from "../domain/committee-figure";
import { holesPlayed } from "../domain/handicap";
import { unopposedPairs } from "../domain/league-draw";
import { unopposedPoints, type LeaguePointsSystem } from "../domain/league-meeting";
import { completedBefore, LEAGUE_UNOPPOSED_FROM, type CompletedOn } from "../domain/rule-dates";
import { hasAStroke } from "./round-cards";

/**
 * THE PAIRS THAT WIN A LEAGUE WEEK BECAUSE NOBODY WAS PUT UP AGAINST THEM (ruling 10(a), 14 Dec 2026), read off the week
 * as it was drawn. The league's own table (`leagueMeetings`) and the pairs' table (`teamMatchBoard`) both ask here, so one
 * cannot pay a pair the other has never heard of.
 *
 * `counts` says whether the win is in the tables yet. Until the week's first score the missing pair may still be named and
 * the week drawn again, so it is said and not paid; from then on a redraw is refused, and so is taking the pair out
 * (`withdrawPair` asks here too). Marking the round finished is no score: a week rained off may be closed with nothing
 * played, and pays nobody.
 */
export interface UnopposedPair {
  teamId: string;
  name: string;
  clubId: string;
  clubName: string;
  /** The club that put up too few, and how many it did put up. */
  shortClubId: string;
  shortClubName: string;
  shortNamed: number;
  /** What its win pays, over the week's own holes: worked here once, for every table. */
  points: number;
}

const NOBODY = { pairs: [] as UnopposedPair[], counts: false };

export async function unopposedThisWeek(
  eventId: string,
  stage: { id: string; holes: number; closedAt: Date | null },
  event: CompletedOn & { leaguePairs: number },
  scoring: { system: LeaguePointsSystem; matchBonus: number | undefined },
  /** The transaction that asks, where the answer decides a write. */
  db: Prisma.TransactionClient = prisma,
): Promise<{ pairs: UnopposedPair[]; counts: boolean }> {
  // Nobody has said how many pairs a club puts up, so nobody is short; and a season completed before keeps its table.
  if (!(event.leaguePairs > 0) || completedBefore(event, LEAGUE_UNOPPOSED_FROM)) return NOBODY;
  const stageId = stage.id;
  // At the week's own length: a pair with no opponents has no match to have moved to another course.
  const points = unopposedPoints(holesPlayed(stage.holes), scoring.system, scoring.matchBonus);
  const [sides, matches] = await Promise.all([
    db.team.findMany({
      where: { eventId, stageId, clubGroupId: { not: null } },
      // The order the clubs listed them, which is the order the draw takes them in.
      orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, club: { select: { id: true, name: true } } },
    }),
    db.match.findMany({ where: { eventId, stageId }, select: { teamAId: true, teamBId: true, holes: true, forfeitedBy: true } }),
  ]);
  const clubOf = new Map(sides.flatMap((s) => (s.club ? [[s.id, s.club] as const] : [])));
  const drawn = new Set(matches.flatMap((m) => [m.teamAId, m.teamBId]));
  /** Who each club met: a meeting IS the matches between two clubs. */
  const met = new Map<string, { id: string; name: string }>();
  for (const m of matches) {
    const [a, b] = [clubOf.get(m.teamAId), clubOf.get(m.teamBId)];
    if (!a || !b || a.id === b.id) continue;
    met.set(a.id, b);
    met.set(b.id, a);
  }
  const pairsOf = (clubId: string) => sides.filter((s) => s.club?.id === clubId);
  const pairs = [...met].flatMap(([clubId, other]): UnopposedPair[] => {
    const [own, theirs] = [pairsOf(clubId), pairsOf(other.id)];
    const wins = new Set(unopposedPairs(own.map((s) => s.id), theirs.map((s) => s.id), drawn, event.leaguePairs));
    return own
      .filter((s) => wins.has(s.id))
      .map((s) => ({
        teamId: s.id,
        name: s.name,
        clubId,
        clubName: s.club?.name ?? "",
        shortClubId: other.id,
        shortClubName: other.name,
        shortNamed: theirs.length,
        points,
      }));
  });
  if (pairs.length === 0) return NOBODY;
  const begun =
    matches.some(matchResultStored) ||
    (await db.teamScorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } })).some((c) => hasAStroke(c.strokes));
  return { pairs, counts: begun };
}
