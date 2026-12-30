import "dotenv/config";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { clearAsShown } from "./clear-as-shown";
import { endCorrectionOn, openCorrectionOn } from "./correction-fixture";

/**
 * A LEAGUE OF CLUBS IN ITS THIRD WEEK, on real rows, for the rows of "one side, one card" (29 Dec 2026):
 * `a-league-card-waits-for-its-draw.audit.test.ts`. One club, one desk and one player's phone. Importing it takes away what an earlier run
 * left, and each row's league after it.
 *
 * Every hole is a par 4, every player's handicap is 0 and the week is gross, so a card IS its strokes and nobody receives any. The week
 * under test is the third (weeks 1 and 2 stand with nobody named), so a sentence that counts from the wrong round says so.
 */
export const prisma = new PrismaClient();
const MARK = "zz-one-side-one-card";
const DESK = `${MARK}.desk@example.invalid`;
export const WEEK = "Week 3";

/** Who presses: the desk, a player signed in, or a player who opened the week by its round code. */
const at = vi.hoisted(() => ({
  session: { email: "", name: "", eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" },
  code: null as null | { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string },
}));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => at.session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", async (original) => ({ ...(await original<object>()), getPlaySession: async () => at.code, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveTeamScorecard, saveTeamScorecards } = await import("@/app/actions/tournament");
const { savePlayMatchCard } = await import("@/app/actions/play");
const { drawLeagueWeek } = await import("@/app/actions/league");
const { leagueTable } = await import("@/lib/services/league");

export type Card = (number | null)[];
/** The same figure on every hole. */
export const all = (strokes: number, holes = 9): Card => new Array<number | null>(holes).fill(strokes);
export const empty = (holes = 9): Card => new Array<number | null>(holes).fill(null);
/** Picked up on hole 1, and nothing else on the card. */
export const PICKED_UP_ON_1 = [true, ...new Array<boolean>(8).fill(false)];

export interface Pair {
  id: string;
  name: string;
  clubId: string;
  players: { id: string; name: string; email: string }[];
}
export interface League {
  eventId: string;
  /** The third week. */
  weekId: string;
  holes: number;
  oneBall: boolean;
  system: "match" | "nassau" | "";
  clubs: Record<string, string>;
  /** "zz-Ardlui 1" is the first pair zz-Ardlui put up. */
  pair: (name: string) => Pair;
}

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  if (orgs.length === 0) return;
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
}
beforeAll(scrub);
afterEach(scrub);
afterAll(() => prisma.$disconnect());

let made = 0;
/** A league with its week's pairs named and nothing drawn. `pairs`: how many each club puts up; `perClub`: how many a club is asked for. */
export async function aLeague({
  pairs = { "zz-Ardlui": 1, "zz-Balfron": 1 },
  perClub = 1,
  system = "match",
  format = "Four-Ball",
  type = "Round Robin",
  holes = 9,
  ofClubs = true,
}: { pairs?: Record<string, number>; perClub?: number; system?: League["system"]; format?: string; type?: string; holes?: number; ofClubs?: boolean } = {}): Promise<League> {
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} Thursday league`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${MARK}-${process.pid}-${(made += 1)}`, format: "stroke", shape: "series", status: "live", launchedAt: new Date(),
      scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "both", leaguePoints: system, leaguePairs: perClub,
      customPars: JSON.stringify(all(4, 18)), customYards: JSON.stringify(all(400, 18)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const eventId = event.id;
  await prisma.account.create({ data: { eventId, email: DESK, name: `${MARK} desk`, role: "admin" } });
  let weekId = "";
  for (const position of [0, 1, 2]) {
    weekId = (await prisma.stage.create({ data: { eventId, position, type, format, holes, scoringBasis: "gross", ...(type === "Team Session" ? { lineupPublished: true, matchKeptBy: "cards" } : {}) } })).id;
  }
  const clubs: Record<string, string> = {};
  const byName = new Map<string, Pair>();
  for (const [position, [club, count]] of Object.entries(pairs).entries()) {
    const clubId = (clubs[club] = (await prisma.group.create({ data: { eventId, name: club, position } })).id);
    for (let k = 1; k <= count; k += 1) {
      const name = `${club} ${k}`;
      const players: Pair["players"] = [];
      for (const j of [1, 2]) {
        const email = `${MARK}.${club}.${k}.${j}@example.invalid`.toLowerCase();
        const p = await prisma.player.create({ data: { eventId, groupId: clubId, name: `${name} player ${j}`, email, handicap: 0, seed: k * 2 + j, status: "confirmed" } });
        players.push({ id: p.id, name: p.name, email });
      }
      const team = await prisma.team.create({
        data: { eventId, stageId: weekId, name, seed: k, clubGroupId: ofClubs ? clubId : null, members: { create: players.map((p, i) => ({ playerId: p.id, position: i })) } },
      });
      byName.set(name, { id: team.id, name, clubId, players });
    }
  }
  theDesk(eventId);
  return {
    eventId, weekId, holes, system, clubs,
    oneBall: format === "Foursomes",
    pair: (name) => {
      const found = byName.get(name);
      if (!found) throw new Error(`STAGING: no pair called ${name}`);
      return found;
    },
  };
}

/* ── Who presses ───────────────────────────────────────────────────────────────────────────────────────────────────── */
export function theDesk(eventId: string) {
  Object.assign(at.session, { email: DESK, name: `${MARK} desk`, eventId, role: "admin", viewRole: "admin" });
}
export function thePlayer(l: League, who: Pair["players"][number]) {
  Object.assign(at.session, { email: who.email, name: who.name, eventId: l.eventId, role: "player", viewRole: "player" });
  at.code = { eventId: l.eventId, stageId: l.weekId, playerId: who.id, playerName: who.name, roundLabel: WEEK };
}

/* ── The presses ───────────────────────────────────────────────────────────────────────────────────────────────────── */
export interface Said {
  ok: boolean;
  says: string;
}
const said = (r: { ok: boolean; error?: string }): Said => ({ ok: r.ok, says: r.error ?? "" });
type Ask = { on: string; picks?: boolean[]; /** What the page had read of the card; left out by a page that says nothing of it. */ read?: Card };

/** One card, saved by whoever is signed in. `on`: the match it names, "" for none. */
export const saves = async (p: Pair, j: 0 | 1, card: Card, { on, picks, read }: Ask): Promise<Said> =>
  said(await saveTeamScorecard(p.id, p.players[j].id, on, card, picks, read));
/** A pair's cards, both partners' (or its one card, where it plays one ball), the same card for each. */
export async function savesBoth(l: League, p: Pair, card: Card, ask: Ask): Promise<Said[]> {
  if (l.oneBall) return [said(await saveTeamScorecard(p.id, "", ask.on, card, undefined, ask.read))];
  return [await saves(p, 0, card, ask), await saves(p, 1, card, ask)];
}
/** Several cards in one press, as Score entry sends them. */
export const savesTogether = async (cards: { p: Pair; j: 0 | 1; card: Card; on: string }[]): Promise<Said[]> =>
  (await saveTeamScorecards(cards.map(({ p, j, card, on }) => ({ teamId: p.id, playerId: p.players[j].id, matchId: on, strokes: card, read: empty(card.length) })))).map(said);
/** The player's own card in the match his round code opened. */
export const savesByRoundCode = async (matchId: string, card: Card): Promise<Said> => said(await savePlayMatchCard(matchId, card));

export const draws = async (l: League, again = false) => {
  theDesk(l.eventId);
  return drawLeagueWeek(l.weekId, again);
};
/** The match `p` was drawn in. */
export async function matchOf(l: League, p: Pair): Promise<string> {
  const m = await prisma.match.findFirst({ where: { stageId: l.weekId, OR: [{ teamAId: p.id }, { teamBId: p.id }] }, select: { id: true } });
  if (!m) throw new Error(`STAGING: ${p.name} is in no match`);
  return m.id;
}
/** The week drawn, and the match of `p`. */
export async function drawnWeek(l: League, p: Pair): Promise<string> {
  expect(await draws(l), "STAGING: the week was drawn").toMatchObject({ ok: true });
  return matchOf(l, p);
}
/** Clear scores with these pairs' players ticked, on a published tournament: a committee correction first. */
export async function clears(l: League, ...ticked: Pair[]) {
  theDesk(l.eventId);
  await openCorrectionOn(prisma, l.eventId, "rounds");
  try {
    return await clearAsShown(l.weekId, ticked.flatMap((p) => p.players.map((x) => x.id)));
  } finally {
    await endCorrectionOn(prisma, l.eventId);
  }
}

/* ── What is stored, and what is told ──────────────────────────────────────────────────────────────────────────────── */
/** A card as a club's earlier page left it: written straight on the table, for no press makes one once the rule is in. */
export async function anOlderCard(l: League, p: Pair, j: 0 | 1, card: Card, { on = "", picks }: { on?: string; picks?: boolean[] } = {}) {
  await prisma.teamScorecard.create({
    data: { eventId: l.eventId, stageId: l.weekId, teamId: p.id, matchId: on, playerId: l.oneBall ? "" : p.players[j].id, strokes: JSON.stringify(card), pickedUp: JSON.stringify(picks ?? []) },
  });
}
/** Every card of the week: whose, what it is filed under, its strokes ("P" picked up). */
export async function cardsHeld(l: League): Promise<string[]> {
  const [cards, matches, teams, players] = await Promise.all([
    prisma.teamScorecard.findMany({ where: { stageId: l.weekId } }),
    prisma.match.findMany({ where: { stageId: l.weekId }, select: { id: true } }),
    prisma.team.findMany({ where: { eventId: l.eventId }, select: { id: true, name: true } }),
    prisma.player.findMany({ where: { eventId: l.eventId }, select: { id: true, name: true } }),
  ]);
  return cards
    .map((c) => {
      const strokes = JSON.parse(c.strokes) as Card;
      const picks = JSON.parse(c.pickedUp) as boolean[];
      const whose = players.find((p) => p.id === c.playerId)?.name ?? teams.find((t) => t.id === c.teamId)?.name;
      const filed = c.matchId === "" ? "no match" : matches.some((m) => m.id === c.matchId) ? "its match" : "a match that is gone";
      return `${whose}, ${filed}: ${strokes.map((s, i) => (picks[i] ? "P" : (s ?? "–"))).join(" ")}`;
    })
    .sort();
}
/** The league table's points, by club. */
export async function table(l: League): Promise<Record<string, number>> {
  if (l.system === "") throw new Error("STAGING: this league has no table");
  const { rows } = await leagueTable(l.eventId, l.system, 2);
  return Object.fromEntries(Object.entries(l.clubs).map(([name, id]) => [name, rows.find((r) => r.clubId === id)?.points ?? Number.NaN]));
}
/** Who won each hole of `p`'s match, `p`'s own "+", the other pair's "-", halved "=", not played ".". */
export async function holesFor(l: League, p: Pair): Promise<string> {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: await matchOf(l, p) } });
  const own = m.teamAId === p.id ? "A" : "B";
  return (JSON.parse(m.holes) as (string | null)[]).map((h) => (h === null ? "." : h === "H" ? "=" : h === own ? "+" : "-")).join("");
}
