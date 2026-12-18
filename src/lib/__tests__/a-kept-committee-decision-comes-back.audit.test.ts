import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A COMMITTEE DECISION OUTLIVES A CLEAR, SAYS SO WHILE THE MEETING IS OPEN, AND APPLIES AGAIN AFTER THE REPLAY.
 *
 * A two-club league: one season week, then the final. Club 0 wins the final on the course, the committee overturns it
 * in club 1's favour, and the round is cleared. `keptDecisionAwaitingReplay` is unit-tested on its own; what nothing
 * asserted is that `leaguePlayoffs` carries it to the screen. Every step goes through the actions an organizer presses.
 *
 * Club 0 shoots 4s and club 1 shoots 5s every time, so on the points club 0 wins every meeting: wherever club 1 is the
 * champion below, only the committee's decision can have made it so.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-kept-decision";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek, nominatePair, setPlayoffHoleWinner } = await import("@/app/actions/league");
const { clearRoundScores } = await import("@/app/actions/tournament");
const { leaguePlayoffs } = await import("@/lib/services/league");
const { correctionColumns } = await import("./correction-fixture");

const club: string[] = [];
const roster: string[][] = [];
const week: string[] = [];
const REASON = "zz: the winning side fielded an ineligible player";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** Both clubs' cards for one round: club 0 in 4s, club 1 in 5s, on every hole. */
async function playRound(stageId: string) {
  const sides = await prisma.team.findMany({
    where: { eventId: session.eventId, stageId },
    select: { id: true, clubGroupId: true, members: { select: { playerId: true } } },
  });
  expect(sides, "the round was not drawn").toHaveLength(2);
  for (const side of sides) {
    const strokes = JSON.stringify(new Array(18).fill(4 + club.indexOf(side.clubGroupId!)));
    for (const { playerId } of side.members) {
      await prisma.teamScorecard.create({ data: { eventId: session.eventId, stageId, teamId: side.id, playerId, strokes } });
    }
  }
}

/** The final as the screen is given it: the clubs as 0 and 1, so a failure reads. */
async function final() {
  const playoffs = await leaguePlayoffs(session.eventId, "holes");
  expect(playoffs?.rounds.map((r) => r.name)).toEqual(["Final"]);
  const round = playoffs!.rounds[0];
  return {
    kept: round.keptDecisions.map((pair) => pair.map((id) => club.indexOf(id)).sort()),
    decided: round.decisions.map((d) => ({ winner: club.indexOf(d.winner), overrode: d.overrode, note: d.note })),
    champion: playoffs!.champion === null ? null : club.indexOf(playoffs!.champion),
  };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} league`,
      status: "live",
      // A live league's rounds are locked; a committee correction is what lets an organizer clear one.
      ...correctionColumns(`${TAG} league`, "rounds"),
      shape: "series",
      format: "stroke",
      formationRule: "balanced",
      leaguePoints: "holes",
      leaguePlayoffClubs: 2,
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  session.eventId = event.id;

  for (let c = 0; c < 2; c += 1) {
    const g = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} club ${c}`, position: c }, select: { id: true } });
    club.push(g.id);
    const players: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const p = await prisma.player.create({
        data: {
          eventId: event.id, groupId: g.id, name: `${TAG} c${c}p${i}`, email: `${TAG}-c${c}p${i}@example.invalid`,
          handicap: 0, seed: 1, status: "confirmed",
        },
        select: { id: true },
      });
      players.push(p.id);
    }
    roster.push(players);
  }
  for (let w = 0; w < 2; w += 1) {
    const s = await prisma.stage.create({
      data: { eventId: event.id, position: w, type: "Round Robin", format: "Four-Ball", holes: 18, scoringBasis: "gross", handicapAllowance: 100 },
      select: { id: true },
    });
    week.push(s.id);
  }

  // The season week, then the final, both drawn and played.
  for (const stageId of week) {
    for (const c of [0, 1]) expect(await nominatePair(stageId, club[c], roster[c])).toEqual({ ok: true });
    expect(await drawLeagueWeek(stageId)).toMatchObject({ ok: true, matches: 1 });
    await playRound(stageId);
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a committee decision on a play-off meeting that is cleared and played again", () => {
  it("CONTROL: while the meeting is over the decision stands, and nothing is waiting", async () => {
    expect(await final(), "the points alone crown club 0").toEqual({ kept: [], decided: [], champion: 0 });
    expect(await setPlayoffHoleWinner(week[1], club[0], club[1], club[1], { reason: REASON })).toEqual({ ok: true });
    expect(await final()).toEqual({ kept: [], decided: [{ winner: 1, overrode: true, note: REASON }], champion: 1 });
  });

  it("after the clear the pair is listed as kept, no result is said, and nobody is champion", async () => {
    expect(await clearRoundScores(week[1])).toMatchObject({ ok: true, kept: 1 });
    expect(await final()).toEqual({ kept: [[0, 1]], decided: [], champion: null });
  });

  it("played again, the decision applies by itself and is no longer listed as waiting", async () => {
    await playRound(week[1]);
    expect(await final()).toEqual({ kept: [], decided: [{ winner: 1, overrode: true, note: REASON }], champion: 1 });
  });
});
