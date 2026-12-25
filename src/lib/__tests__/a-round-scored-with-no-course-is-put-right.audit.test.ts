import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { asShown } from "./as-shown";

/**
 * A ROUND SCORED WITH NO COURSE IS PUT RIGHT (the golf ruling of 19 Dec 2026), on real rows: the organizer's own press, and then
 * what the board, the match and the player's card read.
 *
 * BY HAND, Rules of Handicapping 6.1a: index x slope / 113 + (Course Rating - par), rounded once. Ann 20.6, Ben 10.2.
 *   no course                                  21                 10                  Ann gets 11
 *   first links, White 70.1 / 125, par 71      21.888   22        10.383   10         Ann gets 12
 *   first links, Blue 72.4 / 133, par 71       25.646   26        13.406   13
 *   first links, Red 68.0 / 118, par 71        18.511   19
 *   second links, White 72.9 / 131, par 72     24.781   25        12.725   13         Ann gets 12
 *   second links, Blue 74.4 / 137, par 72      27.375   27        14.766   15
 * Off 24.0, an index she is given after the round, Ann would be 26 at the first White. Cat 15.0: 15.693 is 16 there, 18.289 is 18 at the second.
 *
 * THE MATCH. Ben is one better than Ann on the holes of stroke index 1 to 11 and level on the rest. Given 11 she halves all
 * eighteen. Given 12 she also wins the hole of stroke index 12: 1 up.
 *
 * The rows are this file's own, under `zz-putright`, deleted in a `finally`.
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { chooseCoursePlayed, deleteClubCourse, setEventCourses, setStageCourse } = await import("@/app/actions/courses");
const { addCupMatch, createCupTeams, publishCupLineup, setCupPlayerTeam } = await import("@/app/actions/cup");
const { confirmMatch, openCorrection, saveEvent, saveMatchHoles, saveMatchScorecard, saveScorecard, saveTeamScorecard, setRoundClosed, setRoundHandicapOverride } =
  await import("@/app/actions/tournament");
const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { loadEventState } = await import("../services/tournament");
const { coursesToChoose } = await import("../services/round-course-put-right");
const { roundsToPutRight } = await import("../services/course-not-chosen");
const { courseChosenNotes, sideGamesWorkedAgain } = await import("../services/course-chosen-notes");
const { skinsPotFor } = await import("../services/skins-pot");
const { sidePotOutcomes } = await import("../services/expenses");
const { resolveMatch } = await import("../domain/match");
const { closingTickShown } = await import("../domain/closing-words");
const { ROUND_COURSE_CHOSEN, ROUND_SCORED_WITHOUT } = await import("../domain/course-put-right");
const { openCorrectionOn } = await import("./correction-fixture");

const prisma = new PrismaClient();
const TAG = "zz-putright";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;
const ANN = `${TAG} Ann`;
const BEN = `${TAG} Ben`;

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const PAR_72 = new Array<number>(18).fill(4);
const INDEX = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
const FIVES = new Array<number>(18).fill(5);
/** One better than a card of fives on the holes of stroke index 1 to 11. */
const BETTER_ON_11 = FIVES.map((s, i) => (i < 11 ? s - 1 : s));
const DONE = { ok: true, error: "" };
const REASON = "The course was set wrongly by the committee";
const HAS_ITS_COURSE = "Round 1 already has its course. To change it, clear Round 1's scores first.";

const f = {} as { org: string; first: string; second: string; theirs: string };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);

type TeeSet = [name: string, rating: number, slope: number];
/** A course whose first set nobody has rated, then the sets given. */
async function course(name: string, pars: number[], sets: TeeSet[], organizationId = f.org): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)), strokeIndex: INDEX },
  });
  const gold: TeeSet = ["Gold", 0, 0];
  for (const [position, [set, courseRating, slopeRating]] of [gold, ...sets].entries()) {
    await prisma.tee.create({ data: { courseId: id, name: set, position, courseRating, slopeRating, par: total(pars) } });
  }
  return id;
}
const teeOf = async (courseId: string, name = "White") => (await prisma.tee.findFirstOrThrow({ where: { courseId, name } })).id;

interface Made {
  event: string;
  one: string;
  two: string;
  ann: string;
  ben: string;
}
interface Wanted {
  venues?: string[];
  event?: Record<string, unknown>;
  one?: Record<string, unknown>;
  two?: Record<string, unknown>;
}

async function tournament(want: Wanted = {}): Promise<Made> {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), ...want.event,
    },
  });
  for (const courseId of want.venues ?? []) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const round = (position: number, more: Record<string, unknown> = {}) =>
    prisma.stage.create({
      data: {
        eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100,
        playedOn: `2031-05-0${position + 3}`, nine: "full", ...more,
      },
    });
  const one = await round(0, want.one);
  const two = await round(1, want.two);
  const ann = await golfer(event.id, ANN, 1, 20.6);
  const ben = await golfer(event.id, BEN, 2, 10.2);
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, one: one.id, two: two.id, ann, ben };
}
async function golfer(eventId: string, name: string, seed: number, handicap: number): Promise<string> {
  const email = `${TAG}-g${seed}-${made}-${RUN}@example.invalid`;
  return (await prisma.player.create({ data: { eventId, name, email, seed, status: "confirmed", handicap } })).id;
}

type Answer = { ok: boolean; error: string };
/** An action's answer, a thrown refusal being a refusal too. One card saved on its own is refused in `refused`. */
async function press(act: () => Promise<{ ok?: boolean; error?: string; refused?: string }>): Promise<Answer> {
  try {
    const r = await act();
    const error = r.error ?? r.refused ?? "";
    return { ok: r.ok ?? !error, error };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function play(t: Made, stageId = t.one) {
  for (const p of [t.ann, t.ben]) expect(await press(() => saveScorecard(stageId, p, FIVES)), "fixture: the card is taken").toEqual(DONE);
}
/** Round 1 played with no course on the tournament at all: 21 and 10. */
async function played(want: Wanted = {}): Promise<Made> {
  const t = await tournament(want);
  await play(t);
  expect(await strokes(t), "fixture: the bare indexes").toEqual([21, 10]);
  return t;
}

/** What the board gives Ann and Ben in a round, Round 1 unless another is named. */
async function strokes(t: Made, stageId = t.one) {
  const state = (await loadEventState(t.event))!;
  return [t.ann, t.ben].map((p) => state.strokeHandicapFor(p, stageId));
}
const parOf = async (t: Made, stageId = t.one) => total((await loadEventState(t.event))!.strokeCourseFor(stageId).pars);
const roundOf = (t: Made, stageId = t.one) => prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { courseId: true, teeId: true } });
/** The rounds a line of this kind was written for, in the order they were written. */
const linesOf = async (t: Made, action: string) =>
  (await prisma.auditLog.findMany({ where: { eventId: t.event, action }, orderBy: { createdAt: "asc" }, select: { matchId: true } })).map((l) => l.matchId);

/**
 * A round of matches whose only course has no rated tees, so a match in it is scored off the bare indexes. `rate` then rates them
 * and puts a second course on the tournament, so the round is at neither until somebody chooses.
 */
async function matchRound() {
  const home = await course(`home links ${made}`, PAR_71, [["White", 0, 0]]);
  const t = await tournament({ venues: [home], one: { type: "Round Robin", format: "Match Play" } });
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  const { id } = await prisma.match.create({ data: { eventId: t.event, stageId: t.one, groupId: group.id, round: 1, playerAId: t.ann, playerBId: t.ben, holes: "[]" } });
  const rate = async () => {
    await prisma.tee.updateMany({ where: { courseId: home, name: "White" }, data: { courseRating: 70.1, slopeRating: 125 } });
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
  };
  return { t, id, home, rate };
}
async function scoredMatch(bens = BETTER_ON_11) {
  const m = await matchRound();
  const saved = [await press(() => saveMatchScorecard(m.id, "A", FIVES)), await press(() => saveMatchScorecard(m.id, "B", bens))];
  expect(saved, "fixture: both cards").toEqual([DONE, DONE]);
  await m.rate();
  return m;
}
const matchRow = (id: string) => prisma.match.findUniqueOrThrow({ where: { id } });
/** How the match stands for Ann, off the holes on its row: "1 after 18" is 1 up. */
async function result(id: string): Promise<string> {
  const r = resolveMatch(JSON.parse((await matchRow(id)).holes), 1);
  return `${r.lead} after ${r.played}`;
}
const gets = async (t: Made, id: string) => {
  const state = (await loadEventState(t.event))!;
  return [t.ann, t.ben].map((p) => state.matchHandicapFor(p, id));
};

/** Everything the press can write, to show that it wrote nothing. */
async function everything(t: Made): Promise<string> {
  const where = { eventId: t.event };
  const orderBy = { id: "asc" } as const;
  return JSON.stringify([
    await prisma.stage.findMany({ where, orderBy, select: { id: true, courseId: true, teeId: true, nine: true } }),
    await prisma.roundHandicap.findMany({ where, orderBy }),
    await prisma.match.findMany({ where, orderBy }),
    await prisma.eventCourse.findMany({ where, orderBy: { courseId: "asc" }, select: { courseId: true } }),
    await prisma.scorecard.findMany({ where, orderBy }),
    await prisma.prize.findMany({ where, orderBy }),
    await prisma.auditLog.count({ where }),
  ]);
}

/** "See what changes": the question, with nothing written. */
async function ask(t: Made, courseId: string, teeId: string, stageId = t.one) {
  const before = await everything(t);
  const r = await chooseCoursePlayed(stageId, courseId, teeId, null);
  expect(await everything(t), "asking wrote something").toBe(before);
  if (r.ok || !r.needsConfirm) throw new Error(`no question was asked: ${JSON.stringify(r)}`);
  return r;
}
/** And then "Yes". */
async function choose(t: Made, courseId: string, set = "White", stageId = t.one) {
  const teeId = await teeOf(courseId, set);
  const asked = await ask(t, courseId, teeId, stageId);
  const done = await chooseCoursePlayed(stageId, courseId, teeId, asked.seen);
  expect(done).toMatchObject({ ok: true });
  return { question: asked.question, said: done.ok ? done.said : "" };
}
/** Refused in words, on the first press and on a "Yes" pressed regardless, with nothing written by either. */
async function refused(t: Made, courseId: string, teeId: string | null, stageId = t.one): Promise<string> {
  const before = await everything(t);
  const first = await press(() => chooseCoursePlayed(stageId, courseId, teeId, null));
  const yes = await press(() => chooseCoursePlayed(stageId, courseId, teeId, "a yes to nothing"));
  expect(yes).toEqual(first);
  expect(first.ok).toBe(false);
  expect(first.error, "refused without a word").not.toBe("");
  expect(await everything(t), "a refusal wrote something").toBe(before);
  return first.error;
}
/** What Home and Rounds & formats offer. */
async function offered(t: Made) {
  const state = (await loadEventState(t.event))!;
  return coursesToChoose(t.event, f.org, await roundsToPutRight(state));
}
/** The rounds it is offered for. */
const offeredFor = async (t: Made) => (await offered(t)).map((r) => r.stageId);

/** A knockout after the round, with one tie decided. */
async function tieDecided(t: Made) {
  await prisma.stage.create({
    data: { eventId: t.event, position: 2, type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, nine: "full" },
  });
  await prisma.bracketWinner.create({ data: { eventId: t.event, key: "zz-tie", winnerId: t.ben, result: "3&2" } });
}
/** Round 3, nobody scored in it yet, given its course in the ordinary way. */
async function roundThreeAt(t: Made, courseId: string) {
  const { id } = await prisma.stage.create({
    data: {
      eventId: t.event, position: 2, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100,
      playedOn: "2031-05-05", nine: "full",
    },
  });
  expect(await press(() => setStageCourse(id, courseId)), "fixture: Round 3 has its course").toEqual(DONE);
}

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
  f.first = await course("first links", PAR_71, [["White", 70.1, 125], ["Blue", 72.4, 133], ["Red", 68, 118]]);
  f.second = await course("second links", PAR_72, [["White", 72.9, 131], ["Blue", 74.4, 137]]);
  const other = await prisma.organization.create({ data: { name: `${TAG} other club ${RUN}`, kind: "club" } });
  f.theirs = await course("their links", PAR_71, [["White", 70.1, 125]], other.id);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a round of cards scored with no course", () => {
  for (const [at, set, par, given] of [
    ["first", "White", 71, [22, 10]],
    ["first", "Blue", 71, [26, 13]],
    ["second", "White", 72, [25, 13]],
    ["second", "Blue", 72, [27, 15]],
  ] as const) {
    it(`is put right at the ${at} links off ${set}: ${given.join(" and ")} strokes, and no score is touched`, async () => {
      const t = await played();
      const cards = () => prisma.scorecard.findMany({ where: { eventId: t.event }, orderBy: { id: "asc" } });
      const before = await cards();
      await choose(t, f[at], set);
      expect({ par: await parOf(t), strokes: await strokes(t) }).toEqual({ par, strokes: given });
      expect(await cards()).toEqual(before);
      expect(await roundOf(t)).toEqual({ courseId: f[at], teeId: await teeOf(f[at], set) });
    });
  }

  it("is offered where the organizer looks, asks with each player's figures, and is offered no more once it is done", async () => {
    const t = await played();
    expect(await offered(t)).toMatchObject([
      { stageId: t.one, round: "Round 1", blocked: null, said: "Round 1 was scored with no course chosen, so its handicap strokes may be wrong. Choose the course it was played on." },
    ]);
    const { question, said } = await choose(t, f.second);
    expect(question.title).toBe(`Was Round 1 played at ${TAG} second links, White tees?`);
    expect(question.strokes).toEqual({ title: `2 players' strokes change: ${ANN} 21, now 25.`, list: [`${ANN} 21, now 25`, `${BEN} 10, now 13`] });
    expect(said).toBe(`Round 1 is now scored at ${TAG} second links, White tees. 2 players' strokes changed.`);
    expect(await offered(t)).toEqual([]);
    const lines = await prisma.auditLog.findMany({ where: { eventId: t.event, action: "round.course-chosen" } });
    expect(lines).toMatchObject([{ actor: expect.stringContaining("secretary"), matchId: t.one, detail: expect.stringContaining(`${t.ann} 21 to 25; ${t.ben} 10 to 13`) }]);
  });

  it("with two courses on the tournament and neither chosen, it is put right the same way", async () => {
    const t = await played();
    for (const courseId of [f.first, f.second]) await prisma.eventCourse.create({ data: { eventId: t.event, courseId } });
    expect(await strokes(t)).toEqual([21, 10]);
    await choose(t, f.first);
    expect({ par: await parOf(t), strokes: await strokes(t) }).toEqual({ par: 71, strokes: [22, 10] });
  });

  it("where the tournament was given its course afterwards, any course of the club may be the one it was played on", async () => {
    const t = await played();
    expect(await press(() => setEventCourses([f.first]))).toEqual(DONE);
    const [round] = await offered(t);
    expect(round).toMatchObject({
      stageId: t.one,
      blocked: null,
      said: "Round 1 was scored before its course and tees were known, so its handicap strokes may be wrong. Choose the course it was played on.",
    });
    const listed = round.courses.map((c) => c.id);
    expect(listed[0], "the tournament's own is listed first").toBe(f.first);
    expect(listed).toContain(f.second);
    expect(listed).not.toContain(f.theirs);
    await choose(t, f.second);
    expect({ par: await parOf(t), strokes: await strokes(t) }).toEqual({ par: 72, strokes: [25, 13] });
    expect(await offered(t)).toEqual([]);
  });

  it("uses the index a player started the round on, not the one she has now", async () => {
    const t = await played();
    await prisma.player.update({ where: { id: t.ann }, data: { handicap: 24 } });
    const { question } = await choose(t, f.first);
    expect(await strokes(t)).toEqual([22, 10]);
    expect(question.lines.join(" ")).not.toContain("No index was kept");
  });

  it("names a player whose index on the day was never written down, and uses today's", async () => {
    const t = await played();
    await prisma.roundHandicap.updateMany({ where: { stageId: t.one, playerId: t.ann }, data: { frozenIndex: null } });
    await prisma.player.update({ where: { id: t.ann }, data: { handicap: 24 } });
    const { question } = await choose(t, f.first);
    expect(question.lines).toContain(`No index was kept for ${ANN}, so today's index is used.`);
    expect(await strokes(t)).toEqual([26, 10]);
  });

  it("leaves the figure a committee set for a player as it is", async () => {
    const t = await tournament();
    expect(await press(() => setRoundHandicapOverride(t.one, t.ben, 15))).toEqual(DONE);
    await play(t);
    expect(await strokes(t)).toEqual([21, 15]);
    const { question } = await choose(t, f.second);
    expect(await strokes(t)).toEqual([25, 15]);
    expect(question.strokes?.list).toEqual([`${ANN} 21, now 25`]);
  });

  it("plays a flight with tees of its own off those", async () => {
    const t = await played({ event: { teePolicy: "flight" } });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0, teeId: await teeOf(f.first, "Red") } });
    await prisma.player.update({ where: { id: t.ann }, data: { groupId: flight.id } });
    await choose(t, f.first);
    expect(await strokes(t)).toEqual([19, 10]);
  });

  it("is asked again where the yes was for other tees, or a figure has moved since", async () => {
    const t = await played();
    const [white, blue] = [await teeOf(f.first), await teeOf(f.first, "Blue")];
    const { seen } = await ask(t, f.first, white);
    expect(await chooseCoursePlayed(t.one, f.first, blue, seen)).toMatchObject({ ok: false, needsConfirm: true });
    await prisma.roundHandicap.updateMany({ where: { stageId: t.one, playerId: t.ann }, data: { override: 18 } });
    expect(await chooseCoursePlayed(t.one, f.first, white, seen)).toMatchObject({ ok: false, needsConfirm: true });
    expect(await roundOf(t)).toEqual({ courseId: null, teeId: null });
  });

  it("a round scored gross keeps its results, and can still be told where it was played", async () => {
    const t = await tournament({ one: { scoringBasis: "gross" } });
    await play(t);
    const { question } = await choose(t, f.second);
    expect(question.lines.join(" ")).toContain("scored gross, so no result of it moves");
    expect(await parOf(t)).toBe(72);
  });
});

describe("a match scored with no course", () => {
  it("is worked again from its cards at the course chosen, and waits to be approved", async () => {
    const { t, id, home } = await scoredMatch();
    expect({ result: await result(id), gets: await gets(t, id) }, "fixture: eleven strokes, all square").toEqual({ result: "0 after 18", gets: [21, 10] });
    expect(await press(async () => confirmMatch(id, await asShown(id)))).toEqual(DONE);
    const { question } = await choose(t, home);
    expect(question.lines).toContain(`1 match result changes and needs approving again: ${ANN} v ${BEN} was all square, now ${ANN} 1 up.`);
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "1 after 18", gets: [22, 10] });
    expect(await matchRow(id)).toMatchObject({ scoreStatus: "pending", confirmedById: null, courseId: null, courseKept: false });
  });

  it("and at the other course: twelve strokes there too", async () => {
    const { t, id } = await scoredMatch();
    await choose(t, f.second);
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "1 after 18", gets: [25, 13] });
  });

  it("whose holes come out the same stands, still approved", async () => {
    // Ben is two better on the hole of stroke index 12, so the stroke Ann now gets there does not win or halve it.
    const { t, id, home } = await scoredMatch(BETTER_ON_11.map((s, i) => (i === 11 ? 3 : s)));
    expect(await result(id)).toBe("-1 after 18");
    expect(await press(async () => confirmMatch(id, await asShown(id)))).toEqual(DONE);
    const { question } = await choose(t, home);
    expect(question.lines.join(" ")).not.toContain("approving again");
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "-1 after 18", gets: [22, 10] });
    expect((await matchRow(id)).scoreStatus).toBe("confirmed");
  });

  it("keeps the holes somebody tapped: no strokes decided them", async () => {
    const { t, id, home, rate } = await matchRound();
    const tapped = Array.from({ length: 18 }, (_, i) => (i === 17 ? ("B" as const) : ("H" as const)));
    expect(await press(() => saveMatchHoles(id, tapped))).toEqual(DONE);
    await rate();
    await choose(t, home);
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "-1 after 18", gets: [22, 10] });
  });

  it("and the holes the committee tapped over two cards: those cards do not give that result", async () => {
    const { t, id, home } = await scoredMatch();
    const tapped = Array.from({ length: 18 }, (_, i) => (i === 17 ? ("B" as const) : ("H" as const)));
    expect(await press(() => saveMatchHoles(id, tapped))).toEqual(DONE);
    const { question } = await choose(t, home);
    expect(question.lines.join(" ")).not.toContain("approving again");
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "-1 after 18", gets: [22, 10] });
  });

  it("is asked about again when its holes are saved between the question and the answer", async () => {
    const { t, id, home } = await scoredMatch();
    const white = await teeOf(home);
    const { seen } = await ask(t, home, white);
    const tapped = Array.from({ length: 18 }, (_, i) => (i === 17 ? ("B" as const) : ("H" as const)));
    expect(await press(() => saveMatchHoles(id, tapped))).toEqual(DONE);
    expect(await chooseCoursePlayed(t.one, home, white, seen)).toMatchObject({ ok: false, needsConfirm: true });
    expect(await roundOf(t)).toEqual({ courseId: null, teeId: null });
  });

  it("between two pairs, one ball each, is worked again for the pairs", async () => {
    // Half of 41.2 is 20.6 and half of 20.4 is 10.2: 21 and 10, eleven strokes. Off White half of 43.776 is 22 and half of 20.766
    // is 10: twelve.
    const home = await course("cup links", PAR_71, [["White", 0, 0]]);
    const t = await tournament({ venues: [home], event: { status: "draft" }, one: { type: "Team Session", format: "Foursomes", handicapAllowance: 50 } });
    const blues = [t.ann, await golfer(t.event, `${TAG} Amy`, 3, 20.6)];
    const whites = [t.ben, await golfer(t.event, `${TAG} Bob`, 4, 10.2)];
    expect(await press(() => createCupTeams("zz blues", "zz whites")), "fixture: the teams").toEqual(DONE);
    const [a, b] = await prisma.group.findMany({ where: { eventId: t.event }, orderBy: { position: "asc" } });
    for (const p of blues) expect(await press(() => setCupPlayerTeam(p, a.id)), "fixture: a player's team").toEqual(DONE);
    for (const p of whites) expect(await press(() => setCupPlayerTeam(p, b.id)), "fixture: a player's team").toEqual(DONE);
    await prisma.event.update({ where: { id: t.event }, data: { status: "live" } });
    expect(await press(() => addCupMatch(t.one, blues, whites)), "fixture: the match").toEqual(DONE);
    expect(await press(() => publishCupLineup(t.one)), "fixture: the lineup").toEqual(DONE);
    const m = await prisma.match.findFirstOrThrow({ where: { stageId: t.one } });
    expect(await press(() => saveTeamScorecard(m.teamAId, "", m.id, FIVES)), "fixture: their card").toEqual(DONE);
    expect(await press(() => saveTeamScorecard(m.teamBId, "", m.id, BETTER_ON_11)), "fixture: their card").toEqual(DONE);
    expect(await result(m.id), "fixture: all square with no tees rated").toBe("0 after 18");
    await prisma.tee.updateMany({ where: { courseId: home, name: "White" }, data: { courseRating: 70.1, slopeRating: 125 } });
    // And a second course on the tournament, so the round is at neither until somebody chooses.
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
    await choose(t, home);
    expect(await result(m.id)).toBe("1 after 18");
  });
});

describe("what has to be undone first, and what stays", () => {
  it("a closed round is refused until it is opened, and then it is put right", async () => {
    const t = await played();
    await prisma.stage.update({ where: { id: t.one }, data: { closedAt: new Date() } });
    const words = await refused(t, f.first, await teeOf(f.first));
    expect(words).toContain("Round 1 is closed");
    expect((await offered(t)).map((r) => r.blocked)).toEqual([words]);
    await prisma.stage.update({ where: { id: t.one }, data: { closedAt: null } });
    await choose(t, f.first);
    expect(await strokes(t)).toEqual([22, 10]);
  });

  it("a completed tournament is refused until it is reopened, and so is an archived one", async () => {
    const t = await played();
    await prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
    expect(await refused(t, f.second, await teeOf(f.second))).toContain("The tournament is completed");
    await prisma.event.update({ where: { id: t.event }, data: { archivedAt: new Date() } });
    await refused(t, f.second, await teeOf(f.second));
    await prisma.event.update({ where: { id: t.event }, data: { status: "live", archivedAt: null } });
    await choose(t, f.second);
    expect(await strokes(t)).toEqual([25, 13]);
  });

  it("a round of matches whose knockout has started keeps its results and its strokes", async () => {
    const { t, id, home } = await scoredMatch();
    await tieDecided(t);
    const { question } = await choose(t, home);
    expect(question.lines).toContain("Round 1's matches keep their results and their strokes, because the knockout has already started.");
    expect(question.strokes).toBeNull();
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "0 after 18", gets: [21, 10] });
    expect((await roundOf(t)).courseId).toBe(home);
  });

  it("a round of cards is worked again, and the question says the draw stays", async () => {
    const t = await played();
    await tieDecided(t);
    const { question } = await choose(t, f.second);
    expect(question.lines).toContain("The knockout draw stays as it is, because a tie has already been played.");
    expect(await strokes(t)).toEqual([25, 13]);
    expect(await prisma.bracketWinner.findMany({ where: { eventId: t.event } })).toMatchObject([{ key: "zz-tie", winnerId: t.ben, result: "3&2" }]);
  });

  it("a prize the scores decided is to be confirmed again; one measured on the course stays, and so does a payment", async () => {
    const t = await played();
    const prize = (category: string, position: number) => prisma.prize.create({ data: { eventId: t.event, category, position, winnerId: t.ann } });
    const [net, pin] = [await prize("Best net", 0), await prize("Closest to the pin, hole 7", 1)];
    const entrants = { create: [{ playerId: t.ann }, { playerId: t.ben }] };
    await prisma.skinsPot.create({ data: { eventId: t.event, stageId: t.one, net: true, buyInCents: 500, entrants } });
    const paid = await prisma.settlement.create({ data: { eventId: t.event, fromPlayerId: t.ben, toPlayerId: t.ann, cents: 500 } });
    const { question } = await choose(t, f.second);
    expect(question.lines).toContain("Side games already settled in Round 1 are worked out again too, so what is left to pay can change.");
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: net.id } })).winnerId).toBeNull();
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: pin.id } })).winnerId).toBe(t.ann);
    expect(await prisma.settlement.findMany({ where: { eventId: t.event } })).toEqual([paid]);
    expect(await prisma.skinsPot.findMany({ where: { eventId: t.event } })).toMatchObject([{ buyInCents: 500 }]);

    // And whoever is shown the round's games is told why they moved.
    const staff = { email: EMAIL, role: "admin", viewRole: "admin" } as const;
    expect(await sideGamesWorkedAgain(staff, t.event)).toEqual([expect.stringContaining("Round 1's course was chosen on ")]);
  });
});

describe("what it will not do", () => {
  it("change a course a round already had", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.first } });
    await play(t);
    expect(await strokes(t)).toEqual([22, 10]);
    expect(await refused(t, f.second, await teeOf(f.second))).toBe(HAS_ITS_COURSE);
    expect(await offered(t)).toEqual([]);
  });

  it("but the way there stays open: a correction, the scores cleared, the course chosen, the cards typed again", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.second } });
    await play(t);
    expect(await strokes(t)).toEqual([25, 13]);
    expect(await press(() => openCorrection("rounds", REASON))).toEqual(DONE);
    expect(await press(() => clearRoundScores(t.one))).toEqual(DONE);
    expect(await press(() => setStageCourse(t.one, f.first))).toEqual(DONE);
    await play(t);
    expect({ par: await parOf(t), strokes: await strokes(t) }).toEqual({ par: 71, strokes: [22, 10] });
  });

  it("take a course with no rated tees, no tees at all, or a round nobody has scored", async () => {
    const t = await played();
    const unrated = await course("unrated links", PAR_71, []);
    expect(await refused(t, unrated, null)).toContain("needs its par, stroke index and tee ratings");
    expect(await refused(t, f.first, null)).toContain("Choose the tees");
    await refused(t, f.first, await teeOf(f.first), t.two);
  });

  it("reach another tournament's round, another club's course, or tees that are not on the course", async () => {
    const another = await played();
    const before = await everything(another);
    const t = await played();
    expect(await refused(t, f.first, await teeOf(f.first), another.one)).toBe("That round isn’t in this tournament.");
    expect(await everything(another)).toBe(before);
    expect(await refused(t, f.theirs, await teeOf(f.theirs))).toBe("That course isn't in this club's library.");
    expect(await refused(t, f.first, await teeOf(f.second))).toContain("Choose the tees");
  });

  it("answer a player, or anybody signed out", async () => {
    const t = await played();
    const white = await teeOf(f.first);
    session.current = { email: `${TAG}-g1-${made}-${RUN}@example.invalid`, name: ANN, eventId: t.event, role: "player", viewRole: "player" };
    await refused(t, f.first, white);
    session.current = null;
    await refused(t, f.first, white);
  });
});

/**
 * THE APP PUTS A COURSE ON A ROUND NOBODY CHOSE ONE FOR (the golf ruling on a course written by the app, 19 Dec 2026). Where another
 * round is given its course, or the tournament is, a round scored with none comes to read it. It is offered until somebody chooses,
 * with every course of the club, and no more once somebody has.
 */
describe("a round that reads a course nobody chose for it", () => {
  const BEFORE_ITS_COURSE = "Round 2 was scored before its course and tees were known, so its handicap strokes may be wrong. Choose the course it was played on.";
  /** Both rounds played with no course on the tournament at all. */
  async function bothPlayed(): Promise<Made> {
    const t = await tournament();
    await play(t);
    await play(t, t.two);
    expect([await strokes(t), await strokes(t, t.two)], "fixture: the bare indexes in both").toEqual([[21, 10], [21, 10]]);
    return t;
  }
  const figureOf = (stageId: string, playerId: string) =>
    prisma.roundHandicap.findFirstOrThrow({ where: { stageId, playerId }, select: { frozen: true, frozenPar: true, frozenParStrokes: true } });

  it("two rounds played at two courses are each put right at their own, and the question says what the first press does to the other", async () => {
    const t = await bothPlayed();
    const { question } = await choose(t, f.first);
    expect(question.lines).toContain(`Round 2 was scored with no course too. Until you choose the course it was played on, it uses ${TAG} first links's card and its strokes stay as they are.`);
    expect([await strokes(t), await strokes(t, t.two)]).toEqual([[22, 10], [21, 10]]);

    const left = await offered(t);
    expect(left).toMatchObject([{ stageId: t.two, round: "Round 2", blocked: null, said: BEFORE_ITS_COURSE }]);
    expect(left[0].courses.map((c) => c.id)).toEqual(expect.arrayContaining([f.first, f.second]));

    await choose(t, f.second, "White", t.two);
    expect([await strokes(t), await strokes(t, t.two)]).toEqual([[22, 10], [25, 13]]);
    expect([await parOf(t), await parOf(t, t.two)]).toEqual([71, 72]);
    expect(await offered(t)).toEqual([]);
    expect(await linesOf(t, ROUND_COURSE_CHOSEN)).toEqual([t.one, t.two]);
  });

  it("and in the other order the same: Round 2 first, then Round 1", async () => {
    const t = await bothPlayed();
    await choose(t, f.second, "White", t.two);
    expect(await offeredFor(t)).toEqual([t.one]);
    await choose(t, f.first);
    expect([await strokes(t), await strokes(t, t.two)]).toEqual([[22, 10], [25, 13]]);
    expect(await offered(t)).toEqual([]);
  });

  for (const [at, par, given] of [["first", 71, [22, 10]], ["second", 72, [25, 13]]] as const) {
    it(`Round 3 is given another course, which writes the first on Round 2: it is still put right at the ${at} links, ${given.join(" and ")}`, async () => {
      const t = await bothPlayed();
      await choose(t, f.first);
      await roundThreeAt(t, f.second);
      expect((await roundOf(t, t.two)).courseId, "fixture: the app wrote the only course there was").toBe(f.first);
      expect(await offeredFor(t)).toEqual([t.two]);
      await choose(t, f[at], "White", t.two);
      expect({ par: await parOf(t, t.two), strokes: await strokes(t, t.two) }).toEqual({ par, strokes: given });
      expect(await strokes(t), "Round 1 is not moved").toEqual([22, 10]);
      expect(await offered(t)).toEqual([]);
    });
  }

  it("one late player, given his strokes at the course it reads, does not end the offer for the others", async () => {
    const t = await bothPlayed();
    await choose(t, f.first);
    await roundThreeAt(t, f.second);
    const cat = await golfer(t.event, `${TAG} Cat`, 3, 15);
    expect(await press(() => saveScorecard(t.two, cat, FIVES))).toEqual(DONE);
    expect(await figureOf(t.two, cat), "fixture: priced at the first White").toMatchObject({ frozen: 16, frozenPar: 71 });
    expect(await offeredFor(t)).toEqual([t.two]);
    await choose(t, f.second, "White", t.two);
    expect(await strokes(t, t.two)).toEqual([25, 13]);
    expect((await loadEventState(t.event))!.strokeHandicapFor(cat, t.two)).toBe(18);
  });

  it("with nothing on the record, one figure worked from no par is enough to say so", async () => {
    const t = await played();
    // The course arrives by no door that writes it down, as it did before there was a line to write.
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.first } });
    const cat = await golfer(t.event, `${TAG} Cat`, 3, 15);
    expect(await press(() => saveScorecard(t.one, cat, FIVES))).toEqual(DONE);
    expect([await figureOf(t.one, t.ann), await figureOf(t.one, cat)], "fixture: one from no par, one at the first White").toMatchObject([
      { frozen: 21, frozenPar: 0 },
      { frozen: 16, frozenPar: 71 },
    ]);
    expect(await linesOf(t, ROUND_SCORED_WITHOUT)).toEqual([]);
    expect(await offeredFor(t)).toEqual([t.one]);
    await choose(t, f.second);
    expect(await strokes(t)).toEqual([25, 13]);
    expect((await loadEventState(t.event))!.strokeHandicapFor(cat, t.one)).toBe(18);
  });

  it("a round whose strokes were worked out at the tournament's course is not offered when another round moves", async () => {
    const t = await tournament({ venues: [f.first] });
    await play(t);
    expect(await strokes(t)).toEqual([22, 10]);
    expect(await press(() => setStageCourse(t.two, f.second))).toEqual(DONE);
    expect((await roundOf(t)).courseId, "fixture: the app wrote it here too").toBe(f.first);
    expect(await offered(t)).toEqual([]);
    expect(await refused(t, f.second, await teeOf(f.second))).toBe(HAS_ITS_COURSE);
    expect(await linesOf(t, ROUND_SCORED_WITHOUT)).toEqual([]);
  });

  it("matches held by a knockout keep their strokes, and once the course is chosen they are asked about no more", async () => {
    const { t, id, home } = await matchRound();
    await prisma.tee.deleteMany({ where: { courseId: home } });
    for (const [side, card] of [["A", FIVES], ["B", BETTER_ON_11]] as const) expect(await press(() => saveMatchScorecard(id, side, card)), "fixture: their card").toEqual(DONE);
    expect(await figureOf(t.one, t.ann), "fixture: from no par").toMatchObject({ frozen: 21, frozenPar: 0 });
    await prisma.tee.create({ data: { courseId: home, name: "White", position: 1, courseRating: 70.1, slopeRating: 125, par: 71 } });
    await tieDecided(t);
    expect(await offeredFor(t)).toEqual([t.one]);

    const { question } = await choose(t, home);
    expect(question.strokes).toBeNull();
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "0 after 18", gets: [21, 10] });
    expect((await figureOf(t.one, t.ann)).frozenPar, "still worked from no par").toBe(0);
    expect(await linesOf(t, ROUND_COURSE_CHOSEN)).toEqual([t.one]);
    expect(await offered(t)).toEqual([]);
    expect(await refused(t, home, await teeOf(home))).toBe(HAS_ITS_COURSE);
  });

  it("of two presses of Yes at once, one is written", async () => {
    const t = await played();
    const white = await teeOf(f.second);
    const { seen } = await ask(t, f.second, white);
    const yes = () => press(() => chooseCoursePlayed(t.one, f.second, white, seen));
    const both = await Promise.all([yes(), yes()]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(await strokes(t)).toEqual([25, 13]);
    expect(await linesOf(t, ROUND_COURSE_CHOSEN)).toEqual([t.one]);
    expect(await press(() => chooseCoursePlayed(t.one, f.second, white, seen))).toEqual({ ok: false, error: HAS_ITS_COURSE });
  });

  const ROUND_2_IS_CLOSED =
    "Round 2 is closed and was scored with no course too, so choosing Round 1's course would change its results. Untick “This round is finished” on Round 2 first.";
  /** The same for gross match play, whose results stand at any course: its side games, named as the money screens name them. */
  const roundTwoPays = (games: string) =>
    `Round 2 is closed. Choosing Round 1's course would change Round 2's side-game money: ${games}. Untick “This round is finished” on Round 2 first.`;
  const closeRoundTwo = (t: Made) => prisma.stage.update({ where: { id: t.two }, data: { closedAt: new Date() } });
  const openRoundTwo = (t: Made) => prisma.stage.update({ where: { id: t.two }, data: { closedAt: null } });

  it("a closed round that would come to read this one's course stops the press, until it is opened", async () => {
    const t = await bothPlayed();
    await closeRoundTwo(t);
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(ROUND_2_IS_CLOSED);
    await openRoundTwo(t);
    await choose(t, f.first);
    expect([await strokes(t), await strokes(t, t.two)]).toEqual([[22, 10], [21, 10]]);
  });

  const entrants = (t: Made) => ({ create: [{ playerId: t.ann }, { playerId: t.ben }] });
  const pay = (t: Made) => prisma.settlement.create({ data: { eventId: t.event, fromPlayerId: t.ben, toPlayerId: t.ann, cents: 500 } });
  /** What the question for Round 1 at the first links says of money. */
  const ofMoney = async (t: Made) => (await ask(t, f.first, await teeOf(f.first))).question.lines.filter((l) => l.includes("Side games"));
  const ROUND_2_MONEY = ["Side games already settled in Round 2 are worked out again too, so what is left to pay can change."];

  /** Who won the 10th in Round 2's net skins, or null where nobody did. */
  const tenth = async (t: Made) => (await skinsPotFor(t.event, t.two, true, "full", ""))?.holes.find((h) => h.hole === 10)?.playerId;
  /** Round 2's net skins with no card to work them on (golf ruling, 24 Dec 2026, A4). A pot nobody has made gives the same reason, so both are asked. */
  const notWorked = async (t: Made) => {
    const view = await skinsPotFor(t.event, t.two, true, "full", "");
    return { made: !!view?.potId, why: view?.notWorkedOut?.why };
  };
  const WAITS_FOR_A_CARD = { made: true, why: "no-card" };

  it("side games settled in the OTHER round are asked about by its name, and their skins do move", async () => {
    const t = await played();
    await prisma.skinsPot.create({ data: { eventId: t.event, stageId: t.two, net: true, buyInCents: 500, entrants: entrants(t) } });
    await pay(t);
    expect(await ofMoney(t), "control: nobody has played Round 2").toEqual([]);

    // Ben's 4 at the 10th. With no card nobody can say where a stroke falls, so nobody has won it. At the first links it is stroke index
    // 10, so his 10 strokes reach it as her 21 do: 3 to her 4.
    expect(await press(() => saveScorecard(t.two, t.ann, FIVES)), "fixture: her card").toEqual(DONE);
    expect(await press(() => saveScorecard(t.two, t.ben, FIVES.map((s, i) => (i === 9 ? 4 : s)))), "fixture: his card").toEqual(DONE);
    expect(await notWorked(t), "fixture: not worked, with no card").toEqual(WAITS_FOR_A_CARD);
    expect(await ofMoney(t)).toEqual(ROUND_2_MONEY);

    await prisma.settlement.deleteMany({ where: { eventId: t.event } });
    expect(await ofMoney(t), "control: nobody has paid").toEqual([]);
    await pay(t);
    expect((await choose(t, f.first)).question.lines).toEqual(expect.arrayContaining(ROUND_2_MONEY));
    expect(await tenth(t)).toBe(t.ben);
  });

  /**
   * Round 1 played with no course, and Round 2 a match played gross, which needs none. Ann is round in 90. Ben is round in 77: a 2 at
   * the 1st, a par 4 of the first links, then 4s to the 11th and 5s home.
   */
  async function grossMatchToo(): Promise<Made> {
    const t = await played({ two: { type: "Round Robin", format: "Match Play", scoringBasis: "gross" } });
    const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
    const { id } = await prisma.match.create({ data: { eventId: t.event, stageId: t.two, groupId: group.id, round: 1, playerAId: t.ann, playerBId: t.ben, holes: "[]" } });
    const bens = BETTER_ON_11.map((s, i) => (i === 0 ? 2 : s));
    for (const [side, card] of [["A", FIVES], ["B", bens]] as const) expect(await press(() => saveMatchScorecard(id, side, card)), "fixture: their card").toEqual(DONE);
    return t;
  }

  it("and a birdie pot of gross match play, which needs no course itself, is asked about the same", async () => {
    const t = await grossMatchToo();
    await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind: "birdies", buyInCents: 500, entrants: entrants(t) } });
    expect(await ofMoney(t), "control: nobody has paid").toEqual([]);
    await pay(t);
    const { question } = await choose(t, f.first);
    expect(question.lines).toEqual(expect.arrayContaining(ROUND_2_MONEY));
    expect(question.lines.filter((l) => l.startsWith("Round 2 was scored with no course")), "it is not one to put right").toEqual([]);
    expect(await offered(t)).toEqual([]);
  });

  /**
   * What Ben is up or down in cents. With no par nobody has a birdie or an eagle, and each takes his stake back. Low net is the gross less
   * the whole playing handicap (Rule 3.3), which needs no card: Ann 90 less 21 is 69 and Ben 77 less 10 is 67, so he wins there as he does
   * at the first links (golf ruling, 24 Dec 2026, fifteenth sheet, A4 and item 2). It read -500 while the strokes were laid hole by hole.
   */
  it.each<[kind: string, called: string, withNoCard: number, offTheFirstLinks: number]>([
    ["birdies", "Birdie pot", 0, 500],
    ["eagles", "Eagle pot", 0, 500],
    ["low-net", "Low net", 500, 500],
  ])("a closed round of gross match play keeps the money of its %s game: the press is refused until the round is opened", async (kind, called, withNoCard, offTheFirstLinks) => {
    const t = await grossMatchToo();
    const game = await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind, buyInCents: 500, entrants: entrants(t) } });
    const toBen = async () => {
      const pot = (await sidePotOutcomes(t.event, t.two)).get(game.id);
      return pot ? (pot.nets.find((n) => n.playerId === t.ben)?.netCents ?? 0) : "not settled";
    };
    await closeRoundTwo(t);
    expect(await toBen(), "fixture: what it paid with no card to read").toBe(withNoCard);

    expect(await refused(t, f.first, await teeOf(f.first))).toBe(roundTwoPays(called));
    expect(await offered(t), "the screen says so before the press").toMatchObject([{ stageId: t.one, blocked: roundTwoPays(called) }]);
    expect(await toBen(), "its money did not move").toBe(withNoCard);

    // Control: the same round OPEN takes the press, and the game is then worked off the card it was given.
    await openRoundTwo(t);
    await choose(t, f.first);
    await closeRoundTwo(t);
    expect(await toBen()).toBe(offTheFirstLinks);
  });

  it("and its net skins, which read the stroke index, are kept the same way", async () => {
    const t = await grossMatchToo();
    await prisma.skinsPot.create({ data: { eventId: t.event, stageId: t.two, net: true, buyInCents: 500, entrants: entrants(t) } });
    await closeRoundTwo(t);
    expect(await notWorked(t), "fixture: not worked, with no card").toEqual(WAITS_FOR_A_CARD);
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(roundTwoPays("Skins (Net)"));
    expect(await notWorked(t), "its money did not move").toEqual(WAITS_FOR_A_CARD);
    await openRoundTwo(t);
    await choose(t, f.first);
    expect(await tenth(t)).toBe(t.ben);
  });

  it("a group's games and a pot on one nine are kept the same way, and every one of them is named", async () => {
    const t = await grossMatchToo();
    const pot = { eventId: t.event, stageId: t.two, net: true, buyInCents: 500 };
    const { id } = await prisma.skinsPot.create({ data: { ...pot, groupKey: "Group 1", entrants: entrants(t) } });
    await closeRoundTwo(t);
    expect(await refused(t, f.first, await teeOf(f.first)), "a group's pot alone").toBe(roundTwoPays("Group 1 — Skins (Net)"));

    await prisma.skinsPot.delete({ where: { id } });
    await prisma.skinsPot.create({ data: { ...pot, scope: "front", entrants: entrants(t) } });
    expect(await refused(t, f.first, await teeOf(f.first)), "the front nine's pot alone").toBe(roundTwoPays("Front 9 Skins (Net)"));

    await prisma.skinsPot.create({ data: { ...pot, scope: "back", entrants: entrants(t) } });
    // Nobody has put a name down, and in a game everybody is in that means both of them are.
    await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind: "birdies", buyInCents: 500, entryMode: "opt-out" } });
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(roundTwoPays("Birdie pot, Front 9 Skins (Net) and Back 9 Skins (Net)"));
    expect(await strokes(t), "nothing was written").toEqual([21, 10]);
  });

  it("a game played for something other than money is kept too", async () => {
    const t = await grossMatchToo();
    await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind: "birdies", buyInCents: 0, stakeNote: "a pint", entrants: entrants(t) } });
    await closeRoundTwo(t);
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(roundTwoPays("Birdie pot"));
  });

  it("a priced game whose only names have ASKED, with nobody's money in yet, is kept too", async () => {
    const t = await grossMatchToo();
    const asked = { create: [{ playerId: t.ann, confirmed: false }, { playerId: t.ben, confirmed: false }] };
    await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind: "birdies", buyInCents: 500, entrants: asked } });
    await closeRoundTwo(t);
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(roundTwoPays("Birdie pot"));
  });

  it("a priced low net whose players paid and have since withdrawn is kept too: a stake is paid or it is not", async () => {
    const t = await grossMatchToo();
    await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind: "low-net", buyInCents: 500, entrants: entrants(t) } });
    await closeRoundTwo(t);
    const { count } = await prisma.player.updateMany({ where: { eventId: t.event }, data: { status: "withdrawn" } });
    expect(count, "fixture: both of them").toBe(2);
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(roundTwoPays("Low net"));
  });

  it("a group's birdie pot on its own is kept too, and named with its group", async () => {
    const t = await grossMatchToo();
    await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind: "birdies", groupKey: "Group 1", buyInCents: 500, entrants: entrants(t) } });
    await closeRoundTwo(t);
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(roundTwoPays("Group 1 — Birdie pot"));
  });

  /**
   * THE WAY OUT IS ON THE SCREEN. Make results final closes a knockout, and reopening the tournament leaves it closed. Its play-off for
   * third is a stored match, so with a score in it the press is refused until the knockout is opened. Opening it is how it stood while
   * it was played: the draw, the ties, the play-off and the round drawn after it are as they were.
   */
  it.each(["gross", "net"] as const)("a closed %s knockout with its play-off for third scored is refused with a tick it has, and opening it moves nothing", async (scoringBasis) => {
    const t = await played({ event: { bracketMode: "single" }, two: { type: "Bracket Stage", format: "Match Play", scoringBasis, thirdPlace: true } });
    const eventId = t.event;
    const four = [t.ann, t.ben, await golfer(eventId, `${TAG} Cat`, 3, 15), await golfer(eventId, `${TAG} Dan`, 4, 12)];
    await prisma.event.update({ where: { id: eventId }, data: { bracketDraw: JSON.stringify(four) } });
    const [semis, final] = (await loadEventState(eventId))!.brackets.winners.rounds.map((r) => r.matches);
    expect(semis, "fixture: two semi-finals").toHaveLength(2);
    const through = semis.map((m) => ({ key: m.key, winnerId: m.a.playerId ?? "" }));
    const champion = { key: final[0].key, winnerId: through[0].winnerId };
    await prisma.bracketWinner.createMany({ data: [...through, champion].map((w) => ({ eventId, ...w, result: "3&2" })) });

    const carrier = await prisma.group.create({ data: { eventId, stageId: t.two, isCarrier: true, name: `${TAG} play-off`, position: 1 } });
    const [third, fourth] = semis.map((m) => m.b.playerId ?? "");
    await prisma.match.create({
      data: { eventId, stageId: t.two, groupId: carrier.id, round: 0, playerAId: third, playerBId: fourth, holes: JSON.stringify(new Array<string>(18).fill("A")) },
    });
    // The round after it, drawn and not played.
    const three = await prisma.stage.create({
      data: { eventId, position: 2, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", handicapAllowance: 100, playedOn: "2031-05-05", nine: "full" },
    });
    const flight = await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } });
    await prisma.match.create({ data: { eventId, stageId: three.id, groupId: flight.id, round: 1, playerAId: t.ann, playerBId: t.ben, holes: "[]" } });
    if (scoringBasis === "gross") await prisma.sideGame.create({ data: { eventId, stageId: t.two, kind: "birdies", buyInCents: 500, entrants: entrants(t) } });
    await closeRoundTwo(t);

    const ways = scoringBasis === "gross" ? roundTwoPays("Birdie pot") : ROUND_2_IS_CLOSED;
    expect(await refused(t, f.first, await teeOf(f.first))).toBe(ways);
    const knockout = () => prisma.stage.findUniqueOrThrow({ where: { id: t.two }, select: { type: true, format: true, scoringBasis: true, closedAt: true } });
    const tickOf = ({ closedAt, ...stage }: Awaited<ReturnType<typeof knockout>>) => closingTickShown({ ...stage, closed: closedAt !== null });
    expect(tickOf(await knockout()), "the words ask for a tick the round does not draw").toBe(true);

    const where = { eventId };
    const orderBy = { id: "asc" } as const;
    const stands = async () => {
      const { brackets, qualifiers } = (await loadEventState(eventId))!;
      return {
        stored: (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { bracketDraw: true } })).bracketDraw,
        ties: await prisma.bracketWinner.findMany({ where, orderBy }),
        matches: await prisma.match.findMany({ where, orderBy }),
        after: await prisma.stage.findUniqueOrThrow({ where: { id: three.id } }),
        draw: brackets.winners,
        drawn: qualifiers.map((p) => p.id),
      };
    };
    const before = await stands();
    expect({ drawn: before.drawn, champion: before.draw.champion?.playerId, matches: before.matches.length }, "fixture: drawn, won and the next round drawn").toEqual({
      drawn: four,
      champion: champion.winnerId,
      matches: 2,
    });

    expect(await press(() => setRoundClosed(t.two, false))).toEqual(DONE);
    const opened = await knockout();
    expect(opened.closedAt).toBeNull();
    expect(tickOf(opened), "control: open, it has none").toBe(false);
    expect(await stands()).toEqual(before);
    await choose(t, f.first);
    expect(await strokes(t)).toEqual([22, 10]);
  });

  it("games switched off, or with nobody in them, do not stop the press", async () => {
    const t = await grossMatchToo();
    const here = { eventId: t.event, stageId: t.two };
    const out = { create: [{ playerId: t.ann, excluded: true }, { playerId: t.ben, excluded: true }] };
    await prisma.sideGame.create({ data: { ...here, kind: "birdies", buyInCents: 0, entrants: entrants(t) } });
    await prisma.sideGame.create({ data: { ...here, kind: "eagles", buyInCents: 500 } });
    await prisma.sideGame.create({ data: { ...here, kind: "low-net", buyInCents: 500, entryMode: "opt-out", entrants: out } });
    await prisma.skinsPot.create({ data: { ...here, net: true, buyInCents: 0, entrants: entrants(t) } });
    await prisma.skinsPot.create({ data: { ...here, net: true, scope: "front", buyInCents: 500 } });
    await closeRoundTwo(t);
    await choose(t, f.first);
    expect(await strokes(t)).toEqual([22, 10]);
  });

  it.each(["nassau", "match"])("a %s alone, worked off the match's stored holes, does not stop the press", async (kind) => {
    const t = await grossMatchToo();
    await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind, buyInCents: 500, entrants: entrants(t) } });
    await closeRoundTwo(t);
    const holes = async () => (await prisma.match.findFirstOrThrow({ where: { eventId: t.event, stageId: t.two }, select: { holes: true } })).holes;
    const before = await holes();
    expect(before, "fixture: the match has holes").not.toBe("[]");
    await choose(t, f.first);
    expect(await strokes(t)).toEqual([22, 10]);
    expect(await holes()).toBe(before);
  });

  it("control: a closed round of gross match play with no game that reads the card does not stop the press, and pays what it paid", async () => {
    const t = await grossMatchToo();
    for (const kind of ["low-gross", "twos"]) await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.two, kind, buyInCents: 500, entrants: entrants(t) } });
    await prisma.skinsPot.create({ data: { eventId: t.event, stageId: t.two, net: false, buyInCents: 500, entrants: entrants(t) } });
    await closeRoundTwo(t);
    const paid = async () => ({ games: await sidePotOutcomes(t.event, t.two), skins: (await skinsPotFor(t.event, t.two, false, "full", ""))?.holes.map((h) => h.playerId) });
    const before = await paid();
    expect(before.games.size, "fixture: both are settled").toBe(2);
    await choose(t, f.first);
    expect(await strokes(t)).toEqual([22, 10]);
    expect(await paid()).toEqual(before);
  });

  it("a prize is to be confirmed again where only the other round's card changes, and stands where nothing does", async () => {
    for (const [bothRounds, stands] of [[false, true], [true, false]]) {
      const t = await tournament({ two: { format: "Stableford" } });
      // The committee's own figures, so no strokes of Round 1 move.
      for (const p of [t.ann, t.ben]) expect(await press(() => setRoundHandicapOverride(t.one, p, 15)), "fixture: the committee's figure").toEqual(DONE);
      await play(t);
      if (bothRounds) await play(t, t.two);
      const { id } = await prisma.prize.create({ data: { eventId: t.event, category: "Best net", position: 0, winnerId: t.ann } });
      const { question } = await choose(t, f.first);
      expect(question.strokes, "fixture: no strokes move").toBeNull();
      expect((await prisma.prize.findUniqueOrThrow({ where: { id } })).winnerId, `Round 2 played: ${bothRounds}`).toBe(stands ? t.ann : null);
    }
  });

  it("a gross Stableford round still has its course asked for after Round 1 is put right, and its points are then read off that card", async () => {
    const t = await played({ two: { format: "Stableford", scoringBasis: "gross" } });
    await play(t, t.two);
    const { question } = await choose(t, f.first);
    expect(question.lines).toContain(`Round 2 was scored with no course too. Until you choose the course it was played on, it uses ${TAG} first links's card.`);
    expect(await offered(t)).toMatchObject([{ stageId: t.two, said: "Round 2 was scored before its course and tees were known. Choose the course it was played on." }]);
    await choose(t, f.second, "White", t.two);
    expect(await parOf(t, t.two)).toBe(72);
    expect(await offered(t)).toEqual([]);
  });
});

describe("every way the tournament's courses change is written down for a round scored with none", () => {
  /** Offered with the line written once, then put right at the second links. */
  async function stillPutRight(t: Made) {
    expect(await linesOf(t, ROUND_SCORED_WITHOUT)).toEqual([t.one]);
    expect(await offeredFor(t)).toEqual([t.one]);
    await choose(t, f.second);
    expect(await strokes(t)).toEqual([25, 13]);
    expect(await offered(t)).toEqual([]);
  }

  it("one of two courses is unticked", async () => {
    const t = await played();
    for (const courseId of [f.first, f.second]) await prisma.eventCourse.create({ data: { eventId: t.event, courseId } });
    expect(await press(() => setEventCourses([f.second]))).toEqual(DONE);
    await stillPutRight(t);
  });

  it("one of two courses is deleted from the club's list", async () => {
    const gone = await course(`short-lived links ${made}`, PAR_72, [["White", 72.9, 131]]);
    const t = await played();
    for (const courseId of [f.first, gone]) await prisma.eventCourse.create({ data: { eventId: t.event, courseId } });
    expect(await press(() => deleteClubCourse(gone))).toEqual(DONE);
    await stillPutRight(t);
  });

  it("a course is chosen for the tournament on Event details", async () => {
    const t = await played();
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
    await openCorrectionOn(prisma, t.event, "details");
    const details = { name, format: "stroke", course: `${TAG} first links`, courseId: f.first, city: "", address: "", playerCountMode: "registration", courseMode: "fixed" };
    expect(await press(() => saveEvent(details))).toEqual(DONE);
    await stillPutRight(t);
  });

  it("another round is given its course", async () => {
    const t = await played();
    expect(await press(() => setStageCourse(t.two, f.first))).toEqual(DONE);
    await stillPutRight(t);
  });

  it("and it is written once, however often they change", async () => {
    const third = await course(`third links ${made}`, PAR_72, [["White", 72.9, 131]]);
    const t = await played();
    for (const courseId of [f.first, f.second, third]) await prisma.eventCourse.create({ data: { eventId: t.event, courseId } });
    for (const ticked of [[f.first, f.second], [f.second]]) expect(await press(() => setEventCourses(ticked)), `fixture: ${ticked.length} ticked`).toEqual(DONE);
    expect(await linesOf(t, ROUND_SCORED_WITHOUT)).toEqual([t.one]);
  });

  /** Scored before the app kept the par each figure was worked from: the rows alone cannot say whether there was one. */
  const asItWasKeptThen = (t: Made) => prisma.roundHandicap.updateMany({ where: { eventId: t.event }, data: { frozenPar: null } });

  it("so a round whose figures do not say what par they were worked from is put right too", async () => {
    const t = await played();
    await asItWasKeptThen(t);
    expect(await press(() => setEventCourses([f.first]))).toEqual(DONE);
    await stillPutRight(t);
  });

  it("but with no line either, its figures are taken to be right", async () => {
    const t = await played();
    await asItWasKeptThen(t);
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.first } });
    expect(await offered(t)).toEqual([]);
    expect(await refused(t, f.second, await teeOf(f.second))).toBe(HAS_ITS_COURSE);
  });

  it("a round cleared and scored afresh at the course is not offered for what was written about its first scores", async () => {
    const t = await played();
    expect(await press(() => setEventCourses([f.first]))).toEqual(DONE);
    expect(await linesOf(t, ROUND_SCORED_WITHOUT)).toEqual([t.one]);
    expect(await offeredFor(t), "control: before it is cleared").toEqual([t.one]);
    expect(await press(() => openCorrection("rounds", REASON))).toEqual(DONE);
    expect(await press(() => clearRoundScores(t.one))).toEqual(DONE);
    await play(t);
    expect(await strokes(t), "fixture: worked at the first White").toEqual([22, 10]);
    expect(await offered(t)).toEqual([]);
    expect(await refused(t, f.second, await teeOf(f.second))).toBe(HAS_ITS_COURSE);
  });

  it("a completed tournament scored with no course is not given its first one there", async () => {
    const t = await played();
    await prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
    const before = await everything(t);
    expect(await press(() => setEventCourses([f.first]))).toEqual({
      ok: false,
      error: "The tournament is completed, so its rounds are final. An Organizer can reopen it on the dashboard.",
    });
    expect(await everything(t), "a refusal wrote something").toBe(before);
  });
});

describe("the figures are worked from what the Rules say they are worked from", () => {
  it("an allowance is taken of the exact figure at the course, never of the rounded one", async () => {
    // 95 per cent: 19.57 and 9.69 of the bare indexes. Off Blue 24.364 of 25.646 and 12.736 of 13.406; of the rounded 26 it would be 25.
    const t = await tournament({ one: { handicapAllowance: 95 } });
    await play(t);
    expect(await strokes(t)).toEqual([20, 10]);
    await choose(t, f.first, "Blue");
    expect(await strokes(t)).toEqual([24, 13]);
  });

  it("a player on tees of a higher par is given the difference", async () => {
    // Ladies 73.1 / 127, par 72 on a course of par 71. Ann: 20.6 x 127 / 113 + 1.1 = 24.252, 24, and 1 more stroke for par.
    const mixed = await course(`mixed links ${made}`, PAR_71, [["White", 70.1, 125]]);
    const ladies = await prisma.tee.create({ data: { courseId: mixed, name: "Ladies", position: 2, courseRating: 73.1, slopeRating: 127, par: 72, pars: JSON.stringify(PAR_72) } });
    const t = await played({ event: { teePolicy: "flight" } });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0, teeId: ladies.id } });
    await prisma.player.update({ where: { id: t.ann }, data: { groupId: flight.id } });
    await choose(t, mixed);
    const row = await prisma.roundHandicap.findFirstOrThrow({ where: { stageId: t.one, playerId: t.ann }, select: { frozen: true, frozenParStrokes: true } });
    expect(row).toEqual({ frozen: 24, frozenParStrokes: 1 });
    expect(await strokes(t)).toEqual([25, 10]);
  });
});

describe("the player is told on his own card", () => {
  const notes = (t: Made, playerId: string) => courseChosenNotes({ eventId: t.event, stageId: t.one, roundCourseId: f.first, playerId });

  it("what his strokes were and are, only where they moved, and no more once the round is scored afresh", async () => {
    const t = await played();
    await choose(t, f.first);
    expect(await notes(t, t.ann)).toEqual([expect.stringContaining("has now chosen the course for Round 1, so your handicap strokes were worked out again: 22, not 21.")]);
    expect(await notes(t, t.ben)).toEqual([]);
    expect(await press(() => openCorrection("rounds", REASON))).toEqual(DONE);
    expect(await press(() => clearRoundScores(t.one))).toEqual(DONE);
    await play(t);
    expect(await notes(t, t.ann)).toEqual([]);
  });

  it("and what his match was and is, until it is approved", async () => {
    const { t, id, home } = await scoredMatch();
    await choose(t, home);
    const said = async () => courseChosenNotes({ eventId: t.event, stageId: t.one, roundCourseId: home, playerId: t.ben, match: await matchRow(id) });
    expect(await said()).toEqual([`Your match was worked out again with the right strokes. It was all square; now ${ANN} is 1 up. Check it and approve it.`]);
    expect(await press(async () => confirmMatch(id, await asShown(id)))).toEqual(DONE);
    expect(await said()).toEqual([]);
  });
});
