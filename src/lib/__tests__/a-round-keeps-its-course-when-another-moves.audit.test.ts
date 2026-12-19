import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A ROUND THAT NAMES NO COURSE KEEPS THE ONE IT IS PLAYED ON WHEN ANOTHER ROUND MOVES (19 Dec 2026), against real rows.
 *
 * Two medals, one venue on the tournament, no course named on it or on either round. Round 1 goes to a second course. Two venues
 * and no choice between them left Round 2 with no card and the first set in the list, which nobody has rated.
 *
 * By hand, Rules of Handicapping 6.1a, index 20.6 off White 70.1 / 125 on a par 71: 20.6 x 125 / 113 = 22.788, and
 * 70.1 - 71 = -0.9, so 21.888 and 22 strokes. Off the unrated set it is the bare index, 20.6, so 21.
 *
 * Every door that can put a second course on a tournament is pressed, and Round 2 is read afterwards as the board reads it. The
 * rows are this file's own, under `zz-keepcourse`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-keeps-its-course-when-another-moves.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { deleteClubCourse, nameMatchVenue, setEventCourses, setMatchCourse, setStageCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");
const { cloneEvent } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { roundCardLines, roundsMissingCards } = await import("../services/round-card-lines");
const { missingCardsRefusal } = await import("../domain/round-card-status");

const prisma = new PrismaClient();
const TAG = "zz-keepcourse";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

/** In 1/1130ths of a stroke, rounded once, a half upwards: no decimal is added up by the machine. */
const BY_THE_RULE = Math.floor((2 * (206 * 125 + (701 - 710) * 113) + 1130) / (2 * 1130));
const BARE_INDEX = 21;

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const PAR_72 = new Array<number>(18).fill(4);
const INDEX = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
const YARDS = JSON.stringify(new Array(18).fill(380));

const f = {} as { org: string; first: string; second: string };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/** A course whose first set nobody has rated and whose second is rated. */
async function course(name: string, pars: number[], rating: number, slope: number): Promise<string> {
  const c = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: YARDS, strokeIndex: INDEX },
  });
  const par = pars.reduce((a, b) => a + b, 0);
  await prisma.tee.create({ data: { courseId: c.id, name: `${TAG} Gold`, position: 0, courseRating: 0, slopeRating: 0, par } });
  await prisma.tee.create({ data: { courseId: c.id, name: `${TAG} White`, position: 1, courseRating: rating, slopeRating: slope, par } });
  return c.id;
}

interface Made {
  event: string;
  one: string;
  two: string;
  player: string;
  other: string;
}

/** A tournament of its own for one case: two rounds that name no course, one player at 20.6, its secretary looking at it. */
async function tournament(over: { venues?: string[]; event?: Record<string, unknown>; firstIsMatches?: boolean } = {}): Promise<Made> {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), ...over.event,
    },
  });
  for (const courseId of over.venues ?? [f.first]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const round = (position: number, matches: boolean) =>
    prisma.stage.create({
      data: {
        eventId: event.id, position, type: matches ? "Round Robin" : "Stroke Play Round", format: matches ? "Match Play" : "Stroke Play",
        holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: `2031-05-0${position + 3}`, nine: "full",
      },
    });
  const one = await round(0, over.firstIsMatches ?? false);
  const two = await round(1, false);
  const golfer = (n: number) =>
    prisma.player.create({
      data: { eventId: event.id, name: `${TAG} golfer ${n}`, email: `${TAG}-g${n}-${made}-${RUN}@example.invalid`, seed: n, status: "confirmed", handicap: 20.6 },
    });
  const player = await golfer(1);
  const other = await golfer(2);
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, one: one.id, two: two.id, player: player.id, other: other.id };
}

const match = async (t: Made) => {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  return prisma.match.create({ data: { eventId: t.event, stageId: t.one, groupId: group.id, round: 1, playerAId: t.player, playerBId: t.other, holes: "[]" } });
};
const strokes = async (t: Made) => (await loadEventState(t.event))!.strokeHandicapFor(t.player, t.two);
const at = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { courseId: true } })).courseId;
const venues = async (eventId: string) => (await prisma.eventCourse.findMany({ where: { eventId }, select: { courseId: true } })).map((v) => v.courseId).sort();
const statusOf = async (t: Made) => (await roundCardLines(t.event)).find((l) => l.stageId === t.two)?.status;
const both = () => [f.first, f.second].sort();

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  f.first = await course("first links", PAR_71, 70.1, 125);
  f.second = await course("second links", PAR_72, 72.9, 131);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the fault: two courses and a round that names neither", () => {
  it("the fixture is the worked example", () => {
    expect([PAR_71, PAR_72].map((p) => p.reduce((a, b) => a + b, 0))).toEqual([71, 72]);
    expect(BY_THE_RULE).toBe(22);
    expect(Math.round(20.6)).toBe(BARE_INDEX);
  });

  it("one course gives 22; the same rounds with a second beside it, written as the old press left them, give 21", async () => {
    expect(await strokes(await tournament())).toBe(BY_THE_RULE);
    const broken = await tournament({ venues: [f.first, f.second] });
    await prisma.stage.update({ where: { id: broken.one }, data: { courseId: f.second } });
    expect(await strokes(broken)).toBe(BARE_INDEX);
  });

  it("and the set-up check now says so, in words an organizer can act on, where it said the round was ready", async () => {
    const broken = await tournament({ venues: [f.first, f.second] });
    await prisma.stage.update({ where: { id: broken.one }, data: { courseId: f.second } });
    expect(await statusOf(broken)).toBe("missing");
    const said = missingCardsRefusal(await roundsMissingCards(broken.event));
    expect(said).toBe("Round 2 has no course, and the tournament has more than one. Choose its course on Rounds & formats before publishing.");
    // Choosing it is the cure, and the strokes are right again.
    expect(await setStageCourse(broken.two, f.first)).toMatchObject({ ok: true });
    expect(await roundsMissingCards(broken.event)).toEqual([]);
    expect(await strokes(broken)).toBe(BY_THE_RULE);
  });

  it("a tournament already in that state is not altered by a press on another round: which course it was is not ours to guess", async () => {
    const broken = await tournament({ venues: [f.first, f.second] });
    expect(await setStageCourse(broken.one, f.second)).toMatchObject({ ok: true });
    expect(await at(broken.two)).toBeNull();
  });
});

describe("a second course is added, and Round 2 stays where it was", () => {
  const doors: [string, boolean, (t: Made) => Promise<{ ok: boolean; error?: string }>][] = [
    ["Round 1 moved on Score entry", false, (t) => setStageCourse(t.one, f.second)],
    ["Round 1 moved on Rounds & formats", false, (t) => saveRound(t.one, { course: { courseId: f.second } })],
    ["the second course ticked on the tournament", false, () => setEventCourses([f.first, f.second])],
    ["a match of Round 1 put at the second course", true, async (t) => setMatchCourse((await match(t)).id, f.second)],
    ["a match of Round 1 said to have been played there", true, async (t) => nameMatchVenue((await match(t)).id, { courseId: f.second })],
  ];

  it.each(doors)("%s", async (_door, firstIsMatches, press) => {
    const t = await tournament({ firstIsMatches });
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await press(t)).toMatchObject({ ok: true });
    // The press did what it was for, so a press that did nothing is not a pass.
    expect(await venues(t.event)).toEqual(both());
    expect(await at(t.two)).toBe(f.first);
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await statusOf(t)).toBe("ready");
  });

  it("the round that moved is at the second course, not pinned with the rest", async () => {
    const t = await tournament();
    expect(await setStageCourse(t.one, f.second)).toMatchObject({ ok: true });
    expect(await at(t.one)).toBe(f.second);
  });

  it.each(["live", "completed"])("CONTROL: a round already played keeps its strokes through it (the other is moved while %s)", async (status) => {
    const t = await tournament({ event: { status: "live" } });
    await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.two, playerId: t.player, strokes: JSON.stringify(new Array(18).fill(5)) } });
    if (status === "completed") await prisma.event.update({ where: { id: t.event }, data: { status } });
    const answer = await setStageCourse(t.one, f.second);
    // A completed tournament is closed to the press; then nothing at all is written.
    expect(answer.ok).toBe(status === "live");
    expect(await venues(t.event)).toEqual(status === "live" ? both() : [f.first]);
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });
});

describe("CONTROLS: a round that has another answer is not written on", () => {
  it("the tournament names its course: the round goes on following it", async () => {
    const t = await tournament({ event: { courseId: f.first } });
    expect(await setStageCourse(t.one, f.second)).toMatchObject({ ok: true });
    expect(await at(t.two)).toBeNull();
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });

  it("a card typed onto the tournament is read before its only venue, so that card stays", async () => {
    const t = await tournament({ event: { customPars: JSON.stringify(PAR_72), customYards: YARDS, customStrokeIndex: INDEX } });
    expect(await setStageCourse(t.one, f.second)).toMatchObject({ ok: true });
    expect(await at(t.two)).toBeNull();
    expect(await statusOf(t)).toBe("ready");
  });

  it("players choose the course: each match says where it was played", async () => {
    const t = await tournament({ event: { courseMode: "open" } });
    expect(await setEventCourses([f.first, f.second])).toMatchObject({ ok: true });
    expect(await at(t.two)).toBeNull();
  });

  it("one course ticked in place of the other: the rounds follow the organizer's choice", async () => {
    const t = await tournament();
    expect(await setEventCourses([f.second])).toMatchObject({ ok: true });
    expect([await venues(t.event), await at(t.one), await at(t.two)]).toEqual([[f.second], null, null]);
  });

  it("the course it already has, chosen by name for one round, adds nothing to the other", async () => {
    const t = await tournament();
    expect(await setStageCourse(t.one, f.first)).toMatchObject({ ok: true });
    expect(await at(t.two)).toBeNull();
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });
});

describe("the other ways a course leaves or is copied", () => {
  it("copy last event: each round of the copy is at the course it was at", async () => {
    const t = await tournament();
    expect(await setStageCourse(t.one, f.second)).toMatchObject({ ok: true });
    const name = `${TAG} copied ${RUN}`;
    expect(await cloneEvent(t.event, name)).toMatchObject({ ok: true });
    const copy = await prisma.event.findFirstOrThrow({ where: { name }, include: { stages: { orderBy: { position: "asc" } } } });
    expect(copy.stages.map((s) => s.courseId)).toEqual([f.second, f.first]);
    expect(await venues(copy.id)).toEqual(both());
  });

  it("the only course deleted from the club's library: the tournament keeps its card", async () => {
    const t = await tournament();
    const gone = await course("closing links", PAR_71, 70.1, 125);
    await prisma.eventCourse.deleteMany({ where: { eventId: t.event } });
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: gone } });
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    const kept = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { customPars: true, customStrokeIndex: true } });
    expect(kept).toEqual({ customPars: JSON.stringify(PAR_71), customStrokeIndex: INDEX });
    expect(await statusOf(t)).toBe("ready");
  });

  it("a course a match was played on is not deleted from under it; unplayed, it goes", async () => {
    const t = await tournament({ firstIsMatches: true });
    const gone = await course("match links", PAR_72, 72.9, 131);
    const m = await match(t);
    expect(await setMatchCourse(m.id, gone)).toMatchObject({ ok: true });
    await prisma.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]) } });
    const refused = await deleteClubCourse(gone);
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("was played here");
    expect(await prisma.course.count({ where: { id: gone } })).toBe(1);
    await prisma.match.update({ where: { id: m.id }, data: { holes: "[]" } });
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
  });
});
