import "server-only";
import { prisma } from "@/lib/db";
import { nassauStagesIn } from "@/lib/services/expenses";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import { asksForNines } from "@/lib/domain/result-only";

/**
 * Whether the Final result form asks who won each nine: a Nassau reads this
 * match — a Nassau side game on its round with a stake, or the tournament's
 * match points counted in Nassau — and it is played over eighteen holes. Every
 * other form is unchanged. Recent changes asks it too, before it says what late scores did to a Nassau (`recordConcession`).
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
