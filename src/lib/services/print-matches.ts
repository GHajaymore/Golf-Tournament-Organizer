import "server-only";
import { prisma } from "@/lib/db";
import type { PrintSide } from "@/components/TeeSheetPrint";
import { firstHoleOf, holeNumber } from "@/lib/domain/hole-number";
import { holesPlayed } from "@/lib/domain/handicap";
import { playsOffInMatch } from "@/lib/domain/match-entry";
import { matchStrokesCount, matchStrokesPerHole } from "@/lib/domain/team";
import { needsTeams, sharesOneCard } from "@/lib/formats";
import { isHeadToHead } from "@/lib/stage-types";
import { matchPlayCard } from "@/lib/services/course-resolution";
import { playedOnBy } from "@/lib/services/courses";
import { teeForPlay, teeNamesForRound, teesForEvent } from "@/lib/services/handicaps";
import { teamsByMatch } from "@/lib/services/teams";
import type { EventState } from "@/lib/services/tournament";

type Stage = EventState["stages"][number];

/** What one player is told on paper about one match. */
export interface PaperPlayer {
  playing: number;
  /** Strokes received per hole of THIS MATCH's card, off the lowest in it. */
  shots: number[];
  matchStrokes: number;
  /** The tees, where the match has its own; empty where the round's name stands. */
  tee: string;
}

/** One match as paper says it: the card it is played on, and the strokes given on it. */
export interface PaperMatch {
  /** Where it is played, said only where that is not where the round is: "Away", or "Home (back nine)". */
  at: string;
  /** Its own course by name, or "" at the round's: for a card that prints its holes anyway. */
  course: string;
  /** The whole eighteen its holes are cut from, as the club prints it. */
  full: { pars: number[]; yards: number[]; strokeIndex: number[] };
  /** The holes it is played over, by number. */
  holes: number[];
  players: Map<string, PaperPlayer>;
  /** By team id, for a match between sides. */
  sides: Map<string, PrintSide>;
}

/**
 * EACH MATCH OF A ROUND, PRICED AND DEALT FOR PAPER ON ITS OWN CARD (13 Dec 2026).
 *
 * The result slips, the cup match cards and the signs were dealt on the ROUND's card at the round's handicaps, so a match that
 * had said it was played somewhere else was printed with strokes its phone and its result did not give. Every figure here is
 * asked of what the screens ask: the card of `matchPlayCard`, a player's figure of `matchHandicapFor`, a side's and its
 * partners' of `teamsByMatch`, and the strokes of the one definition, off the lowest in the match (`matchStrokesPerHole`).
 *
 * By match and never by player: somebody drawn twice in a round robin has two different answers. Where a side shares one ball
 * each partner carries the SIDE's figure and strokes; nobody in a foursomes receives a stroke of their own.
 * Empty for a round that is not head to head. In the order the matches are stored.
 */
export async function matchesOnPaper(state: EventState, stage: Stage, roundCourse: Parameters<typeof matchPlayCard>[0]["round"]): Promise<Map<string, PaperMatch>> {
  const out = new Map<string, PaperMatch>();
  if (!isHeadToHead(stage.type)) return out;
  const eventId = state.event.id;
  const matches = await prisma.match.findMany({
    where: { stageId: stage.id },
    select: { id: true, teamAId: true, teamBId: true, playerAId: true, playerBId: true, courseId: true, teeId: true, nine: true, courseKept: true },
  });
  const ids = [...new Set(matches.flatMap((m) => (m.courseId ? [m.courseId] : [])))];
  const venues = new Map((ids.length ? await prisma.course.findMany({ where: { id: { in: ids }, ...playedOnBy(eventId) } }) : []).map((c) => [c.id, c]));
  const holes = holesPlayed(stage.holes);
  const roundFirst = firstHoleOf(matchPlayCard({ match: null, round: roundCourse }, null, stage, state.event));
  const sidesOf = needsTeams(stage.format)
    ? await teamsByMatch(eventId, stage.id, stage.format, stage.handicapAllowance, holes, stage.allowanceWeights, matches)
    : null;
  const tees = ids.length || matches.some((m) => m.teeId) ? await teesForEvent(eventId) : [];
  const teeNames = new Map<string, Map<string, string>>();
  const teesAt = async (m: (typeof matches)[number]): Promise<Map<string, string>> => {
    if (!m.courseId && !m.teeId) return new Map();
    const at = m.courseId ?? stage.courseId ?? state.event.courseId ?? null;
    const set = teeForPlay(tees, { matchTeeId: m.teeId, stageTeeId: stage.teeId, eventDefaultTeeId: state.event.defaultTeeId }, at);
    // By course as well as set: two courses with no tees both answer "no set", and a player's own tees count at one of them only.
    const key = `${at ?? ""}:${set ?? ""}`;
    if (!teeNames.has(key)) teeNames.set(key, await teeNamesForRound(eventId, holes, set, { match: m, stage }));
    return teeNames.get(key)!;
  };
  // A gross match gives nobody a stroke: the stored result's own question, asked of every dot.
  const off = (playing: number) => Math.round(playsOffInMatch(stage.scoringBasis, playing));

  for (const m of matches) {
    const venue = { match: venues.get(m.courseId ?? "") ?? null, round: roundCourse };
    const card = matchPlayCard(venue, m, stage, state.event);
    const full = matchPlayCard(venue, null, { holes: 18, nine: "full" }, state.event);
    const first = firstHoleOf(card);
    const course = venue.match && m.courseId !== (stage.courseId ?? state.event.courseId) ? venue.match.name : "";
    const names = await teesAt(m);
    const players = new Map<string, PaperPlayer>();
    const sides = new Map<string, PrintSide>();
    const dealt = (playing: number, low: number) => ({ playing, matchStrokes: matchStrokesCount(off(playing), low), shots: matchStrokesPerHole(off(playing), low, card.strokeIndex) });

    if (m.teamAId && m.teamBId) {
      const priced = sidesOf?.(m.id);
      const pair = [m.teamAId, m.teamBId].flatMap((id) => priced?.get(id) ?? []);
      if (pair.length < 2) continue;
      const shared = sharesOneCard(stage.format);
      const low = Math.min(...(shared ? pair.map((t) => t.playingHandicap) : pair.flatMap((t) => t.members.map((x) => x.playing ?? 0))).map(off));
      for (const t of pair) {
        const side = dealt(t.playingHandicap, low);
        sides.set(t.id, { name: t.name, playingHandicap: t.playingHandicap, matchStrokes: side.matchStrokes, shots: side.shots });
        for (const x of t.members) players.set(x.playerId, { ...(shared ? side : dealt(x.playing ?? 0, low)), tee: names.get(x.playerId) ?? "" });
      }
    } else if (m.playerAId && m.playerBId) {
      const pair = [m.playerAId, m.playerBId];
      const low = Math.min(...pair.map((id) => off(state.matchHandicapFor(id, m.id))));
      for (const id of pair) players.set(id, { ...dealt(state.matchHandicapFor(id, m.id), low), tee: names.get(id) ?? "" });
    } else continue;
    out.set(m.id, { at: course || first !== roundFirst ? card.name : "", course, full, holes: card.pars.map((_, i) => holeNumber(i, first)), players, sides });
  }
  return out;
}
