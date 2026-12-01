import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * TWO REPLACE DRAWS AT THE SAME MOMENT LEAVE ONE WEEK (B134-t, QA gate 3 of #1262).
 *
 * A secretary double-tapping "Replace", or two staff pressing it together, fires two replace=true draws for the same round.
 * Each reads the existing rows BEFORE the lock, so both see the same ids. Under the round's lock the draw must delete by the
 * ROUND (`eventId, stageId`), not by the ids read earlier: delete "id in existing" and the second to get in deletes nothing
 * (the first already removed those ids) and then writes its own week on top of the first's, so the round holds two.
 *
 * Worked from the design, not the code: a week is the same number of rows however many times it is redrawn. The expected
 * counts are the arithmetic of the fixture, fixed before either draw runs: two clubs of two sides meet once, each side playing one side of the other club: 2 matches;
 * four sides once each is C(4,2) = 6 matches; four players in pairs make 2 sides. Each draw either wins or is refused in words.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/two-replace-draws-leave-one-week.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-b134t";

const session = {
  email: `${TAG}@example.invalid`,
  name: `${TAG} organizer`,
  eventId: "",
  role: "admin",
  viewRole: "admin",
};
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek } = await import("@/app/actions/league");
const { generateTeamMatches, autoDrawTeams } = await import("@/app/actions/teams");

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(cleanup);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

let counter = 0;
async function makeEvent(league: boolean) {
  counter += 1;
  const name = `${league ? "league" : "plain"}-${counter}`;
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name}`,
      status: league ? "live" : "draft",
      launchedAt: league ? new Date() : null,
      shape: league ? "series" : "tournament",
      format: "stroke",
      formationRule: "balanced",
      leaguePoints: league ? "match" : "",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
    },
    select: { id: true },
  });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18 },
    select: { id: true },
  });
  return { eventId: event.id, stageId: stage.id };
}

type Door = "drawLeagueWeek" | "generateTeamMatches" | "autoDrawTeams";
const DOORS: Door[] = ["drawLeagueWeek", "generateTeamMatches", "autoDrawTeams"];
/** What one week holds, from the fixture's arithmetic (see the header). */
const EXPECTED: Record<Door, number> = { drawLeagueWeek: 2,generateTeamMatches: 6, autoDrawTeams: 2 };

async function setup(door: Door) {
  if (door === "drawLeagueWeek") {
    const { eventId, stageId } = await makeEvent(true);
    const clubs: string[] = [];
    for (let c = 0; c < 2; c += 1) {
      clubs.push((await prisma.group.create({ data: { eventId, name: `${TAG} club ${c}`, position: c }, select: { id: true } })).id);
    }
    for (let c = 0; c < 2; c += 1) {
      for (let p = 0; p < 2; p += 1) {
        await prisma.team.create({ data: { eventId, stageId, clubGroupId: clubs[c], name: `${TAG} c${c} p${p}`, seed: p + 1 } });
      }
    }
    session.eventId = eventId;
    expect(await drawLeagueWeek(stageId, false)).toMatchObject({ ok: true });
    return { eventId, stageId, redraw: () => drawLeagueWeek(stageId, true) };
  }
  const { eventId, stageId } = await makeEvent(false);
  if (door === "generateTeamMatches") {
    for (let i = 1; i <= 4; i += 1) await prisma.team.create({ data: { eventId, name: `${TAG} side ${i}`, seed: i } });
    session.eventId = eventId;
    expect(await generateTeamMatches(stageId, false)).toMatchObject({ ok: true });
    return { eventId, stageId, redraw: () => generateTeamMatches(stageId, true) };
  }
  for (let i = 0; i < 4; i += 1) {
    await prisma.player.create({
      data: { eventId, name: `${TAG} p${i}`, email: `${TAG}-p${i}-${counter}@example.invalid`, handicap: i, seed: i + 1, status: "confirmed" },
    });
  }
  await prisma.team.create({ data: { eventId, stageId, name: `${TAG} old a`, seed: 1 } });
  await prisma.team.create({ data: { eventId, stageId, name: `${TAG} old b`, seed: 2 } });
  session.eventId = eventId;
  return { eventId, stageId, redraw: () => autoDrawTeams(stageId, true) };
}

for (const door of DOORS) {
  describe(`${door}: two replace draws at once`, () => {
    it("leaves one week, no duplicate pairings, and each draw wins or is refused in words", async () => {
      const { eventId, stageId, redraw } = await setup(door);
      const [x, y] = await Promise.all([redraw(), redraw()]);

      for (const r of [x, y]) {
        if (!r.ok) expect((r as { error?: string }).error ?? "").toMatch(/\S{3,}/);
      }
      expect([x, y].some((r) => r.ok)).toBe(true);

      if (door === "autoDrawTeams") {
        const teams = await prisma.team.findMany({
          where: { eventId, stageId },
          select: { seed: true, members: { select: { playerId: true } } },
        });
        // One set of sides: two sides, seeds 1 and 2 once each, every player on exactly one side.
        expect(teams).toHaveLength(EXPECTED[door]);
        expect(teams.map((t) => t.seed).sort()).toEqual([1, 2]);
        const players = teams.flatMap((t) => t.members.map((m) => m.playerId));
        expect(players).toHaveLength(4);
        expect(new Set(players).size).toBe(4);
      } else {
        const matches = await prisma.match.findMany({
          where: { eventId, stageId },
          select: { teamAId: true, teamBId: true, round: true },
        });
        expect(matches).toHaveLength(EXPECTED[door]);
        // No pairing twice: the same two sides, either way round, in the same meeting.
        const key = (m: (typeof matches)[number]) => `${m.round}:${[m.teamAId, m.teamBId].sort().join("|")}`;
        expect(new Set(matches.map(key)).size).toBe(matches.length);
      }
    }, 60_000);
  });
}

describe("CONTROL: one replace draw", () => {
  for (const door of DOORS) {
    it(`${door} leaves the same count a pair of draws must`, async () => {
      const { eventId, stageId, redraw } = await setup(door);
      expect(await redraw()).toMatchObject({ ok: true });
      const n =
        door === "autoDrawTeams"
          ? await prisma.team.count({ where: { eventId, stageId } })
          : await prisma.match.count({ where: { eventId, stageId } });
      expect(n).toBe(EXPECTED[door]);
    }, 30_000);
  }
});
