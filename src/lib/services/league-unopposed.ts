import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { holesPlayed } from "../domain/handicap";
import { unopposedPairs } from "../domain/league-draw";
import { unopposedPoints, type LeaguePointsSystem } from "../domain/league-meeting";
import { completedBefore, LEAGUE_UNOPPOSED_FROM, type CompletedOn } from "../domain/rule-dates";
import { leagueWeekNow } from "./league-week";

/**
 * THE PAIRS THAT WIN A LEAGUE MATCH BECAUSE NOBODY WAS PUT UP AGAINST THEM (ruling 10(a), 14 Dec 2026), read off the week
 * as it was drawn. The league's own table (`leagueMeetings`) and the pairs' table (`teamMatchBoard`) both ask here, so one
 * cannot pay a pair the other has never heard of.
 *
 * `counts` says whether the win is in the tables yet, and it is THEIR MEETING'S answer, never the week's (ruling 8). Until
 * the meeting's first score the missing pair may still be named and the meeting drawn again, so the win is said and not
 * paid; from then on a redraw leaves the meeting alone, and the pair is not taken out (`withdrawPair` asks here too).
 * Marking the round finished is no score: a week rained off may be closed with nothing played, and pays nobody.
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
  /** Its meeting has a score, so the win is in the tables. */
  counts: boolean;
}

export async function unopposedThisWeek(
  eventId: string,
  stage: { id: string; holes: number; closedAt: Date | null },
  event: CompletedOn & { leaguePairs: number },
  scoring: { system: LeaguePointsSystem; matchBonus: number | undefined },
  /** The transaction that asks, where the answer decides a write. */
  db: Prisma.TransactionClient = prisma,
): Promise<UnopposedPair[]> {
  // Nobody has said how many pairs a club puts up, so nobody is short; and a season completed before keeps its table.
  if (!(event.leaguePairs > 0) || completedBefore(event, LEAGUE_UNOPPOSED_FROM)) return [];
  // At the week's own length: a pair with no opponents has no match to have moved to another course.
  const points = unopposedPoints(holesPlayed(stage.holes), scoring.system, scoring.matchBonus);
  const week = await leagueWeekNow(eventId, stage.id, db);
  const drawn = new Set(week.matches.flatMap((m) => [m.teamAId, m.teamBId]));
  const pairsOf = (clubId: string) => week.pairs.filter((p) => p.club.id === clubId);
  return [...week.met].flatMap(([clubId, otherId]): UnopposedPair[] => {
    const [own, theirs] = [pairsOf(clubId), pairsOf(otherId)];
    const wins = new Set(unopposedPairs(own.map((s) => s.id), theirs.map((s) => s.id), drawn, event.leaguePairs));
    return own
      .filter((s) => wins.has(s.id))
      .map((s) => ({
        teamId: s.id,
        name: s.name,
        clubId,
        clubName: s.club.name,
        shortClubId: otherId,
        shortClubName: theirs[0]?.club.name ?? "",
        shortNamed: theirs.length,
        points,
        counts: week.underWay.has(clubId),
      }));
  });
}
