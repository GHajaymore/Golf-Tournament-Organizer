import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/** The database, or the transaction a writer is inside. */
type NamesDb = Pick<Prisma.TransactionClient, "team" | "player">;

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
 */
export async function sideNamesOf(eventId: string, teamIds: string[], db: NamesDb = prisma): Promise<Map<string, string>> {
  const ids = teamIds.filter((id) => id !== "");
  if (ids.length === 0) return new Map();
  const teams = await db.team.findMany({
    where: { id: { in: ids }, eventId },
    select: { id: true, name: true },
  });
  return new Map(teams.map((t) => [t.id, t.name]));
}

/** A match's two sides in words, for a sentence about its result: the two players, or the two teams. */
export async function matchSideNames(
  match: { eventId: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string },
  db: NamesDb = prisma,
): Promise<{ a: string; b: string }> {
  if (match.playerAId && match.playerBId) {
    const rows = await db.player.findMany({
      where: { eventId: match.eventId, id: { in: [match.playerAId, match.playerBId] } },
      select: { id: true, name: true },
    });
    const of = (id: string) => rows.find((r) => r.id === id)?.name ?? "";
    return { a: of(match.playerAId) || "Side A", b: of(match.playerBId) || "Side B" };
  }
  const named = await sideNamesOf(match.eventId, [match.teamAId, match.teamBId].filter(Boolean), db);
  return { a: named.get(match.teamAId) || "Side A", b: named.get(match.teamBId) || "Side B" };
}
