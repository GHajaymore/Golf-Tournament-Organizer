import { prisma } from "@/lib/db";
import type { LockDb } from "./tournament-facts";

/**
 * A SIDE'S NAME, ASKED ONE WAY.
 *
 * A match between two sides (a four-ball or foursomes pair, a cup's team) leaves
 * `playerAId` / `playerBId` empty and carries `teamAId` / `teamBId`. Its sides
 * are named by the team's own name, which for a pair is the pair's names
 * ("Third & Fourth"). Five readers (the match card, the casual round's summary,
 * the day's result line, `/me/match` and `/play`) each wrote this query out for
 * themselves; this is the one, and `a-side-is-named-once.test.ts` refuses a sixth.
 *
 * `eventId` is REQUIRED and part of the query: a team id from another event
 * names nobody here.
 *
 * With `db`, the rows are the caller's transaction's.
 */
export async function sideNamesOf(eventId: string, teamIds: string[], db: LockDb = prisma): Promise<Map<string, string>> {
  const ids = teamIds.filter((id) => id !== "");
  if (ids.length === 0) return new Map();
  const teams = await db.team.findMany({
    where: { id: { in: ids }, eventId },
    select: { id: true, name: true },
  });
  return new Map(teams.map((t) => [t.id, t.name]));
}
