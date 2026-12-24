import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A SECOND COURSE TICKED, AND NONE NAMED ON THE TOURNAMENT: the flights by handicap, pressed as the organizer presses them.
 *
 * The Golf Pro's ruling 3 (8 Dec 2026, `domain/division-figure.ts`): a field is put in order by its Course Handicap off the
 * tees played in the FIRST ROUND. The first round is at course A, from White. Each course lists a Gold set first that
 * nobody has rated; a set with no slope converts nothing, so it must not be what the field is priced off.
 *
 * Rule 6.1 of the Rules of Handicapping, by hand: Index x Slope / 113 + (Course Rating - par).
 *
 *   A White 70.1 / 125, par 71               A Red 67.0 / 113, par 71
 *    20.6   22.788 - 0.9 = 21.888, 22         29.0   29.0 - 4.0 = 25.0, 25
 *    24.0   26.549 - 0.9 = 25.649, 26         35.0   35.0 - 4.0 = 31.0, 31
 *    30.0   33.186 - 0.9 = 32.286, 32
 *    40.0   44.248 - 0.9 = 43.348, 43
 *
 *   In order: 22, 25 | 26, 31 | 32, 43     flights 20.6 and 29.0 | 24.0 and 35.0 | 30.0 and 40.0
 *
 * Refused: 21, 24 | 25, 30 | 31, 40, which is White's players at their bare Index beside Red's at their Course Handicap.
 * That gives 20.6 and 24.0 | 29.0 and 30.0 | 35.0 and 40.0: three of the six in another flight.
 *
 * The second way, below, is the same Rule in whole numbers: no division until the last step.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/flights-with-a-second-course-ticked.audit.test.ts
 */

type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

const { setEventCourses, setEventDefaultTee } = await import("@/app/actions/courses");
const { regenGroups } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-twocourse-flights";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const PAR_71 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const PAR_72 = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];

/** Ratings in tenths, so every step of the second way is a whole number. */
const WHITE = { slope: 125, rating10: 701, par10: 710 };
const RED = { slope: 113, rating10: 670, par10: 710 };
type TeeSet = typeof WHITE;
/** Who plays what, in the order they entered: not the order they come out in. */
const FIELD: { index: string; index10: number; set: TeeSet }[] = [
  { index: "30.0", index10: 300, set: WHITE },
  { index: "35.0", index10: 350, set: RED },
  { index: "20.6", index10: 206, set: WHITE },
  { index: "40.0", index10: 400, set: WHITE },
  { index: "29.0", index10: 290, set: RED },
  { index: "24.0", index10: 240, set: WHITE },
];
/** Rule 6.1 counted in 1/1130ths of a stroke, rounded once, a half upwards. */
const byTheRule = (index10: number, set: TeeSet) => {
  const n = index10 * set.slope + (set.rating10 - set.par10) * 113;
  return Math.floor((2 * n + 1130) / (2 * 1130));
};
const BY_HAND = { "20.6": 22, "24.0": 26, "29.0": 25, "30.0": 32, "35.0": 31, "40.0": 43 };
const RIGHT_FLIGHTS = [["20.6", "29.0"], ["24.0", "35.0"], ["30.0", "40.0"]];

const f = { org: "", a: "", b: "", aWhite: "", aRed: "" };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

const courseAt = async (name: string, pars: number[]) =>
  (
    await prisma.course.create({
      data: {
        organizationId: f.org, name: `${TAG} ${name} ${RUN}`, city: "",
        pars: JSON.stringify(pars),
        yards: JSON.stringify(new Array(18).fill(380)),
        strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    })
  ).id;
/** No rating and no slope is a set nobody has rated. */
const teeAt = async (courseId: string, name: string, position: number, par: number, courseRating = 0, slopeRating = 0) =>
  (await prisma.tee.create({ data: { courseId, name: `${TAG} ${name}`, position, courseRating, slopeRating, par } })).id;

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club", timeZone: "UTC" } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  f.a = await courseAt("home", PAR_71);
  await teeAt(f.a, "home gold", 0, 71);
  f.aWhite = await teeAt(f.a, "home white", 1, 71, 70.1, 125);
  f.aRed = await teeAt(f.a, "home red", 2, 71, 67.0, 113);
  f.b = await courseAt("away", PAR_72);
  // Unrated and first here too, so whichever course is read first the answer is the same.
  await teeAt(f.b, "away gold", 0, 72);
  await teeAt(f.b, "away white", 1, 72, 72.4, 130);
});

afterAll(async () => {
  session.current = null;
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A net medal set up with "Decide later": no course and no tees named on it, then course A ticked. */
async function medal() {
  made += 1;
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} medal ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke", formationRule: "divisions", teePolicy: "own",
      dates: "Soon", moneyMode: "none", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
    },
  });
  await prisma.account.create({ data: { eventId: event, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event, role: "admin", viewRole: "admin" };
  const { id: round } = await prisma.stage.create({
    data: { eventId: event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const players: Record<string, string> = {};
  for (const [i, p] of FIELD.entries()) {
    const { id } = await prisma.player.create({
      data: {
        eventId: event, name: `${TAG} golfer ${i + 1}`, email: `${TAG}-${made}-${i + 1}-${RUN}@example.invalid`, seed: i + 1, status: "confirmed",
        handicap: p.index10 / 10, handicapSource: "manual", gender: "M", teeId: p.set === RED ? f.aRed : null,
      },
    });
    players[p.index] = id;
  }
  expect(await setEventCourses([f.a])).toEqual({ ok: true });
  return { event, round, players };
}
type Medal = Awaited<ReturnType<typeof medal>>;

/** The flights made by the press, as the indexes of who is in each. */
async function madeAgain(t: Medal): Promise<string[][]> {
  expect(await regenGroups("divisions", "count", 3)).toMatchObject({ ok: true });
  const rows = await prisma.group.findMany({ where: { eventId: t.event, isCarrier: false }, orderBy: { position: "asc" } });
  const field = await prisma.player.findMany({ where: { eventId: t.event }, orderBy: { handicap: "asc" } });
  return rows.map((g) => field.filter((p) => p.groupId === g.id).map((p) => p.handicap.toFixed(1)));
}

/** The strokes the round's cards are scored on. */
async function strokes(t: Medal) {
  const state = (await loadEventState(t.event))!;
  return Object.fromEntries(FIELD.map((p) => [p.index, state.strokeHandicapFor(t.players[p.index], t.round)]));
}

it("the figures agree, worked two ways, and put the field in these flights", () => {
  const second = Object.fromEntries(FIELD.map((p) => [p.index, byTheRule(p.index10, p.set)]));
  expect(second).toEqual(BY_HAND);
  const order = [...FIELD].sort((x, y) => byTheRule(x.index10, x.set) - byTheRule(y.index10, y.set)).map((p) => p.index);
  expect([order.slice(0, 2), order.slice(2, 4), order.slice(4)].map((g) => g.sort())).toEqual(RIGHT_FLIGHTS);
});

describe("a net medal at course A, no course named on the tournament", () => {
  it("one course ticked: the flights go by the Course Handicaps its cards are scored on", async () => {
    const t = await medal();
    expect(await madeAgain(t)).toEqual(RIGHT_FLIGHTS);
    expect(await strokes(t)).toEqual(BY_HAND);
  });

  it("a second course ticked: Round 1 stays at A with the same strokes", async () => {
    const t = await medal();
    expect(await setEventCourses([f.a, f.b])).toEqual({ ok: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).courseId, "fixture: none named on the tournament").toBeNull();
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.round } })).courseId, "Round 1 keeps the course it had").toBe(f.a);
    expect(await strokes(t)).toEqual(BY_HAND);
  });

  it("a second course ticked: the flights are the ones Round 1's handicaps make", async () => {
    const t = await medal();
    expect(await setEventCourses([f.a, f.b])).toEqual({ ok: true });
    expect(await madeAgain(t), "20.6 off A White is 22, not 21").toEqual(RIGHT_FLIGHTS);
  });

  it("a second course ticked and White named as the tournament's tees: the same flights", async () => {
    const t = await medal();
    expect(await setEventCourses([f.a, f.b])).toEqual({ ok: true });
    expect(await setEventDefaultTee(f.aWhite)).toEqual({ ok: true });
    expect(await madeAgain(t)).toEqual(RIGHT_FLIGHTS);
  });
});
