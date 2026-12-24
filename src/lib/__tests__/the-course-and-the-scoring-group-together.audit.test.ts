import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { MATCH_WORKED_AGAIN, NO_LONGER_IN_DISPUTE } from "@/lib/domain/course-put-right";
import { DISPUTED_MATCH_REFUSAL, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { asShown } from "./as-shown";
import { endCorrectionOn, openCorrectionOn } from "./correction-fixture";

/**
 * A ROUND PUT RIGHT BESIDE THE SCORING AND PRIZE CHANGES, ON REAL ROWS (19 Dec 2026).
 *
 * Choosing the course a round was played on, and the scoring and prize group, each have their own tests. These cross them: a round
 * that keeps its card beside one given its course, a renamed flight's tees and prize line, flights made again before the course was
 * chosen, a result that has confirmed itself, and a result in dispute, through each of the three doors that work a match again (the
 * round's course chosen, the course's card corrected, the match moved to another course). Pressed as the organizer and the players
 * press them.
 *
 * BY HAND, Rules of Handicapping 6.1a, 100% allowance: index x slope / 113 + (Course Rating - par), rounded once.
 *                                             Ann 20.6           Ben 10.2          Cat 15.0
 *   no course: the bare index                  21                 10                15
 *   first links, White 70.1 / 125, par 71      21.888   22        10.383   10       15.693   16
 *   first links, Blue 72.4 / 133, par 71       25.646   26        13.405   13       19.055   19
 *   first links, Red 68.0 / 118, par 71        18.512   19         7.651    8       12.664   13
 *   second links, White 72.9 / 131, par 72     24.781   25        12.725   13       18.289   18
 *
 * THE PRIZE. Ann and Cat go round in 90 and Ben in 78. With no course Ben's 68 beats Ann's 69, and Cat has 75. Off Blue Ann's 64
 * beats Ben's 65, and Cat has 71.
 *
 * THE MATCH. Ben is one better than Ann on the holes of stroke index 1 to 11 and level on the rest. Given 11 (21 less 10) Ann
 * halves all eighteen. Given 12 (22 less 10) she also wins the hole of stroke index 12: Ann 1 up. The other cards are worked where
 * they are typed, hole by hole.
 *
 * THE FLIGHTS MADE AGAIN, off a card of its own (Ardmore): White 70.1 / 125, Yellow 68.2 / 118, Red 67.6 / 113, par 71.
 *                                             Cal 15.2           Eve 18.4          Ann 20.6, her own set is White
 *   no course: the bare index                  15                 18                21
 *   Red, White for Ann                         11.8     12        15.0     15       21.888   22
 *
 * The rows are this file's own, under `zz-coursegroup`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-course-and-the-scoring-group-together.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

const { addCupMatch, createCupTeams, publishCupLineup, setCupPlayerTeam } = await import("@/app/actions/cup");
const { chooseCoursePlayed, saveClubCourse, setEventCourses, setMatchCourse } = await import("@/app/actions/courses");
const { confirmMatch, disputeMatch, forfeitMatch, keepMyMatchCard, renameGroup, saveMatchScorecard, saveScorecard, saveTeamScorecard, setPrizeWinner, setRoundClosed } =
  await import("@/app/actions/tournament");
const { courseChosenNotes } = await import("../services/course-chosen-notes");
const { loadEventState } = await import("../services/tournament");
const { prizeAwardWhenNow, prizeFieldFor } = await import("../services/prize-field");
const { prizeOrder } = await import("../domain/prize-line");
const { resolveMatch } = await import("../domain/match");

const prisma = new PrismaClient();
const TAG = "zz-coursegroup";
const RUN = randomBytes(4).toString("hex");
const STAFF = `${TAG}-sec-${RUN}@example.invalid`;

const PAR_71 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const PAR_72 = new Array<number>(18).fill(4);
const IN_ORDER = Array.from({ length: 18 }, (_, i) => i + 1);
const INDEX = JSON.stringify(IN_ORDER);
/** The same index with the figures of each pair of holes changed over. */
const changedOver = (...pairs: [number, number][]): number[] => {
  const index = [...IN_ORDER];
  for (const [a, b] of pairs) [index[a - 1], index[b - 1]] = [index[b - 1], index[a - 1]];
  return index;
};
/** A card typed in runs: `runs([9, 4], [9, 5])` is nine fours and nine fives. */
const runs = (...of: [holes: number, strokes: number | null][]): (number | null)[] => of.flatMap(([n, s]) => new Array<number | null>(n).fill(s));
const FIVES = new Array<number>(18).fill(5);
/** 78: six fives and twelve fours. */
const SEVENTY_EIGHT = FIVES.map((s, i) => (i < 6 ? s : s - 1));
/** One better than a card of fives on the holes of stroke index 1 to 11. */
const BETTER_ON_11 = FIVES.map((s, i) => (i < 11 ? s - 1 : s));
const DAY = 24 * 60 * 60 * 1000;

const f = {} as { org: string; first: string; second: string };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);
type TeeSet = [name: string, rating: number, slope: number];
async function course(name: string, pars: number[], sets: TeeSet[], strokeIndex: string = INDEX): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)), strokeIndex },
  });
  for (const [position, [set, courseRating, slopeRating]] of sets.entries()) {
    await prisma.tee.create({ data: { courseId: id, name: set, position, courseRating, slopeRating, par: total(pars) } });
  }
  return id;
}
const teeOf = async (courseId: string, name: string) => (await prisma.tee.findFirstOrThrow({ where: { courseId, name } })).id;

interface Made {
  event: string;
  ann: string;
  ben: string;
  cat: string;
}
const emailOf = (who: string) => `${TAG}-${who}-${made}-${RUN}@example.invalid`;
const asStaff = (eventId: string) => {
  session.current = { email: STAFF, name: `${TAG} secretary`, eventId, role: "admin", viewRole: "admin" };
};
const asPlayer = (eventId: string, who: string) => {
  session.current = { email: emailOf(who), name: `${TAG} ${who}`, eventId, role: "player", viewRole: "player" };
};

/** A live tournament of three, on no course, with the organizer signed in. Its rounds are put in by each case. */
async function tournament(more: Record<string, unknown> = {}): Promise<Made> {
  made += 1;
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), ...more,
    },
  });
  const golfer = async (who: string, seed: number, handicap: number) =>
    (await prisma.player.create({ data: { eventId: event, name: `${TAG} ${who}`, email: emailOf(who), seed, status: "confirmed", handicap } })).id;
  const players = { ann: await golfer("ann", 1, 20.6), ben: await golfer("ben", 2, 10.2), cat: await golfer("cat", 3, 15) };
  await prisma.account.create({ data: { eventId: event, email: STAFF, name: `${TAG} secretary`, role: "admin" } });
  asStaff(event);
  return { event, ...players };
}
async function round(t: Made, position: number, more: Record<string, unknown> = {}): Promise<string> {
  const { id } = await prisma.stage.create({
    data: {
      eventId: t.event, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100,
      playedOn: `2031-05-0${position + 3}`, nine: "full", ...more,
    },
  });
  return id;
}
async function play(stageId: string, cards: [player: string, card: number[]][]) {
  for (const [player, card] of cards) expect(await saveScorecard(stageId, player, card), "fixture: the card is taken").toMatchObject({ ok: true });
}
/** What the board gives Ann, Ben and Cat in a round. */
async function strokes(t: Made, stageId: string) {
  const state = (await loadEventState(t.event))!;
  return [t.ann, t.ben, t.cat].map((p) => state.strokeHandicapFor(p, stageId));
}
const parOf = async (t: Made, stageId: string) => total((await loadEventState(t.event))!.strokeCourseFor(stageId).pars);

/** "See what changes": the question, and what "Yes" sends back. "Not now" sends nothing at all. */
async function ask(stageId: string, courseId: string, set: string) {
  const teeId = await teeOf(courseId, set);
  const asked = await chooseCoursePlayed(stageId, courseId, teeId, null);
  if (asked.ok || !asked.needsConfirm) throw new Error(`no question was asked: ${JSON.stringify(asked)}`);
  return { teeId, question: asked.question, seen: asked.seen };
}
/** "See what changes", and then "Yes". Answers with the lines she read before it. */
async function choose(stageId: string, courseId: string, set: string): Promise<readonly string[]> {
  const { teeId, question, seen } = await ask(stageId, courseId, set);
  expect(await chooseCoursePlayed(stageId, courseId, teeId, seen)).toMatchObject({ ok: true });
  return question.lines;
}

/** Everything the press could write: each player's strokes, the scores, the results, the rounds, their courses and the history. */
async function asItStands(t: Made) {
  const where = { eventId: t.event };
  const orderBy = { id: "asc" } as const;
  return {
    strokes: await prisma.roundHandicap.findMany({ where, orderBy }),
    cards: await prisma.scorecard.findMany({ where, orderBy }),
    matchCards: await prisma.matchScorecard.findMany({ where, orderBy }),
    matches: await prisma.match.findMany({ where, orderBy }),
    rounds: await prisma.stage.findMany({ where, orderBy }),
    courses: await prisma.eventCourse.findMany({ where, orderBy: { courseId: "asc" }, select: { courseId: true } }),
    history: await prisma.auditLog.findMany({ where, orderBy }),
  };
}

/** Two flights: Ann and Ben in the first, off the tees given, and Cat in the second. */
async function twoFlights(t: Made, teeId: string | null): Promise<string> {
  const first = await prisma.group.create({ data: { eventId: t.event, name: "Flight A", position: 0, teeId } });
  const second = await prisma.group.create({ data: { eventId: t.event, name: "Flight B", position: 1 } });
  await prisma.player.updateMany({ where: { id: { in: [t.ann, t.ben] } }, data: { groupId: first.id } });
  await prisma.player.update({ where: { id: t.cat }, data: { groupId: second.id } });
  return first.id;
}
/** The organizer's own rename on a live tournament, under a correction of the flights. */
async function callIt(t: Made, groupId: string, name: string) {
  await openCorrectionOn(prisma, t.event, "flights");
  expect(await renameGroup(groupId, name)).toMatchObject({ ok: true });
  await endCorrectionOn(prisma, t.event);
}

/** Two cards, and how the match stands for Ann off them where it is first scored. */
interface Cards {
  ann: (number | null)[];
  ben: (number | null)[];
  stands: string;
}
const ALL_SQUARE: Cards = { ann: FIVES, ben: BETTER_ON_11, stands: "0 after 18" };

/** Ann v Ben on two cards, in a round of matches on one course, White rated as given. */
async function matchOnItsOnlyCourse(white: TeeSet, cards: Cards, more: Record<string, unknown> = {}) {
  const t = await tournament(more);
  const home = await course(`home links ${made}`, PAR_71, [white]);
  await prisma.eventCourse.create({ data: { eventId: t.event, courseId: home } });
  const singles = await round(t, 0, { type: "Round Robin", format: "Match Play" });
  const { id: groupId } = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  const { id } = await prisma.match.create({ data: { eventId: t.event, stageId: singles, groupId, round: 1, playerAId: t.ann, playerBId: t.ben, holes: "[]" } });
  expect(await saveMatchScorecard(id, "A", cards.ann), "fixture: Ann's card").toMatchObject({ ok: true });
  expect(await saveMatchScorecard(id, "B", cards.ben), "fixture: Ben's card").toMatchObject({ ok: true });
  expect(await result(id), "fixture: the match as it was scored").toBe(cards.stands);
  return { t, id, home, singles };
}
/**
 * The same where that course had no rated tees: Ann is given 11. The course is then rated and a second one put on the tournament, so
 * the round is at neither until somebody chooses.
 */
async function matchScoredWithNoCourse(more: Record<string, unknown> = {}, cards: Cards = ALL_SQUARE) {
  const m = await matchOnItsOnlyCourse(["White", 0, 0], cards, more);
  await prisma.tee.updateMany({ where: { courseId: m.home }, data: { courseRating: 70.1, slopeRating: 125 } });
  await prisma.eventCourse.create({ data: { eventId: m.t.event, courseId: f.second } });
  expect(await result(m.id), "fixture: nothing has moved yet").toBe(cards.stands);
  return m;
}
/** Ben disputes the result on his own phone, and the organizer has the screen again. */
async function disputedByBen(t: Made, id: string) {
  asPlayer(t.event, "ben");
  expect(await disputeMatch(id, await asShown(id))).toMatchObject({ ok: true });
  asStaff(t.event);
}
const matchRow = (id: string) => prisma.match.findUniqueOrThrow({ where: { id } });
/** How the match stands for Ann, off the holes on its row: "1 after 18" is 1 up. */
async function result(id: string): Promise<string> {
  const r = resolveMatch(JSON.parse((await matchRow(id)).holes), 1);
  return `${r.lead} after ${r.played}`;
}
/** The result, whether it is in dispute, and who conceded. */
async function standing(id: string) {
  const { scoreStatus: status, forfeitedBy } = await matchRow(id);
  return { result: await result(id), status, forfeitedBy };
}
/** The last thing a player's own card tells him about the match. */
async function toldLast(t: Made, stageId: string, courseId: string, matchId: string, playerId: string): Promise<string> {
  const notes = await courseChosenNotes({ eventId: t.event, stageId, roundCourseId: courseId, playerId, match: await matchRow(matchId) });
  return notes.at(-1) ?? "";
}
const history = async (matchId: string, action: string) =>
  (await prisma.auditLog.findMany({ where: { matchId, action }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  const user = await prisma.user.create({ data: { email: STAFF, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
  f.first = await course("first links", PAR_71, [["White", 70.1, 125], ["Blue", 72.4, 133], ["Red", 68, 118]]);
  f.second = await course("second links", PAR_72, [["White", 72.9, 131]]);
});
afterAll(async () => {
  session.current = null;
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("rounds of cards", () => {
  /**
   * Round 1 has no course: 21, 10, 15. Round 2 is played at the first links, the only course there is: 22, 10, 16. Round 1 was
   * at the second links: 25, 13, 18. That makes two courses, and Round 2 must not be left at neither.
   */
  it("a finished tournament holds its round with no course as it is; reopened, that round is put right and the other keeps its card", async () => {
    const t = await tournament();
    const [one, two] = [await round(t, 0), await round(t, 1)];
    const cards: [string, number[]][] = [[t.ann, FIVES], [t.ben, FIVES], [t.cat, FIVES]];
    await play(one, cards);
    expect(await setEventCourses([f.first])).toMatchObject({ ok: true });
    await play(two, cards);
    const both = async () => ({ one: await strokes(t, one), two: await strokes(t, two) });
    expect(await both(), "fixture: as they were played").toEqual({ one: [21, 10, 15], two: [22, 10, 16] });

    await prisma.event.update({ where: { id: t.event }, data: { status: "completed", completedAt: new Date() } });
    const refused = await chooseCoursePlayed(one, f.second, await teeOf(f.second, "White"), null);
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining("The tournament is completed") });
    expect(await both()).toEqual({ one: [21, 10, 15], two: [22, 10, 16] });

    await prisma.event.update({ where: { id: t.event }, data: { status: "live", completedAt: null } });
    await choose(one, f.second, "White");
    expect(await both()).toEqual({ one: [25, 13, 18], two: [22, 10, 16] });
    expect([await parOf(t, one), await parOf(t, two)], "each on its own card").toEqual([72, 71]);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: two } })).courseId, "Round 2 says where it was played").toBe(f.first);
  });

  /** Ann and Ben's flight plays Red: 19 and 8. Cat's has no tees of its own and plays the round's White: 16. */
  it("a flight renamed after it played with no course is put right off the flight's own tees", async () => {
    const t = await tournament({ teePolicy: "flight" });
    const flight = await twoFlights(t, await teeOf(f.first, "Red"));
    const one = await round(t, 0);
    await play(one, [[t.ann, FIVES], [t.ben, FIVES], [t.cat, FIVES]]);
    expect(await strokes(t, one), "with no course there are no tees to play off").toEqual([21, 10, 15]);

    await callIt(t, flight, "Seniors");
    await choose(one, f.first, "White");
    expect(await strokes(t, one)).toEqual([19, 8, 16]);
  });

  /**
   * The flights were White for Cal, Red for nobody yet, and none for Eve and Ann. They are made again after the round, all three in the
   * Red one. Nothing says which flight each was in on the day, so today's decides, and the question says whose and which. Ann's own
   * set decides hers and she is not named. "Not now" writes nothing.
   */
  it("flights made again before the course is chosen: the question names whose tees today's flights decide, and Not now leaves everything", async () => {
    const t = await tournament({ teePolicy: "own" });
    const [cal, eve] = [t.ben, t.cat];
    await prisma.player.update({ where: { id: cal }, data: { name: `${TAG} cal`, handicap: 15.2 } });
    await prisma.player.update({ where: { id: eve }, data: { name: `${TAG} eve`, handicap: 18.4 } });
    const ardmore = await course(`ardmore ${made}`, PAR_71, [["White", 70.1, 125], ["Yellow", 68.2, 118], ["Red", 67.6, 113]], "[7,15,3,11,1,17,5,13,9,8,16,4,12,2,18,6,14,10]");
    const [white, red] = [await teeOf(ardmore, "White"), await teeOf(ardmore, "Red")];
    const flight = async (name: string, position: number, teeId: string | null) => (await prisma.group.create({ data: { eventId: t.event, name, position, teeId } })).id;
    const [a, b, c] = [await flight("Flight A", 0, white), await flight("Flight B", 1, red), await flight("Flight C", 2, null)];
    await prisma.player.update({ where: { id: cal }, data: { groupId: a } });
    await prisma.player.update({ where: { id: eve }, data: { groupId: c } });
    await prisma.player.update({ where: { id: t.ann }, data: { groupId: c, teeId: white } });
    const one = await round(t, 0);
    await play(one, [[t.ann, FIVES], [cal, FIVES], [eve, FIVES]]);
    expect(await setEventCourses([ardmore, f.second])).toMatchObject({ ok: true });
    await prisma.player.updateMany({ where: { id: { in: [t.ann, cal, eve] } }, data: { groupId: b } });
    expect(await strokes(t, one), "fixture: Ann, Cal and Eve on their bare index").toEqual([21, 15, 18]);

    const before = await asItStands(t);
    const { question } = await ask(one, ardmore, "Yellow");
    expect(question.lines.filter((l) => l.includes("not kept")), "Cal and Eve, and not Ann").toEqual([
      `The flights for Round 1 were not kept, so today's flights decide the tees: Red for ${TAG} cal and ${TAG} eve. If that is not where they played from, choose Not now.`,
    ]);
    expect(await asItStands(t), "Not now: nothing is written").toEqual(before);
    expect(await strokes(t, one)).toEqual([21, 15, 18]);

    await choose(one, ardmore, "Yellow");
    expect(await strokes(t, one), "Ann off White, Cal and Eve off Red").toEqual([22, 12, 15]);
  });

  /**
   * Ben holds the flight's best net with no course, 68 to 69, and has been paid for it. Off Blue it is Ann's, 64 to 65. The award
   * is the fixture's own row: opening a closed round takes every award back, so one still standing is one given before that rule.
   */
  it("a prize won in a flight since renamed is taken back when the course is named, the payment stays, and the flight's list is in its new order", async () => {
    const t = await tournament();
    const flight = await twoFlights(t, null);
    const one = await round(t, 0);
    await play(one, [[t.ann, FIVES], [t.ben, SEVENTY_EIGHT], [t.cat, FIVES]]);
    const { id: prize } = await prisma.prize.create({ data: { eventId: t.event, category: "Flight A — Best net", position: 0, amount: 50, winnerId: t.ben } });
    const paid = await prisma.settlement.create({ data: { eventId: t.event, fromPlayerId: t.ann, toPlayerId: t.ben, cents: 5000 } });
    await callIt(t, flight, "Seniors");
    const line = () => prisma.prize.findUniqueOrThrow({ where: { id: prize }, select: { category: true, winnerId: true } });
    expect(await line(), "the won line goes with its flight").toEqual({ category: "Seniors — Best net", winnerId: t.ben });

    await choose(one, f.first, "Blue");
    expect(await strokes(t, one)).toEqual([26, 13, 19]);
    expect(await line()).toEqual({ category: "Seniors — Best net", winnerId: null });
    expect(await prisma.settlement.findMany({ where: { eventId: t.event } })).toEqual([paid]);

    expect(await setRoundClosed(one, true, true)).toMatchObject({ ok: true });
    const list = prizeOrder("Seniors — Best net", prizeFieldFor((await loadEventState(t.event))!, await prizeAwardWhenNow(t.event)));
    expect(list.slice(0, 2).map((p) => [p.id, p.place]), "Ann 64, Ben 65").toEqual([[t.ann, 1], [t.ben, 2]]);
    expect(await setPrizeWinner(prize, t.ann)).toMatchObject({ ok: true });
  });
});

describe("a match scored with no course", () => {
  it("in dispute, its result follows the course and it is still in dispute, until the committee settles it", async () => {
    const { t, id, home, singles } = await matchScoredWithNoCourse();
    await disputedByBen(t, id);
    const before = await asItStands(t);
    await ask(singles, home, "White");
    expect(await asItStands(t), "Not now: the result, the dispute and the history are as they were").toEqual(before);

    const lines = await choose(singles, home, "White");
    expect(lines, "the organizer is told it changes, and that approving it is not what is left").toContain(
      `1 match result changes and is still in dispute: ${TAG} ann v ${TAG} ben was all square, now ${TAG} ann 1 up. To be settled on Score entry.`,
    );
    expect(lines.filter((l) => l.includes("approving again"))).toEqual([]);
    const disputed = { result: "1 after 18", status: "disputed", forfeitedBy: "" };
    expect(await standing(id), "twelve strokes, Ann 1 up").toEqual(disputed);
    for (const who of [t.ann, t.ben]) expect(await toldLast(t, singles, home, id, who)).toMatch(/ann is 1 up\. It is in dispute until it is settled\.$/);
    expect((await history(id, MATCH_WORKED_AGAIN)).filter((l) => l.includes(NO_LONGER_IN_DISPUTE)), "its dispute stands").toEqual([]);

    asPlayer(t.event, "ann");
    expect(await keepMyMatchCard(id, FIVES), "a phone sending its card late").toEqual({ ok: false, error: DISPUTED_MATCH_REFUSAL });
    expect(await standing(id)).toEqual(disputed);

    asStaff(t.event);
    expect(await confirmMatch(id, await asShown(id))).toMatchObject({ ok: true });
    expect(await standing(id)).toEqual({ ...disputed, status: "confirmed" });
  });

  /**
   * Both cards stop after 16. Ann has fives. Ben has fours to the 14th and fives on 15 and 16. Off 11 Ann halves the first eleven and
   * loses 12, 13 and 14: Ben 3&2. Off 12 she halves the 12th too: Ben 2 up after 16, with two to play.
   */
  const BEN_WON_3_AND_2: Cards = { ann: runs([16, 5], [2, null]), ben: runs([14, 4], [2, 5], [2, null]), stands: "-3 after 16" };

  it("in dispute and no longer won, it is under way and no longer in dispute: all three are told, and the players play on", async () => {
    const { t, id, home, singles } = await matchScoredWithNoCourse({}, BEN_WON_3_AND_2);
    await disputedByBen(t, id);

    const lines = await choose(singles, home, "White");
    expect(lines).toContain(
      `1 match in dispute is no longer won: ${TAG} ann v ${TAG} ben was ${TAG} ben 3&2, now ${TAG} ben 2 up after 16. It is under way and no longer in dispute. The players play on, or one side concedes.`,
    );
    expect(await standing(id)).toEqual({ result: "-2 after 16", status: "pending", forfeitedBy: "" });
    expect((await matchRow(id)).scoredAt, "it has no result yet").toBeNull();
    for (const who of [t.ann, t.ben]) {
      expect(await toldLast(t, singles, home, id, who)).toMatch(/ben is 2 up after 16\. It is no longer won, so it is under way and no longer in dispute\. Play on, or one side concedes\.$/);
    }
    const record = await history(id, MATCH_WORKED_AGAIN);
    expect(record).toHaveLength(1);
    expect(record[0].endsWith(NO_LONGER_IN_DISPUTE), record[0]).toBe(true);

    asPlayer(t.event, "ann");
    expect(await keepMyMatchCard(id, runs([17, 5], [1, null]), BEN_WON_3_AND_2.ann), "the 17th, from her phone").toMatchObject({ ok: true });
  });

  /** Ben has fours to the 13th and fives on 14 to 16: 2 up after 16 off 11, and 1 up off 12. Ann has conceded, and that stands. */
  it("conceded and in dispute, it keeps both though its holes are not over", async () => {
    const { t, id, home, singles } = await matchScoredWithNoCourse({}, { ann: runs([16, 5], [2, null]), ben: runs([13, 4], [3, 5], [2, null]), stands: "-2 after 16" });
    expect(await forfeitMatch(id, t.ann)).toMatchObject({ ok: true });
    await disputedByBen(t, id);
    const lines = await choose(singles, home, "White");
    expect(lines.filter((l) => l.includes("is still in dispute"))).toHaveLength(1);
    expect(await standing(id)).toEqual({ result: "-1 after 16", status: "disputed", forfeitedBy: t.ann });
  });

  it("that had confirmed itself is a new result once the course moves it: the players have their day again", async () => {
    const { t, id, home, singles } = await matchScoredWithNoCourse({ scoreApproval: "players" });
    await prisma.match.update({ where: { id }, data: { scoredAt: new Date(Date.now() - 3 * DAY) } });
    asPlayer(t.event, "ben");
    expect(await keepMyMatchCard(id, BETTER_ON_11), "three days on, all square stands").toEqual({ ok: false, error: SIGNED_OFF_MATCH_REFUSAL });

    asStaff(t.event);
    await choose(singles, home, "White");
    expect({ result: await result(id), status: (await matchRow(id)).scoreStatus }, "twelve strokes, Ann 1 up").toEqual({ result: "1 after 18", status: "pending" });

    asPlayer(t.event, "ben");
    expect(await disputeMatch(id, await asShown(id)), "Ben never saw this one, so he may dispute it").toMatchObject({ ok: true });
  });

  /** Four balls, each at 100% off the lowest: Ann and Amy are given 11 each, and 12 off White. The best of two like cards is either. */
  it("between two pairs in dispute, its result follows the course, it is still in dispute, and the old signatures are gone", async () => {
    const t = await tournament({ status: "draft" });
    await prisma.player.delete({ where: { id: t.cat } });
    const partner = async (who: string, seed: number, handicap: number) =>
      (await prisma.player.create({ data: { eventId: t.event, name: `${TAG} ${who}`, email: emailOf(who), seed, status: "confirmed", handicap } })).id;
    const blues = [t.ann, await partner("amy", 3, 20.6)];
    const whites = [t.ben, await partner("bob", 4, 10.2)];
    const home = await course(`cup links ${made}`, PAR_71, [["White", 0, 0]]);
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: home } });
    const session = await round(t, 0, { type: "Team Session", format: "Four-Ball" });
    expect(await createCupTeams("zz blues", "zz whites"), "fixture: the teams").toMatchObject({ ok: true });
    const [a, b] = await prisma.group.findMany({ where: { eventId: t.event }, orderBy: { position: "asc" } });
    for (const [team, players] of [[a.id, blues], [b.id, whites]] as const) {
      for (const p of players) expect(await setCupPlayerTeam(p, team), "fixture: a player's team").toMatchObject({ ok: true });
    }
    await prisma.event.update({ where: { id: t.event }, data: { status: "live" } });
    expect(await addCupMatch(session, blues, whites), "fixture: the match").toMatchObject({ ok: true });
    expect(await publishCupLineup(session), "fixture: the lineup").toMatchObject({ ok: true });
    const m = await prisma.match.findFirstOrThrow({ where: { stageId: session } });
    for (const p of blues) expect(await saveTeamScorecard(m.teamAId, p, m.id, FIVES), "fixture: a card").toMatchObject({ ok: true });
    for (const p of whites) expect(await saveTeamScorecard(m.teamBId, p, m.id, BETTER_ON_11), "fixture: a card").toMatchObject({ ok: true });
    expect(await result(m.id), "fixture: eleven strokes each, all square").toBe("0 after 18");
    await prisma.match.update({ where: { id: m.id }, data: { attestedBy: JSON.stringify([t.ben]) } });
    expect(await disputeMatch(m.id, await asShown(m.id))).toMatchObject({ ok: true });
    await prisma.tee.updateMany({ where: { courseId: home }, data: { courseRating: 70.1, slopeRating: 125 } });
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });

    const lines = await choose(session, home, "White");
    expect(lines.filter((l) => l.startsWith("1 match result changes and is still in dispute: "))).toHaveLength(1);
    expect(await standing(m.id), "twelve each, and they win the 12th").toEqual({ result: "1 after 18", status: "disputed", forfeitedBy: "" });
    expect((await matchRow(m.id)).attestedBy).toBe("[]");
  });
});

/**
 * THE OTHER TWO DOORS that work a match again. The match is scored off White 70.1 / 125 at its only course, so Ann is given 12 from the
 * start: the holes of stroke index 1 to 12, which on that card are holes 1 to 12.
 */
describe("a match in dispute whose course changes after it is scored", () => {
  const WHITE: TeeSet = ["White", 70.1, 125];
  const doors = {
    "its course's card is corrected": async (m: Awaited<ReturnType<typeof matchOnItsOnlyCourse>>, index: number[]) => {
      const { name } = await prisma.course.findUniqueOrThrow({ where: { id: m.home } });
      return saveClubCourse({ id: m.home, name, city: "", pars: PAR_71, yards: PAR_71.map(() => 380), strokeIndex: index, played: "rescore" });
    },
    "it is moved to another course": async (m: Awaited<ReturnType<typeof matchOnItsOnlyCourse>>, index: number[]) =>
      setMatchCourse(m.id, await course(`away links ${made}`, PAR_71, [WHITE], JSON.stringify(index))),
  } as const;
  const each = Object.entries(doors);

  /**
   * Ann has fives. Ben has fours to the 9th (halved), threes on 10 to 12 (his), fives on 13 to 15 (halved), sixes on 16 and 17 (hers)
   * and a five on 18: Ben 1 up. With 11 and 13 changed over, and 12 and 14, she is given 13 and 14 and not 11 and 12. Those two stay
   * his, and she wins 13 and 14: Ann 1 up.
   */
  it.each(each)("%s and the other player has won: it is still in dispute", async (_, door) => {
    const m = await matchOnItsOnlyCourse(WHITE, { ann: FIVES, ben: runs([9, 4], [3, 3], [3, 5], [2, 6], [1, 5]), stands: "-1 after 18" });
    await disputedByBen(m.t, m.id);
    expect(await door(m, changedOver([11, 13], [12, 14]))).toMatchObject({ ok: true });
    expect(await standing(m.id)).toEqual({ result: "1 after 18", status: "disputed", forfeitedBy: "" });
  });

  /**
   * Ben has fours to the 11th (halved), a three on 12 (his) and fives after it (halved): Ben 1 up. With 12 and 13 changed over Ann wins
   * the 13th: all square after 18, which is a result as much as a win is.
   */
  it.each(each)("%s and it is level after the 18th: it is still in dispute", async (_, door) => {
    const m = await matchOnItsOnlyCourse(WHITE, { ann: FIVES, ben: runs([11, 4], [1, 3], [6, 5]), stands: "-1 after 18" });
    await disputedByBen(m.t, m.id);
    if (door === doors["it is moved to another course"]) {
      asPlayer(m.t.event, "ann");
      expect(await setMatchCourse(m.id, f.second), "a player may not move a match in dispute").toEqual({ ok: false, error: DISPUTED_MATCH_REFUSAL });
      expect((await matchRow(m.id)).courseId).toBeNull();
      asStaff(m.t.event);
    }
    expect(await door(m, changedOver([12, 13]))).toMatchObject({ ok: true });
    expect(await standing(m.id)).toEqual({ result: "0 after 18", status: "disputed", forfeitedBy: "" });
  });

  /**
   * Both cards stop after 16. Ben has fours to the 11th (halved), a three on 12 and fours on 13 and 14 (his), and fives on 15 and 16
   * (halved): Ben 3&2. With 12 and 13 changed over Ann halves the 13th: Ben 2 up after 16, with two to play.
   */
  it.each(each)("%s and it is no longer won: it is under way, no longer in dispute, and the history says so", async (_, door) => {
    const m = await matchOnItsOnlyCourse(WHITE, { ann: runs([16, 5], [2, null]), ben: runs([11, 4], [1, 3], [2, 4], [2, 5], [2, null]), stands: "-3 after 16" });
    await disputedByBen(m.t, m.id);
    expect(await door(m, changedOver([12, 13]))).toMatchObject({ ok: true });
    expect(await standing(m.id)).toEqual({ result: "-2 after 16", status: "pending", forfeitedBy: "" });
    expect((await history(m.id, "score")).filter((l) => l.endsWith(NO_LONGER_IN_DISPUTE))).toHaveLength(1);
  });
});
