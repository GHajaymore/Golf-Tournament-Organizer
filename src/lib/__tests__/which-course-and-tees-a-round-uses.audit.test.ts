import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * WHICH COURSE AND TEES A ROUND USES, after the combinations real clubs press (the Negative Tester, 19 Dec 2026), on real rows.
 *
 * Every case presses the real server action and then reads the round's card and its strokes as the board reads them. What is
 * asserted is the RIGHT answer, so a fault is a red test. Scores go in through `saveScorecard`, so a round is frozen as it is
 * in life; a row written straight into the table is not.
 *
 * BY HAND, Rules of Handicapping 6.1a, index 20.6: index x slope / 113 + (Course Rating - par), rounded once.
 *   first links, White 70.1 / 125, par 71    22.788 - 0.9 = 21.888   22
 *   first links, Blue 72.4 / 133, par 71     24.246 + 1.4 = 25.646   26
 *   second links, White 72.9 / 131, par 72   23.881 + 0.9 = 24.781   25
 *   second's White against a par 71 card     23.881 + 1.9 = 25.781   26
 *   first's White against a par 72 card      22.788 - 1.9 = 20.888   21
 *   an unrated set, or none                  20.6                    21
 *   nine holes of the first links            11.394 + 35.05 - 35.5 = 10.944   11, and a bare half index 10
 *
 * The rows are this file's own, under `zz-whichcourse`, deleted in a `finally`.
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { deleteClubCourse, deleteTee, saveClubCourse, setEventCourses, setEventDefaultTee, setStageCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");
const { addStage, clearRoundScores, cloneEvent, openCorrection, publishToPlayers, saveCustomCourse, saveEvent, saveMatchScorecard, saveScorecard } =
  await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { roundCardLines } = await import("../services/round-card-lines");

const prisma = new PrismaClient();
const TAG = "zz-whichcourse";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const FIRST = 22;
const FIRST_BLUE = 26;
const SECOND = 25;
const BARE = 21;

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const PAR_72 = new Array<number>(18).fill(4);
/** The first links with its 4th corrected to a par 5: 72. */
const CORRECTED = PAR_71.map((p, i) => (i === 3 ? 5 : p));
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const INDEX = JSON.stringify(ONE_TO_18);
const LENGTHS = new Array<number>(18).fill(380);
const YARDS = JSON.stringify(LENGTHS);
const FIVES = new Array<number>(18).fill(5);
const OWN_CARD = { course: "zz typed links", customPars: JSON.stringify(PAR_71), customYards: YARDS, customStrokeIndex: INDEX };

const f = {} as { org: string; first: string; second: string; third: string };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);

const tee = async (courseId: string, name: string, position: number, courseRating: number, slopeRating: number, par: number) =>
  (await prisma.tee.create({ data: { courseId, name: `${TAG} ${name}`, position, courseRating, slopeRating, par } })).id;

/** A course whose first set nobody has rated, then White, then whatever else a case adds. */
async function course(name: string, pars: number[], rating: number, slope: number): Promise<string> {
  const c = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: YARDS, strokeIndex: INDEX },
  });
  await tee(c.id, "Gold", 0, 0, 0, total(pars));
  await tee(c.id, "White", 1, rating, slope, total(pars));
  return c.id;
}
/** A course of one case's own, so deleting or correcting it touches no other. */
const fresh = (name: string) => course(`${name} ${made}`, PAR_71, 70.1, 125);

interface Made {
  event: string;
  one: string;
  two: string;
  player: string;
  other: string;
}

async function tournament(
  over: { venues?: string[]; event?: Record<string, unknown>; one?: Record<string, unknown>; two?: Record<string, unknown>; firstIsMatches?: boolean; secondIsMatches?: boolean } = {},
): Promise<Made> {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "live", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), ...over.event,
    },
  });
  for (const courseId of over.venues ?? [f.first]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const round = (position: number, matches: boolean, more: Record<string, unknown> = {}) =>
    prisma.stage.create({
      data: {
        eventId: event.id, position, type: matches ? "Round Robin" : "Stroke Play Round", format: matches ? "Match Play" : "Stroke Play",
        holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: `2031-05-0${position + 3}`, nine: "full", ...more,
      },
    });
  const one = await round(0, over.firstIsMatches ?? false, over.one);
  const two = await round(1, over.secondIsMatches ?? false, over.two);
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

const match = async (t: Made, stageId = t.one) => {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  return (await prisma.match.create({ data: { eventId: t.event, stageId, groupId: group.id, round: 1, playerAId: t.player, playerBId: t.other, holes: "[]" } })).id;
};

/** An action's answer, a thrown refusal being a refusal too. */
async function press(act: () => Promise<{ ok?: boolean; error?: string }>): Promise<{ ok: boolean; error: string }> {
  try {
    const r = await act();
    return { ok: r.ok ?? !r.error, error: r.error ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Both players' cards returned, as Score entry saves them. */
async function play(t: Made, stageId: string, holes = 18) {
  for (const p of [t.player, t.other]) {
    expect(await press(() => saveScorecard(stageId, p, FIVES.slice(0, holes)))).toEqual({ ok: true, error: "" });
  }
}

/** What the board reads a round off: the par of its card and the strokes given. */
async function read(t: { event: string; player: string }, stageId: string) {
  const state = (await loadEventState(t.event))!;
  return { par: total(state.strokeCourseFor(stageId).pars), strokes: state.strokeHandicapFor(t.player, stageId) };
}
const readMatch = async (t: Made, matchId: string) => (await loadEventState(t.event))!.matchHandicapFor(t.player, matchId);
const statusOf = async (t: Made, stageId: string) => (await roundCardLines(t.event)).find((l) => l.stageId === stageId)?.status;
const venuesOf = async (eventId: string) => (await prisma.eventCourse.findMany({ where: { eventId }, select: { courseId: true } })).map((v) => v.courseId).sort();
const courseName = async (id: string) => (await prisma.course.findUniqueOrThrow({ where: { id } })).name;

/** Event details saved as the screen sends it: everything as stored, with the one thing changed. */
async function details(t: Made, change: Partial<{ course: string; courseId: string; courseMode: string }>) {
  const e = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
  return press(() =>
    saveEvent({
      name: e.name, format: e.format, course: e.course, courseId: e.courseId ?? "", city: e.city, address: e.address,
      playerCountMode: e.playerCountMode, courseMode: e.courseMode, ...change,
    }),
  );
}
const correction = (scope: string) => press(() => openCorrection(scope, "The course was set wrongly by the committee"));

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
  f.first = await course("first links", PAR_71, 70.1, 125);
  f.second = await course("second links", PAR_72, 72.9, 131);
  f.third = await course("third links", PAR_72, 72.9, 131);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the control", () => {
  it("the fixture gives the strokes worked by hand, before a card is in and after", async () => {
    const t = await tournament();
    expect(await read(t, t.one)).toEqual({ par: 71, strokes: FIRST });
    await play(t, t.one);
    expect(await read(t, t.one)).toEqual({ par: 71, strokes: FIRST });
    const away = await tournament({ venues: [f.first, f.second], two: { courseId: f.second } });
    expect(await read(away, away.two)).toEqual({ par: 72, strokes: SECOND });
  });
});

describe("(a) Event details changes the tournament's own course with scores in", () => {
  const own = async () => ({ courseId: f.first, course: await courseName(f.first) });

  it("a round that has been played stays on the card it was played on, through a committee correction", async () => {
    const t = await tournament({ event: await own() });
    await play(t, t.one);
    // Locked by publishing: refused, and nothing moves.
    expect((await details(t, { courseId: f.second, course: await courseName(f.second) })).ok).toBe(false);
    expect(await read(t, t.one)).toEqual({ par: 71, strokes: FIRST });
    const opened = await correction("details");
    const saved = await details(t, { courseId: f.second, course: await courseName(f.second) });
    expect({ opened, saved, played: await read(t, t.one) }).toMatchObject({ played: { par: 71, strokes: FIRST } });
  });

  it("the same where the tournament named no course and was played at its only one", async () => {
    const t = await tournament();
    await play(t, t.one);
    const opened = await correction("details");
    const saved = await details(t, { courseId: f.second, course: await courseName(f.second) });
    expect({ opened, saved, played: await read(t, t.one) }).toMatchObject({ played: { par: 71, strokes: FIRST } });
  });

  it("the same where it is changed to 'players choose', with two courses on the tournament", async () => {
    const t = await tournament({ venues: [f.first, f.second], event: await own(), two: { courseId: f.second } });
    await play(t, t.one);
    const opened = await correction("details");
    const saved = await details(t, { courseMode: "open", courseId: "", course: "" });
    expect({ opened, saved, played: await read(t, t.one) }).toMatchObject({ played: { par: 71, strokes: FIRST } });
  });

  it("the spelling of a typed course's name is put right: the card typed for it stays", async () => {
    const t = await tournament({ event: OWN_CARD });
    await play(t, t.one);
    const opened = await correction("details");
    const saved = await details(t, { course: "zz Typed Links" });
    const now = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { customPars: true } });
    expect({ opened, saved, card: now.customPars }).toMatchObject({ card: JSON.stringify(PAR_71) });
  });
});

describe("(b) a typed card beside the only course, with scores in", () => {
  it("unticking that course does not take the tees from the round still to play", async () => {
    const t = await tournament({ event: OWN_CARD });
    await play(t, t.one);
    expect(await read(t, t.two)).toEqual({ par: 71, strokes: FIRST });
    const untick = await press(() => setEventCourses([]));
    expect({ untick, played: await read(t, t.one), next: await read(t, t.two) }).toMatchObject({
      played: { par: 71, strokes: FIRST }, next: { par: 71, strokes: FIRST },
    });
  });

  it("nor does swapping it for another course price the typed card off that course's tees", async () => {
    const t = await tournament({ event: OWN_CARD });
    await play(t, t.one);
    const swapped = await press(() => setEventCourses([f.second]));
    expect({ swapped, played: await read(t, t.one), next: await read(t, t.two) }).toMatchObject({
      played: { par: 71, strokes: FIRST }, next: { par: 71, strokes: FIRST },
    });
  });
});

describe("(e) a round of matches with two courses and none chosen", () => {
  const two = () => tournament({ venues: [f.first, f.second], firstIsMatches: true, two: { courseId: f.first }, event: { status: "draft" } });

  it("is not published: somebody is asked which course", async () => {
    const t = await two();
    await match(t);
    const published = await press(() => publishToPlayers(t.event));
    expect({ published, status: await statusOf(t, t.one) }).toMatchObject({ published: { ok: false, error: expect.stringContaining("no course") }, status: "missing" });
  });

  it("and its players are given the strokes of one of the two courses, not a bare index", async () => {
    const t = await two();
    const m = await match(t);
    await prisma.event.update({ where: { id: t.event }, data: { status: "live" } });
    const saved = [await press(() => saveMatchScorecard(m, "A", FIVES)), await press(() => saveMatchScorecard(m, "B", FIVES))];
    const given = await readMatch(t, m);
    // Either the card is refused until the course is said, or the strokes are one course's.
    expect({ saved, given, right: saved.every((s) => !s.ok) || [FIRST, SECOND].includes(given) }).toMatchObject({ right: true });
  });
});

describe("(f) a round on the wrong card with scores in", () => {
  it("can be put on the right course by the organizer through at least one screen, without throwing the scores away", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.second } });
    await play(t, t.two);
    const wrong = await read(t, t.two);
    const tried: Record<string, { ok: boolean; error: string; after: { par: number; strokes: number } }> = {};
    const door = async (name: string, act: () => Promise<{ ok?: boolean; error?: string }>) => {
      tried[name] = { ...(await press(act)), after: await read(t, t.two) };
    };
    const white = (await prisma.tee.findFirstOrThrow({ where: { courseId: f.first, name: `${TAG} White` } })).id;
    await door("Score entry", () => setStageCourse(t.two, f.first));
    await door("Rounds & formats", () => saveRound(t.two, { course: { courseId: f.first } }));
    await door("the tournament's tees", () => setEventDefaultTee(white));
    await door("the round, after a correction of Rounds", async () => {
      await correction("rounds");
      return setStageCourse(t.two, f.first);
    });
    await door("the courses ticked", () => setEventCourses([f.first]));
    await door("Event details, after a correction", async () => {
      await correction("details");
      return details(t, { courseId: f.first, course: await courseName(f.first) });
    });
    const righted = Object.values(tried).some((d) => d.after.par === 71 && d.after.strokes === FIRST);
    expect({ wrong, tried, righted }).toMatchObject({ righted: true });
  });

  it("the long way out does work: scores cleared, the course chosen, the cards typed again", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.second } });
    await play(t, t.two);
    // Live, so clearing is a committee correction of the rounds: opened first, as Rounds & formats asks.
    expect(await correction("rounds")).toEqual({ ok: true, error: "" });
    expect(await press(() => clearRoundScores(t.two))).toEqual({ ok: true, error: "" });
    expect(await press(() => setStageCourse(t.two, f.first))).toEqual({ ok: true, error: "" });
    await play(t, t.two);
    expect(await read(t, t.two)).toEqual({ par: 71, strokes: FIRST });
  });
});

describe("a live tournament with more than one course", () => {
  it("a round added to it is not scored until somebody says where it is played", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.first }, two: { courseId: f.second } });
    const added = await addStage("Stroke Play Round", { count: 1, format: "Stroke Play" });
    expect(added.error).toBeUndefined();
    const three = added.id!;
    await prisma.stage.update({ where: { id: three }, data: { handicapAllowance: 100, scoringBasis: "net" } });
    const saved = await press(() => saveScorecard(three, t.player, FIVES));
    const given = await read(t, three);
    expect({ saved, given, right: !saved.ok || (given.par === 71 && given.strokes === FIRST) || (given.par === 72 && given.strokes === SECOND) }).toMatchObject({ right: true });
  });

  it("unticking the course a coming round is at does not leave that round with none", async () => {
    const t = await tournament({ venues: [f.first, f.second, f.third], one: { courseId: f.first }, two: { courseId: f.second } });
    await play(t, t.one);
    const untick = await press(() => setEventCourses([f.first, f.third]));
    expect({ untick, status: await statusOf(t, t.two), next: await read(t, t.two) }).toMatchObject({ status: "ready", next: { par: 72, strokes: SECOND } });
  });

  it("deleting that course from the library does not either", async () => {
    const gone = await course(`leaving links ${made}`, PAR_72, 72.9, 131);
    const t = await tournament({ venues: [f.first, gone, f.third], one: { courseId: f.first }, two: { courseId: gone } });
    await play(t, t.one);
    const deleted = await press(() => deleteClubCourse(gone));
    expect({ deleted, status: await statusOf(t, t.two), next: await read(t, t.two) }).toMatchObject({ status: "ready", next: { par: 72, strokes: SECOND } });
  });

  it("deleting the set the tournament is played from does not move the coming round to another set without a word", async () => {
    const own = await fresh("tee links");
    const blue = await tee(own, "Blue", 2, 72.4, 133, 71);
    const t = await tournament({ venues: [own], event: { courseId: own, course: await courseName(own), defaultTeeId: blue } });
    await play(t, t.one);
    expect(await read(t, t.two)).toEqual({ par: 71, strokes: FIRST_BLUE });
    const deleted = await press(() => deleteTee(blue));
    expect({ deleted, played: await read(t, t.one), next: await read(t, t.two) }).toMatchObject({
      played: { par: 71, strokes: FIRST_BLUE }, next: { par: 71, strokes: FIRST_BLUE },
    });
  });

  it("flights on their own tees, and a round at a course where nobody chose tees for them: publishing asks", async () => {
    const own = await fresh("flight links");
    const blue = await tee(own, "Blue", 2, 72.4, 133, 71);
    const away = await course(`flight away ${made}`, PAR_72, 72.9, 131);
    await tee(away, "Blue", 2, 74.4, 137, 72);
    const t = await tournament({
      venues: [own, away], one: { courseId: own }, two: { courseId: away }, event: { status: "draft", teePolicy: "flight" },
    });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} Championship`, position: 0, teeId: blue } });
    await prisma.player.updateMany({ where: { eventId: t.event }, data: { groupId: flight.id } });
    expect((await read(t, t.one)).strokes).toBe(FIRST_BLUE);
    const published = await press(() => publishToPlayers(t.event));
    expect({ published, away: await read(t, t.two) }).toMatchObject({ published: { ok: false, error: expect.stringMatching(/tee/i) } });
  });
});

describe("a course's card corrected, and 'Keep those results'", () => {
  const corrected = async (id: string) =>
    press(async () => saveClubCourse({ id, name: await courseName(id), city: "", pars: CORRECTED, yards: LENGTHS, strokeIndex: ONE_TO_18, played: "keep-history" }));

  it("the round played keeps the old card, and the round still to play is on the corrected one", async () => {
    const own = await fresh("corrected links");
    const t = await tournament({ venues: [own], event: { courseId: own, course: await courseName(own) } });
    await play(t, t.one);
    expect(await corrected(own)).toEqual({ ok: true, error: "" });
    expect({ played: await read(t, t.one), next: await read(t, t.two) }).toEqual({ played: { par: 71, strokes: FIRST }, next: { par: 72, strokes: BARE } });
  });

  it("next year's copy of that tournament is on the corrected card, not last year's", async () => {
    const own = await fresh("copied links");
    const t = await tournament({ venues: [own], event: { courseId: own, course: await courseName(own) } });
    await play(t, t.one);
    await play(t, t.two);
    expect(await corrected(own)).toEqual({ ok: true, error: "" });
    const name = `${TAG} next year ${RUN}`;
    expect(await press(() => cloneEvent(t.event, name))).toEqual({ ok: true, error: "" });
    const copy = await prisma.event.findFirstOrThrow({ where: { name }, include: { stages: { orderBy: { position: "asc" } } } });
    const pars = (await loadEventState(copy.id))!.strokeCourseFor(copy.stages[0].id).pars;
    expect({ par: total(pars), holeFour: pars[3] }).toEqual({ par: 72, holeFour: 5 });
  });
});

describe("the tournament's own course deleted before anybody has played", () => {
  it("with another course still on the tournament, the deleted card does not stand in front of it, on the other's tees", async () => {
    const gone = await fresh("closing links");
    const t = await tournament({ venues: [gone, f.second], event: { status: "draft", courseId: gone, course: await courseName(gone) } });
    expect(await read(t, t.two)).toEqual({ par: 71, strokes: FIRST });
    expect(await press(() => deleteClubCourse(gone))).toEqual({ ok: true, error: "" });
    expect(await venuesOf(t.event)).toEqual([f.second]);
    expect(await read(t, t.two)).toEqual({ par: 72, strokes: SECOND });
  });
});

describe("Score entry's 'add the course card' box, sent from a screen opened before the card was there", () => {
  const send = () => press(() => saveCustomCourse("zz typed links", "", CORRECTED, LENGTHS, ONE_TO_18));

  it("does not replace the card a round has been scored on", async () => {
    const t = await tournament({ event: OWN_CARD });
    await play(t, t.one);
    const sent = await send();
    expect({ sent, played: await read(t, t.one) }).toMatchObject({ played: { par: 71, strokes: FIRST } });
  });

  it("does not change a completed tournament", async () => {
    const t = await tournament({ event: OWN_CARD });
    await play(t, t.one);
    await play(t, t.two);
    await prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
    const sent = await send();
    expect({ sent, played: await read(t, t.one) }).toMatchObject({ sent: { ok: false }, played: { par: 71, strokes: FIRST } });
  });

  it("does not say it is saved where the tournament's own course is the card read", async () => {
    const t = await tournament({ event: { courseId: f.first, course: await courseName(f.first) } });
    const sent = await send();
    const after = await read(t, t.one);
    expect({ sent, after, right: !sent.ok || after.par === 72 }).toMatchObject({ right: true });
  });
});

describe("nine holes, and matches already played", () => {
  it("a back nine keeps its course and its 11 strokes when a second course is added", async () => {
    const t = await tournament({ two: { holes: 9, nine: "back" } });
    expect(await read(t, t.two)).toEqual({ par: 35, strokes: 11 });
    expect(await press(() => setEventCourses([f.first, f.second]))).toEqual({ ok: true, error: "" });
    expect(await read(t, t.two)).toEqual({ par: 35, strokes: 11 });
  });

  it("a match played keeps its strokes when the round, the tournament's tees or its own course are changed", async () => {
    const own = await fresh("match links");
    const blue = await tee(own, "Blue", 2, 72.4, 133, 71);
    const t = await tournament({ venues: [own], event: { courseId: own, course: await courseName(own) }, firstIsMatches: true });
    const m = await match(t);
    for (const side of ["A", "B"] as const) expect(await press(() => saveMatchScorecard(m, side, FIVES))).toEqual({ ok: true, error: "" });
    expect(await readMatch(t, m)).toBe(FIRST);
    const after: Record<string, unknown> = {};
    const said = async (name: string, act: () => Promise<{ ok?: boolean; error?: string }>) => {
      const r = await press(act);
      after[name] = { strokes: await readMatch(t, m), par: (await read(t, t.one)).par };
      after[`${name}, said`] = r;
    };
    await said("the tournament's tees", () => setEventDefaultTee(blue));
    await said("the round's course", () => setStageCourse(t.one, f.second));
    await correction("details");
    await said("the tournament's course", async () => details(t, { courseId: f.second, course: await courseName(f.second) }));
    expect(after).toMatchObject({
      "the tournament's tees": { strokes: FIRST, par: 71 },
      "the round's course": { strokes: FIRST, par: 71 },
      "the tournament's course": { strokes: FIRST, par: 71 },
    });
  });
});
