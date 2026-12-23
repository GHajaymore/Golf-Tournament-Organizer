import "server-only";
import { matchesPlayedOff, roundsPlayedOff } from "../domain/course-after-scores-words";
import { roundKicker } from "../domain/round-label";
import type { TournamentRead } from "./tournament-read";
import { playedOnBy } from "./courses";
import { EVENT_CARD, FIELD_PLAYER, flightTeeByPlayer, roundCourseHandicaps, TEE_CARD } from "./handicaps";
import { hasAStroke, playedOf } from "./round-cards";
import type { LockDb } from "./tournament-facts";

/**
 * A TOURNAMENT THAT IS NOT THE CLUB'S: a casual round, kept in the player's own name, or another organization's. The club's secretary
 * cannot reach it and may not be shown its name: a score off the set is counted without its name, and a set it only names does not hold
 * the club's set (the Golf Product Lead, 23 Dec, removing tees).
 */
export const notTheClubs = (t: { casual: boolean; organizationId: string }, organizationId: string): boolean =>
  t.casual || t.organizationId !== organizationId;

/**
 * WAS ANYTHING SCORED OFF THIS SET OF TEES? The sentence that keeps it, or null (golf ruling, 20 Dec 2026).
 *
 * A set was deleted whatever had been played off it: the players on it were given another without a word, and a round already finished
 * with them. The ladies' set was the one nobody saw, because a woman is put on it by the app and no set is written on her.
 *
 * So it is not judged by the set's name on a round, a flight or a player. Each player with a score is worked out as the board works him
 * (`roundCourseHandicaps`, the one resolver), and it is asked which set that was: a set and never a figure, so a match's frozen rows
 * (`playersInMatch`) are not asked for. A round before a match that has a course or tees of its own, each in its own tournament's order.
 *
 * `tournaments` is every one with the set's course, locked. A casual round is kept in the player's own name: counted, and never named.
 */
export async function scoredOffTheSet(tx: LockDb, tournaments: readonly TournamentRead[], set: { id: string; name: string }, organizationId: string): Promise<string | null> {
  const rounds: { t: TournamentRead; round: string }[] = [];
  const matches: TournamentRead[] = [];
  for (const t of tournaments) {
    if (!t.rounds.some((r) => r.scored || r.matches.some((m) => m.scored))) continue;
    const off = await playedOffIt(tx, t.id, set.id);
    // Named as the holder sentences name a round ("Round 2 of ..."), or by a short name of its own ("Semi-finals"), never by its type.
    for (const r of t.rounds) if (off.rounds.has(r.id)) rounds.push({ t, round: roundKicker(off.rounds.get(r.id), r.name) });
    for (let i = 0; i < off.matches; i += 1) matches.push(t);
  }
  const isPrivate = (t: TournamentRead) => notTheClubs(t, organizationId);
  if (rounds.length > 0) {
    const [{ t, round }] = rounds;
    return roundsPlayedOff(rounds.length, isPrivate(t) ? null : { round, tournament: t.name }, set.name);
  }
  if (matches.length === 0) return null;
  const [t] = matches;
  return matches.length === 1 && isPrivate(t) ? roundsPlayedOff(1, null, set.name) : matchesPlayedOff(matches.length, t.name, set.name);
}

/**
 * In one tournament: the rounds somebody with a score was worked off this set in, each with its own description, and how many matches
 * with a course or tees of their own.
 */
async function playedOffIt(tx: LockDb, eventId: string, teeId: string): Promise<{ rounds: Map<string, string>; matches: number }> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { ...EVENT_CARD, defaultTeeId: true, teePolicy: true } });
  const stages = await tx.stage.findMany({ where: { eventId }, select: { id: true, holes: true, teeId: true, courseId: true, description: true } });
  const everyMatch = await tx.match.findMany({ where: { eventId }, include: { matchScorecards: { select: { strokes: true } } } });
  const played = await playedOf(tx, everyMatch);
  const cards = (await tx.scorecard.findMany({ where: { eventId }, select: { stageId: true, playerId: true, strokes: true } })).filter((c) => hasAStroke(c.strokes));
  const sideCards = (await tx.teamScorecard.findMany({ where: { eventId }, select: { stageId: true, matchId: true, teamId: true, playerId: true, strokes: true } })).filter((c) => hasAStroke(c.strokes));
  const members = await tx.teamMember.findMany({ where: { team: { eventId } }, select: { teamId: true, playerId: true } });
  const players = await tx.player.findMany({ where: { eventId }, select: { ...FIELD_PLAYER, status: true } });
  const tees = await tx.tee.findMany({ where: { course: playedOnBy(eventId) }, include: TEE_CARD, orderBy: [{ position: "asc" }] });
  const flightTeeOf = await flightTeeByPlayer(eventId, tx);

  const field = players.filter((p) => p.status === "confirmed");
  const side = (teamId: string) => members.filter((m) => m.teamId === teamId).map((m) => m.playerId);
  const offIt = (who: readonly string[], stage: (typeof stages)[number], match: { courseId: string | null; teeId: string | null } | null) => {
    const worked = roundCourseHandicaps({ tees, players: players.filter((p) => who.includes(p.id)), field, flightTeeOf, stage, event, match });
    return who.some((id) => worked.tee(id) === teeId);
  };

  const rounds = new Map<string, string>();
  let matches = 0;
  for (const stage of stages) {
    const who = new Set(cards.filter((c) => c.stageId === stage.id).map((c) => c.playerId));
    for (const c of sideCards) {
      if (c.stageId !== stage.id || everyMatch.some((m) => m.id === c.matchId)) continue;
      for (const id of c.playerId ? [c.playerId] : side(c.teamId)) who.add(id);
    }
    for (const m of played) {
      if (m.stageId !== stage.id) continue;
      const theirs = [m.playerAId, m.playerBId, ...side(m.teamAId), ...side(m.teamBId)].filter(Boolean);
      if (m.courseId === null && m.teeId === null) for (const id of theirs) who.add(id);
      else if (offIt(theirs, stage, m)) matches += 1;
    }
    if (who.size > 0 && offIt([...who], stage, null)) rounds.set(stage.id, stage.description);
  }
  return { rounds, matches };
}
