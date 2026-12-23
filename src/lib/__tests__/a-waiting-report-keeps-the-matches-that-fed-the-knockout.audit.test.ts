import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A WAITING REPORT ON THE NEXT TIE HOLDS THE MATCHES THAT FED THE KNOCKOUT, when their round's course is chosen (23 Dec 2026), on real
 * rows. Written before the build, by somebody other than the builder (STANDARDS t).
 *
 * THE TWO RULINGS IT RESTS ON:
 * - The round with no course, 19 Dec 2026, state 4b: "Next tie has a score or a result: the earlier match keeps its result and its
 *   strokes". Choosing the course still names it (the ruling of 19 Dec on a course written by the app, a.).
 * - The redraw race, 22 Dec 2026, Q3: "a WAITING REPORT COUNTS AS PLAYED". A result reported and not yet approved is the players saying
 *   the match was played, and it is counted "under the same lock as results".
 * So a report waiting on the knockout's tie holds the round's matches exactly as a result does, and a report that lands after the press
 * has read the tournament and before it takes the event's lock is seen there: the press is refused as busy, and nothing moves.
 *
 * BY HAND, Rules of Handicapping 6.1a: index x slope / 113 + (Course Rating - par), rounded once. Ann 20.6, Ben 10.2.
 *   no rated tees (the bare index)              21                         10                         Ann gets 11
 *   home links, White 70.1 / 125, par 71        22.788 - 0.9 = 21.888  22  11.283 - 0.9 = 10.383  10  Ann gets 12
 * THE MATCH, Rule 3.2 with the strokes given on holes of stroke index 1 up: Ben is one better than Ann on the holes of stroke index 1 to
 * 11 and level on the rest. Given 11 she halves all eighteen: all square. Given 12 she also wins the hole of stroke index 12: Ann 1 up.
 *
 * Each test is in a club of its own under `zz-heldbyreport`, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-waiting-report-keeps-the-matches-that-fed-the-knockout.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * ANOTHER DESK'S WRITE, BETWEEN THE PRESS'S READ AND ITS LOCK. It lands once, just before the press opens its first transaction (the one
 * that takes the event's lock), so after the press has read the tournament to make its plan. The press holds no row yet, so the
 * staging waits for nothing (`lands-in-between.ts`). A transaction handed a list of writes, not a function, takes no lock and is passed over.
 */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0, failed: "" }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const client = new Client();
  const open = client.$transaction.bind(client) as unknown as (...args: unknown[]) => Promise<unknown>;
  const opened = async (...args: unknown[]) => {
    const run = lands.run;
    if (run && typeof args[0] === "function") {
      lands.run = null;
      try {
        await landsFreely(run);
        lands.ran += 1;
      } catch (e) {
        lands.failed = e instanceof Error ? e.message : String(e);
        throw e;
      }
    }
    return open(...args);
  };
  return {
    prisma: new Proxy(client, {
      get(target, key) {
        if (key === "$transaction") return opened;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  };
});

const { chooseCoursePlayed } = await import("@/app/actions/courses");
const { saveMatchScorecard } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { resolveMatch } = await import("../domain/match");

const prisma = new PrismaClient();
const MARK = "zz-heldbyreport";
const RUN = randomBytes(4).toString("hex");
const ANN = `${MARK} Ann`;
const BEN = `${MARK} Ben`;

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const INDEX = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
const FIVES = new Array<number>(18).fill(5);
/** One better than a card of fives on the holes of stroke index 1 to 11. */
const BETTER_ON_11 = FIVES.map((s, i) => (i < 11 ? s - 1 : s));
const DONE = { ok: true, error: "" };
/** The knockout's first tie, keyed as the Bracket keys it. */
const TIE = "winners-0-0";

/** The question's line for 4b, as the app already says it where the next tie has a result. */
const HELD = "Round 1's matches keep their results and their strokes, because the knockout has already started.";
/** The press's answer when somebody else wrote while it was deciding (the words every Event-lock door gives). */
const BUSY = "Something else on this tournament is being saved right now. Try again in a moment.";

const f = {} as { org: string; email: string; club: string; second: string };
let made = 0;

async function cleanup(mark = MARK) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: mark } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
}

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);
type TeeSet = [name: string, rating: number, slope: number];
async function course(name: string, pars: number[], sets: TeeSet[]): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${MARK} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)), strokeIndex: INDEX },
  });
  for (const [position, [set, courseRating, slopeRating]] of sets.entries()) {
    await prisma.tee.create({ data: { courseId: id, name: set, position, courseRating, slopeRating, par: total(pars) } });
  }
  return id;
}
const teeOf = async (courseId: string, name = "White") => (await prisma.tee.findFirstOrThrow({ where: { courseId, name } })).id;

/** One test in a club of its own, gone afterwards whatever happened in it. */
const inAClub = (name: string, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    f.club = `${MARK} club ${made} ${RUN}`;
    f.email = `${MARK}-sec-${made}-${RUN}@example.invalid`;
    try {
      f.org = (await prisma.organization.create({ data: { name: f.club, kind: "club" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${MARK} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.second = await course("second links", new Array<number>(18).fill(4), [["White", 72.9, 131]]);
      await body();
    } finally {
      session.current = null;
      lands.run = null;
      await cleanup(f.club);
      await prisma.user.deleteMany({ where: { email: f.email } });
    }
  });

interface Made {
  event: string;
  one: string;
  ann: string;
  ben: string;
}

async function golfer(eventId: string, name: string, seed: number, handicap: number): Promise<string> {
  const email = `${MARK}-g${seed}-${made}-${RUN}@example.invalid`;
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

/**
 * Round 1, a round of matches whose only course has no rated tees, Ann v Ben scored on both cards: all square off the bare indexes. Round
 * 2 is the knockout those matches feed, and nobody has played in it. Then the White tees are rated and a second course is put on the
 * tournament, so Round 1 is at neither until somebody chooses: it is offered to be put right.
 */
async function fedTheKnockout() {
  const home = await course("home links", PAR_71, [["White", 0, 0]]);
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${MARK} weekend ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event, courseId: home } });
  const stage = (position: number, type: string) =>
    prisma.stage.create({
      data: {
        eventId: event, position, type, format: "Match Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: `2031-05-0${position + 3}`,
        nine: "full", description: `Round ${position + 1}`,
      },
    });
  const { id: one } = await stage(0, "Round Robin");
  await stage(1, "Bracket Stage");
  const t: Made = { event, one, ann: await golfer(event, ANN, 1, 20.6), ben: await golfer(event, BEN, 2, 10.2) };
  await prisma.account.create({ data: { eventId: event, email: f.email, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: f.email, name: `${MARK} secretary`, eventId: event, role: "admin", viewRole: "admin" };

  const group = await prisma.group.create({ data: { eventId: event, name: `${MARK} flight`, position: 0 } });
  const { id } = await prisma.match.create({ data: { eventId: event, stageId: one, groupId: group.id, round: 1, playerAId: t.ann, playerBId: t.ben, holes: "[]" } });
  const saved = [await press(() => saveMatchScorecard(id, "A", FIVES)), await press(() => saveMatchScorecard(id, "B", BETTER_ON_11))];
  expect(saved, "fixture: both cards").toEqual([DONE, DONE]);
  expect({ result: await result(id), gets: await gets(t, id) }, "fixture: eleven strokes, all square").toEqual({ result: "0 after 18", gets: [21, 10] });
  await prisma.tee.updateMany({ where: { courseId: home, name: "White" }, data: { courseRating: 70.1, slopeRating: 125 } });
  await prisma.eventCourse.create({ data: { eventId: event, courseId: f.second } });
  return { t, id, home };
}

/**
 * Ben reports that he beat Ann 3&2 in the knockout's first tie, and the report waits for the committee to approve it. As the player's
 * own door leaves it: the draw written down, and the report naming the tie its page drew (n14, A074). No result is recorded.
 */
async function reportWaits(t: Made) {
  await prisma.event.update({ where: { id: t.event }, data: { bracketDraw: JSON.stringify([t.ann, t.ben]) } });
  await prisma.bracketReport.create({
    data: { eventId: t.event, key: TIE, winnerId: t.ben, result: "3&2", reportedById: t.ben, reportedBy: BEN, players: `${t.ann}|${t.ben}` },
  });
}
const reportsOf = (t: Made) => prisma.bracketReport.findMany({ where: { eventId: t.event }, select: { key: true, winnerId: true, result: true } });

const matchRow = (id: string) => prisma.match.findUniqueOrThrow({ where: { id } });
/** How the match stands for Ann, off the holes on its row: "1 after 18" is 1 up. */
async function result(id: string): Promise<string> {
  const r = resolveMatch(JSON.parse((await matchRow(id)).holes), 1);
  return `${r.lead} after ${r.played}`;
}
async function gets(t: Made, id: string) {
  const state = (await loadEventState(t.event))!;
  return [t.ann, t.ben].map((p) => state.matchHandicapFor(p, id));
}
const courseOf = async (t: Made) => (await prisma.stage.findUniqueOrThrow({ where: { id: t.one }, select: { courseId: true } })).courseId;

/** Everything the press can write, to show that it wrote nothing. The report and the draw are the other desk's, and are left out. */
async function everything(t: Made): Promise<string> {
  const where = { eventId: t.event };
  const orderBy = { id: "asc" } as const;
  return JSON.stringify([
    await prisma.stage.findMany({ where, orderBy, select: { id: true, courseId: true, teeId: true, nine: true } }),
    await prisma.roundHandicap.findMany({ where, orderBy }),
    await prisma.match.findMany({ where, orderBy }),
    await prisma.eventCourse.findMany({ where, orderBy: { courseId: "asc" }, select: { courseId: true } }),
    await prisma.scorecard.findMany({ where, orderBy }),
    await prisma.bracketWinner.findMany({ where, orderBy }),
    await prisma.auditLog.count({ where }),
  ]);
}

/** "See what changes": the question, with nothing written. */
async function ask(t: Made, courseId: string, teeId: string) {
  const before = await everything(t);
  const r = await chooseCoursePlayed(t.one, courseId, teeId, null);
  expect(await everything(t), "asking wrote something").toBe(before);
  if (r.ok || !r.needsConfirm) throw new Error(`no question was asked: ${JSON.stringify(r)}`);
  return r;
}
/** And then "Yes". */
async function choose(t: Made, courseId: string) {
  const teeId = await teeOf(courseId);
  const asked = await ask(t, courseId, teeId);
  expect(await press(() => chooseCoursePlayed(t.one, courseId, teeId, asked.seen)), "the Yes was not taken").toEqual(DONE);
  return asked.question;
}

/** "Yes", with another desk's write landing between the press's read and its lock: its answer. */
async function yesWhileLanding(t: Made, courseId: string, teeId: string, seen: string, landing: () => Promise<unknown>): Promise<Answer> {
  lands.ran = 0;
  lands.failed = "";
  lands.run = landing;
  const answer = await press(() => chooseCoursePlayed(t.one, courseId, teeId, seen));
  lands.run = null;
  expect({ landed: lands.ran, failed: lands.failed }, "fixture: the other desk's write landed").toEqual({ landed: 1, failed: "" });
  return answer;
}

beforeAll(() => cleanup());
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a round's course is chosen while a report waits on the knockout it fed (4b with Q3)", () => {
  inAClub("R-A: the next tie has a waiting report and no result: the round's matches keep their results and their strokes, as if it were played", async () => {
    const { t, id, home } = await fedTheKnockout();
    await reportWaits(t);
    expect(await prisma.bracketWinner.count({ where: { eventId: t.event } }), "fixture: no result is recorded").toBe(0);
    const question = await choose(t, home);
    expect({ result: await result(id), gets: await gets(t, id) }, "Q3: a waiting report counts as played, so 4b holds the match: all square, 21 and 10").toEqual({
      result: "0 after 18",
      gets: [21, 10],
    });
    expect(question.lines, "the question says the matches are held").toContain(HELD);
    expect(question.strokes, "no player's strokes are offered to change").toBeNull();
    expect(await courseOf(t), "the course is named all the same").toBe(home);
    expect(await reportsOf(t), "the report still waits, untouched").toEqual([{ key: TIE, winnerId: t.ben, result: "3&2" }]);
  });

  inAClub("R-B: the report lands after the press has read the tournament and before its lock: refused as busy, and nothing is moved", async () => {
    const { t, id, home } = await fedTheKnockout();
    const white = await teeOf(home);
    const { question, seen } = await ask(t, home, white);
    expect(question.lines, "fixture: asked before the report, nothing holds the matches").not.toContain(HELD);
    const before = await everything(t);
    const answer = await yesWhileLanding(t, home, white, seen, () => reportWaits(t));
    expect(answer, "the report landed before the lock: the press must ask again under it and refuse").toEqual({ ok: false, error: BUSY });
    expect(await everything(t), "the refused press wrote something").toBe(before);
    expect({ result: await result(id), gets: await gets(t, id), course: await courseOf(t) }, "nothing moved").toEqual({ result: "0 after 18", gets: [21, 10], course: null });
    expect(await reportsOf(t), "the report still waits, untouched").toEqual([{ key: TIE, winnerId: t.ben, result: "3&2" }]);
    // The step after: asked again, the secretary is told that the matches now keep their results.
    expect((await ask(t, home, white)).question.lines, "asked again after the refusal").toContain(HELD);
  });

  inAClub("CONTROL: a knockout follows with no result and no report: the match is worked again at the course chosen, 22 and 10, Ann 1 up", async () => {
    const { t, id, home } = await fedTheKnockout();
    const question = await choose(t, home);
    expect({ result: await result(id), gets: await gets(t, id) }).toEqual({ result: "1 after 18", gets: [22, 10] });
    expect(question.lines).not.toContain(HELD);
    expect(await courseOf(t)).toBe(home);
  });
});
