import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { bracketDraws, drawnDraws } from "../domain/my-tie";
import { seededDraws } from "../domain/draw-seeding";
import { myTieCard, parsePlayBy } from "../domain/knockout-play-by";
import { isNetBasis } from "../domain/match-entry";
import { cardRefusal } from "../domain/scorecard-parse";
import { isKnockoutRound } from "../stage-types";
import { bracketResults } from "../services/bracket-results";
import { loadEventState } from "../services/tournament";

/**
 * A real session, so the field is divided by the action the organizer's screen
 * calls: who is drawn against whom is the app's answer, not this file's.
 */
let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;

vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { divideIntoFlights, setBracketMode } = await import("@/app/actions/tournament");

/**
 * A NET KNOCKOUT GIVES THE STROKES THE RULES GIVE, ON REAL ROWS (finding F2 of the
 * flighted-knockout launch check, 28 Dec 2026; QA's ruling 47.1 the same day).
 *
 * A new round is net unless the organizer changes it, and each player reads on
 * their Board "You receive N strokes from ...". Every browser walk of a knockout
 * played scratch, and the one unit row handed the sentence whole numbers, so a
 * tee, an allowance or an index read wrongly for the knockout round turned
 * nothing red. Here the sentence is read through the app's own reader
 * (`myTieCard`, fed `strokeHandicapFor` for the knockout round, as the player's
 * Board feeds it) from a course, two sets of tees, an allowance and decimal
 * indexes that are rows.
 *
 * THE HAND FIGURES, worked from the Rules of Handicapping by a road the code
 * does not take (long division on paper, then again in whole 1/1130ths below):
 *
 *   Rule 6.1a  Course Handicap = Index x Slope / 113 + (Course Rating - Par), not rounded
 *   Rule 6.2a  Playing Handicap = Course Handicap x allowance, rounded ONCE, a half upwards
 *   Appendix C individual match play 100%; the lower plays off nought and the higher
 *              receives the difference of the two PLAYING (whole) handicaps
 *
 *   The set played: rating 71.3, slope 128, par 72, so the rating term is -0.7.
 *
 *   THE ABSOLUTE ROW (first flight, seed 1 v seed 8), at 100%:
 *     8.2  x 128 / 113 =  9.2885;  - 0.7 =  8.5885  -> plays  9
 *     21.3 x 128 / 113 = 24.1274;  - 0.7 = 23.4274  -> plays 23
 *     the higher receives 23 - 9 = 14, and reads "(23 v 9)".
 *     THE SLIP: the difference taken before rounding, 23.4274 - 8.5885 = 14.8389 -> 15.
 *
 *   THE THIRD FLIGHT (seed 7 v seed 10), at 100%:
 *     29.5 x 128 / 113 = 33.4159;  - 0.7 = 32.7159  -> plays 33
 *     33.6 x 128 / 113 = 38.0602;  - 0.7 = 37.3602  -> plays 37
 *     receives 4 "(37 v 33)". The slip: 4.6443 -> 5.
 *
 *   THE SAME TIE WITH THE COMMITTEE'S 90% ON THE ROUND:
 *     32.7159 x 0.9 = 29.4443 -> 29;   37.3602 x 0.9 = 33.6242 -> 34;   receives 5 "(34 v 29)".
 *     Three slips, three other answers: the allowance ignored, 4 (37 v 33); taken of
 *     the ROUNDED course handicaps, 33 x 0.9 = 29.7 -> 30 and 37 x 0.9 = 33.3 -> 33, 3;
 *     taken of the difference, 4.6443 x 0.9 = 4.18 -> 4.
 *     And the absolute pair at 90%: 7.7297 -> 8 and 21.0847 -> 21, receives 13 "(21 v 8)".
 *
 *   THE WRONG SET. The course's FIRST set (rating 70.1, slope 113, par 72) is not the
 *   one the tournament chose. Off it: 8.2 - 1.9 = 6.3 -> 6 and 21.3 - 1.9 = 19.4 -> 19,
 *   13 strokes "(19 v 6)". Off no set at all (the Index as it is): 8 and 21, 13.
 *
 * THE FIELD is 24 in three flights of 5, 8 and 11, divided by handicap, entered
 * out of handicap order. The draw is the Committee Procedures' numerical draw:
 * the flight of 8 plays 1 v 8, so 8.2 meets 21.3; the flight of 11 plays 7 v 10.
 *
 *   npx vitest run --config vitest.audit.config.ts a-net-knockout-gives
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-NETKO";

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
const STROKE_INDEX = [7, 11, 15, 1, 9, 17, 5, 3, 13, 8, 16, 4, 2, 12, 10, 18, 6, 14];
const YARDS = [380, 510, 165, 420, 395, 405, 150, 410, 525, 400, 385, 175, 430, 540, 395, 160, 415, 505];

/** The set the tournament chose, and the course's first set, which it did not. */
const PLAYED = { name: `${TAG} Medal`, courseRating: 71.3, slopeRating: 128, par: 72 };
const NOT_PLAYED = { name: `${TAG} Forward`, courseRating: 70.1, slopeRating: 113, par: 72 };

/** In handicap order: the flight of 5, the flight of 8, the flight of 11. Every index a decimal. */
const INDEXES = [
  1.4, 3.1, 4.6, 5.9, 7.3,
  8.2, 9.8, 11.5, 13.1, 14.6, 16.9, 19.4, 21.3,
  22.4, 23.6, 24.9, 26.2, 27.5, 28.7, 29.5, 30.8, 31.8, 33.6, 34.6,
];
/** Who meets whom, by the numerical draw, as indexes. */
const FIRST_ROUND = ["5.9 v 7.3", "8.2 v 21.3", "13.1 v 14.6", "9.8 v 19.4", "11.5 v 16.9", "30.8 v 31.8", "29.5 v 33.6", "28.7 v 34.6"];
const BYE_V_BYE = ["3.1 v 4.6", "26.2 v 27.5"];
const nameOf = (index: number) => `${TAG} off ${index.toFixed(1)}`;

/**
 * THE SECOND ROAD, with no floating point: everything counted in 1/1130ths of a
 * stroke. Course Handicap x 1130 = Index x 10 x Slope + 113 x (Rating x 10 - Par x 10).
 */
const exact1130 = (index: number, t: { courseRating: number; slopeRating: number; par: number }) =>
  Math.round(index * 10) * t.slopeRating + 113 * (Math.round(t.courseRating * 10) - t.par * 10);
/** Nearest whole, a half upwards, of n / d for positive whole numbers. */
const roundDiv = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d));
/** What a player plays off the set played, at an allowance in per cent: one rounding. */
const plays = (index: number, allowance: number) => roundDiv(allowance * exact1130(index, PLAYED), 100 * 1130);

/** The sentence, written out here and never taken from the app. */
const receives = (n: number, opponent: string, mine: number, theirs: number) =>
  `You receive ${n} ${n === 1 ? "stroke" : "strokes"} from ${opponent} (${mine} v ${theirs}).`;
const gives = (n: number, opponent: string, mine: number, theirs: number) =>
  `You give ${opponent} ${n} ${n === 1 ? "stroke" : "strokes"} (${mine} v ${theirs}).`;

let eventId = "";
let stageId = "";
let playedTeeId = "";
let notPlayedTeeId = "";
const idOf = new Map<number, string>();
const indexOf = new Map<string, number>();

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  const courses = await prisma.course.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Playing = (playerId: string) => number;

/**
 * A player's own tie card, put together as their Board puts it together
 * (`src/app/(player)/me/board/page.tsx`): the draws the state holds, the round's
 * basis, and each player's playing handicap FOR THE KNOCKOUT ROUND. `exact` hands
 * the figures before their rounding instead, off the same rows.
 */
async function tieCardOf(index: number, exact = false) {
  const state = (await loadEventState(eventId))!;
  const ko = state.stages.find((s) => isKnockoutRound(s.type))!;
  const whole: Playing = (id) => state.strokeHandicapFor(id, ko.id);
  const unrounded: Playing = (id) => {
    const p = state.strokeHandicapPartsFor(id, ko.id);
    return (p.courseExact * p.allowance) / 100 + p.parStrokes;
  };
  return myTieCard({
    draws: seededDraws(state, drawnDraws(state.brackets)),
    playerId: idOf.get(index)!,
    results: await bracketResults(eventId),
    dates: parsePlayBy(ko.knockoutPlayBy),
    today: state.today,
    locale: "en-US",
    net: isNetBasis(ko.scoringBasis),
    playing: exact ? unrounded : whole,
  });
}

/** Every tie that has both its players and no winner, as drawn. */
async function tiesToPlay(): Promise<Array<{ flight: string; low: number; high: number }>> {
  const state = (await loadEventState(eventId))!;
  return bracketDraws(state.brackets).flatMap((d) =>
    d.view.rounds
      .flatMap((r) => r.matches)
      .filter((m) => m.a.playerId && m.b.playerId && !m.winnerId)
      .map((m) => {
        const pair = [indexOf.get(m.a.playerId!)!, indexOf.get(m.b.playerId!)!].sort((x, y) => x - y);
        return { flight: d.label, low: pair[0], high: pair[1] };
      }),
  );
}

beforeAll(async () => {
  await scrub();
  const organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  const course = await prisma.course.create({
    data: {
      organizationId,
      name: `${TAG} Heath`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(YARDS),
      strokeIndex: JSON.stringify(STROKE_INDEX),
    },
  });
  // The set NOT played is the course's first, so "the first set on the course" is a different answer.
  notPlayedTeeId = (await prisma.tee.create({ data: { courseId: course.id, ...NOT_PLAYED, position: 0 }, select: { id: true } })).id;
  playedTeeId = (await prisma.tee.create({ data: { courseId: course.id, ...PLAYED, position: 1 }, select: { id: true } })).id;
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} net matchplay`,
      dates: "",
      course: course.name,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`.toLowerCase(),
      shape: "knockout",
      format: "match",
      qualifyMode: "perFlight",
      qualifyPerGroup: 2,
      bracketMode: "single",
      courseId: course.id,
      defaultTeeId: playedTeeId,
    },
  });
  eventId = event.id;
  await prisma.eventCourse.create({ data: { eventId, courseId: course.id } });
  stageId = (
    await prisma.stage.create({
      // Net, as a new round is; the allowance left at nought, which is the Rules' 100% for a singles match.
      data: { eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, courseId: course.id, scoringBasis: "net" },
      select: { id: true },
    })
  ).id;
  for (const [i, index] of INDEXES.entries()) {
    const player = await prisma.player.create({
      data: {
        eventId,
        name: nameOf(index),
        email: `${TAG}-p${i}@example.invalid`.toLowerCase(),
        handicap: index,
        handicapSource: "manual",
        handicapType: "18",
        status: "confirmed",
        // Entered out of handicap order: 7 and 24 share no factor, so every place is taken once.
        seed: ((i * 7) % INDEXES.length) + 1,
      },
      select: { id: true },
    });
    idOf.set(index, player.id);
    indexOf.set(player.id, index);
  }
  session = { eventId, email: `${TAG}-org@example.invalid`.toLowerCase(), viewRole: "admin", name: "Zz Organizer", role: "admin" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a net knockout in three flights, on a rated course", () => {
  it("CONTROL: the rows are what the hand figures were worked from", async () => {
    // A card the app would keep, of par 72: the Course Handicap is worked from the card's par.
    expect(cardRefusal(PARS, YARDS, STROKE_INDEX)).toBeNull();
    expect(PARS.reduce((a, b) => a + b, 0)).toBe(72);
    const ev = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { defaultTeeId: true } });
    const first = await prisma.tee.findFirstOrThrow({ where: { course: { name: { startsWith: TAG } } }, orderBy: { position: "asc" }, select: { id: true } });
    expect(ev.defaultTeeId, "the tournament's set is the one worked from").toBe(playedTeeId);
    expect(first.id, "the course's first set is the other one").toBe(notPlayedTeeId);
    const round = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { scoringBasis: true, handicapAllowance: true } });
    expect(round).toEqual({ scoringBasis: "net", handicapAllowance: 0 });
    // Nothing creates a player with a tee of their own.
    expect(await prisma.player.count({ where: { eventId, teeId: { not: null } } })).toBe(0);
  });

  it("is divided 5, 8 and 11 by the organizer's own press, and 8.2 is drawn against 21.3", async () => {
    expect(await setBracketMode("flights")).toMatchObject({ ok: true });
    expect(await divideIntoFlights("handicap", [5, 8, 11])).toMatchObject({ ok: true });
    const state = (await loadEventState(eventId))!;
    const sizes = bracketDraws(state.brackets).map(
      (d) => new Set(d.view.rounds.flatMap((r) => r.matches).flatMap((m) => [m.a.playerId, m.b.playerId]).filter(Boolean)).size,
    );
    expect(sizes).toEqual([5, 8, 11]);
    // The first round: 5 in a bracket of 8 is one tie (4 v 5), 8 is four, 11 in a bracket of 16 is three (8 v 9,
    // 7 v 10, 6 v 11): n less half the bracket.
    const drawn = (await tiesToPlay()).map((t) => `${t.low} v ${t.high}`);
    expect(drawn).toEqual(expect.arrayContaining(FIRST_ROUND));
    // And nothing else, but the two ties two byes have already made in the round after: 2 v 3 and 4 v 5.
    expect(drawn.filter((t) => !FIRST_ROUND.includes(t) && !BYE_V_BYE.includes(t))).toEqual([]);
    expect(new Set((await tiesToPlay()).map((t) => t.flight)).size, "three flights, three draws").toBe(3);
  });

  it("THE ABSOLUTE ROW: 21.3 receives 14 from 8.2 (23 v 9), and 8.2 gives 14", async () => {
    const state = (await loadEventState(eventId))!;
    expect(state.strokeHandicapFor(idOf.get(8.2)!, stageId)).toBe(9);
    expect(state.strokeHandicapFor(idOf.get(21.3)!, stageId)).toBe(23);
    const higher = await tieCardOf(21.3);
    const lower = await tieCardOf(8.2);
    expect(higher?.line).toContain(`v ${nameOf(8.2)}`);
    expect(higher?.strokes).toBe(`You receive 14 strokes from ${nameOf(8.2)} (23 v 9).`);
    expect(lower?.line).toContain(`v ${nameOf(21.3)}`);
    expect(lower?.strokes).toBe(`You give ${nameOf(21.3)} 14 strokes (9 v 23).`);
  });

  it("CONTROL: the slip this row is here for gives 15, by the whole-number road", () => {
    const low = exact1130(8.2, PLAYED);
    const high = exact1130(21.3, PLAYED);
    expect([low, high]).toEqual([9705, 26473]);
    expect(roundDiv(high, 1130) - roundDiv(low, 1130), "each rounded once, then the difference").toBe(14);
    expect(roundDiv(high - low, 1130), "the difference, then rounded").toBe(15);
    // And off the set that is not played, or off no set, it is 13.
    expect(roundDiv(exact1130(21.3, NOT_PLAYED), 1130) - roundDiv(exact1130(8.2, NOT_PLAYED), 1130)).toBe(13);
    expect(Math.round(21.3) - Math.round(8.2)).toBe(13);
  });

  it("still says 14 when the figures reach the sentence before their rounding", async () => {
    // The same rows, each figure handed as 8.5885 and 23.4274: each is rounded, THEN the difference is taken.
    const higher = await tieCardOf(21.3, true);
    const lower = await tieCardOf(8.2, true);
    expect(higher?.strokes).toBe(`You receive 14 strokes from ${nameOf(8.2)} (23 v 9).`);
    expect(lower?.strokes).toBe(`You give ${nameOf(21.3)} 14 strokes (9 v 23).`);
  });

  it("THE THIRD FLIGHT: 33.6 receives 4 from 29.5 (37 v 33), where the slip gives 5", async () => {
    expect((await tieCardOf(33.6))?.strokes).toBe(`You receive 4 strokes from ${nameOf(29.5)} (37 v 33).`);
    expect((await tieCardOf(29.5))?.strokes).toBe(`You give ${nameOf(33.6)} 4 strokes (33 v 37).`);
    expect(roundDiv(exact1130(33.6, PLAYED) - exact1130(29.5, PLAYED), 1130)).toBe(5);
  });

  it("every tie of the three flights reads the whole-number road's figures, from both sides", async () => {
    const ties = await tiesToPlay();
    expect(ties.length).toBeGreaterThanOrEqual(FIRST_ROUND.length);
    for (const t of ties) {
      const low = plays(t.low, 100);
      const high = plays(t.high, 100);
      expect(high, `${t.flight}: ${t.low} v ${t.high} is level, which no tie here is`).toBeGreaterThan(low);
      expect((await tieCardOf(t.high))?.strokes, `${t.flight}: ${t.high}`).toBe(receives(high - low, nameOf(t.low), high, low));
      expect((await tieCardOf(t.low))?.strokes, `${t.flight}: ${t.low}`).toBe(gives(high - low, nameOf(t.high), low, high));
    }
    // One of them is a single stroke, said in the singular: 30.8 (34) v 31.8 (35).
    expect((await tieCardOf(31.8))?.strokes).toBe(`You receive 1 stroke from ${nameOf(30.8)} (35 v 34).`);
  });

  it("THE COMMITTEE'S 90% ON THE ROUND: 33.6 receives 5 from 29.5 (34 v 29), and 21.3 receives 13 (21 v 8)", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { handicapAllowance: 90 } });
    try {
      expect((await tieCardOf(33.6))?.strokes).toBe(`You receive 5 strokes from ${nameOf(29.5)} (34 v 29).`);
      expect((await tieCardOf(29.5))?.strokes).toBe(`You give ${nameOf(33.6)} 5 strokes (29 v 34).`);
      expect((await tieCardOf(21.3))?.strokes).toBe(`You receive 13 strokes from ${nameOf(8.2)} (21 v 8).`);
      expect((await tieCardOf(8.2))?.strokes).toBe(`You give ${nameOf(21.3)} 13 strokes (8 v 21).`);
      // The whole-number road, and the three slips that each give another answer for 29.5 v 33.6.
      const low = exact1130(29.5, PLAYED);
      const high = exact1130(33.6, PLAYED);
      expect([plays(29.5, 90), plays(33.6, 90)]).toEqual([29, 34]);
      expect(plays(33.6, 100) - plays(29.5, 100), "the allowance ignored").toBe(4);
      expect(roundDiv(90 * roundDiv(high, 1130), 100) - roundDiv(90 * roundDiv(low, 1130), 100), "taken of the rounded course handicaps").toBe(3);
      expect(roundDiv(90 * (high - low), 100 * 1130), "taken of the difference").toBe(4);
    } finally {
      await prisma.stage.update({ where: { id: stageId }, data: { handicapAllowance: 0 } });
    }
    // CONTROL: put back, the round reads the Rules' 100% again.
    expect((await tieCardOf(33.6))?.strokes).toBe(`You receive 4 strokes from ${nameOf(29.5)} (37 v 33).`);
  });

  it("CONTROL: the same rows played scratch give no strokes either way", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "gross" } });
    try {
      expect((await tieCardOf(21.3))?.strokes).toBe("Off scratch: no strokes either way.");
    } finally {
      await prisma.stage.update({ where: { id: stageId }, data: { scoringBasis: "net" } });
    }
  });
});
