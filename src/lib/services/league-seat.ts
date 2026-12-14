import "server-only";
import type { Prisma } from "@prisma/client";
import { holesPlayed } from "../domain/handicap";
import { leagueWeekMeetings } from "../domain/league-draw";
import { leagueWeekNow } from "./league-week";

/**
 * A PAIR NAMED AFTER ITS WEEK BEGAN TAKES THE MATCH THAT IS WAITING FOR ONE (ruling 7, 14 Dec 2026: until a match's first
 * score a captain may take a pair out and name another).
 *
 * Before anybody has scored, the week is simply drawn again. Once somebody has, a pair named is given the first pair of the
 * club it meets that has nobody to play, and nothing else in the week moves. So a fixture played on Friday, whose pairs are
 * named after Thursday's first score, is drawn as they are named, in any order.
 *
 * No such pair, no match, and what that means is THE MEETING'S answer (ruling 8): `closed` when its own meeting has a score,
 * so no pair can come to play it; otherwise the pair waits, on the sheet, for one to be named.
 *
 * Called inside the nomination's own transaction, which holds the event's lock.
 */
export type LateSeat = "seated" | "waits" | "closed";
export async function seatLatePair(
  tx: Prisma.TransactionClient,
  input: { eventId: string; stage: { id: string; holes: number }; clubId: string; pairId: string; season: readonly string[] },
): Promise<LateSeat> {
  const { eventId, stage, clubId, pairId } = input;
  const [{ pairs, matches, clubOf, met, underWay }, clubs] = await Promise.all([
    leagueWeekNow(eventId, stage.id, tx),
    tx.group.findMany({ where: { eventId, stageId: null, isCarrier: false }, select: { id: true }, orderBy: { position: "asc" } }),
  ]);
  const nobody: LateSeat = underWay.has(clubId) ? "closed" : "waits";
  if (matches.length === 0) return nobody;
  const meeting = matches.find((m) => clubOf.get(m.teamAId) === clubId || clubOf.get(m.teamBId) === clubId);
  // The club it is already meeting; or, when none of its pairs is in a match, the club the rotation gave it, unless that
  // one is meeting somebody else: who meets whom is fixed by the week's first score.
  const week = input.season.indexOf(stage.id);
  const byRotation = week < 0 ? undefined : leagueWeekMeetings(clubs.map((c) => c.id), week).meetings.find((m) => m.includes(clubId));
  const other = met.get(clubId) ?? byRotation?.find((c) => c !== clubId && !met.has(c));
  if (!other) return nobody;
  const playing = new Set(matches.flatMap((m) => [m.teamAId, m.teamBId]));
  const waiting = pairs.find((p) => p.club.id === other && !playing.has(p.id));
  if (!waiting) return nobody;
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
  return "seated";
}
