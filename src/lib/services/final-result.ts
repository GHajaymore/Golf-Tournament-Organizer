import "server-only";
import { prisma } from "@/lib/db";
import { sideNamesOf } from "@/lib/services/side-names";
import { nassauStagesIn } from "@/lib/services/expenses";
import { marginRefusal, marginToHoles } from "@/lib/domain/match";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import {
  NO_NINES,
  asksForNines,
  nineFrom,
  ninesRefusal,
  ninesToKeep,
  resultOnlyColumn,
  type NineResult,
  type ResultOnly,
} from "@/lib/domain/result-only";
import { MATCH_CHANGED_ELSEWHERE } from "@/lib/domain/pending-card";
import { refusedOver, resultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A FINAL RESULT, WRITTEN THE ONE WAY (QS2, the Golf Pro's ruling of 8 Dec 2026).
 *
 * Every door that takes a winner and a margin — the round-code card
 * (`savePlayMatchResult`), the desk and the player app (`applyMatchResult`) —
 * writes what this returns: the card `marginToHoles` builds, which every margin
 * reader reads exactly as before, AND the mark that says it is a result and
 * not a card (`Match.resultOnly`), with the winner of each nine where the
 * caller gave them. Before the mark, a phoned-in "2 UP" was sixteen halves and
 * two wins on the 17th and 18th, and a Nassau paid the back nine and halved the
 * front on holes nobody reported.
 *
 * The nines never block the save (a secretary taking a call at the bar must be
 * able to record "2 UP" when the caller does not know them): an absent nine
 * waits. Only three results that cannot all be true are refused, in words,
 * and then nothing is saved (`ninesRefusal`).
 */
export async function finalResultWrite(input: {
  match: { eventId: string; stageId: string; holes: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string };
  winner: NineResult;
  margin: string;
  /** The round's length, from the stored card. */
  total: number;
  /** As sent: "A", "B", "H", or anything else for "not given". */
  nines?: { front?: unknown; back?: unknown } | null;
}): Promise<{ ok: true; holes: HoleResult[]; resultOnly: string; nines: ResultOnly } | { ok: false; error: string }> {
  const { match, winner, margin, total } = input;
  // Its callers ask first; the one writer asks again, so a door added later
  // cannot turn a margin no match finishes on into a card.
  const refusal = marginRefusal(winner, margin, total);
  if (refusal) return { ok: false, error: refusal };
  const holes = marginToHoles(winner, margin, total);
  const sent: ResultOnly = { front: nineFrom(input.nines?.front), back: nineFrom(input.nines?.back) };
  /**
   * ONLY THE NINES THE FORM ASKED FOR (Security SHOULD 1 on #1659, 9 Dec 2026).
   * The forms send them only where a Nassau reads the match, but a "use server"
   * door is called with whatever the caller likes: nines stored on a match no
   * Nassau reads would sit unread until somebody added a Nassau to the round,
   * and then pay as given. So the server asks the same question the form does
   * (`ninesAskedFor`) and stores none where it is not asked.
   */
  const asked = (sent.front !== null || sent.back !== null) && (await ninesAskedFor(match));
  const nines = ninesToKeep(winner, total, asked ? sent : NO_NINES);
  if (nines.front !== null && nines.back !== null) {
    const names = await sideNames(match);
    const refused = ninesRefusal(winner, nines, names);
    if (refused) return { ok: false, error: refused };
  }
  return { ok: true, holes, resultOnly: resultOnlyColumn(holes, nines), nines };
}

/**
 * A result whose write found the row changed since it was read: what another phone put there meanwhile, to be asked about,
 * or the same result already stored. Null where the holes are as they were, so it was the sign-off that stopped it. `gone`:
 * the event holds the match no more, whatever the page said it started from.
 */
export async function landedMeanwhile(
  matchId: string,
  eventId: string,
  total: number,
  writing: { holes: HoleResult[]; resultOnly: string },
  startedFrom: unknown,
  /** Somebody pressed it (`resultOver`). */
  pressed: boolean,
  /** This door's save takes a concession off (`clearsConcession`). */
  clears = false,
): Promise<(ResultSaved & { gone?: true }) | null> {
  const row = await prisma.match.findFirst({ where: { id: matchId, eventId }, select: { holes: true, resultOnly: true, forfeitedBy: true } });
  if (!row) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, gone: true };
  if (startedFrom === undefined) return null;
  const over = resultOver({ row, total, writing, startedFrom, undoesConcession: clears && row.forfeitedBy !== "", pressed });
  return over === "write" ? null : over === "already" ? { ok: true } : refusedOver(over);
}

async function sideNames(match: { eventId: string; playerAId: string; playerBId: string; teamAId: string; teamBId: string }): Promise<{ a: string; b: string }> {
  if (match.playerAId && match.playerBId) {
    const rows = await prisma.player.findMany({
      where: { eventId: match.eventId, id: { in: [match.playerAId, match.playerBId] } },
      select: { id: true, name: true },
    });
    const of = (id: string) => rows.find((r) => r.id === id)?.name ?? "";
    return { a: of(match.playerAId) || "Side A", b: of(match.playerBId) || "Side B" };
  }
  const named = await sideNamesOf(match.eventId, [match.teamAId, match.teamBId].filter(Boolean));
  return { a: named.get(match.teamAId) || "Side A", b: named.get(match.teamBId) || "Side B" };
}

/**
 * Whether the Final result form asks who won each nine: a Nassau reads this
 * match — a Nassau side game on its round with a stake, or the tournament's
 * match points counted in Nassau — and it is played over eighteen holes. Every
 * other form is unchanged.
 */
export async function ninesAskedFor(match: { eventId: string; stageId: string; holes: string }): Promise<boolean> {
  return (await ninesAskedOnRound(match.eventId, match.stageId))(match.holes);
}

/** The same question for every match of one round, asked of the database once. */
export async function ninesAskedOnRound(eventId: string, stageId: string): Promise<(holesJson: string) => boolean> {
  const [games, event] = await Promise.all([
    prisma.sideGame.findMany({
      where: { eventId, stageId, kind: "nassau" },
      select: { kind: true, stageId: true, buyInCents: true, stakeNote: true },
    }),
    prisma.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true } }),
  ]);
  const leagueNassau = isLeaguePointsSystem(event?.leaguePoints) && event?.leaguePoints === "nassau";
  const nassauReadsIt = nassauStagesIn(games).has(stageId) || leagueNassau;
  return (holesJson) => {
    let holeCount = 18;
    try {
      const parsed = JSON.parse(holesJson) as unknown[];
      if (Array.isArray(parsed) && parsed.length > 0) holeCount = parsed.length;
    } catch {
      // The round's usual length.
    }
    return asksForNines({ holeCount, nassauReadsIt });
  };
}
