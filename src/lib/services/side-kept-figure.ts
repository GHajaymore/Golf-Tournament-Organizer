import "server-only";
import { prisma } from "../db";
import { findFormat } from "../formats";
import { effectiveCountBest, keptFigureLine, roundKeepsTheFigureItBeganAt, sidesOfRound } from "../round-allowance";
import { roundHandicapRows } from "./round-handicap";
import { roundWordsFor } from "./action-shared";
import { sideNamesOf } from "./side-names";

/**
 * WHAT A JOIN SAYS WHEN THE SIDE KEEPS ANOTHER FIGURE (Golf Pro check of 10 Dec 2026, owed item 1).
 *
 * Asked after a player has been put on a side and `joinerTakesSideFigure` has written his figure. For every Best
 * Ball round the side plays in (`sidesOfRound`, the one answer to which sides a round is played in), the side's
 * figure is the joiner's as the ONE loader prices his ball (`roundHandicapRows` → `sideAllowance`, which asks
 * `sideAllowancesFor`): the joiner has just taken the side's figure, so his is the side's. `keptFigureLine` compares
 * it with the figure for the side's shape now and words the one line where they differ. Nothing here works a figure
 * out: it reads the resolver and the comparison, so the notice cannot disagree with the card, the board or the print.
 *
 * Null when every round agrees (or the side plays no Best Ball round). A side in several rounds names the round.
 */
export async function keptFigureNotice(eventId: string, teamId: string, playerId: string): Promise<string | null> {
  const [team, names] = await Promise.all([
    prisma.team.findFirst({ where: { id: teamId, eventId }, select: { stageId: true } }),
    sideNamesOf(eventId, [teamId]),
  ]);
  if (!team) return null;
  const name = names.get(teamId) ?? "This side";
  const [teams, size] = await Promise.all([
    prisma.team.findMany({ where: { eventId }, select: { id: true, stageId: true } }),
    // The side AS DRAWN, every member, withdrawn or not: the size its figure is priced at.
    prisma.teamMember.count({ where: { teamId } }),
  ]);
  const stages = (
    await prisma.stage.findMany({
      where: team.stageId ? { id: team.stageId, eventId } : { eventId },
      orderBy: { position: "asc" },
      select: { id: true, format: true, type: true, countBest: true, handicapAllowance: true, bestBallAtChange: true },
    })
  ).filter((s) => findFormat(s.format).name === "Best Ball" && sidesOfRound(teams, s.id).some((t) => t.id === teamId));
  const lines: string[] = [];
  for (const stage of stages) {
    const [rows, stored] = await Promise.all([
      roundHandicapRows(eventId, stage.id),
      prisma.roundHandicap.findMany({ where: { eventId, stageId: stage.id }, select: { frozen: true, frozenAllowance: true } }),
    ]);
    const line = keptFigureLine(
      { format: stage.format, type: stage.type, countBest: effectiveCountBest(stage.format, stage.countBest), handicapAllowance: stage.handicapAllowance },
      { name, size },
      rows.get(playerId)?.sideAllowance ?? null,
      roundKeepsTheFigureItBeganAt(stage.bestBallAtChange, stored),
    );
    if (line) lines.push(stages.length > 1 ? `${await roundWordsFor(eventId, stage.id)}: ${line}` : line);
  }
  return lines.length > 0 ? lines.join(" ") : null;
}
