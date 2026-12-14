import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * RULING 8 ON REAL ROWS (14 Dec 2026): Thursday's meeting is scored, and Friday's is still named, drawn and changed. What only
 * the database decides is here: the two captains pressing at once, a refused pair that leaves no row behind it (ruling 12: only
 * one that would win with nobody to play; a fourth, past the three asked for, waits), and a redraw
 * that takes Friday's matches and not Thursday's. The rest is in `a-meeting-later-in-the-week.test.ts`.
 *
 * Four clubs, so the first week is club 0 v club 3 (Thursday) and club 1 v club 2 (Friday). Eighteen holes, a hole a point and
 * two for the match, three pairs a club asked for. Thursday's one four-ball is won on every hole, closed out 10&8: ten holes
 * and the match, 12. A pair with nobody to play is worth eighteen holes and the match, 20.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-meeting-later-in-the-week.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-friday-audit";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek, nominatePair, withdrawPair } = await import("@/app/actions/league");
const { leaguePairsWaiting, leagueTable } = await import("@/lib/services/league");

const clubs: string[] = [];
const players: string[][] = [[], [], [], []];
let week = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
const put = (club: number, k: number) => nominatePair(week, clubs[club], players[club].slice(k * 2, k * 2 + 2));
const pairsOf = async (club: number) =>
  (await prisma.team.findMany({ where: { eventId: session.eventId, stageId: week, clubGroupId: clubs[club] }, orderBy: { seed: "asc" }, select: { id: true } })).map((t) => t.id);
const matchesOf = async (club: number) => {
  const own = await pairsOf(club);
  return prisma.match.findMany({ where: { eventId: session.eventId, stageId: week, OR: [{ teamAId: { in: own } }, { teamBId: { in: own } }] }, orderBy: { id: "asc" } });
};
const points = async () => {
  const { rows } = await leagueTable(session.eventId, "holes-and-match", 2);
  return clubs.map((id) => rows.find((r) => r.clubId === id)!.points);
};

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
  for (const c of [0, 1, 2, 3]) {
    clubs.push((await prisma.group.create({ data: { eventId: event.id, name: `${TAG} club ${c}`, position: c }, select: { id: true } })).id);
    for (let i = 0; i < 8; i += 1) {
      const row = await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} ${c}-${i}`, email: `${TAG}.${c}.${i}@example.invalid`, handicap: 10, handicapType: "18", seed: c * 8 + i + 1, status: "confirmed", groupId: clubs[c] },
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

describe("one week on two evenings, pressed in order", () => {
  let thursday: Awaited<ReturnType<typeof matchesOf>> = [];

  it("Thursday: one pair each, drawn and played", async () => {
    for (const c of [0, 3]) expect(await put(c, 0)).toEqual({ ok: true });
    expect(await drawLeagueWeek(week)).toMatchObject({ ok: true, matches: 1 });
    const [m] = await matchesOf(0);
    const won = (await pairsOf(0))[0] === m.teamAId ? "A" : "B";
    await prisma.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(Array(18).fill(won)) } });
    thursday = await matchesOf(0);
    expect(await points()).toEqual([12, 0, 0, 0]);
  });

  it("Friday: the two captains press at the same moment, twice over, and both matches are drawn, once each", async () => {
    for (const k of [0, 1]) expect(await Promise.all([put(1, k), put(2, k)])).toEqual([{ ok: true }, { ok: true }]);
    const [own, theirs, drawn] = [await pairsOf(1), await pairsOf(2), await matchesOf(1)];
    expect(drawn.map((m) => [m.teamAId, m.teamBId].sort().join()).sort()).toEqual([0, 1].map((k) => [own[k], theirs[k]].sort().join()).sort());
    expect(drawn.every((m) => m.holes === JSON.stringify(Array(18).fill(null)) && m.groupId === thursday[0].groupId)).toBe(true);
    expect(await matchesOf(0)).toEqual(thursday);
  });

  it("a third pair put up before Friday's first score waits, and is paid nothing for Thursday's", async () => {
    expect(await put(1, 2)).toEqual({ ok: true });
    expect(await matchesOf(1)).toHaveLength(2);
    expect(await points()).toEqual([12, 0, 0, 0]);
  });

  it("Friday is drawn again after one pair is changed, and Thursday's match is the same row with the same holes", async () => {
    const old = (await matchesOf(1)).map((m) => m.id);
    expect(await withdrawPair((await pairsOf(2))[0])).toEqual({ ok: true });
    expect(await drawLeagueWeek(week, true)).toMatchObject({ ok: true, matches: 1, kept: 1, unmatched: 2 });
    const [m] = await matchesOf(1);
    expect(old).not.toContain(m.id);
    expect([m.teamAId, m.teamBId].sort()).toEqual([(await pairsOf(1))[0], (await pairsOf(2))[0]].sort());
    expect(await matchesOf(0)).toEqual(thursday);
    // The pair named in its place takes on the one that is waiting.
    expect(await put(2, 2)).toEqual({ ok: true });
    expect(await matchesOf(1)).toHaveLength(2);
  });

  it("Friday's first hole settles it: the third pair's win is paid and it stays; a fourth waits, and one that would win is refused and leaves no row", async () => {
    const [m] = await matchesOf(1);
    await prisma.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(["H", ...Array(17).fill(null)]) } });
    expect(await points(), "eighteen holes and the match").toEqual([12, 20, 0, 0]);

    const rows = async () => [await prisma.team.count({ where: { eventId: session.eventId } }), await prisma.teamMember.count({ where: { team: { eventId: session.eventId } } })];
    const before = await rows();
    // Thursday's club named one pair of its three, and so did the other: a second would win with nobody to play.
    expect(await put(0, 1)).toEqual({ ok: false, error: `This meeting already has a score and nobody is waiting for an opponent, so ${TAG} club 0 cannot add a pair to it.` });
    expect(await rows()).toEqual(before);
    // Friday's club has its three, so a fourth can win nothing: it is taken, and waits.
    expect(await put(1, 3)).toEqual({ ok: true });
    expect(await leaguePairsWaiting(session.eventId, week)).toEqual([(await pairsOf(1))[3]]);
    expect(await matchesOf(1)).toHaveLength(2);
    expect(await points()).toEqual([12, 20, 0, 0]);
    expect(await withdrawPair((await pairsOf(1))[2])).toMatchObject({ ok: false, error: expect.stringContaining("won unopposed this week") });

    const all = await prisma.match.findMany({ where: { eventId: session.eventId }, orderBy: { id: "asc" } });
    expect(await drawLeagueWeek(week, true)).toEqual({ ok: false, error: expect.stringMatching(/^Week [0-9]+ has scores — clear them on Score entry first\.$/) });
    expect(await prisma.match.findMany({ where: { eventId: session.eventId }, orderBy: { id: "asc" } })).toEqual(all);

    // The other club's third pair has one to play: the free win goes, and that match is to be played. The fourth still waits.
    expect(await put(2, 3)).toEqual({ ok: true });
    expect(await matchesOf(1)).toHaveLength(3);
    expect(await points()).toEqual([12, 0, 0, 0]);
    expect(await leaguePairsWaiting(session.eventId, week)).toEqual([(await pairsOf(1))[3]]);
  });
});
