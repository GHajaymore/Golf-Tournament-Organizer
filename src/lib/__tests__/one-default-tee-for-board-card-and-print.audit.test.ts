import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";
import { clubCourses } from "../services/courses";
import { teesForEvent, teeForPlay, roundCourseHandicaps, confirmedField, flightTeeByPlayer } from "../services/handicaps";
import { defaultTeeFor } from "../domain/venue";
import { roundPlayingHandicap, NO_PAR_STROKES } from "../domain/handicap";

/**
 * WA-3, AGAINST REAL ROWS: THE BOARD, THE TEE'S NAME AND THE PRINTED STROKES
 * COME FROM ONE DEFAULT TEE.
 *
 * A directory import stores a course's sets in the directory's order, so the
 * first set by `position` need not be first by name. With `Event.defaultTeeId`
 * null the board priced the first by position while `clubCourses` and
 * `teesForEvent` dropped `position` and named the first by name. This builds
 * that course (US Open at 0, Blue at 1, Green at 2), reads it through every
 * reader, and checks all of them name AND price US Open, by the Rule worked in
 * whole units of 1/1130 of a stroke.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-WA3";
const SETS = [
  { name: `${TAG} Green`, position: 2, courseRating: 69.4, slopeRating: 117, par: 70 },
  { name: `${TAG} Blue`, position: 1, courseRating: 72.1, slopeRating: 125, par: 72 },
  { name: `${TAG} US Open`, position: 0, courseRating: 76.5, slopeRating: 138, par: 70 },
];
const OPEN = SETS[2];
const BLUE = SETS[1];
const INDEX_TENTHS = 118; // 11.8

/** 95% of the exact Course Handicap, rounded once, a half upwards. */
const playingAt95 = (t: { courseRating: number; slopeRating: number; par: number }) => {
  const num = (INDEX_TENTHS * t.slopeRating + (Math.round(t.courseRating * 10) - t.par * 10) * 113) * 95;
  const den = 1130 * 100;
  return Math.floor((2 * num + den) / (2 * den));
};

let orgId = "";
let eventId = "";
let stageId = "";
let playerId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} society`, kind: "club" } });
  orgId = org.id;
  // The CARD is par 70, the par typed on the set the test prices (US Open): a Course Handicap is worked from the
  // par of the card the holes are scored on (GP-1a, `cardParOf`), so the fixture's card must say what its tees mean.
  // An all-fours card is par 72 and gives 18 here, which is right for THAT card; 20 is right for this one.
  // 16 fours and 2 threes: 64 + 6 = 70, ADDED UP below rather than trusted.
  const holePars: number[] = [...new Array(16).fill(4), ...new Array(2).fill(3)];
  if (holePars.reduce((a, b) => a + b, 0) !== OPEN.par) throw new Error("fixture: the card must add up to the par of the set it prices");
  const pars = JSON.stringify(holePars);
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${TAG} Pinehurst`,
      city: "",
      pars,
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  // Created in NAME order, so creation order cannot be what decides it either.
  for (const t of [...SETS].sort((a, b) => a.name.localeCompare(b.name))) {
    await prisma.tee.create({ data: { courseId: course.id, ...t } });
  }
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      dates: "",
      course: `${TAG} Pinehurst`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: pars,
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      courseId: course.id,
      // defaultTeeId stays null, deliberately: nobody chose.
    },
  });
  eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, courseId: course.id },
  });
  stageId = stage.id;
  const p = await prisma.player.create({
    data: {
      eventId,
      name: `${TAG} golfer`,
      email: `${TAG}.golfer@example.invalid`.toLowerCase(),
      seed: 1,
      status: "confirmed",
      handicap: INDEX_TENTHS / 10,
    },
  });
  playerId = p.id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("one default tee for the board, the card's name and the printed strokes (WA-3)", () => {
  it("is a fixture where the wrong set is a different number", () => {
    expect(playingAt95(OPEN)).not.toBe(playingAt95(BLUE));
  });

  it("the board prices the round off the first set by position", async () => {
    const state = await loadEventState(eventId);
    expect(state!.strokeHandicapFor(playerId, stageId)).toBe(playingAt95(OPEN));
  });

  it("the library's inherit label names the set the board prices (clubCourses)", async () => {
    const courses = await clubCourses(orgId, eventId);
    const c = courses.find((x) => x.name === `${TAG} Pinehurst`)!;
    expect(defaultTeeFor(c.id, c.tees)?.name).toBe(OPEN.name);
  });

  it("Score entry, the card and the print kit name that set (teesForEvent)", async () => {
    const tees = await teesForEvent(eventId);
    const id = teeForPlay(tees, { eventDefaultTeeId: null }, tees[0].courseId);
    expect(tees.find((t) => t.id === id)?.name).toBe(OPEN.name);
  });

  it("the printed strokes are worked off the same set as the board", async () => {
    const tees = await teesForEvent(eventId);
    const field = await confirmedField(eventId);
    const m = roundCourseHandicaps({
      tees,
      players: field,
      field,
      flightTeeOf: await flightTeeByPlayer(eventId),
      stage: { courseId: tees[0].courseId },
      event: { defaultTeeId: null, courseId: tees[0].courseId, customPars: "", customStrokeIndex: "", teePolicy: "own" },
    });
    expect(roundPlayingHandicap(m.exact(playerId)!, 95, NO_PAR_STROKES)).toBe(playingAt95(OPEN));
  });
});
