import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { card, dropTag, eventAt, HELD_FILE, leagueAt, matchesOf, nominateAll, playerAt, roundAt, type League } from "./held-for-later-fixture";

/**
 * SCORES GO IN CARD BY CARD (29 Dec 2026, `held-for-later`): while score files are held, both actions that take one answer with the sentence
 * and write nothing, whatever is already on the card: signed, approved, a side's in a match the committee signed off, a match's holes, and a
 * side of a club league whose card the desk already typed. And a card typed at the desk goes in as it always did.
 *
 * Asked at the real actions, on real rows. `writeNo` moves on every write of a card, so a card written again with the same figures is seen too.
 *
 *   npx vitest run --config vitest.audit.config.ts scores-go-in-card-by-card
 */
const prisma = new PrismaClient();
const TAG = "zz-card-by-card";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin", guest: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { importScores, importTeamScores, saveScorecard, saveScorecards, saveTeamScorecard } = await import("@/app/actions/tournament");
const { drawLeagueWeek, nominatePair } = await import("@/app/actions/league");
const { leagueTable } = await import("@/lib/services/league");
const doors = { drawLeagueWeek, nominatePair, saveTeamScorecard };

const REFUSED = { ok: false, written: 0, error: HELD_FILE };
const BLANK = JSON.stringify(new Array(18).fill(null));

let club = "";
let medal = "";
let singles = "";
let pairs = "";
const who: Record<string, string> = {};
const side: Record<string, string> = {};
let single = "";
let pairMatch = "";

beforeAll(async () => {
  await dropTag(prisma, TAG);
  club = await eventAt(prisma, TAG, "weekend");
  for (const name of ["ann", "ben", "cal", "dot"]) who[name] = await playerAt(prisma, TAG, club, name);
  medal = await roundAt(prisma, club, 0, "Stroke Play Round", "Stroke Play");
  singles = await roundAt(prisma, club, 1, "Round Robin", "Match Play");
  pairs = await roundAt(prisma, club, 2, "Round Robin", "Four-Ball");
  const group = await prisma.group.create({ data: { eventId: club, name: `${TAG} flight`, position: 0 } });
  for (const [name, members] of [["one", ["ann", "ben"]], ["two", ["cal", "dot"]]] as const) {
    const team = await prisma.team.create({
      data: { eventId: club, stageId: pairs, name: `${TAG} side ${name}`, members: { create: members.map((m, position) => ({ playerId: who[m], position })) } },
    });
    side[name] = team.id;
  }
  const match = { eventId: club, groupId: group.id, round: 1, holes: BLANK };
  single = (await prisma.match.create({ data: { ...match, stageId: singles, playerAId: who.ann, playerBId: who.ben } })).id;
  pairMatch = (await prisma.match.create({ data: { ...match, stageId: pairs, playerAId: "", playerBId: "", teamAId: side.one, teamBId: side.two } })).id;
});

beforeEach(async () => {
  Object.assign(session, { eventId: club, role: "admin", viewRole: "admin" });
  await prisma.scorecard.deleteMany({ where: { eventId: club } });
  await prisma.teamScorecard.deleteMany({ where: { eventId: club } });
  await prisma.matchScorecard.deleteMany({ where: { matchId: { in: [single, pairMatch] } } });
  await prisma.match.updateMany({ where: { eventId: club }, data: { holes: BLANK, scoreStatus: "pending", confirmedBy: "", resultOnly: "" } });
});

afterAll(async () => {
  try {
    await dropTag(prisma, TAG);
  } finally {
    await prisma.$disconnect();
  }
});

const theCard = (playerId: string) =>
  prisma.scorecard.findUnique({
    where: { stageId_playerId: { stageId: medal, playerId } },
    select: { strokes: true, status: true, certifiedBy: true, certifiedAt: true, approvedBy: true, approvedAt: true, writeNo: true },
  });
const sideCards = (eventId: string) =>
  prisma.teamScorecard.findMany({ where: { eventId }, orderBy: [{ teamId: "asc" }, { playerId: "asc" }, { matchId: "asc" }], select: { teamId: true, playerId: true, matchId: true, strokes: true, writeNo: true } });
const theMatch = (id: string) =>
  prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, scoreStatus: true, confirmedBy: true, resultOnly: true, forfeitedBy: true, writeNo: true } });

describe("a file of players' cards", () => {
  it.each([
    ["signed by the player", { status: "certified", certifiedBy: `${TAG} ann`, certifiedAt: new Date("2026-12-20T10:00:00Z") }],
    ["approved by the committee", { status: "approved", certifiedBy: `${TAG} ann`, certifiedAt: new Date("2026-12-20T10:00:00Z"), approvedBy: `${TAG} secretary`, approvedAt: new Date("2026-12-20T11:00:00Z") }],
    ["typed at the desk", { status: "entered" }],
  ])("over a card %s: refused in words, and the card is as it was", async (_, stands) => {
    await prisma.scorecard.create({ data: { eventId: club, stageId: medal, playerId: who.ann, strokes: JSON.stringify(card(4)), ...stands } });
    const before = await theCard(who.ann);
    const said = await importScores(medal, "strokes", [{ playerId: who.ann, strokes: card(5) }]);
    expect(await theCard(who.ann), "the file changed a card that was already in").toEqual(before);
    expect(said).toEqual(REFUSED);
  });

  it("for players with no card yet: refused, and nobody has one", async () => {
    const said = await importScores(medal, "strokes", ["ann", "ben"].map((n) => ({ playerId: who[n], strokes: card(4) })));
    expect(await prisma.scorecard.count({ where: { eventId: club } }), "a card came in from the file").toBe(0);
    expect(said).toEqual(REFUSED);
  });

  it.each([
    ["cards", "strokes", () => [{ playerId: who.ann, strokes: card(4) }, { playerId: who.ben, strokes: card(5) }]],
    ["who won each hole", "hole-results", () => [{ aId: who.ann, bId: who.ben, holes: new Array(18).fill("A") as "A"[] }]],
    ["results", "match-results", () => [{ aId: who.ann, bId: who.ben, winner: "A" as const, margin: "3&2" }]],
  ])("of %s for a match: refused, and the match is not started", async (_, shape, rows) => {
    const before = await theMatch(single);
    const said = await importScores(singles, shape, rows());
    expect(await theMatch(single), "the file scored the match").toEqual(before);
    expect(await prisma.matchScorecard.count({ where: { matchId: single } })).toBe(0);
    expect(said).toEqual(REFUSED);
  });

  it("is answered before anything of the round is written: the day a quick round runs to stays where it was", async () => {
    const until = new Date(Date.now() + 60 * 60 * 1000);
    await prisma.event.update({ where: { id: club }, data: { expiresAt: until } });
    try {
      await importScores(medal, "strokes", [{ playerId: who.ann, strokes: card(4) }]);
      await importTeamScores(pairs, [{ playerId: who.ann, strokes: card(4) }]);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: club }, select: { expiresAt: true } })).expiresAt).toEqual(until);
    } finally {
      await prisma.event.update({ where: { id: club }, data: { expiresAt: null } });
    }
  });
});

describe("a file of sides' cards", () => {
  it("over the cards of a match the committee signed off: refused, and the cards and the sign-off are as they were", async () => {
    for (const [name, team, figure] of [["ann", "one", 4], ["ben", "one", 4], ["cal", "two", 5], ["dot", "two", 5]] as const) {
      expect(await saveTeamScorecard(side[team], who[name], pairMatch, card(figure))).toMatchObject({ ok: true });
    }
    await prisma.match.update({ where: { id: pairMatch }, data: { scoreStatus: "confirmed", confirmedBy: `${TAG} secretary` } });
    const before = { cards: await sideCards(club), match: await theMatch(pairMatch) };
    expect(JSON.parse(before.match.holes)[0], "CONTROL: 4 beats 5 on the first").toBe("A");
    const said = await importTeamScores(pairs, [{ playerId: who.cal, strokes: card(3) }, { playerId: who.dot, strokes: card(3) }]);
    expect({ cards: await sideCards(club), match: await theMatch(pairMatch) }, "the file changed a match that was signed off").toEqual(before);
    expect(said).toEqual(REFUSED);
  });

  it("for a side with no card yet: refused, and it has none", async () => {
    const said = await importTeamScores(pairs, [{ playerId: who.ann, strokes: card(4) }]);
    expect(await sideCards(club)).toEqual([]);
    expect(said).toEqual(REFUSED);
  });
});

describe("a club league, two clubs of one pair, the cards typed before the week was drawn", () => {
  let league: League;
  beforeAll(async () => {
    league = await leagueAt(prisma, TAG, "league", ["Alder", "Birch"], 1);
  });
  beforeEach(async () => {
    session.eventId = league.eventId;
    await prisma.match.deleteMany({ where: { eventId: league.eventId } });
    await prisma.team.deleteMany({ where: { eventId: league.eventId } });
    await prisma.teamScorecard.deleteMany({ where: { eventId: league.eventId } });
  });

  it("a file of the same players' cards is refused: each player has the one card the desk typed, and Alder's 4s win the point", async () => {
    await nominateAll(doors, league, 0);
    const teams = await prisma.team.findMany({ where: { eventId: league.eventId }, select: { id: true, clubGroupId: true } });
    for (const [c, roster] of league.rosters.entries()) {
      const team = teams.find((t) => t.clubGroupId === league.clubs[c])!;
      for (const player of roster) expect(await saveTeamScorecard(team.id, player, "", card(4 + c))).toMatchObject({ ok: true });
    }
    expect(await drawLeagueWeek(league.weeks[0])).toMatchObject({ ok: true, matches: 1 });
    const typed = await sideCards(league.eventId);
    expect(typed, "CONTROL: four players, four cards").toHaveLength(4);
    const said = await importTeamScores(league.weeks[0], league.rosters.flatMap((r, c) => r.map((playerId) => ({ playerId, strokes: card(5 - c) }))));
    expect(await sideCards(league.eventId), "a second card came in beside the desk's").toEqual(typed);
    expect(said).toEqual(REFUSED);
    // By hand: 4 beats 5 on every hole, one match, one point.
    const { rows } = await leagueTable(league.eventId, "match");
    expect(rows.map((r) => [league.clubs.indexOf(r.clubId), r.points])).toEqual([[0, 1], [1, 0]]);
  });

  it("CONTROL: an ordinary week, drawn and typed at the desk: one point to the lower cards, one meeting played by each", async () => {
    await nominateAll(doors, league, 0);
    expect(await drawLeagueWeek(league.weeks[0])).toMatchObject({ ok: true, matches: 1 });
    const [m] = await matchesOf(prisma, league, 0);
    for (const s of m.sides) for (const p of s.players) expect(await saveTeamScorecard(s.teamId, p, m.id, card(s.club === 1 ? 4 : 5))).toMatchObject({ ok: true });
    const { rows } = await leagueTable(league.eventId, "match");
    expect(rows.map((r) => [league.clubs.indexOf(r.clubId), r.points, r.played])).toEqual([[1, 1, 1], [0, 0, 1]]);
  });
});

describe("CONTROL: cards typed at the desk go in as they always did", () => {
  it("one card, typed", async () => {
    expect(await saveScorecard(medal, who.ann, card(4))).toMatchObject({ ok: true });
    expect(await theCard(who.ann)).toMatchObject({ strokes: JSON.stringify(card(4)), status: "entered" });
  });

  it("Save scorecard, the press that sends what was typed and what was read off a photo alike: both cards are in", async () => {
    const said = await saveScorecards(medal, ["ann", "ben"].map((n) => ({ playerId: who[n], strokes: card(5), read: new Array(18).fill(null) })));
    expect(said.map((s) => s.ok)).toEqual([true, true]);
    for (const n of ["ann", "ben"]) expect((await theCard(who[n]))?.strokes).toBe(JSON.stringify(card(5)));
  });

  it("over an approved card the desk is told to reopen it, and the card is as it was", async () => {
    await prisma.scorecard.create({ data: { eventId: club, stageId: medal, playerId: who.ann, strokes: JSON.stringify(card(4)), status: "approved" } });
    const before = await theCard(who.ann);
    const [said] = await saveScorecards(medal, [{ playerId: who.ann, strokes: card(5), read: card(4) }]);
    expect(said.ok).toBe(false);
    expect(await theCard(who.ann)).toEqual(before);
  });

  it("a side's card, typed on its match", async () => {
    expect(await saveTeamScorecard(side.one, who.ann, pairMatch, card(4))).toMatchObject({ ok: true });
    expect(await sideCards(club)).toMatchObject([{ teamId: side.one, playerId: who.ann, matchId: pairMatch, strokes: JSON.stringify(card(4)) }]);
  });

  it("a player who sends a file is told what a player was always told, not the sentence for staff", async () => {
    Object.assign(session, { role: "player", viewRole: "player" });
    await expect(importScores(medal, "strokes", [{ playerId: who.ann, strokes: card(4) }])).rejects.toThrow("Organizer access required");
    await expect(importTeamScores(pairs, [{ playerId: who.ann, strokes: card(4) }])).rejects.toThrow("Organizer access required");
    expect(await prisma.scorecard.count({ where: { eventId: club } })).toBe(0);
  });
});
