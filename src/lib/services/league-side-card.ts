import "server-only";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import { roundOrWeekLabel } from "@/lib/domain/round-label";
import { TEAM_SESSION } from "@/lib/services/cup";
import { nobodyWroteOn } from "@/lib/services/save-order";
import type { ScoreDb } from "@/lib/services/side-in-round";
import { sideNamesOf } from "@/lib/services/side-names";
import { cellsOfRow, type TeamCardToWrite } from "@/lib/services/team-card-write";

/**
 * A LEAGUE PAIR'S CARD IS A CARD OF ITS MATCH, AND THERE IS ONE OF IT (30 Dec 2026): the table read whichever of two it met first.
 * A club's pair alone, with league scoring on, outside a cup's session. The sentences are signed by the UX Writer.
 */
async function leagueWeek(db: ScoreDb, eventId: string, stageId: string): Promise<string | null> {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true, stages: { select: { id: true, type: true, position: true } } } });
  const played = event && isLeaguePointsSystem(event.leaguePoints) && event.stages.some((s) => s.id === stageId && s.type !== TEAM_SESSION);
  return played ? roundOrWeekLabel(event.stages, stageId, true) : null;
}

/** The pairs' cards of the week that are not on match `on`, or all of them: the emptied ones, and every scored one read out, pair by pair, partners in order. */
async function otherCards(db: ScoreDb, eventId: string, stageId: string, pairs: string[], on?: string) {
  const cards = await db.teamScorecard.findMany({
    where: { eventId, stageId, teamId: { in: pairs }, team: { clubGroupId: { not: null } }, matchId: { not: on } },
    select: { id: true, teamId: true, playerId: true, strokes: true, pickedUp: true, team: { select: { name: true, members: { select: { playerId: true, position: true } } } } },
  });
  const players = await db.player.findMany({ where: { eventId, id: { in: cards.map((c) => c.playerId) } }, select: { id: true, name: true } });
  const blank = (c: (typeof cards)[number]) => nobodyWroteOn({ strokes: c.strokes, marks: c.pickedUp });
  const place = (c: (typeof cards)[number]) => pairs.indexOf(c.teamId) * 100 + (c.team.members.find((m) => m.playerId === c.playerId)?.position ?? 0);
  const readOut = (c: (typeof cards)[number]) => {
    const holes = cellsOfRow(c, 18).map((s) => (s === "P" ? "picked up" : (s ?? "–")));
    return `${players.find((p) => p.id === c.playerId)?.name ?? c.team.name}, ${holes.join(" ").replace(/(?: –)+$/, "")}`;
  };
  return { empty: cards.filter(blank), list: cards.filter((c) => !blank(c)).sort((a, b) => place(a) - place(b)).map(readOut).join("; ") };
}
const CLEAR_THEM = "Then an organizer opens Clear scores on Score entry, ticks each player named here, and clears them. After that,";

/** Why this card is not taken, or null; then the match's emptied older cards are gone, each as it was read. Asked with the match held. */
export async function leagueCardRefusal(db: ScoreDb, { eventId, round, teamId, over, byPlayer }: TeamCardToWrite): Promise<string | null> {
  const week = await leagueWeek(db, eventId, round.id);
  if (!week) return null;
  if (over) {
    const { empty, list } = await otherCards(db, eventId, round.id, [over.match.teamAId, over.match.teamBId], over.match.id);
    if (list) {
      const then = byPlayer ? "Write down what you entered, and show the organizer this message." : `Write those down, and any scores on this match too. ${CLEAR_THEM} enter the right scores.`;
      return `These scores were not saved, because of other scores in ${week} that are not on this match: ${list}. ${then}`;
    }
    for (const { id, strokes, pickedUp } of empty) await db.teamScorecard.deleteMany({ where: { id, strokes, pickedUp } });
    return null;
  }
  if ((await db.team.count({ where: { id: teamId, eventId, clubGroupId: { not: null } } })) === 0) return null;
  const drawn = await db.match.findMany({ where: { eventId, stageId: round.id }, select: { teamAId: true, teamBId: true } });
  if (drawn.length === 0)
    return `${week} has not been drawn, so these scores were not saved. ${byPlayer ? `Write them on paper, and ask the organizer to draw ${week}.` : `Write them down, draw ${week}, then enter them on the match.`}`;
  if (drawn.some((m) => m.teamAId === teamId || m.teamBId === teamId))
    return `${week} has been drawn since you opened this page, so these scores were not saved. Write them down, open this page again, and enter them on the match if they are not there.`;
  const pair = (await sideNamesOf(eventId, [teamId], db)).get(teamId);
  return `${pair} has no match in ${week}, so these scores were not saved.${byPlayer ? " Keep them on paper, and ask the organizer." : ""}`;
}

/** Why a week is not drawn over scores already in it, or null: a new match is a new card. Asked under the event's lock, so none lands before the draw. */
export async function scoresRefuseTheDraw(db: ScoreDb, eventId: string, stageId: string, pairs: string[]): Promise<string | null> {
  const week = await leagueWeek(db, eventId, stageId);
  const { list } = await otherCards(db, eventId, stageId, pairs);
  return week && list ? `Nothing was drawn, because of scores already in ${week}: ${list}. Write them down. ${CLEAR_THEM} draw again, then enter the right scores.` : null;
}
