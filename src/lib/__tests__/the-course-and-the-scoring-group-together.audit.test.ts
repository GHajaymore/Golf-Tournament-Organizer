import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { DISPUTED_MATCH_REFUSAL, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { endCorrectionOn, openCorrectionOn } from "./correction-fixture";

/**
 * A ROUND PUT RIGHT BESIDE THE SCORING AND PRIZE CHANGES, ON REAL ROWS (19 Dec 2026).
 *
 * Choosing the course a round was played on, and the scoring and prize group, each have their own tests. These five cross them:
 * a round that keeps its card beside one given its course, a renamed flight's tees and prize line, a result in dispute, and a
 * result that has confirmed itself. Pressed as the organizer and the players press them.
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
 * halves all eighteen. Given 12 (22 less 10) she also wins the hole of stroke index 12: Ann 1 up.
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

const { chooseCoursePlayed, setEventCourses } = await import("@/app/actions/courses");
const { confirmMatch, disputeMatch, keepMyMatchCard, renameGroup, saveMatchScorecard, saveScorecard, setPrizeWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { prizeAwardWhenNow, prizeFieldFor } = await import("../services/prize-field");
const { prizeOrder } = await import("../domain/prize-line");
const { resolveMatch } = await import("../domain/match");

const prisma = new PrismaClient();
const TAG = "zz-coursegroup";
const RUN = randomBytes(4).toString("hex");
const STAFF = `${TAG}-sec-${RUN}@example.invalid`;

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const PAR_72 = new Array<number>(18).fill(4);
const INDEX = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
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
async function course(name: string, pars: number[], sets: TeeSet[]): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)), strokeIndex: INDEX },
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
const emailOf = (who: string) => `${TAG}-${who}-${made}-${RUN}@example.invalid`;
const asStaff = (eventId: string) => {
  session.current = { email: STAFF, name: `${TAG} secretary`, eventId, role: "admin", viewRole: "admin" };
};
const asPlayer = (eventId: string, who: string) => {
  session.current = { email: emailOf(who), name: `${TAG} ${who}`, eventId, role: "player", viewRole: "player" };
};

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

/** "See what changes", and then "Yes". */
async function choose(stageId: string, courseId: string, set: string) {
  const teeId = await teeOf(courseId, set);
  const asked = await chooseCoursePlayed(stageId, courseId, teeId, null);
  if (asked.ok || !asked.needsConfirm) throw new Error(`no question was asked: ${JSON.stringify(asked)}`);
  expect(await chooseCoursePlayed(stageId, courseId, teeId, asked.seen)).toMatchObject({ ok: true });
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

/**
 * Ann v Ben on two cards, in a round of matches whose only course had no rated tees: Ann is given 11, all square. The course is then
 * rated and a second one put on the tournament, so the round is at neither until somebody chooses.
 */
async function matchScoredWithNoCourse(more: Record<string, unknown> = {}) {
  const t = await tournament(more);
  const home = await course(`home links ${made}`, PAR_71, [["White", 0, 0]]);
  await prisma.eventCourse.create({ data: { eventId: t.event, courseId: home } });
  const singles = await round(t, 0, { type: "Round Robin", format: "Match Play" });
  const { id: groupId } = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  const { id } = await prisma.match.create({ data: { eventId: t.event, stageId: singles, groupId, round: 1, playerAId: t.ann, playerBId: t.ben, holes: "[]" } });
  expect(await saveMatchScorecard(id, "A", FIVES), "fixture: Ann's card").toMatchObject({ ok: true });
  expect(await saveMatchScorecard(id, "B", BETTER_ON_11), "fixture: Ben's card").toMatchObject({ ok: true });
  await prisma.tee.updateMany({ where: { courseId: home }, data: { courseRating: 70.1, slopeRating: 125 } });
  await prisma.eventCourse.create({ data: { eventId: t.event, courseId: f.second } });
  expect(await result(id), "fixture: eleven strokes, all square").toBe("0 after 18");
  return { t, id, home, singles };
}
const matchRow = (id: string) => prisma.match.findUniqueOrThrow({ where: { id } });
/** How the match stands for Ann, off the holes on its row: "1 after 18" is 1 up. */
async function result(id: string): Promise<string> {
  const r = resolveMatch(JSON.parse((await matchRow(id)).holes), 1);
  return `${r.lead} after ${r.played}`;
}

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
    asPlayer(t.event, "ben");
    expect(await disputeMatch(id)).toMatchObject({ ok: true });

    asStaff(t.event);
    await choose(singles, home, "White");
    const standing = async () => ({ result: await result(id), status: (await matchRow(id)).scoreStatus });
    expect(await standing(), "twelve strokes, Ann 1 up").toEqual({ result: "1 after 18", status: "disputed" });

    asPlayer(t.event, "ann");
    expect(await keepMyMatchCard(id, FIVES), "a phone sending its card late").toEqual({ ok: false, error: DISPUTED_MATCH_REFUSAL });
    expect(await standing()).toEqual({ result: "1 after 18", status: "disputed" });

    asStaff(t.event);
    expect(await confirmMatch(id)).toMatchObject({ ok: true });
    expect(await standing()).toEqual({ result: "1 after 18", status: "confirmed" });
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
    expect(await disputeMatch(id), "Ben never saw this one, so he may dispute it").toMatchObject({ ok: true });
  });
});
