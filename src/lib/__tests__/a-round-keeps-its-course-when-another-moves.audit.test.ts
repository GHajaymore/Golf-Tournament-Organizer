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

const { deleteClubCourse, nameMatchVenue, saveClubCourse, setEventCourses, setEventDefaultTee, setMatchCourse, setStageCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");
const { addStage, cloneEvent, publishToPlayers, saveEvent } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { setupRailFor } = await import("../services/tournament-status");
const { roundCardLines, roundsMissingCards } = await import("../services/round-card-lines");
const { missingCardsRefusal } = await import("../domain/round-card-status");
const { venueAsked, writeRoundVenue } = await import("../services/round-venue");
const { EVENT_BUSY_REFUSAL } = await import("../services/round-cards");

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

/** The tournament's own card, typed in: the same par 71 as the first course, so its White gives the same 22. */
const OWN_CARD = { course: "zz typed links", customPars: JSON.stringify(PAR_71), customYards: YARDS, customStrokeIndex: INDEX };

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
const strokes = async (t: Made, round = t.two) => (await loadEventState(t.event))!.strokeHandicapFor(t.player, round);
const at = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { courseId: true } })).courseId;
const teesOf = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeId: true } })).teeId;
const set = async (courseId: string, name: string) => (await prisma.tee.findFirstOrThrow({ where: { courseId, name: `${TAG} ${name}` } })).id;
/** The tees on the tournament itself, and whether the app kept them (true) or a person chose them (false). */
const teesNow = async (t: Made) => {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { defaultTeeId: true, defaultTeeKept: true } });
  return [e.defaultTeeId, e.defaultTeeKept];
};
const ownCard = (eventId: string) => prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { customPars: true, customStrokeIndex: true } });
const fives = (t: Made, stageId: string) =>
  prisma.scorecard.create({ data: { eventId: t.event, stageId, playerId: t.player, strokes: JSON.stringify(new Array(18).fill(5)) } });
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

  // Both are pressed: which of the two a wrong guess would take depends on the order the rows come back in.
  it("a tournament already in that state is not altered by a press on another round: which course it was is not ours to guess", async () => {
    for (const pressed of both()) {
      const broken = await tournament({ venues: [f.first, f.second] });
      expect(await setStageCourse(broken.one, pressed)).toMatchObject({ ok: true });
      expect(await at(broken.one)).toBe(pressed);
      expect(await at(broken.two)).toBeNull();
    }
  });

  it("a round ADDED after the second course has none: it is named, publishing is refused, and choosing its course gives 22", async () => {
    const t = await tournament({ event: { dates: "3 May 2031" } });
    expect(await setEventCourses([f.first, f.second])).toMatchObject({ ok: true });
    const added = await addStage("Stroke Play Round", { count: 1, format: "Stroke Play" });
    expect(added.error).toBeUndefined();
    const three = added.id!;
    // The worked example is at 100%, as the other two rounds are.
    await prisma.stage.update({ where: { id: three }, data: { handicapAllowance: 100, scoringBasis: "net" } });
    expect(await at(three)).toBeNull();
    const words = "Round 3 has no course, and the tournament has more than one. Choose its course on Rounds & formats before publishing.";
    expect(missingCardsRefusal(await roundsMissingCards(t.event))).toBe(words);
    expect(await publishToPlayers(t.event)).toEqual({ ok: false, error: words });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).status).toBe("draft");
    expect(await setStageCourse(three, f.first)).toMatchObject({ ok: true });
    expect(await roundsMissingCards(t.event)).toEqual([]);
    expect(await strokes(t, three)).toBe(BY_THE_RULE);
  });

  it("once published on two courses, a round is not put back to no course, and nothing is stored", async () => {
    const t = await tournament({ venues: [f.first, f.second], event: { status: "live" } });
    await prisma.stage.updateMany({ where: { eventId: t.event }, data: { courseId: f.first } });
    expect(await setStageCourse(t.two, null)).toEqual({
      ok: false,
      error: "Round 2 stays where it is: the tournament has more than one course, so choose this round's by name.",
    });
    expect(await at(t.two)).toBe(f.first);
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });
});

describe("a second course is added, and Round 2 stays where it was", () => {
  /** What is pressed, what Round 1 is, and whether Round 1 itself is what moves. */
  const doors: [string, { firstIsMatches: boolean; moves: boolean }, (t: Made) => Promise<{ ok: boolean; error?: string }>][] = [
    ["Round 1 moved on Score entry", { firstIsMatches: false, moves: true }, (t) => setStageCourse(t.one, f.second)],
    ["Round 1 moved on Rounds & formats", { firstIsMatches: false, moves: true }, (t) => saveRound(t.one, { course: { courseId: f.second } })],
    ["the second course ticked on the tournament", { firstIsMatches: false, moves: false }, () => setEventCourses([f.first, f.second])],
    ["a match of Round 1 put at the second course", { firstIsMatches: true, moves: false }, async (t) => setMatchCourse((await match(t)).id, f.second)],
    ["a match of Round 1 said to have been played there", { firstIsMatches: true, moves: false }, async (t) => nameMatchVenue((await match(t)).id, { courseId: f.second })],
  ];

  it.each(doors)("%s", async (_door, { firstIsMatches, moves }, press) => {
    const t = await tournament({ firstIsMatches });
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await press(t)).toMatchObject({ ok: true });
    // The press did what it was for, so a press that did nothing is not a pass.
    expect(await venues(t.event)).toEqual(both());
    expect(await at(t.two)).toBe(f.first);
    // Round 1 as well, unless it is what moved: a match names its own course, and the others in its round read the round's.
    expect(await at(t.one)).toBe(moves ? f.second : f.first);
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await statusOf(t)).toBe("ready");
  });

  it.each(doors)("with a card typed onto the tournament: %s", async (_door, { firstIsMatches, moves }, press) => {
    // That card is read before the only course, so the course is not written: it would change the card. The tees came from the
    // course, and with sets at two of them the first in the list was taken: the bare index again. They are kept once, on the
    // tournament, and on no round: a round's own set is read first, and would stand in front of the tees chosen next.
    const t = await tournament({ firstIsMatches, event: OWN_CARD });
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await press(t)).toMatchObject({ ok: true });
    expect(await venues(t.event)).toEqual(both());
    expect([await at(t.two), await teesOf(t.two)]).toEqual([null, null]);
    expect([await at(t.one), await teesOf(t.one)]).toEqual([moves ? f.second : null, null]);
    expect(await teesNow(t)).toEqual([await set(f.first, "White"), true]);
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await statusOf(t)).toBe("ready");
  });

  it("par with no stroke index is not a card: the round was reading the course, and keeps it", async () => {
    const t = await tournament({ event: { customPars: JSON.stringify(PAR_71) } });
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await setEventCourses([f.first, f.second])).toMatchObject({ ok: true });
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

describe("a save that was waiting does not take the course or the tees off again", () => {
  /** Round 2's nine is being saved; before it has the lock, a colleague moves Round 1 to the second course. */
  const waited = async (t: Made, between: () => Promise<unknown>, courseId: string | null = null) => {
    const round = await prisma.stage.findUniqueOrThrow({ where: { id: t.two } });
    const venue = await venueAsked(prisma, { eventId: t.event, organizationId: f.org }, round, { courseId, nine: "back" });
    if (!venue.ok) throw new Error(venue.error);
    await between();
    return prisma.$transaction((tx) => writeRoundVenue(tx, t.event, t.two, venue));
  };

  it("the course: refused in words, and the course the colleague's press wrote is still there", async () => {
    const t = await tournament();
    expect(await waited(t, () => setStageCourse(t.one, f.second))).toEqual({ ok: false, error: EVENT_BUSY_REFUSAL });
    expect(await prisma.stage.findUniqueOrThrow({ where: { id: t.two }, select: { courseId: true, nine: true } })).toEqual({ courseId: f.first, nine: "full" });
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });

  it("the tees: a colleague chose the round's own while the save of its nine waited", async () => {
    const t = await tournament();
    expect(await setStageCourse(t.two, f.first)).toMatchObject({ ok: true });
    const white = await set(f.first, "White");
    const chosen = () => setStageCourse(t.two, f.first, undefined, false, white);
    expect(await waited(t, chosen, f.first)).toEqual({ ok: false, error: EVENT_BUSY_REFUSAL });
    expect(await prisma.stage.findUniqueOrThrow({ where: { id: t.two }, select: { teeId: true, nine: true } })).toEqual({ teeId: white, nine: "full" });
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });

  it("CONTROL: nothing pressed meanwhile, and the save is kept", async () => {
    const t = await tournament();
    expect(await waited(t, async () => {})).toBeNull();
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.two } })).nine).toBe("back");
  });
});

describe("CONTROLS: a round that has another answer is not written on", () => {
  it("the tournament names its course: the round goes on following it", async () => {
    const t = await tournament({ event: { courseId: f.first } });
    expect(await setStageCourse(t.one, f.second)).toMatchObject({ ok: true });
    expect(await at(t.two)).toBeNull();
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });

  it("a card typed onto the tournament, and its tees chosen: nothing is written on the round, which finds them as it did", async () => {
    // Gold is nobody's rating, so the committee that chose it plays off the bare index, with one course or with two.
    const gold = await set(f.first, "Gold");
    const t = await tournament({ event: { ...OWN_CARD, defaultTeeId: gold } });
    expect(await strokes(t)).toBe(BARE_INDEX);
    expect(await setStageCourse(t.one, f.second)).toMatchObject({ ok: true });
    expect([await at(t.two), await teesOf(t.two)]).toEqual([null, null]);
    expect(await teesNow(t)).toEqual([gold, false]);
    expect(await strokes(t)).toBe(BARE_INDEX);
  });

  it("a card typed onto the tournament, and one course ticked in place of the other: no round is left on the old one's tees", async () => {
    const t = await tournament({ event: OWN_CARD });
    expect(await setEventCourses([f.second])).toMatchObject({ ok: true });
    expect([await venues(t.event), await teesOf(t.one), await teesOf(t.two)]).toEqual([[f.second], null, null]);
    // The second course's White, 72.9 / 131, against the tournament's own par 71: 23.881 + 1.9 = 25.781, and 26.
    expect(await strokes(t)).toBe(26);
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

/**
 * THE SET THE APP KEPT IS NOBODY'S CHOICE, AND A CHOICE MADE LATER TAKES ITS PLACE (19 Dec 2026, QA's condition 1). It was written
 * on each round, and a round's own set is read first: Blue chosen afterwards on Event details was stored, and the field played off
 * White. By hand at a par 71: Blue 72.4 / 133 is 20.6 x 133 / 113 = 24.246, and 72.4 - 71 = 1.4, so 25.646 and 26; White is 22.
 */
describe("the tees of a tournament with its own card, once it has a second course", () => {
  const BLUE = Math.floor((2 * (206 * 133 + (724 - 710) * 113) + 1130) / (2 * 1130));
  const CHOOSE = "Choose the tees first. Handicaps are worked from the tees played.";
  /** A course with Gold, White and a second rated set, so there is a choice of tees to make. */
  const withBlue = async (name: string) => {
    const id = await course(name, PAR_71, 70.1, 125);
    const blue = await prisma.tee.create({ data: { courseId: id, name: `${TAG} Blue`, position: 2, courseRating: 72.4, slopeRating: 133, par: 71 } });
    return { id, blue: blue.id, white: await set(id, "White") };
  };
  const refusal = async (t: Made) => (await setupRailFor(t.event))!.launch.refusal;

  it("Blue chosen on Event details after the second course was ticked: every round is played off Blue", async () => {
    expect(BLUE).toBe(26);
    const home = await withBlue("condition links");
    const t = await tournament({ venues: [home.id], event: OWN_CARD });
    expect(await setEventCourses([home.id, f.second])).toEqual({ ok: true });
    expect(await teesNow(t)).toEqual([home.white, true]);
    expect([await strokes(t, t.one), await strokes(t)]).toEqual([BY_THE_RULE, BY_THE_RULE]);
    expect(await setEventDefaultTee(home.blue)).toEqual({ ok: true });
    expect(await teesNow(t)).toEqual([home.blue, false]);
    expect([await strokes(t, t.one), await strokes(t)]).toEqual([BLUE, BLUE]);
  });

  it("a round whose own tees somebody chose keeps them, and the rest take the new choice", async () => {
    const home = await withBlue("round tees links");
    const t = await tournament({ venues: [home.id], event: OWN_CARD });
    expect(await setStageCourse(t.two, home.id, undefined, false, home.white)).toMatchObject({ ok: true });
    expect(await setEventCourses([home.id, f.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(home.blue)).toEqual({ ok: true });
    expect([await strokes(t, t.one), await strokes(t)]).toEqual([BLUE, BY_THE_RULE]);
  });

  it("a round ADDED after the second course is played off the same set as the others, then off the one chosen", async () => {
    const home = await withBlue("later links");
    const t = await tournament({ venues: [home.id], event: OWN_CARD });
    expect(await setEventCourses([home.id, f.second])).toEqual({ ok: true });
    const added = await addStage("Stroke Play Round", { count: 1, format: "Stroke Play" });
    expect(added.error).toBeUndefined();
    const three = added.id!;
    // The worked example is at 100%, as the other two rounds are.
    await prisma.stage.update({ where: { id: three }, data: { handicapAllowance: 100, scoringBasis: "net" } });
    expect(await teesOf(three)).toBeNull();
    expect(await strokes(t, three)).toBe(BY_THE_RULE);
    expect(await setEventDefaultTee(home.blue)).toEqual({ ok: true });
    expect(await strokes(t, three)).toBe(BLUE);
  });

  it("ticked, and unticked again: nobody has chosen the tees yet, so publishing still asks, and the strokes have not moved", async () => {
    const home = await withBlue("publish links");
    const t = await tournament({ venues: [home.id], event: { ...OWN_CARD, dates: "3 May 2031" } });
    // Before, with both ticked, and after it comes off: one answer.
    expect(await refusal(t)).toBe(CHOOSE);
    for (const ticked of [[home.id, f.second], [home.id]]) {
      expect(await setEventCourses(ticked)).toEqual({ ok: true });
      expect(await refusal(t)).toBe(CHOOSE);
      expect(await publishToPlayers(t.event)).toEqual({ ok: false, error: CHOOSE });
      expect([await strokes(t, t.one), await strokes(t)]).toEqual([BY_THE_RULE, BY_THE_RULE]);
    }
    expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).status).toBe("draft");
    // The very set the app had kept, now chosen: that is an answer.
    expect(await setEventDefaultTee(home.white)).toEqual({ ok: true });
    expect(await teesNow(t)).toEqual([home.white, false]);
    expect(await refusal(t)).toBeNull();
  });

  it("tees somebody DID choose are not asked for again by the tick and the untick", async () => {
    const home = await withBlue("chosen links");
    const t = await tournament({ venues: [home.id], event: { ...OWN_CARD, dates: "3 May 2031", defaultTeeId: home.white } });
    for (const ticked of [[home.id, f.second], [home.id]]) {
      expect(await setEventCourses(ticked)).toEqual({ ok: true });
      expect(await teesNow(t)).toEqual([home.white, false]);
      expect(await refusal(t)).toBeNull();
    }
  });

  it("'none chosen' said of a set nobody chose changes nothing: it is still the one played off", async () => {
    const home = await withBlue("none links");
    const t = await tournament({ venues: [home.id], event: OWN_CARD });
    expect(await setEventCourses([home.id, f.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(null)).toEqual({ ok: true });
    expect(await teesNow(t)).toEqual([home.white, true]);
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });

  it("'Keep those results' takes the course off a tournament with a second one: the round still to play keeps its strokes", async () => {
    // The old card is typed onto the tournament and the course it named is let go, so the tees had two courses to be looked for at.
    const home = await withBlue("corrected links");
    const t = await tournament({ venues: [home.id, f.second], event: { courseId: home.id } });
    await fives(t, t.one);
    expect(await strokes(t)).toBe(BY_THE_RULE);
    // The same par, the first two holes put right: a card that scores differently, and no change to any course handicap.
    const corrected = [5, 3, ...PAR_71.slice(2)];
    const saved = await saveClubCourse({
      id: home.id, name: `${TAG} corrected links`, city: "", pars: corrected, yards: new Array(18).fill(380), strokeIndex: JSON.parse(INDEX) as number[], played: "keep-history",
    });
    expect(saved, saved.error).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: JSON.stringify(PAR_71), customStrokeIndex: INDEX });
    expect(await teesNow(t)).toEqual([home.white, true]);
    expect(await strokes(t)).toBe(BY_THE_RULE);
  });
});

/**
 * THE TOURNAMENT'S OWN COURSE IS ALWAYS ONE OF ITS COURSES (19 Dec 2026). Unticked, it was gone from the list and every round that
 * names none was still scored on it. By hand, off the second course's White, 72.9 / 131 on a par 72: 20.6 x 131 / 113 = 23.881, and
 * 72.9 - 72 = 0.9, so 24.781 and 25 strokes. The field was given the first course's 22 with only the second one ticked.
 */
describe("the tournament's own course, taken off the list of courses", () => {
  const OFF_THE_SECOND = Math.floor((2 * (206 * 131 + (729 - 720) * 113) + 1130) / (2 * 1130));
  const STAYS = `${TAG} first links is the tournament’s own course, and every round that names no other is scored on it. Keep ${TAG} first links ticked, or choose another course on Event details first.`;
  const own = async (t: Made) => (await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { courseId: true } })).courseId;
  /** The course chosen on Event details, as that screen sends it: the details first, then the one course the tournament is on. */
  const choose = async (t: Made, courseId: string) => {
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { name: true } });
    const called = (await prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { name: true } })).name;
    expect(await saveEvent({ name, format: "stroke", course: called, courseId, city: "", address: "", playerCountMode: "registration", courseMode: "fixed" })).toMatchObject({ ok: true });
    expect(await setEventCourses([courseId])).toEqual({ ok: true });
  };

  it("the second ticked in its place: refused in words, and choosing it on Event details gives the second course's strokes", async () => {
    expect(OFF_THE_SECOND).toBe(25);
    const t = await tournament({ event: { courseId: f.first } });
    expect(await setEventCourses([f.second])).toEqual({ ok: false, error: STAYS });
    // Nothing is written: the course in the list is still the one the field is scored on.
    expect([await own(t), await venues(t.event)]).toEqual([f.first, [f.first]]);
    expect(await strokes(t)).toBe(BY_THE_RULE);

    await choose(t, f.second);
    expect([await own(t), await venues(t.event)]).toEqual([f.second, [f.second]]);
    expect([await strokes(t, t.one), await strokes(t)]).toEqual([OFF_THE_SECOND, OFF_THE_SECOND]);
  });

  it("one press at a time, either way round: it is the own course that stays, and any other comes off", async () => {
    const t = await tournament({ event: { courseId: f.first } });
    expect(await setEventCourses([])).toEqual({ ok: false, error: STAYS });
    expect(await setEventCourses([f.first, f.second])).toEqual({ ok: true });
    expect(await setEventCourses([f.second])).toEqual({ ok: false, error: STAYS });
    expect(await venues(t.event)).toEqual(both());
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await setEventCourses([f.first])).toEqual({ ok: true });
    expect(await venues(t.event)).toEqual([f.first]);
  });

  it("with a score in, it says which round was played there, and sends nobody to change the course", async () => {
    const t = await tournament({ event: { courseId: f.first } });
    await fives(t, t.two);
    const refused = await setEventCourses([f.second]);
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/^Stroke Play Round was played at .* first links, and its scores are worked out from that card\./);
    expect(refused.error).not.toContain("Event details");
    expect(await venues(t.event)).toEqual([f.first]);
  });

  it("a tournament already in that state is told at its next tick, and choosing the course puts its strokes right", async () => {
    const t = await tournament({ venues: [f.second], event: { courseId: f.first } });
    expect(await setEventCourses([f.second])).toEqual({ ok: false, error: STAYS });
    await choose(t, f.second);
    expect(await strokes(t)).toBe(OFF_THE_SECOND);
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

  it("the only course deleted from the club's library, with a card in: the tournament keeps the card it was scored on", async () => {
    const gone = await course("closing links", PAR_71, 70.1, 125);
    const t = await tournament({ venues: [gone] });
    await fives(t, t.one);
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: JSON.stringify(PAR_71), customStrokeIndex: INDEX });
    expect(await statusOf(t)).toBe("ready");
  });

  it("nobody has played: the deleted course leaves nothing behind, and the next one chosen is the one scored on", async () => {
    // Off the second course's White, 72.9 / 131 on a par 72: 20.6 x 131 / 113 = 23.881, and 72.9 - 72 = 0.9, so 24.781 and 25.
    // Against the deleted par 71 it would be 1.9 over, 25.781, and 26.
    const gone = await course("shut links", PAR_71, 70.1, 125);
    const t = await tournament({ venues: [gone] });
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: "", customStrokeIndex: "" });
    expect(await setEventCourses([f.second])).toMatchObject({ ok: true });
    expect((await roundCardLines(t.event)).map((l) => [l.course, l.status])).toEqual(new Array(2).fill([`${TAG} second links`, "ready"]));
    expect(await strokes(t)).toBe(25);
  });

  it("the course it NAMES deleted with nobody played: no card is left behind, and the next course gives its own strokes", async () => {
    const gone = await course("named links", PAR_71, 70.1, 125);
    const t = await tournament({ venues: [gone], event: { courseId: gone } });
    expect(await strokes(t)).toBe(BY_THE_RULE);
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: "", customStrokeIndex: "" });
    expect(await setEventCourses([f.second])).toMatchObject({ ok: true });
    expect(await strokes(t)).toBe(25);
  });

  it("the course it NAMES deleted with a card in: the tournament keeps the card it was scored on", async () => {
    const gone = await course("named and played links", PAR_71, 70.1, 125);
    const t = await tournament({ venues: [gone], event: { courseId: gone } });
    await fives(t, t.one);
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: JSON.stringify(PAR_71), customStrokeIndex: INDEX });
  });

  it("only a round at ANOTHER course has been played: the deleted one scored nothing, so its card is not kept", async () => {
    const gone = await course("unused links", PAR_71, 70.1, 125);
    const t = await tournament({ venues: [gone, f.second], event: { courseId: gone } });
    expect(await setStageCourse(t.one, f.second)).toMatchObject({ ok: true });
    await fives(t, t.one);
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: "", customStrokeIndex: "" });
    expect(await strokes(t)).toBe(25);
  });

  it("a played tournament with a card of its OWN keeps that card, not the deleted course's", async () => {
    // The typed card is read before the only course, so it is the one the fives were scored on: a different par and index.
    const typed = { customPars: JSON.stringify(PAR_72), customYards: YARDS, customStrokeIndex: JSON.stringify((JSON.parse(INDEX) as number[]).reverse()) };
    const gone = await course("linked links", PAR_71, 70.1, 125);
    const t = await tournament({ venues: [gone], event: typed });
    await fives(t, t.one);
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: typed.customPars, customStrokeIndex: typed.customStrokeIndex });
  });

  it.each(["nothing played", "a card in"])("players choose: no card is put on the tournament, so each match is still asked (%s)", async (played) => {
    const gone = await course(`open links ${played}`, PAR_71, 70.1, 125);
    const t = await tournament({ venues: [gone], event: { courseMode: "open" } });
    if (played === "a card in") await fives(t, t.two);
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
    expect(await ownCard(t.event)).toEqual({ customPars: "", customStrokeIndex: "" });
  });

  it("a course a ROUND OF MATCHES is at is not deleted once one has a result, though nobody returned a card; unplayed, it goes", async () => {
    const gone = await course("round robin links", PAR_72, 72.9, 131);
    const t = await tournament({ firstIsMatches: true });
    const m = await match(t);
    expect(await setStageCourse(t.one, gone)).toMatchObject({ ok: true });
    await prisma.match.update({ where: { id: m.id }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]) } });
    expect(await prisma.scorecard.count({ where: { eventId: t.event } })).toBe(0);
    const refused = await deleteClubCourse(gone);
    expect(refused.ok).toBe(false);
    // The round has no name of its own, so it is called by what it is.
    expect(refused.error).toMatch(/^Round Robin of .* was played here, and its scores are worked out from this card\./);
    expect(await at(t.one)).toBe(gone);
    await prisma.match.update({ where: { id: m.id }, data: { holes: "[]" } });
    expect(await deleteClubCourse(gone)).toMatchObject({ ok: true });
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
