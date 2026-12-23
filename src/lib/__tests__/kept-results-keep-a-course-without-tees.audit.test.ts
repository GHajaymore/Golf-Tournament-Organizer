import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (round E, the tees group): D19-29-FOR-21 "29 strokes given instead of 21 after a
 * course change", on real rows, through the presses a secretary makes.
 *
 * The tournament's own course has a card and NO tees (typed into the library that way). A second course, with tees, is
 * ticked. The first course's card is corrected and "Keep those results" pressed: the old card is copied onto the
 * tournament and its link to the course is cut. A round that names no course then has no course its tees can be looked
 * for at, and the second course's sets come through (`teeForPlay` with no course lets any set by): the set somebody
 * chose there, or its first rated one. Priced against the first course's par 71, which is not where they are.
 * Found by the Principal Engineer, 19 Dec (pe-review-course-corrections, 2(a)), with a second door needing no scores: a
 * typed card, its only course without tees, a second course with tees ticked (`roundsKeepTheOnlyCourse` keeps "the set in
 * use", and there is none).
 *
 * THE RIGHT ANSWER: the round is played on the first course's card, at the first course, and the club holds no rating
 * for it. With no Course Rating and Slope there is nothing to convert with, so the Handicap Index is played as it is
 * (Rules of Handicapping 6.1 needs both; the app's rule, docs/claude/handicaps-and-tees.md, "a course with no rated set
 * gives the Handicap Index unconverted"): 20.6 at 100% is 21. The wrong answers, by hand on the card's par 71:
 *   off the second course's Blue  74.9 / 137: 2822.2 / 113 = 24.975; + 3.9 = 28.875  ->  29
 *   off the second course's White 72.9 / 131: 2698.6 / 113 = 23.881; + 1.9 = 25.781  ->  26
 * The second course's sets are par 72 (its own card), not 71: the app prices them against the card's par 71 (GP-1a),
 * which gives 29 and 26. Against the sets' own par 72 they would be 28 (27.875) and 25 (24.781): a red printing 28 or
 * 25 is the same fault, not a new one.
 *
 * And the member's record: a round at a course with no rating is counted out (Rule 5.1 needs the rating of the tees
 * played), as `unrated-tee`, the reason the panel names. After the press it was rated off the Blue at a course nobody
 * played: a 90 is 113 / 137 x (90 - 74.9) = 12.45, 12.5.
 *
 * Rows are this file's, under `zz-kept-no-tees`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/kept-results-keep-a-course-without-tees.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveClubCourse, setEventCourses, setEventDefaultTee } = await import("@/app/actions/courses");
const { loadEventState } = await import("@/lib/services/tournament");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");
const { memberHandicapRecord } = await import("@/lib/services/handicap-record");

const prisma = new PrismaClient();
const TAG = "zz-kept-no-tees";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

/** The first course's card, zz Ardmore's: par 71. */
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);
/** The card put right: holes 1 and 2 swapped, the same par 71. It scores differently and moves no Course Handicap. */
const CORRECTED = [5, 4, ...PARS.slice(2)];
const YARDS = new Array<number>(18).fill(380);
/** The second course's own card, par 72. */
const PAR_72 = new Array<number>(18).fill(4);

const BARE_INDEX = 21;
const OFF_THEIR_BLUE = byTheRule(206, 749, 137, CARD_PAR);
const OFF_THEIR_WHITE = byTheRule(206, 729, 131, CARD_PAR);

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface Made {
  event: string;
  first: string;
  firstName: string;
  second: string;
  blue: string;
  one: string;
  two: string;
  player: string;
}

/**
 * The first course with a card and no tees; the second with White 72.9 / 131 first and Blue 74.9 / 137 second. A
 * two-round medal, the golfer 20.6. `typedCard`: the tournament has the first course's card typed onto it and names no
 * course (the second door); otherwise the first course is the tournament's own.
 */
async function weekend(over: { typedCard?: boolean } = {}): Promise<Made> {
  made += 1;
  const firstName = `${TAG} first links ${made}`;
  const first = await prisma.course.create({
    data: { organizationId: f.org, name: firstName, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
  const second = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${TAG} second links ${made}`, city: "",
      pars: JSON.stringify(PAR_72), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  await prisma.tee.create({ data: { courseId: second.id, name: `${TAG} White`, courseRating: 72.9, slopeRating: 131, par: 72, position: 0 } });
  const blue = await prisma.tee.create({ data: { courseId: second.id, name: `${TAG} Blue`, courseRating: 74.9, slopeRating: 137, par: 72, position: 1 } });
  const ownCard = over.typedCard
    ? { course: `${TAG} typed links`, customPars: JSON.stringify(PARS), customYards: JSON.stringify(YARDS), customStrokeIndex: JSON.stringify(SI) }
    : { courseId: first.id };
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), teePolicy: "own", ...ownCard,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: first.id } });
  const round = (position: number) =>
    prisma.stage.create({
      data: { eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, nine: "full" },
    });
  const one = await round(0);
  const two = await round(1);
  const player = await prisma.player.create({
    data: { eventId: event.id, name: `${TAG} golfer`, email: `${TAG}-golfer-${made}-${RUN}@example.invalid`, seed: 1, status: "confirmed", handicap: 20.6 },
  });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, first: first.id, firstName, second: second.id, blue: blue.id, one: one.id, two: two.id, player: player.id };
}

const strokes = async (t: Made, round: string) => (await loadEventState(t.event))!.strokeHandicapFor(t.player, round);
/** Round 1 played: a 90, and the round frozen at that card, as the save door does. */
async function roundOneIn(t: Made, approved = false) {
  await prisma.scorecard.create({
    data: { eventId: t.event, stageId: t.one, playerId: t.player, strokes: JSON.stringify(new Array(18).fill(5)), ...(approved ? { status: "approved" } : {}) },
  });
  await freezeRoundHandicaps(t.event, t.one);
}
/** The first course's card put right, "Keep those results" answered. */
const keepThose = (t: Made) =>
  saveClubCourse({ id: t.first, name: t.firstName, city: "", pars: CORRECTED, yards: YARDS, strokeIndex: SI, played: "keep-history" });

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the figures, worked by hand", () => {
  it("20.6 is 21 off no rating, 29 off the Blue and 26 off the White on the card's par 71", () => {
    expect(CARD_PAR).toBe(71);
    expect(CORRECTED.reduce((a, b) => a + b, 0)).toBe(CARD_PAR);
    expect([Math.round(20.6), OFF_THEIR_BLUE, OFF_THEIR_WHITE]).toEqual([BARE_INDEX, 29, 26]);
    expect(Math.abs((20.6 * 137) / 113 + (74.9 - 71) - 28.875)).toBeLessThan(0.001);
  });
});

describe("D19-29-FOR-21: 'Keep those results' on a course with no tees, a second course with tees beside it", () => {
  it("the Blue chosen at the second course: Round 2, still to play, keeps 21 (it was given 29)", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    await roundOneIn(t);
    expect([await strokes(t, t.one), await strokes(t, t.two)], "the fixture: both rounds on the bare index before the press").toEqual([BARE_INDEX, BARE_INDEX]);
    const saved = await keepThose(t);
    expect(saved, saved.error).toMatchObject({ ok: true });
    expect(await strokes(t, t.two), `29 is the second course's Blue against the card's par 71 (28 against the set's own par 72): the same fault`).toBe(BARE_INDEX);
  });

  it("CONTROL: Round 1, played, keeps the 21 it froze at", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    await roundOneIn(t);
    expect(await keepThose(t)).toMatchObject({ ok: true });
    expect(await strokes(t, t.one)).toBe(BARE_INDEX);
  });

  it("the member's record counts Round 1 out as 'unrated-tee' before the press and after: no rating was played, never the Blue's 12.5", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    const member = await prisma.member.create({
      data: { organizationId: f.org, name: `${TAG} golfer ${made}`, email: `${TAG}-member-${made}-${RUN}@example.invalid`, handicap: 20.6 },
    });
    await prisma.player.update({ where: { id: t.player }, data: { memberId: member.id } });
    await roundOneIn(t, true);
    // Counted out BY ITS REASON (the Golf Product Lead, 22 Dec, 5): an empty list alone passes on any reason (no card,
    // the wrong format), so the one round is asserted to be skipped as `unrated-tee`, before and after.
    const record = async () => {
      const r = await memberHandicapRecord(f.org, member.id);
      return { differentials: r?.differentials ?? null, unratedTee: r?.skipped["unrated-tee"] ?? null };
    };
    expect(await record(), "the fixture: counted out before the press, for want of a rating").toEqual({ differentials: [], unratedTee: 1 });
    expect(await keepThose(t)).toMatchObject({ ok: true });
    expect(await record()).toEqual({ differentials: [], unratedTee: 1 });
  });

  it("nobody chose any tees: Round 2 keeps 21 (it was given the second course's first set, 26)", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    await roundOneIn(t);
    expect(await strokes(t, t.two), "the fixture").toBe(BARE_INDEX);
    const saved = await keepThose(t);
    expect(saved, saved.error).toMatchObject({ ok: true });
    expect(await strokes(t, t.two), `26 is the second course's White against the card's par 71 (25 against the set's own par 72): the same fault`).toBe(BARE_INDEX);
  });
});

describe("D19-29-FOR-21, the second door: a typed card, its only course with no tees, a second course ticked (no scores)", () => {
  it("Round 1 keeps 21 when the second course is ticked (it was given the second course's first set, 26)", async () => {
    const t = await weekend({ typedCard: true });
    expect(await strokes(t, t.one), "the fixture: the bare index while the first course is the only one").toBe(BARE_INDEX);
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await strokes(t, t.one), `26 is the second course's White against the card's par 71 (25 against the set's own par 72): the same fault`).toBe(BARE_INDEX);
  });
});
