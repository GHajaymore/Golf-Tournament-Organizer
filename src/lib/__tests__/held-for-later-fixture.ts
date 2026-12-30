import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

/**
 * THE CLUB THE "HELD FOR LATER" ROWS ARE PLAYED AT: a throwaway organization and its events, every row marked with the caller's `zz-` tag,
 * invented names and `@example.invalid`. Par 4 all the way round, stroke index 1 to 18, everybody off scratch and every round on gross, so
 * a card of one figure is worked by hand: the lower figure wins every hole.
 */
export const HELD_FILE = "Nothing was saved. Scores go in on Score entry, card by card: type them, or let players keep their own on a phone.";
export const HELD_PLAYOFF = "Nothing was saved. This league is decided by its table. For a final, make a tournament of its own.";
export const HELD_OTHER_SIZE = "Nothing was saved. Leave the play-offs as they are, or choose No play-offs.";
export const HELD_DRAWN = "Nothing was saved. The play-offs are drawn, so they stay as they are.";
export const HELD_STORED_NOTE = "Your play-offs stay. You can take them off until they are drawn.";

export const card = (figure: number, holes = 18): number[] => new Array(holes).fill(figure);

export async function dropTag(prisma: PrismaClient, tag: string) {
  await prisma.event.deleteMany({ where: { name: { startsWith: tag } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: tag } } });
}

export async function eventAt(prisma: PrismaClient, tag: string, name: string, over: Record<string, unknown> = {}): Promise<string> {
  const org = await prisma.organization.create({ data: { name: `${tag} ${name} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${tag} ${name}`, status: "live", shape: "series", format: "stroke", formationRule: "balanced",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(card(4)), customYards: JSON.stringify(card(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...over,
    },
    select: { id: true },
  });
  return event.id;
}

export async function playerAt(prisma: PrismaClient, tag: string, eventId: string, who: string, groupId?: string): Promise<string> {
  const p = await prisma.player.create({
    data: { eventId, name: `${tag} ${who}`, email: `${tag}-${who}@example.invalid`.toLowerCase(), handicap: 0, seed: 1, status: "confirmed", ...(groupId ? { groupId } : {}) },
    select: { id: true },
  });
  return p.id;
}

export async function roundAt(prisma: PrismaClient, eventId: string, position: number, type: string, format: string, over: Record<string, unknown> = {}): Promise<string> {
  const s = await prisma.stage.create({
    data: { eventId, position, type, format, holes: 18, scoringBasis: "gross", handicapAllowance: 100, ...over },
    select: { id: true },
  });
  return s.id;
}

export type League = { eventId: string; clubs: string[]; rosters: string[][]; weeks: string[] };

/** A club league of `names.length` clubs, one pair of two to a club, a point a match, `weeks` four-ball weeks, holding the play-off size given. */
export async function leagueAt(prisma: PrismaClient, tag: string, name: string, names: string[], weeks: number, size = 0): Promise<League> {
  const eventId = await eventAt(prisma, tag, name, { leaguePoints: "match", leaguePairs: 1, leaguePlayoffClubs: size });
  const clubs: string[] = [];
  const rosters: string[][] = [];
  for (const [position, club] of names.entries()) {
    const g = await prisma.group.create({ data: { eventId, name: `${tag} ${club}`, position }, select: { id: true } });
    clubs.push(g.id);
    rosters.push([
      await playerAt(prisma, tag, eventId, `${name}-${club}-one`, g.id),
      await playerAt(prisma, tag, eventId, `${name}-${club}-two`, g.id),
    ]);
  }
  const rounds: string[] = [];
  for (let w = 0; w < weeks; w += 1) rounds.push(await roundAt(prisma, eventId, w, "Round Robin", "Four-Ball"));
  return { eventId, clubs, rosters, weeks: rounds };
}

/** The league's actions a week needs. Handed in: each test file mocks who is signed in before it loads them. */
export type Doors = {
  nominatePair: (stageId: string, clubId: string, playerIds: string[]) => Promise<{ ok: boolean }>;
  drawLeagueWeek: (stageId: string) => Promise<{ ok: boolean }>;
  saveTeamScorecard: (teamId: string, playerId: string, matchId: string, strokes: (number | null)[]) => Promise<{ ok: boolean; error?: string }>;
};

export async function nominateAll(doors: Doors, league: League, week: number) {
  for (const [c, club] of league.clubs.entries()) {
    const said = await doors.nominatePair(league.weeks[week], club, league.rosters[c]);
    if (!said.ok) throw new Error(`week ${week + 1}, club ${c}: ${JSON.stringify(said)}`);
  }
}

/** The matches of a week, each with its two sides: the club, the side and its two players. */
export async function matchesOf(prisma: PrismaClient, league: League, week: number) {
  const matches = await prisma.match.findMany({ where: { stageId: league.weeks[week] }, orderBy: { id: "asc" }, select: { id: true, teamAId: true, teamBId: true, holes: true } });
  const out = [];
  for (const m of matches) {
    const sides = [];
    for (const id of [m.teamAId, m.teamBId]) {
      const t = await prisma.team.findUniqueOrThrow({ where: { id }, select: { id: true, clubGroupId: true, members: { orderBy: { position: "asc" }, select: { playerId: true } } } });
      sides.push({ teamId: t.id, club: league.clubs.indexOf(t.clubGroupId!), players: t.members.map((p) => p.playerId) });
    }
    out.push({ id: m.id, holes: m.holes, sides });
  }
  return out;
}

/** Every card of a week typed at the desk: both players of club `c` on `figure(c)` at every hole. */
export async function typeWeek(prisma: PrismaClient, doors: Doors, league: League, week: number, figure: (club: number) => number) {
  for (const m of await matchesOf(prisma, league, week)) {
    for (const side of m.sides) {
      for (const player of side.players) {
        const said = await doors.saveTeamScorecard(side.teamId, player, m.id, card(figure(side.club)));
        if (!said.ok) throw new Error(`week ${week + 1}, club ${side.club}: ${said.error}`);
      }
    }
  }
}

/** A week named, drawn and typed. */
export async function playWeek(prisma: PrismaClient, doors: Doors, league: League, week: number, figure: (club: number) => number) {
  await nominateAll(doors, league, week);
  const drawn = await doors.drawLeagueWeek(league.weeks[week]);
  if (!drawn.ok) throw new Error(`week ${week + 1}: ${JSON.stringify(drawn)}`);
  await typeWeek(prisma, doors, league, week, figure);
}
