import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE STORED BRACKET MATCH: A SIDE SHORT OF ITS COUNTING SCORES HAS NO SCORE (FA1).
 *
 * `recomputeTeamMatch` files a team match's result from the sides' cards, and a
 * bracket and its next round are drawn from what it files. With two scores to
 * count it summed however many a side had, so a 4 and a pick-up (4) beat a 4
 * and a 5 (9).
 *
 * The fixture: tees 71.0 / 125, par 71, every player off index 0, so every
 * Course Handicap is 0 and a net is the gross. A Best Ball bracket match, two a
 * side, the committee counting TWO. Worked from the Rules (23, 3.2), by hand:
 *
 *   A1 4 on every hole.  A2 PICKED UP on hole 1, BLANK on hole 2, else 4.
 *   B1 4 on every hole.  B2 5 on every hole.
 *
 *   hole 1  A cannot return two scores: no score. B 4+5 = 9. B wins.
 *           (the defect: A's 4 alone beat 9, A won.)
 *   hole 2  A2 not entered yet: undecided, null. (the defect: A won.)
 *   3-18    A 4+4 = 8 against B 4+5 = 9: A.
 *
 *   npx vitest run --config vitest.audit.config.ts a-side-short-of-its-count
 */

vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { recomputeTeamMatch } from "@/lib/services/match-from-cards";

const prisma = new PrismaClient();
const TAG = "zz-side-short-of-count";

const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const PARS = new Array(18).fill(4);

let eventId = "";
let match = { id: "", stageId: "", teamAId: "", teamBId: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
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

  const stage = await prisma.stage.create({
    data: {
      eventId,
      position: 0,
      type: "Bracket Stage",
      format: "Best Ball",
      holes: 18,
      scoringBasis: "net",
      handicapAllowance: 0,
      // The committee's term: two scores count.
      countBest: 2,
      courseId: course.id,
    },
    select: { id: true },
  });

  const sideId: string[] = [];
  const playerId: string[][] = [];
  for (const tag of ["A", "B"]) {
    const side = await prisma.team.create({
      data: { eventId, stageId: stage.id, name: `${TAG} ${tag}`, seed: 1 },
      select: { id: true },
    });
    sideId.push(side.id);
    const ids: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const p = await prisma.player.create({
        data: {
          eventId,
          name: `${TAG} ${tag}${i}`,
          email: `${TAG}.${tag}${i}@example.invalid`,
          handicap: 0,
          handicapType: "18",
          seed: 1,
          status: "confirmed",
        },
        select: { id: true },
      });
      await prisma.teamMember.create({ data: { teamId: side.id, playerId: p.id, position: i } });
      ids.push(p.id);
    }
    playerId.push(ids);
  }
  const carrier = await prisma.group.create({
    data: { eventId, name: `${TAG} fixtures`, position: 0, isCarrier: true },
    select: { id: true },
  });
  const row = await prisma.match.create({
    data: {
      eventId,
      stageId: stage.id,
      groupId: carrier.id,
      round: 1,
      playerAId: "",
      playerBId: "",
      teamAId: sideId[0],
      teamBId: sideId[1],
      holes: JSON.stringify(new Array(18).fill(null)),
    },
    select: { id: true },
  });
  match = { id: row.id, stageId: stage.id, teamAId: sideId[0], teamBId: sideId[1] };

  const fours = new Array(18).fill(4);
  const a2 = [null, null, ...new Array(16).fill(4)];
  const a2Picked = [true, ...new Array(17).fill(false)];
  const cards = [
    { teamId: sideId[0], playerId: playerId[0][0], strokes: fours, pickedUp: [] as boolean[] },
    { teamId: sideId[0], playerId: playerId[0][1], strokes: a2, pickedUp: a2Picked },
    { teamId: sideId[1], playerId: playerId[1][0], strokes: fours, pickedUp: [] as boolean[] },
    { teamId: sideId[1], playerId: playerId[1][1], strokes: new Array(18).fill(5), pickedUp: [] as boolean[] },
  ];
  for (const c of cards) {
    await prisma.teamScorecard.create({
      data: {
        eventId,
        stageId: stage.id,
        teamId: c.teamId,
        matchId: row.id,
        playerId: c.playerId,
        strokes: JSON.stringify(c.strokes),
        pickedUp: JSON.stringify(c.pickedUp),
      },
    });
  }
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the stored bracket match, counting two of a side of two", () => {
  it("a pick-up leaves A with no score (B wins hole 1); a blank decides nothing (hole 2); A wins 3-18 on 8 against 9", async () => {
    await recomputeTeamMatch(eventId, match, "Best Ball", 18, { name: "The committee", playerId: "", by: "staff", drew: "" });
    const row = await prisma.match.findUniqueOrThrow({ where: { id: match.id }, select: { holes: true } });
    const holes = JSON.parse(row.holes) as ("A" | "B" | "H" | null)[];
    expect(holes[0], "A's 4 and a pick-up is no score against B's 4+5").toBe("B");
    expect(holes[1], "A's partner not entered yet: the hole is undecided").toBeNull();
    // CONTROL: where A returns both scores, 4+4 beats 4+5 — the count of two is applied.
    expect(holes.slice(2)).toEqual(new Array(16).fill("A"));
  });
});
