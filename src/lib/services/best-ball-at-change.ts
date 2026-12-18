import "server-only";
import { prisma } from "../db";
import { findFormat } from "../formats";
import { effectiveCountBest, BEST_BALL_KEPT, BEST_BALL_MOVED } from "../round-allowance";
import { isReturnedCard } from "../domain/round-handicap";
import { roundOrWeekLabel } from "../domain/round-label";
import { leagueOf } from "../domain/league-of";
import {
  BEST_BALL_TO_THE_RULES,
  bestBallChangeAuditLine,
  bestBallChangeNotice,
  keptAtTheFigureSaid,
  movedToTheRulesSaid,
  roundsToKeepAtTheFigureTheyBeganAt,
  roundsToMoveToTheRules,
  type BestBallChangeNotice,
  type BestBallRoundAtChange,
} from "../domain/best-ball-at-change";
import { bestBallSheetFacts } from "./round-handicap";
import { logAudit } from "./action-shared";

/**
 * AN EVENT UNDER WAY WHEN BEST BALL WENT PER SIDE: the notice and the committee's two presses (Golf Product
 * Lead ruling 9, 9 Dec 2026). The rule and the words are `domain/best-ball-at-change.ts`; this reads the rounds
 * and writes the one column, `Stage.bestBallAtChange`, that migration A061 marked.
 *
 * WHO MAY PRESS is the caller's to check: a "use server" action that wraps these asks for the event's staff
 * (organizer or assistant organizer), `assertEventWritable`, and the `rounds` lock scope, and takes no payload
 * (the event is the session's). The screen wiring is a follow-up: the Rounds screen's page is held by other
 * pull requests.
 *
 * PLAYED is any result at all, the test A061 used: a frozen row, a returned card (a stroke above 0 on a stroke,
 * team or match card), a match hole decided, or a forfeit. A played round is never moved by either press.
 */

/** A card as stored: `strokes` is JSON. A card nobody can parse is not a score. */
function returned(strokes: string): boolean {
  try {
    return isReturnedCard(JSON.parse(strokes) as (number | null)[]);
  } catch {
    return false;
  }
}

/** The rounds of `stageIds` that hold any result. Copy last event asks it of the source (`copiedBestBallTerms`). */
export async function playedRounds(eventId: string, stageIds: readonly string[]): Promise<Set<string>> {
  if (stageIds.length === 0) return new Set();
  const ids = [...stageIds];
  const [frozen, cards, teamCards, matchCards, matches] = await Promise.all([
    prisma.roundHandicap.findMany({ where: { eventId, stageId: { in: ids }, frozen: { not: null } }, select: { stageId: true } }),
    prisma.scorecard.findMany({ where: { eventId, stageId: { in: ids } }, select: { stageId: true, strokes: true } }),
    prisma.teamScorecard.findMany({ where: { eventId, stageId: { in: ids } }, select: { stageId: true, strokes: true } }),
    prisma.matchScorecard.findMany({ where: { eventId, match: { stageId: { in: ids } } }, select: { strokes: true, match: { select: { stageId: true } } } }),
    prisma.match.findMany({ where: { eventId, stageId: { in: ids } }, select: { stageId: true, holes: true, forfeitedBy: true } }),
  ]);
  return new Set<string>(
    [
      ...frozen.map((r) => r.stageId),
      ...cards.filter((c) => returned(c.strokes)).map((c) => c.stageId),
      ...teamCards.filter((c) => returned(c.strokes)).map((c) => c.stageId),
      ...matchCards.filter((c) => returned(c.strokes)).map((c) => c.match.stageId),
      ...matches.filter((m) => /"[ABH]"/.test(m.holes) || m.forfeitedBy !== "").map((m) => m.stageId),
    ].filter((id): id is string => typeof id === "string"),
  );
}

/** The event's Best Ball rounds in play order, with what the notice and the presses need; and whether it is a league. */
export async function bestBallRoundsAtChange(eventId: string): Promise<{ rounds: BestBallRoundAtChange[]; league: boolean }> {
  const [event, stages] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { playKind: true, leaguePoints: true, attendanceMode: true } }),
    prisma.stage.findMany({
      where: { eventId },
      orderBy: { position: "asc" },
      select: { id: true, type: true, position: true, format: true, countBest: true, handicapAllowance: true, bestBallAtChange: true },
    }),
  ]);
  const league = event ? leagueOf(event) : false;
  const bestBall = stages.filter((s) => findFormat(s.format).name === "Best Ball");
  const played = await playedRounds(eventId, bestBall.map((s) => s.id));
  const rounds = await Promise.all(
    bestBall.map(async (s) => ({
      id: s.id,
      label: roundOrWeekLabel(stages, s.id, league) || "a round",
      type: s.type,
      countBest: effectiveCountBest(s.format, s.countBest),
      handicapAllowance: s.handicapAllowance,
      atChange: s.bestBallAtChange,
      played: played.has(s.id),
      sizes: (await bestBallSheetFacts(eventId, s))?.sizes ?? [],
    })),
  );
  return { rounds, league };
}

/** The one notice the Rounds screen shows about it, or null (every event created since never has one). */
export async function bestBallChangeNoticeFor(eventId: string): Promise<BestBallChangeNotice | null> {
  const { rounds, league } = await bestBallRoundsAtChange(eventId);
  return bestBallChangeNotice(rounds, league);
}

/**
 * "USE THE RULES' FIGURE FROM ROUND N": every unplayed round of the event kept at the figure it began at now takes
 * each side's own figure. Played rounds are not touched. The write repeats the mark in its WHERE, so a second press,
 * or a second organizer, moves nothing twice; a card that lands between the read and the write froze that round
 * at the figure it began at (`allowancesToFreeze`), so it stays there.
 */
export async function moveBestBallToTheRules(eventId: string, actor: string): Promise<{ moved: number; said: string }> {
  const { rounds } = await bestBallRoundsAtChange(eventId);
  const move = roundsToMoveToTheRules(rounds);
  if (move.length === 0) return { moved: 0, said: movedToTheRulesSaid([]) };
  const { count } = await prisma.stage.updateMany({
    where: { eventId, id: { in: move.map((r) => r.id) }, bestBallAtChange: BEST_BALL_KEPT },
    data: { bestBallAtChange: "" },
  });
  if (count > 0) await logAudit(eventId, "round.recomputed", bestBallChangeAuditLine(BEST_BALL_TO_THE_RULES, move), { actor });
  return { moved: count, said: count > 0 ? movedToTheRulesSaid(move) : movedToTheRulesSaid([]) };
}

/**
 * "KEEP 85%": an event with nothing played keeps the figure its Best Ball rounds were set up at. The rounds are
 * marked kept, so they read as a round of an event under way — the notice then offers the Rules' figure again.
 * Refused once any Best Ball round of the event has been played (the domain says why).
 */
export async function keepBestBallFigure(eventId: string, actor: string): Promise<{ kept: number; said: string }> {
  const { rounds } = await bestBallRoundsAtChange(eventId);
  const keep = roundsToKeepAtTheFigureTheyBeganAt(rounds);
  if (keep.length === 0) return { kept: 0, said: keptAtTheFigureSaid([]) };
  const { count } = await prisma.stage.updateMany({
    where: { eventId, id: { in: keep.map((r) => r.id) }, bestBallAtChange: BEST_BALL_MOVED },
    data: { bestBallAtChange: BEST_BALL_KEPT },
  });
  if (count > 0) await logAudit(eventId, "round.recomputed", bestBallChangeAuditLine(BEST_BALL_KEPT, keep), { actor });
  return { kept: count, said: count > 0 ? keptAtTheFigureSaid(keep) : keptAtTheFigureSaid([]) };
}
