import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (round E, the tees group): H13-9 "Ratings typed for a match are not the ones
 * used", on real rows, through the door a scorer presses (`nameMatchVenue`, the venue prompt).
 *
 * The scorer says where the pair played and types the tees: "White", 75.6 / 134. The club already has a set called
 * White at that course, rated 70.1 / 125. The door finds the set by NAME, keeps the stored figures, points the match at
 * them and answers "saved": the figures typed are thrown away, and the match is priced off a rating nobody typed.
 *
 * The cure (PE build note, pe-review-1830-1831 PR 3): a set of that name is reused only when its figures agree with what
 * was typed. Otherwise the door REFUSES, shows both figures and asks for another name. Nothing is written.
 * The Golf Product Lead, 22 Dec (golf-ruling-tees-round-e, 1): the name agrees trimmed and in any case, on both sides,
 * with the Course Rating AND the Slope; the stored set's gender is kept as it is and not asked.
 *
 * By hand, Rules of Handicapping 6.1a, the card's par 71, 100%, Dan 12.4:
 *   off what was typed, 75.6 / 134:  1661.6 / 113 = 14.704; + 4.6 = 19.304  ->  19
 *   off the stored White, 70.1 / 125: 1550.0 / 113 = 13.717; - 0.9 = 12.817 ->  13
 *
 * Rows are this file's, under `zz-typed-tees`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/typed-ratings-for-a-match-are-the-ones-used.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { nameMatchVenue } = await import("@/app/actions/courses");
const { loadEventState } = await import("@/lib/services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-typed-tees";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);
const OFF_WHAT_WAS_TYPED = byTheRule(124, 756, 134, CARD_PAR);
const OFF_THE_STORED_WHITE = byTheRule(124, 701, 125, CARD_PAR);

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface Made {
  event: string;
  course: string;
  white: string;
  match: string;
  dan: string;
}

/**
 * A league night: one round of matches, Dan 12.4 v Eli 20.6, a course in the library with its White 70.1 / 125.
 * `whiteGender`: who the club's White is rated for (the door types none, so it is never asked).
 */
async function night(whiteGender = "any"): Promise<Made> {
  made += 1;
  const course = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${TAG} ardmore ${made}`, city: "",
      pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)),
    },
  });
  const white = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: whiteGender, courseRating: 70.1, slopeRating: 125, par: CARD_PAR, position: 0 } });
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} league ${made} ${RUN}`, status: "live", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"),
    },
  });
  const round = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const golfer = (name: string, index: number, seed: number) =>
    prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email: `${TAG}-${name.toLowerCase()}-${made}-${RUN}@example.invalid`, seed, status: "confirmed", handicap: index, gender: "M" },
    });
  const dan = await golfer("Dan", 12.4, 1);
  const eli = await golfer("Eli", 20.6, 2);
  const flight = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 } });
  const match = await prisma.match.create({ data: { eventId: event.id, stageId: round.id, groupId: flight.id, round: 1, playerAId: dan.id, playerBId: eli.id, holes: "[]" } });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, course: course.id, white: white.id, match: match.id, dan: dan.id };
}

const typed = (t: Made, name: string, courseRating: number, slopeRating: number) =>
  nameMatchVenue(t.match, { courseId: t.course, tee: { name, courseRating, slopeRating } });
const matchRow = (t: Made) => prisma.match.findUniqueOrThrow({ where: { id: t.match }, select: { courseId: true, teeId: true } });
const setsAt = (t: Made) =>
  prisma.tee.findMany({ where: { courseId: t.course }, select: { name: true, courseRating: true, slopeRating: true }, orderBy: { position: "asc" } });
const danPlaysOff = async (t: Made) => (await loadEventState(t.event))!.matchHandicapFor(t.dan, t.match);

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
  it("Dan 12.4 is 19 off 75.6 / 134 and 13 off 70.1 / 125, on a par-71 card", () => {
    expect(CARD_PAR).toBe(71);
    expect([OFF_WHAT_WAS_TYPED, OFF_THE_STORED_WHITE]).toEqual([19, 13]);
    expect(Math.abs((12.4 * 134) / 113 + (75.6 - 71) - 19.304)).toBeLessThan(0.001);
  });
});

describe("H13-9: a set of the same name with other figures is not taken in place of what was typed", () => {
  for (const [title, name, rating, slope] of [
    ["White typed as 75.6 / 134", "White", 75.6, 134],
    ["the same, typed in small letters with spaces round it", "  white ", 75.6, 134],
    ["only the slope differs: 70.1 / 131", "White", 70.1, 131],
    ["only the rating differs: 71.4 / 125", "White", 71.4, 125],
  ] as const) {
    it(`${title}: refused, both sets of figures named, nothing written`, async () => {
      const t = await night();
      const before = await setsAt(t);
      const res = await typed(t, name, rating, slope);
      expect(res.ok, "the door answered saved over figures it did not keep").toBe(false);
      // Both figures in front of the scorer: what was typed and what the club holds under that name.
      for (const figure of [String(rating), String(slope), "70.1", "125"]) expect(res.error ?? "").toContain(figure);
      expect(await matchRow(t)).toEqual({ courseId: null, teeId: null });
      expect(await setsAt(t)).toEqual(before);
    });
  }

  it("and the match is not priced off the stored White while the typed figures are refused", async () => {
    const t = await night();
    await typed(t, "White", 75.6, 134);
    expect((await matchRow(t)).teeId).not.toBe(t.white);
  });

  it("CONTROL: White typed as the club holds it, 70.1 / 125: the set is reused, no second White, Dan 13", async () => {
    const t = await night();
    const res = await typed(t, "White", 70.1, 125);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await matchRow(t)).toEqual({ courseId: t.course, teeId: t.white });
    expect(await setsAt(t)).toEqual([{ name: "White", courseRating: 70.1, slopeRating: 125 }]);
    expect(await danPlaysOff(t)).toBe(OFF_THE_STORED_WHITE);
  });

  it("CONTROL: '  white ' typed as the club holds it, 70.1 / 125: the name is matched trimmed and in any case, the set reused, Dan 13", async () => {
    const t = await night();
    const res = await typed(t, "  white ", 70.1, 125);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await matchRow(t)).toEqual({ courseId: t.course, teeId: t.white });
    expect(await setsAt(t)).toEqual([{ name: "White", courseRating: 70.1, slopeRating: 125 }]);
    expect(await danPlaysOff(t)).toBe(OFF_THE_STORED_WHITE);
  });

  it("CONTROL: the club's White is rated for women, White typed 70.1 / 125: reused, still the women's set, one White (gender is not asked)", async () => {
    const t = await night("women");
    const res = await typed(t, "White", 70.1, 125);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await matchRow(t)).toEqual({ courseId: t.course, teeId: t.white });
    expect(await prisma.tee.findMany({ where: { courseId: t.course }, select: { id: true, name: true, gender: true } })).toEqual([
      { id: t.white, name: "White", gender: "women" },
    ]);
  });

  it("CONTROL: another name, Blue 75.6 / 134: a new set with those figures, the match on it, Dan 19", async () => {
    const t = await night();
    const res = await typed(t, "Blue", 75.6, 134);
    expect(res, res.error).toMatchObject({ ok: true });
    const blue = await prisma.tee.findFirstOrThrow({ where: { courseId: t.course, name: "Blue" } });
    expect([blue.courseRating, blue.slopeRating]).toEqual([75.6, 134]);
    expect(await matchRow(t)).toEqual({ courseId: t.course, teeId: blue.id });
    expect(await danPlaysOff(t)).toBe(OFF_WHAT_WAS_TYPED);
  });
});
