import { prisma } from "@/lib/db";
import { parseTeeSheet, teeSheetAsPlayed } from "@/lib/domain/tee-sheet";
import { toldCutField } from "@/lib/services/stroke-cut";
import { holesEntered, type PaceGroupIn } from "@/lib/domain/pace";
import { holesPlayed } from "@/lib/domain/handicap";
import { roundLabel } from "@/lib/domain/round-label";
import { clubToday } from "@/lib/domain/club-clock";
import { zoneOfEvent } from "@/lib/services/club-clock";
import { formattingForEvent } from "@/lib/services/organization";

/**
 * The rounds that could be under way today, with each timed group and how far
 * its furthest card has got — for the committee's pace-of-play panel.
 *
 * "Today" is the CLUB's (`Organization.timeZone`, see `domain/pace.ts`): each
 * round carries the club's zone so the browser measures against the club's
 * wall clock, never the viewer's device. The server only narrows to rounds
 * dated within a day of the club's own, so a panel viewed from any time zone
 * gets its round and a season of league weeks is not shipped to the page. A round with no date, no saved sheet or no
 * times on it has nothing to measure and is left out, as is a closed round.
 *
 * Every card is counted wherever it lives: an individual Scorecard, or a
 * TeamScorecard — a shared ball's row belongs to its side, so each of the
 * side's players is credited with it.
 */
export interface PaceRound {
  stageId: string;
  label: string;
  playedOn: string;
  holes: number;
  paceMinutes: number;
  /** The club's IANA zone, or "" for a club that has not said (then the machine's own wall clock). */
  zone: string;
  /** The club's way of writing a time (`formattingForEvent`), so "Due in" reads as the club writes it, not the device. */
  locale: string;
  groups: PaceGroupIn[];
}

const DAY = 86_400_000;

export async function paceRoundsFor(eventId: string, now = new Date()): Promise<PaceRound[]> {
  const stages = await prisma.stage.findMany({
    where: { eventId },
    select: {
      id: true,
      type: true,
      position: true,
      playedOn: true,
      holes: true,
      paceMinutes: true,
      teeSheet: true,
      closedAt: true,
    },
    orderBy: { position: "asc" },
  });
  const zone = await zoneOfEvent(eventId);
  const { locale } = await formattingForEvent(eventId);
  const clubNoon = Date.parse(`${clubToday(zone, now)}T12:00:00Z`);
  const near = stages.filter((s) => {
    if (s.closedAt || !/^\d{4}-\d{2}-\d{2}$/.test(s.playedOn)) return false;
    return Math.abs(Date.parse(`${s.playedOn}T12:00:00Z`) - clubNoon) <= DAY;
  });

  const out: PaceRound[] = [];
  for (const s of near) {
    const stored = parseTeeSheet(s.teeSheet);
    // A group of players who missed the cut is not on the course, so it is not late (`toldCutField`).
    const told = stored ? await toldCutField(eventId, s.id) : null;
    const sheet = stored && told ? teeSheetAsPlayed(stored, told) : stored;
    const timed = (sheet?.groups ?? []).filter((g) => g.time.trim() && g.playerIds.length > 0);
    if (timed.length === 0) continue;

    const [cards, teamCards, members] = await Promise.all([
      prisma.scorecard.findMany({ where: { eventId, stageId: s.id }, select: { playerId: true, strokes: true } }),
      prisma.teamScorecard.findMany({
        where: { eventId, stageId: s.id },
        select: { teamId: true, playerId: true, strokes: true },
      }),
      prisma.teamMember.findMany({
        where: { team: { eventId, stageId: s.id } },
        select: { teamId: true, playerId: true },
      }),
    ]);
    const thruOf = new Map<string, number>();
    const credit = (playerId: string, n: number) => thruOf.set(playerId, Math.max(thruOf.get(playerId) ?? 0, n));
    for (const c of cards) credit(c.playerId, holesEntered(c.strokes));
    for (const c of teamCards) {
      const n = holesEntered(c.strokes);
      if (c.playerId) credit(c.playerId, n);
      else for (const m of members) if (m.teamId === c.teamId) credit(m.playerId, n);
    }

    out.push({
      stageId: s.id,
      label: roundLabel(stages, s.id),
      playedOn: s.playedOn,
      holes: holesPlayed(s.holes),
      paceMinutes: s.paceMinutes,
      zone,
      locale,
      groups: timed.map((g) => ({
        name: g.name,
        time: g.time,
        size: g.playerIds.length,
        thru: Math.max(0, ...g.playerIds.map((id) => thruOf.get(id) ?? 0)),
      })),
    });
  }
  return out;
}
