import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE STORED BRACKET MATCH: A PARTNER WHO HAS LEFT THE FIELD IS NOT WAITED ON (FA1d).
 *
 * A withdrawn partner's card is blank from where they left, and the stored
 * match read every blank as a score still to come. Counting two, every hole
 * stayed open, the match never ended, `scoredAt` was never set, and the bracket
 * could not move on.
 *
 * The fixture: tees 71.0 / 125, par 71, every player off index 0, so every
 * Course Handicap is 0 and a net is the gross. Worked from the Rules (23.4 a side
 * may be represented by one partner; 3.2 a hole played stands; the committee's
 * count), by hand:
 *
 *   ROUND 1, Best Ball, TWO count. A2 withdrew before a ball (no card).
 *     A1 4s. B1 4s, B2 5s. A cannot return two scores on any hole: no score.
 *     B 4+5 wins every hole: ten up with eight to play after ten, over.
 *     (the defect: all eighteen open, never over.)
 *
 *   ROUND 2, Four-Ball, ONE counts. A2 played 1-9 (4s) and withdrew.
 *     A1 4s, but PICKED UP on 12. B1 4s, B2 5s.
 *     1-11 and 13-18 best 4 v best 4: halved. 12: A1 out of the hole and A2
 *     gone, nobody plays it for A: A conceded, B. B one up after 18, over.
 *     (the defect: hole 12 open for ever, never over.)
 *
 *   npx vitest run --config vitest.audit.config.ts a-withdrawn-partner-is-not-waited-on
 */

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { recomputeTeamMatch } from "@/lib/services/match-from-cards";

const prisma = new PrismaClient();
const TAG = "zz-withdrawn-partner";

const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const PARS = new Array(18).fill(4);

type Fixture = { id: string; stageId: string; teamAId: string; teamBId: string };
let eventId = "";
let countTwo: Fixture = { id: "", stageId: "", teamAId: "", teamBId: "" };
let countOne: Fixture = { id: "", stageId: "", teamAId: "", teamBId: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Card = { strokes: (number | null)[]; pickedUp?: boolean[] } | null;

/** One match: two sides of two, each player's status and card. A null card is no card at all. */
async function buildMatch(
  round: number,
  format: string,
  countBest: number,
  courseId: string,
  carrierId: string,
  sides: { status: string; card: Card }[][],
): Promise<Fixture> {
  const stage = await prisma.stage.create({
    data: {
      eventId,
      position: round - 1,
      type: "Bracket Stage",
      format,
      holes: 18,
      scoringBasis: "net",
      handicapAllowance: 0,
      countBest,
      courseId,
    },
    select: { id: true },
  });
  const sideIds: string[] = [];
  for (const [s, players] of sides.entries()) {
    const tag = s === 0 ? "A" : "B";
    const side = await prisma.team.create({
      data: { eventId, stageId: stage.id, name: `${TAG} r${round} ${tag}`, seed: s + 1 },
      select: { id: true },
    });
    sideIds.push(side.id);
    for (const [i, p] of players.entries()) {
      const player = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} r${round} ${tag}${i + 1}`,
          email: `${TAG}.r${round}.${tag.toLowerCase()}${i + 1}@example.invalid`,
          handicap: 0,
          handicapType: "18",
          seed: 1,
          status: p.status,
        },
        select: { id: true },
      });
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: player.id, position: i } });
      if (p.card) {
        await prisma.teamScorecard.create({
          data: {
            eventId,
            stageId: stage.id,
            teamId: side.id,
            playerId: player.id,
            strokes: JSON.stringify(p.card.strokes),
            pickedUp: JSON.stringify(p.card.pickedUp ?? []),
          },
        });
      }
    }
  }
  const row = await prisma.match.create({
    data: {
      eventId,
      stageId: stage.id,
      groupId: carrierId,
      round: 1,
      playerAId: "",
      playerBId: "",
      teamAId: sideIds[0],
      teamBId: sideIds[1],
      holes: JSON.stringify(new Array(18).fill(null)),
    },
    select: { id: true },
  });
  // The cards belong to this match.
  await prisma.teamScorecard.updateMany({ where: { stageId: stage.id }, data: { matchId: row.id } });
  return { id: row.id, stageId: stage.id, teamAId: sideIds[0], teamBId: sideIds[1] };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${TAG} links`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} saturday`,
      status: "live",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: `${TAG} links`,
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${process.pid}`,
      registrationToken: `${TAG}r-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      teePolicy: "one",
    },
  });
  eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  const tee = await prisma.tee.create({
    data: { courseId: course.id, name: `${TAG} whites`, courseRating: 71.0, slopeRating: 125, par: 71, position: 0 },
  });
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: tee.id } });
  const carrier = await prisma.group.create({
    data: { eventId, name: `${TAG} fixtures`, position: 0, isCarrier: true },
    select: { id: true },
  });

  const fours = new Array(18).fill(4);
  const fives = new Array(18).fill(5);
  countTwo = await buildMatch(1, "Best Ball", 2, course.id, carrier.id, [
    [
      { status: "confirmed", card: { strokes: fours } },
      { status: "withdrawn", card: null },
    ],
    [
      { status: "confirmed", card: { strokes: fours } },
      { status: "confirmed", card: { strokes: fives } },
    ],
  ]);
  const a1 = fours.map((s, h) => (h === 11 ? null : s));
  const a1Picked = fours.map((_, h) => h === 11);
  const a2 = fours.map((s, h) => (h < 9 ? s : null));
  countOne = await buildMatch(2, "Four-Ball", 0, course.id, carrier.id, [
    [
      { status: "confirmed", card: { strokes: a1, pickedUp: a1Picked } },
      { status: "withdrawn", card: { strokes: a2 } },
    ],
    [
      { status: "confirmed", card: { strokes: fours } },
      { status: "confirmed", card: { strokes: fives } },
    ],
  ]);
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const stored = async (id: string) => {
  const row = await prisma.match.findUniqueOrThrow({ where: { id }, select: { holes: true, scoredAt: true } });
  return { holes: JSON.parse(row.holes) as ("A" | "B" | "H" | null)[], scoredAt: row.scoredAt };
};

describe("a partner who has left the field, in the stored bracket match", () => {
  it("counting two, a partner withdrawn before a ball: A has no score on any hole, B wins, the match is over", async () => {
    await recomputeTeamMatch(eventId, countTwo, "Best Ball", 18, { name: "The committee", playerId: "", by: "staff", drew: "" });
    const { holes, scoredAt } = await stored(countTwo.id);
    expect(holes, "every hole B's: A cannot return two scores").toEqual(new Array(18).fill("B"));
    expect(scoredAt, "the match is over, so the bracket can move on").not.toBeNull();
  });

  it("counting one, a partner withdrawn after nine: halved but for 12, where nobody plays it for A; over", async () => {
    await recomputeTeamMatch(eventId, countOne, "Four-Ball", 18, { name: "The committee", playerId: "", by: "staff", drew: "" });
    const { holes, scoredAt } = await stored(countOne.id);
    expect(holes[11], "A1 picked up and A2 has gone: A conceded 12").toBe("B");
    // CONTROL: every other hole, A's one partner left (and A2's 4s before the turn) halves B's best 4.
    expect([...holes.slice(0, 11), ...holes.slice(12)]).toEqual(new Array(17).fill("H"));
    expect(scoredAt, "B one up after eighteen: over").not.toBeNull();
  });
});
