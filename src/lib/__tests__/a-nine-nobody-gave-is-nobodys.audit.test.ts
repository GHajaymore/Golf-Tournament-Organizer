import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { MATCH_ENDINGS_FROM } from "@/lib/domain/rule-dates";
import { completeAnyway } from "./complete-anyway";
import { moneyClub } from "./money-fixture";

/**
 * A FINAL RESULT ENTERED WITHOUT ITS NASSAU NINES, BY THE CLUB'S OWN PRESSES (the Golf Pro's ruling, 25 Dec 2026). The arithmetic of the
 * ruling's rows is worked by hand in `a-nine-nobody-gave-is-nobodys.test.ts`; this is the join, on real rows: Score entry's Final result,
 * the clubs' table and the pairs', drawing the play-offs, Make results final and Reopen, and the settle-up.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-nine-nobody-gave-is-nobodys.audit.test.ts
 */
const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek } = await import("@/app/actions/league");
const { applyMatchResult, setEventStatus } = await import("@/app/actions/tournament");
const { moneyFor } = await import("../services/expenses");
const { leagueTable } = await import("@/lib/services/league");
const { teamMatchBoard } = await import("@/lib/services/teams");

const prisma = new PrismaClient();
const TAG = "zz-nobodys-nine-audit";
const money = moneyClub(prisma, `${TAG}-money`);
const desk = (eventId: string) => {
  who.session = { eventId, email: `${TAG}.desk@example.invalid`, name: `${TAG} desk`, role: "admin", viewRole: "admin", userId: "", accountId: "" };
};
const ADD = "press Keep playing and add the nines on Score entry. Enter a nine the players did not finish as Halved.";
const statusOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } })).status;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  await money.open();
}, 60_000);
afterAll(async () => {
  try {
    await money.scrub();
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

/**
 * Two clubs, a pair each, a Nassau league begun on 14 December: one season week and the final after it. By hand, a point a leg: club 0's
 * pair won 3&2 and nobody said who won either nine. The match is 1-0; the nines are nobody's.
 */
describe("a Nassau league", () => {
  let eventId = "";
  let week = "";
  let final = "";
  let matchId = "";
  let clubs: string[] = [];
  let sides: string[] = [];

  beforeAll(async () => {
    const org = await prisma.organization.create({
      data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } },
      select: { id: true },
    });
    eventId = (
      await prisma.event.create({
        data: {
          organizationId: org.id, name: `${TAG} league`, shape: "series", format: "stroke", formationRule: "balanced",
          status: "live", createdAt: new Date("2026-12-14T09:00:00Z"), launchedAt: new Date("2026-12-14T10:00:00Z"),
          dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
          shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
          leaguePoints: "nassau", leaguePairs: 1, leaguePlayoffClubs: 2,
        },
        select: { id: true },
      })
    ).id;
    const round = async (position: number) =>
      (await prisma.stage.create({ data: { eventId, position, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", matchKeptBy: "holes" }, select: { id: true } })).id;
    week = await round(0);
    final = await round(1);
    clubs = [];
    sides = [];
    for (const c of [0, 1]) {
      const club = await prisma.group.create({ data: { eventId, name: `${TAG} club ${c}`, position: c }, select: { id: true } });
      clubs.push(club.id);
      const side = await prisma.team.create({ data: { eventId, stageId: week, name: `${TAG} pair ${c}`, seed: 1, clubGroupId: club.id }, select: { id: true } });
      sides.push(side.id);
      for (const i of [0, 1]) {
        const player = await prisma.player.create({
          data: { eventId, name: `${TAG} ${c}-${i}`, email: `${TAG}.${c}.${i}@example.invalid`, handicap: 10, seed: c * 2 + i + 1, status: "confirmed", groupId: club.id },
          select: { id: true },
        });
        await prisma.teamMember.create({ data: { teamId: side.id, playerId: player.id, position: i } });
      }
    }
    const carrier = await prisma.group.create({ data: { eventId, name: `${TAG} fixtures`, position: 2, isCarrier: true }, select: { id: true } });
    matchId = (
      await prisma.match.create({
        data: { eventId, stageId: week, groupId: carrier.id, round: 1, playerAId: "", playerBId: "", teamAId: sides[0], teamBId: sides[1], holes: JSON.stringify(Array(18).fill(null)) },
        select: { id: true },
      })
    ).id;
  }, 60_000);
  beforeEach(() => desk(eventId));

  /** Score entry's Final result, 3&2 to club 0's pair, with these nines; then signed off, so nothing else can be what is asked about. */
  const entered = async (nines: { front?: string; back?: string } | null) => {
    expect(await applyMatchResult(matchId, "A", "3&2", nines)).toMatchObject({ ok: true });
    await prisma.match.update({ where: { id: matchId }, data: { scoreStatus: "confirmed" } });
  };
  /** Points, meetings played and won, club 0 first; why they moved; and club 0's pair on the pairs' own table. */
  const read = async () => {
    const { rows, corrected } = await leagueTable(eventId, "nassau");
    const pair = (await teamMatchBoard(eventId, week, "Four-Ball")).find((r) => r.teamId === sides[0])!;
    return {
      clubs: clubs.map((id) => rows.find((r) => r.clubId === id)!).map((r) => [r.points, r.played, r.won]),
      corrected,
      pair: [pair.points, pair.played, pair.wins, ...pair.waiting, ...pair.notGiven],
    };
  };
  const WAITS = "Overall counted. Waiting on the front and back nine.";
  const NOT_GIVEN = "Overall only. The front and back nine were not given.";
  const LINE = ["final-result"];

  it("a nine the result proves is counted as entered: the front to the pair that lost, so the back is the winners'", async () => {
    await entered({ front: "B" });
    // Front 0-1, back 1-0, the match 1-0. The meeting is played, and won.
    expect(await read()).toEqual({ clubs: [[2, 1, 1], [1, 1, 0]], corrected: LINE, pair: [2, 1, 1] });
  });

  it("with no nines the match counts at once, one point; the meeting is not played yet, and the final is not drawn", async () => {
    await entered(null);
    expect(await read()).toEqual({ clubs: [[1, 0, 0], [0, 0, 0]], corrected: LINE, pair: [1, 1, 1, WAITS] });
    const refused = await drawLeagueWeek(final);
    expect(refused).toMatchObject({ ok: false });
    // Either club may be named first.
    expect(refused.ok ? "" : refused.error).toMatch(
      new RegExp(`^${TAG} club [01] v ${TAG} club [01] is waiting on its Nassau nines\\. Add them on Score entry, then draw the play-offs\\. If nobody can say who won a nine, the committee decides it\\.$`),
    );
    expect(await prisma.match.count({ where: { eventId, stageId: final } })).toBe(0);
  });

  it("Make results final asks in the ruled words, and writes nothing until it is answered", async () => {
    // The season alone from here, so the final nobody played is not asked about with it.
    await prisma.stage.delete({ where: { id: final } });
    await prisma.event.update({ where: { id: eventId }, data: { leaguePlayoffClubs: 0 } });
    const before = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
    const asked = await setEventStatus(eventId, "completed");
    expect(asked).toMatchObject({ ok: false, needsUnplayedConfirm: true });
    expect(asked.error).toContain(
      `1 match in Week 1 came in as a final result with its Nassau nines not given. Making the results final leaves those nines with nobody: they score no point and pay nobody in a Nassau. The side that won a match won at least one of its nines, so its points may be short. To count them, ${ADD}`,
    );
    expect(await statusOf(eventId)).toBe("live");
    expect(await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).toEqual(before);
  });

  it("answered yes, the table reads 1-0 and the meeting is played: 0-0 was the fault", async () => {
    // Pressed on the day the rule begins: the door reads the clock itself, and only the date is moved.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(MATCH_ENDINGS_FROM.getTime() + 3_600_000));
    const answer = await completeAnyway((yes) => setEventStatus(eventId, "completed", false, yes)).finally(() => vi.useRealTimers());
    expect(answer).toEqual({ ok: true });
    expect(await statusOf(eventId)).toBe("completed");
    expect(await read()).toEqual({ clubs: [[1, 1, 1], [0, 1, 0]], corrected: LINE, pair: [1, 1, 1, NOT_GIVEN] });
  }, 60_000);

  it("one made final on 20 December keeps its 0-0 and is told nothing; opened again it reads 1-0, and the table says why", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { completedAt: new Date("2026-12-20T18:00:00Z") } });
    expect(await read()).toEqual({ clubs: [[0, 0, 0], [0, 0, 0]], corrected: [], pair: [0, 0, 0, "Not in the table yet. Waiting on the front and back nine."] });
    expect(await setEventStatus(eventId, "live")).toEqual({ ok: true });
    expect(await read()).toEqual({ clubs: [[1, 0, 0], [0, 0, 0]], corrected: LINE, pair: [1, 1, 1, WAITS] });
    // Its week was closed when it was made final, and stays closed. A nine is still missing, so it is asked about again.
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: week } })).closedAt).not.toBeNull();
    expect((await setEventStatus(eventId, "completed")).error).toContain("1 match in Week 1 came in as a final result with its Nassau nines not given.");
    // Then the nine is added: 2-1, and nothing of it is asked.
    await entered({ front: "B" });
    expect(await read()).toEqual({ clubs: [[2, 1, 1], [1, 1, 0]], corrected: LINE, pair: [2, 1, 1] });
    expect((await setEventStatus(eventId, "completed")).error ?? "").not.toContain("Nassau");
  }, 60_000);
});

/** $10 a leg, singles, no league. Ann beat Bea 3&2. */
describe("a staked Nassau and no league", () => {
  it("asks with nothing said of points; the overall pays at once, and a proved nine pays and is not asked about", async () => {
    const e = await money.event({ launchedAt: new Date() });
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", ".................."]]);
    await e.game(stageId, "nassau");
    desk(e.eventId);
    const entered = async (nines: { front?: string } | null) => {
      expect(await applyMatchResult(matchIds[0], "A", "3&2", nines)).toMatchObject({ ok: true });
      await prisma.match.update({ where: { id: matchIds[0] }, data: { scoreStatus: "confirmed" } });
    };
    const ann = async () => (await moneyFor(e.eventId, e.email("Ann"))).gamesCents;

    await entered({ front: "A" });
    // The front +10, the overall +10.
    expect(await ann()).toBe(2000);
    const asked = await setEventStatus(e.eventId, "completed");
    expect(asked).toMatchObject({ ok: false, needsUnplayedConfirm: true });
    expect(asked.error).toContain(`1 match in Round 1 came in as a final result with a Nassau nine not given. Making the results final leaves that nine with nobody: it pays nobody in a Nassau. To count it, ${ADD}`);
    expect(asked.error).not.toContain("point");
    expect(await statusOf(e.eventId)).toBe("live");

    await entered({ front: "B" });
    // The front -10, the back +10 because it can only be Ann's, the overall +10.
    expect(await ann()).toBe(1000);
    expect((await setEventStatus(e.eventId, "completed")).error ?? "").not.toContain("Nassau");
  }, 60_000);
});
