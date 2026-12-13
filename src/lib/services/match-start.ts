import { prisma } from "../db";
import type { LockDb } from "./tournament-facts";
import { anyStartOffTheFirst, matchStartsIn, type MatchOfTheSheet, type MatchStart } from "../domain/match-start";
import type { CompletedOn } from "../domain/rule-dates";
import type { HoleResult } from "../domain/types";

/**
 * THE START HOLES OF A TOURNAMENT'S MATCHES, read off its rows (`domain/match-start.ts` has the rule).
 *
 * The sides are asked for only where some group went off another hole: every other tournament costs no query here.
 */
export async function matchStartsOf(
  eventId: string,
  event: CompletedOn,
  rounds: ReadonlyArray<{ id: string; teeSheet?: string | null }>,
  db: LockDb = prisma,
): Promise<(m: MatchOfTheSheet, holes?: readonly HoleResult[]) => MatchStart> {
  const members = anyStartOffTheFirst(event, rounds)
    ? await db.teamMember.findMany({ where: { team: { eventId } }, select: { teamId: true, playerId: true } })
    : [];
  const onSide = new Map<string, string[]>();
  for (const m of members) onSide.set(m.teamId, [...(onSide.get(m.teamId) ?? []), m.playerId]);
  return matchStartsIn(event, rounds, (teamId) => onSide.get(teamId) ?? []);
}

/** The same, for a caller that holds only the tournament's id: an action about to store a match, or one round read alone. */
export async function matchStartsFor(eventId: string, db: LockDb = prisma) {
  const [event, rounds] = await Promise.all([
    db.event.findUnique({ where: { id: eventId }, select: { status: true, completedAt: true } }),
    db.stage.findMany({ where: { eventId }, select: { id: true, teeSheet: true } }),
  ]);
  return matchStartsOf(eventId, event ?? { status: "", completedAt: null }, rounds, db);
}

/** Every row with its two starts beside it, so a reader handed the row is handed the hole to read it from. */
export async function withMatchStarts<M extends MatchOfTheSheet>(
  eventId: string,
  event: CompletedOn,
  rounds: ReadonlyArray<{ id: string; teeSheet?: string | null }>,
  matches: readonly M[],
  db: LockDb = prisma,
): Promise<Array<M & MatchStart>> {
  const startOf = await matchStartsOf(eventId, event, rounds, db);
  return matches.map((m) => ({ ...m, ...startOf(m) }));
}
