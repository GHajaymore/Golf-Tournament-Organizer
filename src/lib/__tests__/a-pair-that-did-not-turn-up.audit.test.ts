import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { prisma as appPrisma } from "@/lib/db";
import { MATCH_ENDINGS_FROM } from "@/lib/domain/rule-dates";
import { completeAnyway } from "./complete-anyway";

/**
 * THE SAME PRESSES ON REAL ROWS (rulings 7 and 10, and H8's F1): what only the database decides.
 *
 * A withdrawn pair takes its members and its unplayed match with it, and no scored match ever goes. A pair marked absent
 * while a score is being saved on a phone never writes over the score. And a whole night, pressed in order, adds up by
 * hand: two clubs, three pairs each, eighteen holes, a hole a point and two for the match.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-pair-that-did-not-turn-up.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-absent-pair-audit";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek, markAbsentPair, nominatePair, setLeagueSettings, withdrawPair } = await import("@/app/actions/league");
const { setEventStatus } = await import("@/app/actions/tournament");
const { leagueTable } = await import("@/lib/services/league");
const { teamMatchBoard } = await import("@/lib/services/teams");

const clubs: string[] = [];
const players: string[][] = [[], []];
let week = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
const pairsOf = (club: number) => prisma.team.findMany({ where: { eventId: session.eventId, stageId: week, clubGroupId: clubs[club] }, orderBy: { seed: "asc" }, select: { id: true } });
const matches = () => prisma.match.findMany({ where: { eventId: session.eventId, stageId: week }, orderBy: { id: "asc" } });
const matchOf = async (pair: string) => (await matches()).find((m) => [m.teamAId, m.teamBId].includes(pair))!;
const points = async () => {
  const { rows } = await leagueTable(session.eventId, "holes-and-match", 2);
  return clubs.map((id) => rows.find((r) => r.clubId === id)!).map((r) => `${r.points} P${r.played} W${r.won}`);
};
const put = (club: number, k: number) => nominatePair(week, clubs[club], players[club].slice(k * 2, k * 2 + 2));

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} league`, shape: "series", format: "stroke", formationRule: "balanced", status: "live", launchedAt: new Date(),
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      leaguePoints: "holes-and-match", leagueMatchBonus: 2, leaguePairs: 3,
    },
    select: { id: true },
  });
  session.eventId = event.id;
  week = (await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "holes" }, select: { id: true } })).id;
  for (const c of [0, 1]) {
    clubs.push((await prisma.group.create({ data: { eventId: event.id, name: `${TAG} club ${c}`, position: c }, select: { id: true } })).id);
    for (let i = 0; i < 6; i += 1) {
      const row = await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} ${c}-${i}`, email: `${TAG}.${c}.${i}@example.invalid`, handicap: 10, handicapType: "18", seed: c * 6 + i + 1, status: "confirmed", groupId: clubs[c] },
        select: { id: true },
      });
      players[c].push(row.id);
    }
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("one night, pressed in order", () => {
  it("draws three, one club a pair short; the pair with nobody to play wins twenty once somebody has scored", async () => {
    for (const k of [0, 1, 2]) expect(await put(0, k)).toEqual({ ok: true });
    for (const k of [0, 1]) expect(await put(1, k)).toEqual({ ok: true });
    expect(await drawLeagueWeek(week)).toMatchObject({
      ok: true, matches: 2, unmatched: 1, short: { said: [`${TAG} club 1 have no third pair, so ${TAG} club 0 win that match.`], wins: 1 },
    });
    expect(await points(), "nothing before the meeting's first score").toEqual(["0 P0 W0", "0 P0 W0"]);

    // The second match: club 1's pair is not there. Eighteen holes and the match, 20.
    const absent = (await pairsOf(1))[1].id;
    const second = await matchOf(absent);
    expect(await markAbsentPair(second.id, absent)).toEqual({ ok: true });
    expect(await points(), "20 for the absent pair and 20 for the pair nobody was put up against").toEqual(["40 P0 W0", "0 P0 W0"]);
  });

  it("a third pair named late takes the match that was waiting, and the free win goes", async () => {
    expect(await put(1, 2)).toEqual({ ok: true });
    const [own, theirs] = [(await pairsOf(0))[2].id, (await pairsOf(1))[2].id];
    const third = (await matches()).filter((m) => [m.teamAId, m.teamBId].includes(theirs));
    expect(third).toHaveLength(1);
    expect([third[0].teamAId, third[0].teamBId].sort()).toEqual([own, theirs].sort());
    expect(await points()).toEqual(["20 P0 W0", "0 P0 W0"]);
  });

  it("a pair taken out before its first score goes whole: side, members and match, and nobody else's", async () => {
    const gone = (await pairsOf(1))[2].id;
    expect(await withdrawPair(gone)).toEqual({ ok: true });
    expect(await prisma.teamMember.count({ where: { teamId: gone } })).toBe(0);
    expect(await matches()).toHaveLength(2);
    expect(await put(1, 2)).toEqual({ ok: true });
    expect(await matches()).toHaveLength(3);
  });

  it("a match scored in the moment between the look and the write is neither deleted nor written over", async () => {
    const pair = (await pairsOf(1))[2].id;
    const match = await matchOf(pair);
    const tapped = JSON.stringify(["A", ...Array(17).fill(null)]);
    const tap = async () => {
      await prisma.match.update({ where: { id: match.id }, data: { holes: tapped } });
    };
    // The press has read the match and is about to open its transaction; the phone's hole lands first.
    const open = appPrisma.$transaction.bind(appPrisma) as unknown as (...args: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(appPrisma, "$transaction").mockImplementation((async (...args: unknown[]) => {
      await tap();
      return open(...args);
    }) as never);
    try {
      expect(await markAbsentPair(match.id, pair)).toMatchObject({ ok: false, error: expect.stringContaining("just been changed") });
      await prisma.match.update({ where: { id: match.id }, data: { holes: match.holes } });
      expect(await withdrawPair(pair)).toMatchObject({ ok: false, error: expect.stringContaining("just been given a score") });
    } finally {
      spy.mockRestore();
    }
    expect(await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).toMatchObject({ holes: tapped, absentSide: "", forfeitedBy: "" });
    expect(await prisma.team.count({ where: { id: pair } })).toBe(1);
  });

  it("halved from this week on once the league says so, stored as a Final result and worth ten each", async () => {
    const second = await matchOf((await pairsOf(1))[1].id);
    expect(await setLeagueSettings({ points: "holes-and-match", matchBonus: 2, pairs: 3, playoffs: 0, absentPair: "halve" })).toEqual({ ok: true });
    expect(await prisma.match.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ forfeitedBy: "", holes: JSON.stringify(Array(18).fill("H")) });
    expect(await points()).toEqual(["10 P0 W0", "10 P0 W0"]);
    expect(await markAbsentPair(second.id, "")).toEqual({ ok: true });
    expect(await points()).toEqual(["0 P0 W0", "0 P0 W0"]);

    // Played after all, hole by hole, in a league whose course card nobody has loaded: won 10&8, ten holes and the match.
    await prisma.match.update({ where: { id: second.id }, data: { holes: JSON.stringify(Array(18).fill("A")) } });
    expect((await points()).sort()).toEqual(["0 P0 W0", "12 P0 W0"]);
  });
});

/**
 * A LEAGUE ALREADY COMPLETED (Golf's ruling, 25 Dec 2026, d6): a final result never moves by itself. By hand, a hole a point over eighteen:
 * club 1's pair did not turn up, and their phone has sent five holes, all won. The league was completed on 20 December and read out 13-5, the
 * five theirs and the thirteen left conceded. Under the rule none of the five is read: 18-0. Only opening it again and making it final again
 * takes it there, and then the table says why.
 */
describe("a league completed before the rule began", () => {
  const LINE = ["no-show"];
  let round = "";
  let twoClubs: string[] = [];
  beforeAll(async () => {
    const org = await prisma.organization.create({
      data: { name: `${TAG} club two`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } },
      select: { id: true },
    });
    const { id: eventId } = await prisma.event.create({
      data: {
        organizationId: org.id, name: `${TAG} league read out`, shape: "series", format: "stroke", formationRule: "balanced",
        status: "completed", createdAt: new Date("2026-12-14T09:00:00Z"), launchedAt: new Date("2026-12-14T10:00:00Z"), completedAt: new Date("2026-12-20T18:00:00Z"),
        dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
        shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
        leaguePoints: "holes", leaguePairs: 1,
      },
      select: { id: true },
    });
    session.eventId = eventId;
    round = (
      await prisma.stage.create({
        data: { eventId, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "holes", closedAt: new Date("2026-12-20T18:00:00Z") },
        select: { id: true },
      })
    ).id;
    twoClubs = [];
    const sides: string[] = [];
    for (const c of [0, 1]) {
      const club = await prisma.group.create({ data: { eventId, name: `${TAG} read out ${c}`, position: c }, select: { id: true } });
      twoClubs.push(club.id);
      const side = await prisma.team.create({ data: { eventId, stageId: round, name: `${TAG} pair ${c}`, seed: 1, clubGroupId: club.id }, select: { id: true } });
      sides.push(side.id);
      for (const i of [0, 1]) {
        const player = await prisma.player.create({
          data: { eventId, name: `${TAG} read out ${c}-${i}`, email: `${TAG}.two.${c}.${i}@example.invalid`, handicap: 10, seed: c * 2 + i + 1, status: "confirmed", groupId: club.id },
          select: { id: true },
        });
        await prisma.teamMember.create({ data: { teamId: side.id, playerId: player.id, position: i } });
      }
    }
    const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true }, select: { id: true } });
    await prisma.match.create({
      data: {
        eventId, stageId: round, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sides[0], teamBId: sides[1],
        forfeitedBy: sides[1], absentSide: sides[1], scoreStatus: "confirmed",
        holes: JSON.stringify([...Array(5).fill("B"), ...Array(13).fill(null)]),
      },
    });
  }, 60_000);

  /** The clubs' table, club 0 first, why it moved, and the pairs' own table. */
  const read = async () => {
    const { rows, corrected } = await leagueTable(session.eventId, "holes");
    const pairs = await teamMatchBoard(session.eventId, round, "Four-Ball");
    return {
      clubs: twoClubs.map((id) => rows.find((r) => r.clubId === id)!.points),
      corrected,
      pairs: [0, 1].map((c) => pairs.find((r) => r.name === `${TAG} pair ${c}`)!.points),
    };
  };

  it("keeps 13-5 on both tables, and is told nothing", async () => {
    expect(await read()).toEqual({ clubs: [13, 5], corrected: [], pairs: [13, 5] });
  });

  it("opened again and made final again, each by its press: 18-0, and the table says why", async () => {
    expect(await setEventStatus(session.eventId, "live")).toEqual({ ok: true });
    expect(await read(), "opened again").toEqual({ clubs: [18, 0], corrected: LINE, pairs: [18, 0] });
    // Pressed on the day the rule begins: the door reads the clock itself, and only the date is moved.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(MATCH_ENDINGS_FROM.getTime() + 3_600_000));
    const answer = await completeAnyway((yes) => setEventStatus(session.eventId, "completed", false, yes)).finally(() => vi.useRealTimers());
    expect(answer).toEqual({ ok: true });
    const { status, completedAt } = await prisma.event.findUniqueOrThrow({ where: { id: session.eventId }, select: { status: true, completedAt: true } });
    expect([status, completedAt!.getTime() >= MATCH_ENDINGS_FROM.getTime()], "STAGING: completed on the day").toEqual(["completed", true]);
    expect(await read(), "made final again").toEqual({ clubs: [18, 0], corrected: LINE, pairs: [18, 0] });
  }, 60_000);

  it("CONTROL: one set up and completed after the rule never showed the old figures, so it has nothing to say", async () => {
    await prisma.event.update({ where: { id: session.eventId }, data: { createdAt: MATCH_ENDINGS_FROM } });
    expect(await read()).toEqual({ clubs: [18, 0], corrected: [], pairs: [18, 0] });
  });
});
