import "server-only";
import type { Prisma } from "@prisma/client";
import { holesPlayed } from "../domain/handicap";
import { leagueWeekMeetings } from "../domain/league-draw";

/**
 * A PAIR NAMED AFTER ITS WEEK BEGAN TAKES THE MATCH THAT IS WAITING FOR ONE (ruling 7, 14 Dec 2026: until a match's first
 * score a captain may take a pair out and name another).
 *
 * Before anybody has scored, the week is simply drawn again. Once somebody has, a redraw is refused, and a pair named then
 * had no match and could never get one. So it is given the first pair of the club it meets that has nobody to play, and
 * nothing else in the week moves. No such pair, no match: the pair is on the sheet and the screen says it has no opponent.
 *
 * Called inside the nomination's own transaction, which holds the event's lock.
 */
export async function seatLatePair(
  tx: Prisma.TransactionClient,
  input: { eventId: string; stage: { id: string; holes: number }; clubId: string; pairId: string; season: readonly string[] },
): Promise<boolean> {
  const { eventId, stage, clubId, pairId } = input;
  const [matches, sides, clubs] = await Promise.all([
    tx.match.findMany({ where: { eventId, stageId: stage.id }, select: { teamAId: true, teamBId: true, round: true, groupId: true } }),
    tx.team.findMany({
      where: { eventId, stageId: stage.id, clubGroupId: { not: null } },
      orderBy: [{ seed: "asc" }, { createdAt: "asc" }],
      select: { id: true, clubGroupId: true },
    }),
    tx.group.findMany({ where: { eventId, stageId: null, isCarrier: false }, select: { id: true }, orderBy: { position: "asc" } }),
  ]);
  if (matches.length === 0) return false;
  const clubOf = new Map(sides.map((s) => [s.id, s.clubGroupId]));
  const meeting = matches.find((m) => clubOf.get(m.teamAId) === clubId || clubOf.get(m.teamBId) === clubId);
  // The club it is already meeting; or, when the pair taken out was its only one, the club the rotation gave it.
  const drawnAgainst = meeting && (clubOf.get(meeting.teamAId) === clubId ? clubOf.get(meeting.teamBId) : clubOf.get(meeting.teamAId));
  const week = input.season.indexOf(stage.id);
  const byRotation = week < 0 ? undefined : leagueWeekMeetings(clubs.map((c) => c.id), week).meetings.find((m) => m.includes(clubId));
  const other = drawnAgainst ?? byRotation?.find((c) => c !== clubId);
  if (!other) return false;
  const playing = new Set(matches.flatMap((m) => [m.teamAId, m.teamBId]));
  const waiting = sides.find((s) => s.clubGroupId === other && !playing.has(s.id));
  if (!waiting) return false;
  // Side A is whichever club the meeting's other matches put there, so the card reads one way round.
  const first = meeting ? clubOf.get(meeting.teamAId) === clubId : byRotation?.[0] === clubId;
  // Read again under the lock: the week's holes may have been changed while this press waited.
  const now = await tx.stage.findFirst({ where: { id: stage.id, eventId }, select: { holes: true } });
  await tx.match.create({
    data: {
      eventId,
      stageId: stage.id,
      groupId: matches[0].groupId,
      round: meeting?.round ?? Math.max(...matches.map((m) => m.round)) + 1,
      playerAId: "",
      playerBId: "",
      teamAId: first ? pairId : waiting.id,
      teamBId: first ? waiting.id : pairId,
      holes: JSON.stringify(new Array(holesPlayed(now?.holes ?? stage.holes)).fill(null)),
    },
  });
  return true;
}
