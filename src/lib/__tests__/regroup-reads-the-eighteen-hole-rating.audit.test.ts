import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

/**
 * REGROUPING READS THE EIGHTEEN-HOLE RATING (8 Dec 2026, owed from #1612), against real rows.
 *
 * After #1612 score entry and the player's card work an eighteen off a NINE-hole set by Rule 6.1: the nine
 * played twice. `regenerateGroupsAndSchedule` (Generate flights) built its own ratings from the raw row,
 * so the flights were balanced on a second, different Course Handicap for the same player.
 *
 * Worked by hand, by the Rule, in tenths (a route the code does not take: no halving, no doubling helper):
 *
 *   Nine 35.8 / 118 / par 36, played twice  ->  CR 71.6, slope 118, par 72.
 *   Index 20.6:  206 x 118 / 113 = 215.11 tenths = 21.511;  + (71.6 - 72) = 21.111  ->  21.
 *   The raw row beside its card's doubled par:  21.511 + (35.8 - 72) = -14.689  ->  -15.
 *   White 72.0 / 113 / 72: the index itself, so 10.0 -> 10, 20.0 -> 20, 22.0 -> 22.
 *
 * Divisions (lowest handicaps first, two even bands, level handicaps in seed order) on those figures:
 *
 *   by the Rule   10, 20 | 21, 22   ->  the nine-hole player is in Division B
 *   raw row      -15, 10 | 20, 22   ->  he is in Division A, the band of the two lowest
 *
 * He is seeded ahead of the 20, so a figure of 20 (or anything lower) would also put him in A: the
 * flights see 21 and nothing else at or under it.
 *
 * CONTROL: two EIGHTEEN-hole sets give today's figures, unchanged by #1612 and by this. A 9.0 off
 * 74.0 / 140 / 72 is 9 x 140 / 113 + 2 = 13.15 -> 13, so he is balanced as a 13, never as his index 9.
 *
 * Throwaway club `zz-regroup-nine`, invented names, `@example.invalid`, deleted before and in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/regroup-reads-the-eighteen-hole-rating.audit.test.ts
 */
const { regenerateGroupsAndSchedule } = await import("@/lib/services/regroup");
const { handicapsForRound } = await import("@/lib/services/handicaps");
const { formGroups } = await import("@/lib/domain");

const prisma = new PrismaClient();
const TAG = "zz-regroup-nine";
const PARS_18 = JSON.stringify(new Array(18).fill(4));
const PARS_9 = JSON.stringify(new Array(9).fill(4));
const SI = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));

/**
 * Rule 6.1 in whole 2260ths of a stroke, from the index in tenths and the EIGHTEEN's figures in tenths,
 * rounded once, a half up.
 */
const ruleOf = (indexTenths: number, slope: number, cr18Tenths: number, par18: number) =>
  Math.floor((2 * (indexTenths * slope + (cr18Tenths - par18 * 10) * 113) + 1130) / 2260);

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let orgId = "";

interface SetUp {
  name: string;
  courseRating: number;
  slopeRating: number;
  par: number;
  /** The set's own hole pars; "" inherits the course's eighteen. */
  pars: string;
}

/**
 * A net medal, one eighteen-hole round, divisions of two by handicap, each player on a set of their own
 * (`teePolicy: "own"`; the organizer's per-player choice), the first set the tournament's.
 */
async function medal(name: string, sets: SetUp[], field: { who: string; index: number; set: number }[]) {
  const course = await prisma.course.create({
    data: { organizationId: orgId, name: `${TAG} ${name} links`, city: "", pars: PARS_18, yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: SI },
    select: { id: true },
  });
  const tees: string[] = [];
  for (const [position, s] of sets.entries()) {
    tees.push((await prisma.tee.create({ data: { courseId: course.id, ...s, position }, select: { id: true } })).id);
  }
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${name}`,
      organizationId: orgId,
      status: "draft",
      format: "stroke",
      dates: "14 Nov 2026",
      startOn: "2026-11-14",
      course: `${TAG} ${name} links`,
      courseId: course.id,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}`,
      teePolicy: "own",
      defaultTeeId: tees[0],
      formationRule: "divisions",
      flightMode: "count",
      flightValue: 2,
    },
    select: { id: true },
  });
  await prisma.eventCourse.create({ data: { eventId: ev.id, courseId: course.id } });
  await prisma.stage.create({
    data: { eventId: ev.id, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net" },
  });
  const ids = new Map<string, string>();
  for (const [n, p] of field.entries()) {
    const row = await prisma.player.create({
      data: {
        eventId: ev.id,
        name: `${TAG} ${p.who}`,
        email: `${TAG}-${name}-${n + 1}@example.invalid`,
        status: "confirmed",
        handicap: p.index,
        gender: "M",
        seed: n + 1,
        teeId: tees[p.set],
      },
      select: { id: true },
    });
    ids.set(p.who, row.id);
  }
  return { eventId: ev.id, tees, ids };
}

/** The divisions as drawn, lowest first: who is in each, by the fixture's own names. */
async function divisionsOf(eventId: string, ids: Map<string, string>): Promise<string[][]> {
  const byId = new Map([...ids].map(([who, id]) => [id, who]));
  const flights = await prisma.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" }, select: { id: true } });
  const players = await prisma.player.findMany({ where: { eventId }, select: { id: true, groupId: true } });
  return flights.map((f) => players.filter((p) => p.groupId === f.id).map((p) => byId.get(p.id)!).sort());
}

/** The same divisions drawn on what score entry prices each player at (`handicapsForRound`). */
async function divisionsOnScoreEntry(eventId: string, defaultTeeId: string, ids: Map<string, string>): Promise<string[][]> {
  const byId = new Map([...ids].map(([who, id]) => [id, who]));
  const rows = await handicapsForRound(eventId, 18, defaultTeeId);
  const seeds = await prisma.player.findMany({ where: { eventId }, select: { id: true, name: true, seed: true } });
  const ch = new Map(rows.map((r) => [r.playerId, r.courseHandicap]));
  const groups = formGroups(
    seeds.map((p) => ({ id: p.id, name: p.name, seed: p.seed, handicap: ch.get(p.id)! })),
    "divisions",
    { mode: "count", value: 2 },
  );
  return groups.map((g) => g.playerIds.map((id) => byId.get(id)!).sort());
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("regrouping reads the eighteen-hole rating (Rule 6.1, owed from #1612)", () => {
  it("balances an eighteen off a nine-hole set on the card's 21, never the raw row's -15", async () => {
    const WHITE: SetUp = { name: "White", courseRating: 72.0, slopeRating: 113, par: 72, pars: "" };
    const NINE: SetUp = { name: "Nine", courseRating: 35.8, slopeRating: 118, par: 36, pars: PARS_9 };
    const { eventId, tees, ids } = await medal("nine", [WHITE, NINE], [
      { who: "low", index: 10.0, set: 0 },
      { who: "nine", index: 20.6, set: 1 },
      { who: "mid", index: 20.0, set: 0 },
      { who: "high", index: 22.0, set: 0 },
    ]);

    // The hand figures, by the Rule, off the EIGHTEEN's figures written out (the nine twice: 71.6 / 118 / 72).
    expect(ruleOf(206, 118, 716, 72)).toBe(21);
    expect(ruleOf(206, 118, 358, 72)).toBe(-15); // the raw row: the nine's 35.8 beside the doubled 72
    expect([ruleOf(100, 113, 720, 72), ruleOf(200, 113, 720, 72), ruleOf(220, 113, 720, 72)]).toEqual([10, 20, 22]);

    // Score entry prices him at 21 (#1612) and the others at their indexes.
    const priced = new Map((await handicapsForRound(eventId, 18, tees[0])).map((r) => [r.playerId, r.courseHandicap]));
    expect(priced.get(ids.get("nine")!)).toBe(21);
    expect([priced.get(ids.get("low")!), priced.get(ids.get("mid")!), priced.get(ids.get("high")!)]).toEqual([10, 20, 22]);

    await regenerateGroupsAndSchedule(eventId);
    const drawn = await divisionsOf(eventId, ids);
    // By the Rule: 10, 20 | 21, 22. The raw row's -15 put him in A beside the 10.
    expect(drawn, "the nine-hole player is balanced as a 21").toEqual([["low", "mid"], ["high", "nine"]]);
    // And regroup's handicap is score entry's: the same divisions drawn on handicapsForRound's figures.
    expect(drawn).toEqual(await divisionsOnScoreEntry(eventId, tees[0], ids));
  });

  it("CONTROL: two eighteen-hole sets give today's figures — a 9.0 off 74.0 / 140 is balanced as a 13", async () => {
    const WHITE: SetUp = { name: "White", courseRating: 72.0, slopeRating: 113, par: 72, pars: "" };
    const BLUE: SetUp = { name: "Blue", courseRating: 74.0, slopeRating: 140, par: 72, pars: "" };
    const { eventId, tees, ids } = await medal("eighteen", [WHITE, BLUE], [
      { who: "blue", index: 9.0, set: 1 },
      { who: "ten", index: 10.0, set: 0 },
      { who: "twelve", index: 12.0, set: 0 },
      { who: "fourteen", index: 14.0, set: 0 },
    ]);

    expect(ruleOf(90, 140, 740, 72)).toBe(13);
    const priced = new Map((await handicapsForRound(eventId, 18, tees[0])).map((r) => [r.playerId, r.courseHandicap]));
    expect(["blue", "ten", "twelve", "fourteen"].map((w) => priced.get(ids.get(w)!))).toEqual([13, 10, 12, 14]);

    await regenerateGroupsAndSchedule(eventId);
    const drawn = await divisionsOf(eventId, ids);
    // On Course Handicaps 10, 12 | 13, 14; on indexes it would have been 9, 10 | 12, 14.
    expect(drawn).toEqual([["ten", "twelve"], ["blue", "fourteen"]]);
    expect(drawn).toEqual(await divisionsOnScoreEntry(eventId, tees[0], ids));
  });
});
