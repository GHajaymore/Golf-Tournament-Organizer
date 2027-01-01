import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { matchResultStored } from "../domain/committee-figure";
import { clubsMet, clubsUnderWay, drawMeeting, meetingsToDraw, type MeetingDraw, type WeekToDraw } from "../domain/league-draw";
import { hasAStroke } from "./round-cards";
import { nobodyWroteOn } from "./save-order";

/**
 * A LEAGUE WEEK AS IT STANDS: its pairs, its matches, and WHICH OF ITS MEETINGS HAVE A SCORE (ruling 8, 14 Dec 2026).
 *
 * A league fixture is one match between two clubs, and its team sheet closes when that fixture tees off. Thursday's first
 * score closed Friday's sheet for as long as the question was asked of the week. It is asked of the meeting, here and
 * nowhere else: the unopposed win (`unopposedThisWeek`), a pair named late (`nominatePair`) and a redraw (`drawLeagueWeek`)
 * all read `underWay`.
 *
 * A score is what `enteredCardCount` calls one, in whichever table it is kept: a hole or a concession on the match, or a
 * stroke on a card of the side, of the match or of a player in the pair.
 */
export interface LeagueWeekNow {
  /** The week's pairs, in the order the clubs listed them, which is the order the draw takes them in. */
  pairs: { id: string; name: string; club: { id: string; name: string } }[];
  matches: { id: string; teamAId: string; teamBId: string; round: number; groupId: string }[];
  /** Which club each pair plays for. */
  clubOf: ReadonlyMap<string, string>;
  /** Who each club meets, read off the matches: a meeting IS the matches between two clubs. */
  met: ReadonlyMap<string, string>;
  /** The clubs whose own meeting has a score. */
  underWay: ReadonlySet<string>;
  /** The clubs of a meeting a redraw keeps, and no sheet closes for: a pair is recorded as not turning up, or a hole is picked up on a card of its match (Golf, 30 Dec 2026). */
  recorded: ReadonlySet<string>;
  pickedUp: ReadonlySet<string>;
}

export async function leagueWeekNow(eventId: string, stageId: string, db: Prisma.TransactionClient = prisma): Promise<LeagueWeekNow> {
  const [sides, matches, sideCards, matchCards, playerCards] = await Promise.all([
    db.team.findMany({
      where: { eventId, stageId, clubGroupId: { not: null } },
      orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, club: { select: { id: true, name: true } }, members: { select: { playerId: true } } },
    }),
    db.match.findMany({
      where: { eventId, stageId },
      select: { id: true, teamAId: true, teamBId: true, round: true, groupId: true, holes: true, forfeitedBy: true, absentSide: true },
    }),
    db.teamScorecard.findMany({ where: { eventId, stageId }, select: { teamId: true, matchId: true, strokes: true, pickedUp: true } }),
    db.matchScorecard.findMany({ where: { eventId, match: { stageId } }, select: { matchId: true, strokes: true } }),
    db.scorecard.findMany({ where: { eventId, stageId }, select: { playerId: true, strokes: true } }),
  ]);
  const pairs = sides.flatMap((s) => (s.club ? [{ id: s.id, name: s.name, club: s.club }] : []));
  const clubOf = new Map(pairs.map((p) => [p.id, p.club.id]));
  const carded = new Set(matchCards.filter((c) => hasAStroke(c.strokes)).map((c) => c.matchId));
  const players = new Set(playerCards.filter((c) => hasAStroke(c.strokes)).map((c) => c.playerId));
  const scored = [
    ...matches.filter((m) => matchResultStored(m) || carded.has(m.id)).flatMap((m) => [m.teamAId, m.teamBId]),
    ...sideCards.filter((c) => hasAStroke(c.strokes)).map((c) => c.teamId),
    ...sides.filter((s) => s.members.some((m) => players.has(m.playerId))).map((s) => s.id),
  ];
  return {
    pairs,
    matches: matches.map(({ id, teamAId, teamBId, round, groupId }) => ({ id, teamAId, teamBId, round, groupId })),
    clubOf,
    met: clubsMet(matches, clubOf),
    underWay: clubsUnderWay(matches, clubOf, scored),
    recorded: clubsUnderWay(matches, clubOf, matches.filter((m) => m.absentSide !== "").flatMap((m) => [m.teamAId, m.teamBId])),
    pickedUp: clubsUnderWay(matches, clubOf, sideCards.filter((c) => !nobodyWroteOn({ strokes: "", marks: c.pickedUp }) && matches.some((m) => m.id === c.matchId)).map((c) => c.teamId)),
  };
}

/** What a press of Draw this week would write, worked from the week as it stands on `db`. */
export interface LeagueWeekPlan extends WeekToDraw {
  draws: (MeetingDraw & { clubs: [string, string]; round: number })[];
  /** The matches it would write. */
  total: number;
  pairsOf: (clubId: string) => string[];
}

export async function leagueWeekPlan(
  eventId: string,
  stageId: string,
  /** Who meets this week: the rotation's, or the play-off bracket's. */
  meetings: readonly [string, string][],
  db: Prisma.TransactionClient = prisma,
): Promise<LeagueWeekPlan> {
  const week = await leagueWeekNow(eventId, stageId, db);
  const pairsOf = (clubId: string) => week.pairs.filter((p) => p.club.id === clubId).map((p) => p.id);
  // "Neither pair came" leaves no score, and is a record all the same: once the week has a score, that meeting stands too.
  // One with a pick-up alone stands while others are drawn; with no other to draw, the press is for it, and is refused over the pick-up.
  const keeping = (begun: string[]) => meetingsToDraw({ meetings, drawn: week.matches, clubOf: week.clubOf, underWay: new Set(begun.length === 0 ? [] : [...begun, ...week.recorded]) });
  const others = keeping([...week.underWay, ...week.pickedUp]);
  const plan = others.open.length > 0 ? others : keeping([...week.underWay]);
  const draws = plan.open.map((m) => ({ ...m, ...drawMeeting(pairsOf(m.clubs[0]), pairsOf(m.clubs[1])) }));
  return { ...plan, draws, total: draws.reduce((n, d) => n + d.matches.length, 0), pairsOf };
}
