import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { memberHandicapRecord } from "@/lib/services/handicap-record";

/**
 * A CLUB HANDICAP RECORD CAPS EACH HOLE ON THE CARD OF THE TEES THE PLAYER PLAYED (Golf Pro, 11 Dec 2026).
 *
 * Rules of Handicapping, Rule 3.1b: the most a hole counts is its par + 2 + the strokes received on it, and the par
 * and stroke index are the PLAYED set's. `memberHandicapRecord` took them from the round's card, so a set with a card
 * of its own (`Tee.pars`, `Tee.strokeIndex`) was capped a stroke low or high on a hole where the two differ: about
 * 0.9 on that differential, either way. The arithmetic is worked by hand in `matrix-handicap-tees-card.test.ts`;
 * this asks the real record, from real rows: which set each entry played, and which card it was capped on.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-handicap-cap-is-the-played-tees-card.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-cap-tees-card";

/** The round's card, par 71. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [5, 11, 17, 1, 9, 3, 15, 7, 13, 6, 2, 18, 4, 12, 8, 16, 10, 14];
const at = (xs: readonly number[], changes: Record<number, number>) => xs.map((v, i) => changes[i + 1] ?? v);
/** Hole 4 a par 5: par 72. */
const RED = at(PARS, { 4: 5 });
/** Hole 2 a par 4: par 70. */
const GOLD = at(PARS, { 2: 4 });

let organizationId = "";
let courseId = "";
let awayId = "";
let otherId = "";
const tee: Record<string, string> = {};
let seq = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const course = async (name: string) =>
  (
    await prisma.course.create({
      data: {
        organizationId,
        name: `${TAG} ${name}`,
        city: "",
        pars: JSON.stringify(PARS),
        yards: JSON.stringify(new Array(18).fill(400)),
        strokeIndex: JSON.stringify(SI),
      },
      select: { id: true },
    })
  ).id;

/** One member off `index`, playing `set`, with one approved card per entry of `cards`, a week apart. Their record. */
async function recordOf(
  set: string,
  index: number,
  cards: (number | null)[][],
  round: { format?: string; allowance?: number; away?: boolean } = {},
) {
  seq += 1;
  const name = `${TAG} Isla ${seq}`;
  const member = await prisma.member.create({ data: { organizationId, name, handicap: index, handicapSource: "manual" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} medal ${seq}`,
      status: "live",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${seq}`,
      courseId,
      defaultTeeId: tee.White,
    },
    select: { id: true },
  });
  for (const c of [courseId, awayId]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: c } });
  const player = await prisma.player.create({
    data: { eventId: event.id, memberId: member.id, name, handicap: index, teeId: tee[set], seed: 1, status: "confirmed" },
    select: { id: true },
  });
  for (const [i, strokes] of cards.entries()) {
    const stage = await prisma.stage.create({
      data: {
        eventId: event.id,
        position: i,
        type: "Stroke Play Round",
        format: round.format ?? "Stroke Play",
        scoringBasis: "net",
        ...(round.allowance ? { handicapAllowance: round.allowance } : {}),
        holes: 18,
        courseId: round.away ? awayId : courseId,
        playedOn: `2026-05-${String(1 + 7 * i).padStart(2, "0")}`,
      },
      select: { id: true },
    });
    await prisma.scorecard.create({
      data: { eventId: event.id, stageId: stage.id, playerId: player.id, strokes: JSON.stringify(strokes), status: "approved" },
    });
  }
  const r = await memberHandicapRecord(organizationId, member.id);
  expect(r?.cardsFound).toBe(cards.length);
  return r!;
}

beforeAll(async () => {
  await scrub();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  // Stored first: the record reads its tees in no order, and this is the set it must never borrow.
  otherId = await course("another tournament's");
  await prisma.tee.create({ data: { courseId: otherId, name: "White", courseRating: 74, slopeRating: 135, par: 71 } });
  courseId = await course("home");
  awayId = await course("away, no tees");
  const set = async (name: string, courseRating: number, slopeRating: number, par: number, own: { pars?: number[]; strokeIndex?: number[] }) => {
    tee[name] = (
      await prisma.tee.create({
        data: {
          courseId,
          name,
          courseRating,
          slopeRating,
          par,
          ...(own.pars ? { pars: JSON.stringify(own.pars) } : {}),
          ...(own.strokeIndex ? { strokeIndex: JSON.stringify(own.strokeIndex) } : {}),
        },
        select: { id: true },
      })
    ).id;
  };
  await set("White", 70.6, 124, 71, {});
  await set("Red", 72.3, 127, 72, { pars: RED });
  await set("Gold", 68.9, 121, 70, { pars: GOLD });
  // Holes 3 and 8 change places in the index: hole 3 is 7 from here (17 on the round's card), hole 8 is 17 (7).
  await set("Blue", 71.9, 131, 71, { strokeIndex: at(SI, { 3: 7, 8: 17 }) });
}, 60_000);

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the record, from the rows", () => {
  it("par HIGHER on her tees: index 14.7, a 9 on her par 5 counts 8; three cards offer 0.4, not plus 0.5", async () => {
    // Course handicap 14.7 x 127 / 113 + (72.3 - 72) = 16.821, 17. Hole 4, stroke index 1: 5 + 2 + 1 = 8. Adjusted
    // 72 - 5 + 8 = 75; (113 / 127) x 2.7 = 2.402. Round's card: 4 + 2 + 1 = 7, 74, 1.513. Rule 5.2a: lowest - 2.0.
    const card = at(RED, { 4: 9 });
    const r = await recordOf("Red", 14.7, [card, card, card]);
    expect(r.differentials).toEqual([2.4, 2.4, 2.4]);
    expect(r.suggestion?.handicap).toBe(0.4);
  });

  it("par LOWER on the tees played: index 9.4, an 8 on a par 4 counts 6: 2.9, not 3.8", async () => {
    // 9.4 x 121 / 113 + (68.9 - 70) = 8.965, 9: no stroke at 11. 4 + 2 = 6; 72; (113 / 121) x 3.1 = 2.895.
    const r = await recordOf("Gold", 9.4, [at(GOLD, { 2: 8 })]);
    expect(r.differentials).toEqual([2.9]);
  });

  it("their own stroke index: index 6.3, the stroke is on hole 3 (1.8) and not on hole 8 (0.9)", async () => {
    // 6.3 x 131 / 113 + (71.9 - 71) = 8.204, 8. Hole 3: 3 + 2 + 1 = 6, 74, 1.811. Hole 8: 4 + 2 + 0 = 6, 73, 0.949.
    const r = await recordOf("Blue", 6.3, [at(PARS, { 3: 9 }), at(PARS, { 8: 9 })]);
    expect(r.differentials).toEqual([1.8, 0.9]);
  });

  it("a pick-up recorded off the ROUND's card (7) is found and counts 8 on her card: 2.4, not 1.5", async () => {
    // 95% of 16.821 = 15.980, 16: the card writes 4 + 2 + 1 = 7 on hole 4. Off 17 on her card it counts 5 + 2 + 1 = 8.
    const r = await recordOf("Red", 14.7, [at(RED, { 4: 7 })], { format: "Stableford", allowance: 95 });
    expect(r.differentials).toEqual([2.4]);
  });

  it("CONTROL: a set with no card of its own is capped on the round's card, as before", async () => {
    // 11.6 x 124 / 113 + (70.6 - 71) = 12.329, 12. Hole 4: 4 + 2 + 1 = 7; 74; (113 / 124) x 3.4 = 3.098.
    const r = await recordOf("White", 11.6, [at(PARS, { 4: 9 })]);
    expect(r.differentials).toEqual([3.1]);
  });

  it("a round away at a course with no tees is counted out, never rated off the home tees", async () => {
    // Rule 5.1 is the rating of the tees played. The home Whites' 70.6 / 124 gave (113 / 124) x 0.4 = 0.4 here.
    const r = await recordOf("White", 11.6, [PARS], { away: true });
    expect(r.differentials).toEqual([]);
    expect(r.skipped["unrated-tee"]).toBe(1);
  });

  it.each([
    ["its card was corrected and the event kept the old one: rated off its one venue", true, [3.1], 0],
    ["its course was deleted: counted out, never rated off another tournament's", false, [], 1],
  ] as const)("an event that names no course; %s", async (_label, venue, differentials, unrated) => {
    seq += 1;
    const name = `${TAG} Isla ${seq}`;
    const member = await prisma.member.create({ data: { organizationId, name, handicap: 11.6, handicapSource: "manual" }, select: { id: true } });
    const enter = async (label: string, course: string | null, teeId: string | null) => {
      const event = await prisma.event.create({
        data: {
          organizationId, name: `${TAG} ${label} ${seq}`, status: "live", dates: "", course: "", city: "", address: "",
          regDeadline: "", shareToken: `${TAG}-${label}-${process.pid}-${seq}`,
          customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(SI),
        },
        select: { id: true },
      });
      if (course) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course } });
      const player = await prisma.player.create({
        data: { eventId: event.id, memberId: member.id, name, handicap: 11.6, teeId, seed: 1, status: "confirmed" },
        select: { id: true },
      });
      return { eventId: event.id, playerId: player.id };
    };
    await enter("elsewhere", otherId, null);
    const { eventId, playerId } = await enter("medal", venue ? courseId : null, venue ? tee.White : null);
    const stage = await prisma.stage.create({
      data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", holes: 18, playedOn: "2026-05-01" },
      select: { id: true },
    });
    await prisma.scorecard.create({ data: { eventId, stageId: stage.id, playerId, strokes: JSON.stringify(at(PARS, { 4: 9 })), status: "approved" } });
    // As the CONTROL: 12.329 is 12; hole 4 counts 7; 74; (113 / 124) x 3.4 = 3.098.
    const r = await memberHandicapRecord(organizationId, member.id);
    expect(r!.differentials).toEqual(differentials);
    expect(r!.skipped["unrated-tee"]).toBe(unrated);
  });
});
