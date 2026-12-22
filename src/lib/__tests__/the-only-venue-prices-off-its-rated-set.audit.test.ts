import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";
import { roundHandicapsFor } from "../services/round-handicap";

/**
 * H13-14, AGAINST REAL ROWS: ONE VENUE IN THE LIST, NO COURSE NAMED ON THE TOURNAMENT.
 *
 * Two medals on one course whose first set (Gold) nobody has rated and whose second (White) is
 * 70.1 / 125 / par 71. One names the course; the other was set up with "Decide later" and has the
 * course only in its venue list. They are the same competition, so the board and the round's own
 * handicap list have to give the same strokes, and the Rule says which.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-H1314";

/** Rule 6.1a for 20.6 off White in 1/1130ths of a stroke, rounded once, a half upwards: 22. */
const BY_THE_RULE = Math.floor((2 * (206 * 125 + (701 - 710) * 113) + 1130) / (2 * 1130));

type Medal = { eventId: string; stageId: string; playerId: string };
let named: Medal;
let decidedLater: Medal;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function medal(organizationId: string, courseId: string, what: string, courseOnEvent: string | null): Promise<Medal> {
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${what}`,
      dates: "",
      course: courseOnEvent ? `${TAG} links` : "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${what}-${process.pid}`,
      courseId: courseOnEvent,
      // defaultTeeId stays null in both: nobody chose a set.
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const player = await prisma.player.create({
    data: {
      eventId: event.id,
      name: `${TAG} golfer`,
      email: `${TAG}.${what}@example.invalid`.toLowerCase(),
      seed: 1,
      status: "confirmed",
      handicap: 20.6,
    },
  });
  return { eventId: event.id, stageId: stage.id, playerId: player.id };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} society`, kind: "club" } });
  // Seventeen fours and a three: 68 + 3 = 71, the par of both sets, added up here rather than trusted.
  const pars: number[] = [...new Array<number>(17).fill(4), 3];
  if (pars.reduce((a, b) => a + b, 0) !== 71) throw new Error("fixture: the card must add up to 71");
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${TAG} links`,
      city: "",
      pars: JSON.stringify(pars),
      yards: JSON.stringify(new Array(18).fill(380)),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  await prisma.tee.create({ data: { courseId: course.id, name: `${TAG} Gold`, position: 0, courseRating: 0, slopeRating: 0, par: 71 } });
  await prisma.tee.create({ data: { courseId: course.id, name: `${TAG} White`, position: 1, courseRating: 70.1, slopeRating: 125, par: 71 } });
  named = await medal(org.id, course.id, "named", course.id);
  decidedLater = await medal(org.id, course.id, "decided-later", null);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a tournament whose only venue is not named on it is priced as one that names it (H13-14)", () => {
  it("is a fixture where the bare index would be a different number", () => {
    expect(BY_THE_RULE).toBe(22);
    expect(Math.round(20.6)).toBe(21);
  });

  it.each([
    ["the course named on the tournament", () => named],
    ["the course only in the venue list", () => decidedLater],
  ] as [string, () => Medal][])("%s: the board gives 22", async (_what, of) => {
    const m = of();
    const state = await loadEventState(m.eventId);
    expect(state!.strokeHandicapFor(m.playerId, m.stageId)).toBe(BY_THE_RULE);
  });

  it.each([
    ["the course named on the tournament", () => named],
    ["the course only in the venue list", () => decidedLater],
  ] as [string, () => Medal][])("%s: the round's handicap list gives 22", async (_what, of) => {
    const m = of();
    const row = (await roundHandicapsFor(m.eventId, m.stageId)).find((r) => r.playerId === m.playerId);
    expect([row?.handicap, row?.playing]).toEqual([BY_THE_RULE, BY_THE_RULE]);
  });
});
