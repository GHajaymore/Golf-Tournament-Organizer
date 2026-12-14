import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { holesPlayed } from "../domain/handicap";
import { leagueWeekMeetings } from "../domain/league-draw";
import { leagueWeekNow } from "./league-week";

/** Who the rotation says meets in a week of the season. A play-off week is not in it: its meetings are the bracket's. */
function rotationOf(clubs: readonly { id: string }[], season: readonly string[], stageId: string): readonly [string, string][] {
  const week = season.indexOf(stageId);
  return week < 0 ? [] : leagueWeekMeetings(clubs.map((c) => c.id), week).meetings;
}

/**
 * THE CLUB A CLUB MEETS IN A DRAWN WEEK, or undefined: the one it is already meeting; or, when none of its pairs is in a
 * match, the one the rotation gave it, unless that one is meeting somebody else: who meets whom is fixed by the week's first
 * score.
 */
function opponentOf(clubId: string, met: ReadonlyMap<string, string>, rotation: readonly [string, string][]): string | undefined {
  const byRotation = rotation.find((m) => m.includes(clubId));
  return met.get(clubId) ?? byRotation?.find((c) => c !== clubId && !met.has(c));
}

/**
 * A PAIR NAMED AFTER ITS WEEK BEGAN TAKES THE MATCH THAT IS WAITING FOR ONE (ruling 7, 14 Dec 2026: until a match's first
 * score a captain may take a pair out and name another).
 *
 * Before anybody has scored, the week is simply drawn again. Once somebody has, a pair named is given the first pair of the
 * club it meets that has nobody to play, and nothing else in the week moves. So a fixture played on Friday, whose pairs are
 * named after Thursday's first score, is drawn as they are named, in any order.
 *
 * No such pair, no match, and what that means is THE MEETING'S answer (ruling 8). `waits`: the pair waits, on the sheet, for
 * one to be named. `closed`: its own meeting has a score, so what is unopposed there is paid, and the caller refuses a pair
 * that would be (ruling 12). One that would win nothing waits like any other.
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
  const rotation = rotationOf(clubs, input.season, stage.id);
  const other = opponentOf(clubId, met, rotation);
  if (!other) return nobody;
  const playing = new Set(matches.flatMap((m) => [m.teamAId, m.teamBId]));
  const waiting = pairs.find((p) => p.club.id === other && !playing.has(p.id));
  if (!waiting) return nobody;
  // Side A is whichever club the meeting's other matches put there, so the card reads one way round.
  const first = meeting ? clubOf.get(meeting.teamAId) === clubId : rotation.some((m) => m[0] === clubId);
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

/**
 * THE PAIRS WAITING FOR AN OPPONENT, which the team sheet says under each (ruling 12, 14 Dec 2026): the week is drawn and the
 * pair is in no match, it wins nothing for that (`wins`, the week's unopposed pairs), and naming a pair of the club it meets
 * is what gives it one. The club resting this week has no such club. Nor is it said where the other club has a pair idle too
 * and the meeting has no score: drawing the week again puts those two together.
 */
export async function pairsWaiting(
  eventId: string,
  stage: { id: string; closedAt: Date | null },
  season: readonly string[],
  wins: ReadonlySet<string>,
): Promise<string[]> {
  // A week marked finished takes no pair, so nobody is waited for.
  if (stage.closedAt !== null) return [];
  const [{ pairs, matches, met, underWay }, clubs] = await Promise.all([
    leagueWeekNow(eventId, stage.id),
    prisma.group.findMany({ where: { eventId, stageId: null, isCarrier: false }, select: { id: true }, orderBy: { position: "asc" } }),
  ]);
  if (matches.length === 0) return [];
  const playing = new Set(matches.flatMap((m) => [m.teamAId, m.teamBId]));
  const idle = pairs.filter((p) => !playing.has(p.id));
  const rotation = rotationOf(clubs, season, stage.id);
  return idle
    .filter((p) => {
      const other = opponentOf(p.club.id, met, rotation);
      if (other === undefined || wins.has(p.id)) return false;
      return underWay.has(p.club.id) || !idle.some((o) => o.club.id === other);
    })
    .map((p) => p.id);
}
