import "server-only";
import { prisma } from "../db";
import { matchResultStored } from "../domain/committee-figure";
import { unopposedPairs } from "../domain/league-draw";
import { completedBefore, LEAGUE_UNOPPOSED_FROM, type CompletedOn } from "../domain/rule-dates";
import { hasAStroke } from "./round-cards";

/**
 * THE PAIRS THAT WIN A LEAGUE WEEK BECAUSE NOBODY WAS PUT UP AGAINST THEM (ruling 10(a), 14 Dec 2026), read off the week
 * as it was drawn. The league's own table (`leagueMeetings`) and the pairs' table (`teamMatchBoard`) both ask here, so one
 * cannot pay a pair the other has never heard of.
 *
 * `counts` says whether the win is in the tables yet. Until the week's first score the missing pair may still be named and
 * the week drawn again, so it is said and not paid; from then on a redraw is refused, and so is taking it away.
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
}

const NOBODY = { pairs: [] as UnopposedPair[], counts: false };

export async function unopposedThisWeek(
  eventId: string,
  stageId: string,
  event: CompletedOn & { leaguePairs: number },
  roundClosed: boolean,
): Promise<{ pairs: UnopposedPair[]; counts: boolean }> {
  // Nobody has said how many pairs a club puts up, so nobody is short; and a season completed before keeps its table.
  if (!(event.leaguePairs > 0) || completedBefore(event, LEAGUE_UNOPPOSED_FROM)) return NOBODY;
  const [sides, matches] = await Promise.all([
    prisma.team.findMany({
      where: { eventId, stageId, clubGroupId: { not: null } },
      // The order the clubs listed them, which is the order the draw takes them in.
      orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, club: { select: { id: true, name: true } } },
    }),
    prisma.match.findMany({ where: { eventId, stageId }, select: { teamAId: true, teamBId: true, holes: true, forfeitedBy: true } }),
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
      }));
  });
  if (pairs.length === 0) return NOBODY;
  const begun =
    roundClosed ||
    matches.some(matchResultStored) ||
    (await prisma.teamScorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } })).some((c) => hasAStroke(c.strokes));
  return { pairs, counts: begun };
}
