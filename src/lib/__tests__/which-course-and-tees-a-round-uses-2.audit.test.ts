import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * WHICH COURSE AND TEES A ROUND USES, the second hunt (the Negative Tester, 19 Dec 2026), on real rows: what
 * `which-course-and-tees-a-round-uses.audit.test.ts` did not try. Ladies' tees and a mixed field, team cups, club leagues,
 * one match somewhere else, nine holes, players choosing the course, the directory's card, a flight's tees, two presses.
 *
 * Every case presses the real server actions with real saves, and asserts the RIGHT answer, so a fault is a red test. Each
 * asserts its fixture first: a red on a line marked "fixture" is the test's, not the app's.
 *
 * BY HAND, Rules of Handicapping 6.1a, index 20.6, in hundred-and-thirteenths, then Course Rating less par, rounded once.
 *   first links   White 70.1 / 125, par 71     2575.0 / 113 = 22.788 - 0.9 = 21.888   22
 *                 Blue  72.4 / 133             2739.8 / 113 = 24.246 + 1.4 = 25.646   26
 *                 Red   68.0 / 118 (women)     2430.8 / 113 = 21.512 - 3.0 = 18.512   19
 *   second links  White 72.9 / 131, par 72     2698.6 / 113 = 23.881 + 0.9 = 24.781   25
 *                 Blue  74.4 / 137             2822.2 / 113 = 24.975 + 2.4 = 27.375   27
 *                 Red   72.5 / 124 (women)     2554.4 / 113 = 22.605 + 0.5 = 23.105   23
 *   first's White against the corrected card, par 72               22.788 - 1.9 = 20.888   21
 *   no rating, or no course                                                      20.6     21
 *   back nine     first White, 10.3 index     1287.5 / 113 = 11.394 + 35.05 - 35.5 = 10.944   11
 *                 second White                1349.3 / 113 = 11.941 + 36.45 - 36.0 = 12.391   12
 *   a nine-hole course, 66.0 / 116 for twice round, nine of par 35
 *                 twice round, par 70         2389.6 / 113 = 21.147 - 4.0 = 17.147   17
 *                 once round, 10.3 index      1194.8 / 113 = 10.573 + 33.0 - 35.0 = 8.573   9
 *   foursomes, half of the pair together: two of 21.888 give 22, two of 24.781 give 25, two of 20.6 give 21
 *
 * The rows are this file's own, under `zz-coursehunt2`: a club for each test, deleted in its `finally`.
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** The directory answers with the first links, its 4th a par 5. Only the network is replaced. */
const DIRECTORY_ID = "zz-coursehunt2-directory";
vi.mock("@/lib/services/course-directory", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/course-directory")>();
  return {
    ...real,
    fetchLiveDirectoryCourse: async (id: string) =>
      id === DIRECTORY_ID
        ? {
            id, name: "ZZ directory links", city: "", state: "", country: "", website: "", address: "",
            card: {
              usable: true as const,
              pars: [4, 4, 4, 5, ...new Array<number>(13).fill(4), 3],
              strokeIndex: Array.from({ length: 18 }, (_, i) => i + 1),
              yards: new Array<number>(18).fill(380),
            },
            tees: [],
          }
        : null,
  };
});

const { applySourceCard, deleteTee, nameMatchVenue, saveClubCourse, setEventCourses, setFlightTee, setMatchCourse, setStageCourse } = await import("@/app/actions/courses");
const { addCupMatch, createCupTeams, publishCupLineup, setCupPlayerTeam } = await import("@/app/actions/cup");
const { drawLeagueWeek, nominatePair } = await import("@/app/actions/league");
const { saveMatchScorecard, saveScorecard, saveTeamScorecard } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { roundCardLines } = await import("../services/round-card-lines");
const { teamsByMatch } = await import("../services/teams");

const prisma = new PrismaClient();
/** A second connection, which holds a row while the presses under test wait for it. */
const racer = new PrismaClient();
const TAG = "zz-coursehunt2";
const RUN = randomBytes(4).toString("hex");

const PAR_71 = [...new Array<number>(17).fill(4), 3];
const PAR_72 = new Array<number>(18).fill(4);
/** The first links with its 4th corrected to a par 5: 72. */
const CORRECTED = PAR_71.map((p, i) => (i === 3 ? 5 : p));
const NINE_OF_35 = [...new Array<number>(8).fill(4), 3];
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
/** The second links' stroke index is the first's turned round, so whose card a match is on can be told. */
const TURNED = [...ONE_TO_18].reverse();
const LENGTHS = new Array<number>(18).fill(380);
const FIVES = new Array<number>(18).fill(5);
const OWN_CARD = {
  course: "zz typed links", customPars: JSON.stringify(PAR_71), customYards: JSON.stringify(LENGTHS), customStrokeIndex: JSON.stringify(ONE_TO_18),
};
const WOMAN = { gender: "female" };
const DONE = { ok: true, error: "" };

const f = {} as { org: string; email: string; first: string; second: string; third: string };
let made = 0;

const total = (pars: readonly number[]) => pars.reduce((a, b) => a + b, 0);

const tee = async (courseId: string, name: string, position: number, courseRating: number, slopeRating: number, par: number, gender = "any") =>
  (await prisma.tee.create({ data: { courseId, name: `${TAG} ${name}`, position, courseRating, slopeRating, par, gender } })).id;

/** A course whose first set nobody has rated, then the sets a case gives. */
async function course(name: string, pars: number[], index: number[], sets: [string, number, number, string?][]): Promise<string> {
  const { id } = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map(() => 380)), strokeIndex: JSON.stringify(index),
    },
  });
  const par = pars.length === 9 ? total(pars) * 2 : total(pars);
  await tee(id, "Gold", 0, 0, 0, par);
  for (const [i, [set, rating, slope, gender]] of sets.entries()) await tee(id, set, i + 1, rating, slope, par, gender);
  return id;
}

async function cleanup(club = TAG) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: club } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: club } } });
}

/** One test in a club of its own, gone afterwards whatever happened in it. */
const inAClub = (name: string, body: () => Promise<void>) =>
  it(name, async () => {
    made += 1;
    const club = `${TAG} club ${made} ${RUN}`;
    f.email = `${TAG}-sec-${made}-${RUN}@example.invalid`;
    try {
      f.org = (await prisma.organization.create({ data: { name: club, kind: "club" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.first = await course("first links", PAR_71, ONE_TO_18, [["White", 70.1, 125], ["Blue", 72.4, 133], ["Red", 68, 118, "women"]]);
      f.second = await course("second links", PAR_72, TURNED, [["White", 72.9, 131], ["Blue", 74.4, 137], ["Red", 72.5, 124, "women"]]);
      f.third = await course("third links", PAR_72, TURNED, [["White", 72.9, 131], ["Blue", 74.4, 137], ["Red", 72.5, 124, "women"]]);
      await body();
    } finally {
      session.current = null;
      await cleanup(club);
      await prisma.user.deleteMany({ where: { email: f.email } });
    }
  });

interface Made {
  event: string;
  one: string;
  two: string;
  players: string[];
}

interface Wanted {
  venues?: string[];
  event?: Record<string, unknown>;
  one?: Record<string, unknown>;
  two?: Record<string, unknown>;
  golfers?: Record<string, unknown>[];
}
const MATCHES = { type: "Round Robin", format: "Match Play" };

async function tournament(want: Wanted = {}): Promise<Made> {
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), ...want.event,
    },
  });
  for (const courseId of want.venues ?? [f.first]) await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const round = (position: number, more: Record<string, unknown> = {}) =>
    prisma.stage.create({
      data: {
        eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100,
        playedOn: `2031-05-0${position + 3}`, nine: "full", ...more,
      },
    });
  const one = await round(0, want.one);
  const two = await round(1, want.two);
  const players: string[] = [];
  for (const [i, more] of (want.golfers ?? [{}, {}]).entries()) {
    const n = i + 1;
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} golfer ${n}`, email: `${TAG}-g${n}-${made}-${RUN}@example.invalid`, seed: n, status: "confirmed", handicap: 20.6, ...more },
    });
    players.push(p.id);
  }
  await prisma.account.create({ data: { eventId: event.id, email: f.email, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: f.email, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return { event: event.id, one: one.id, two: two.id, players };
}

/** Singles between neighbours in the list of players, in one round. */
async function matches(t: Made, stageId: string): Promise<string[]> {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  const ids: string[] = [];
  for (let i = 0; i + 1 < t.players.length; i += 2) {
    const m = await prisma.match.create({
      data: { eventId: t.event, stageId, groupId: group.id, round: i / 2 + 1, playerAId: t.players[i], playerBId: t.players[i + 1], holes: "[]" },
    });
    ids.push(m.id);
  }
  return ids;
}

type Answer = { ok: boolean; error: string };
/** An action's answer, a thrown refusal being a refusal too. */
async function press(act: () => Promise<{ ok?: boolean; error?: string }>): Promise<Answer> {
  try {
    const r = await act();
    return { ok: r.ok ?? !r.error, error: r.error ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Every player's card, as Score entry saves it, and what each save was answered. */
async function cards(t: Made, stageId: string, holes = 18): Promise<Answer[]> {
  const said: Answer[] = [];
  for (const p of t.players) said.push(await press(() => saveScorecard(stageId, p, FIVES.slice(0, holes))));
  return said;
}
async function play(t: Made, stageId: string, holes = 18) {
  expect(await cards(t, stageId, holes), "fixture: the cards are taken").toEqual(t.players.map(() => DONE));
}
const matchCards = async (matchId: string) => [
  await press(() => saveMatchScorecard(matchId, "A", FIVES)),
  await press(() => saveMatchScorecard(matchId, "B", FIVES)),
];

/** What the board reads a round off: the par of its card, and each player's strokes. */
async function read(t: Made, stageId: string) {
  const state = (await loadEventState(t.event))!;
  return { par: total(state.strokeCourseFor(stageId).pars), strokes: t.players.map((p) => state.strokeHandicapFor(p, stageId)) };
}
/** What the board reads one singles match off: side A's strokes, and the stroke index they fall by. */
async function readMatch(t: Made, matchId: string) {
  const state = (await loadEventState(t.event))!;
  const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
  return { strokes: state.matchHandicapFor(m.playerAId, matchId), index: state.countbackCardFor({ id: matchId }) };
}
/** The strokes a pair's one ball is given in the only match of a round. */
async function readPair(t: Made, stageId: string): Promise<number | undefined> {
  const stage = await prisma.stage.findUniqueOrThrow({ where: { id: stageId } });
  const m = await prisma.match.findFirstOrThrow({ where: { stageId } });
  const sides = await teamsByMatch(t.event, stageId, stage.format, stage.handicapAllowance, stage.holes, null, [m]);
  return sides(m.id).get(m.teamAId)?.playingHandicap;
}
const statusOf = async (t: Made, stageId: string) => (await roundCardLines(t.event)).find((l) => l.stageId === stageId)?.status;
const courseName = async (id: string) => (await prisma.course.findUniqueOrThrow({ where: { id } })).name;
const teeOf = async (courseId: string, name: string) => (await prisma.tee.findFirstOrThrow({ where: { courseId, name: `${TAG} ${name}` } })).id;
const own = async (courseId: string) => ({ courseId, course: await courseName(courseId) });

/** Either nobody's score was taken, or the strokes are those of ONE of the courses played. */
const refusedOrOneCourse = (saved: Answer[], given: unknown, courses: unknown[]) =>
  saved.every((s) => !s.ok) || courses.some((c) => JSON.stringify(c) === JSON.stringify(given));

type Tx = Prisma.TransactionClient;
const backend = async (tx: Tx) => (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`)[0].pid;
/** Held so that a card can still be saved (a save only needs the row to exist) and a press that changes the event waits. */
const holdEvent = (id: string) => async (tx: Tx) => void (await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${id} FOR NO KEY UPDATE`);
const holdCourse = (id: string) => async (tx: Tx) => void (await tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${id} FOR NO KEY UPDATE`);

/** Polls until `n` backends wait for `pid`, or for one that waits for it (a queue); says so in words if they never do. */
async function waiting(pid: number, n: number): Promise<void> {
  const until = Date.now() + 2500;
  while (Date.now() < until) {
    const [{ count }] = await prisma.$queryRaw<{ count: number }[]>`
      WITH first AS (SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid)))
      SELECT count(DISTINCT a.pid)::int AS count FROM pg_stat_activity a
      WHERE a.pid IN (SELECT pid FROM first) OR EXISTS (SELECT 1 FROM first f WHERE f.pid = ANY(pg_blocking_pids(a.pid)))`;
    if (count >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`fixture: press ${n} never waited for the row that was held`);
}

/**
 * The race made certain: the row is held, each press is started and SEEN to wait for it, `meanwhile` happens, and only then
 * is the row let go. A press gives up after 3 seconds of waiting, so the whole of it must take less, or nothing was raced.
 */
async function whileHeld(hold: (tx: Tx) => Promise<void>, presses: (() => Promise<Answer>)[], meanwhile: () => Promise<unknown>): Promise<Answer[]> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let held!: (pid: number) => void;
  const heldPid = new Promise<number>((r) => (held = r));
  const holder = racer.$transaction(
    async (tx) => {
      await hold(tx);
      held(await backend(tx));
      await gate;
    },
    { timeout: 20_000, maxWait: 5_000 },
  );
  const started: Promise<Answer>[] = [];
  let began = 0;
  try {
    // A hold that fails is thrown here, not waited for.
    const pid = await Promise.race([heldPid, holder.then(() => 0)]);
    began = Date.now();
    for (const p of presses) {
      started.push(p());
      await waiting(pid, started.length);
    }
    await meanwhile();
    expect(Date.now() - began, "fixture: the presses were still waiting when the row was let go").toBeLessThan(2900);
  } finally {
    release();
    await Promise.allSettled([holder, ...started]);
  }
  await holder;
  return Promise.all(started);
}

beforeAll(() => cleanup());
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
    await racer.$disconnect();
  }
});

describe("ladies' tees, and a mixed field", () => {
  const golfers = [{}, WOMAN];

  inAClub("a man and a woman each play off their own set at the first course and at the second", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.first }, two: { courseId: f.second }, golfers });
    const right = { one: { par: 71, strokes: [22, 19] }, two: { par: 72, strokes: [25, 23] } };
    expect({ one: await read(t, t.one), two: await read(t, t.two) }).toEqual(right);
    await play(t, t.one);
    await play(t, t.two);
    expect({ one: await read(t, t.one), two: await read(t, t.two) }).toEqual(right);
  });

  inAClub("a round that names neither of two courses does not give her a rated set and him none", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.first }, golfers });
    expect(await read(t, t.one), "fixture: Round 1 is at the first course").toEqual({ par: 71, strokes: [22, 19] });
    const saved = await cards(t, t.two);
    const given = (await read(t, t.two)).strokes;
    expect({ saved, given, right: refusedOrOneCourse(saved, given, [[22, 19], [25, 23]]) }).toMatchObject({ right: true });
  });

  inAClub("nor does it price a player put on his own tees off those, and the rest off none", async () => {
    const blue = await teeOf(f.first, "Blue");
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.first }, event: { teePolicy: "own" }, golfers: [{ teeId: blue }, {}] });
    expect(await read(t, t.one), "fixture: Round 1 is at the first course, he is off Blue").toEqual({ par: 71, strokes: [26, 22] });
    const saved = await cards(t, t.two);
    const given = (await read(t, t.two)).strokes;
    expect({ saved, given, right: refusedOrOneCourse(saved, given, [[26, 22], [25, 25]]) }).toMatchObject({ right: true });
  });

  inAClub("a typed card beside the only course keeps both sets when a second course is added", async () => {
    const t = await tournament({ event: OWN_CARD, golfers });
    await play(t, t.one);
    const right = { one: { par: 71, strokes: [22, 19] }, two: { par: 71, strokes: [22, 19] } };
    expect({ one: await read(t, t.one), two: await read(t, t.two) }, "fixture").toEqual(right);
    expect(await press(() => setEventCourses([f.first, f.second]))).toEqual(DONE);
    expect({ one: await read(t, t.one), two: await read(t, t.two) }).toEqual(right);
  });

  inAClub("the ladies' set deleted between rounds does not put her on the men's set without a word", async () => {
    const t = await tournament({ event: await own(f.first), golfers });
    await play(t, t.one);
    expect(await read(t, t.two), "fixture").toEqual({ par: 71, strokes: [22, 19] });
    const red = await teeOf(f.first, "Red");
    const deleted = await press(() => deleteTee(red));
    expect({ deleted, played: await read(t, t.one), next: await read(t, t.two) }).toMatchObject({
      played: { par: 71, strokes: [22, 19] }, next: { par: 71, strokes: [22, 19] },
    });
  });
});

describe("a team cup with its sessions at two courses", () => {
  /** Two teams of two, made as the secretary makes them, one match in each session, and the lineups announced. */
  async function cup(format: "Match Play" | "Foursomes", secondAt: string | null): Promise<Made> {
    const shared = { type: "Team Session", format, handicapAllowance: format === "Foursomes" ? 50 : 100 };
    const t = await tournament({
      venues: [f.first, f.second], event: { status: "draft" }, golfers: [{}, {}, {}, {}],
      one: { ...shared, courseId: f.first }, two: { ...shared, courseId: secondAt },
    });
    expect(await press(() => createCupTeams("zz blues", "zz whites")), "fixture: the teams").toEqual(DONE);
    const [a, b] = await prisma.group.findMany({ where: { eventId: t.event }, orderBy: { position: "asc" } });
    for (const [i, p] of t.players.entries()) expect(await press(() => setCupPlayerTeam(p, i < 2 ? a.id : b.id)), "fixture: a player's team").toEqual(DONE);
    await prisma.event.update({ where: { id: t.event }, data: { status: "live" } });
    const size = format === "Foursomes" ? 2 : 1;
    for (const stage of [t.one, t.two]) {
      expect(await press(() => addCupMatch(stage, t.players.slice(0, size), t.players.slice(2, 2 + size))), "fixture: the match").toEqual(DONE);
      expect(await press(() => publishCupLineup(stage)), "fixture: the lineup").toEqual(DONE);
    }
    return t;
  }
  const score = async (stageId: string) => {
    const m = await prisma.match.findFirstOrThrow({ where: { stageId } });
    if (!m.teamAId) return matchCards(m.id);
    return [await press(() => saveTeamScorecard(m.teamAId, "", m.id, FIVES)), await press(() => saveTeamScorecard(m.teamBId, "", m.id, FIVES))];
  };
  const given = async (t: Made, stageId: string) => {
    const m = await prisma.match.findFirstOrThrow({ where: { stageId } });
    return m.teamAId ? readPair(t, stageId) : (await readMatch(t, m.id)).strokes;
  };

  for (const format of ["Match Play", "Foursomes"] as const) {
    inAClub(`${format}: each session is played off the tees of its own course`, async () => {
      const t = await cup(format, f.second);
      for (const [stage, strokes] of [[t.one, 22], [t.two, 25]] as const) {
        expect(await given(t, stage)).toBe(strokes);
        expect(await score(stage)).toEqual([DONE, DONE]);
        expect(await given(t, stage)).toBe(strokes);
      }
    });

    inAClub(`${format}: a session that names neither course is not scored off none`, async () => {
      const t = await cup(format, null);
      expect(await given(t, t.one), "fixture: the first session is at the first course").toBe(22);
      const status = await statusOf(t, t.two);
      const saved = await score(t.two);
      const strokes = await given(t, t.two);
      expect({ status, saved, strokes, right: refusedOrOneCourse(saved, strokes, [22, 25]) }).toMatchObject({ right: true });
    });
  }
});

describe("a club league with its weeks at two courses", () => {
  /** Two clubs of two, a pair put up by each and the week drawn, for both weeks. */
  async function league(secondAt: string | null): Promise<Made> {
    const week = { type: "Round Robin", format: "Foursomes", handicapAllowance: 50 };
    const t = await tournament({
      venues: [f.first, f.second], event: { shape: "series", leaguePoints: "match" }, golfers: [{}, {}, {}, {}],
      one: { ...week, courseId: f.first }, two: { ...week, courseId: secondAt },
    });
    const clubs: string[] = [];
    for (const [i, name] of ["north", "south"].entries()) {
      const { id } = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} ${name}`, position: i } });
      await prisma.player.updateMany({ where: { id: { in: t.players.slice(i * 2, i * 2 + 2) } }, data: { groupId: id } });
      clubs.push(id);
    }
    for (const stage of [t.one, t.two]) {
      for (const [i, club] of clubs.entries()) {
        expect(await press(() => nominatePair(stage, club, t.players.slice(i * 2, i * 2 + 2))), "fixture: the pair").toEqual(DONE);
      }
      expect(await drawLeagueWeek(stage), "fixture: the week is drawn").toMatchObject({ ok: true, matches: 1 });
    }
    return t;
  }
  const score = async (stageId: string) => {
    const m = await prisma.match.findFirstOrThrow({ where: { stageId } });
    return [await press(() => saveTeamScorecard(m.teamAId, "", m.id, FIVES)), await press(() => saveTeamScorecard(m.teamBId, "", m.id, FIVES))];
  };

  inAClub("each week's pairs are given the strokes of that week's course", async () => {
    const t = await league(f.second);
    for (const [stage, strokes] of [[t.one, 22], [t.two, 25]] as const) {
      expect(await readPair(t, stage)).toBe(strokes);
      expect(await score(stage)).toEqual([DONE, DONE]);
      expect(await readPair(t, stage)).toBe(strokes);
    }
  });

  inAClub("a week that names neither course is not scored off none", async () => {
    const t = await league(null);
    expect(await readPair(t, t.one), "fixture: the first week is at the first course").toBe(22);
    const status = await statusOf(t, t.two);
    const saved = await score(t.two);
    const strokes = await readPair(t, t.two);
    expect({ status, saved, strokes, right: refusedOrOneCourse(saved, strokes, [22, 25]) }).toMatchObject({ right: true });
  });
});

describe("one match at a course of its own, beside a typed card", () => {
  inAClub("only that match moves; its neighbour and the medal after it stay; and it can be put back", async () => {
    const t = await tournament({ event: OWN_CARD, one: MATCHES, golfers: [{}, {}, {}, {}] });
    const [away, home] = await matches(t, t.one);
    const atHome = { strokes: 22, index: ONE_TO_18 };
    const atSecond = { strokes: 25, index: TURNED };
    const all = async () => ({ away: await readMatch(t, away), home: await readMatch(t, home), medal: await read(t, t.two) });
    const medal = { par: 71, strokes: [22, 22, 22, 22] };
    expect(await all(), "fixture").toEqual({ away: atHome, home: atHome, medal });
    expect(await press(() => setMatchCourse(away, f.second))).toEqual(DONE);
    expect(await all()).toEqual({ away: atSecond, home: atHome, medal });
    expect(await press(() => setMatchCourse(away, null))).toEqual(DONE);
    expect(await all()).toEqual({ away: atHome, home: atHome, medal });
    // And with both matches' cards in.
    expect([...(await matchCards(away)), ...(await matchCards(home))], "fixture: the cards are taken").toEqual([DONE, DONE, DONE, DONE]);
    expect(await press(() => setMatchCourse(away, f.second))).toEqual(DONE);
    expect(await all()).toEqual({ away: atSecond, home: atHome, medal });
  });
});

describe("nine holes", () => {
  inAClub("a nine-hole course in an eighteen-hole tournament: twice round is par 70 and 17, once round is par 35 and 9", async () => {
    const nine = await course("nine links", NINE_OF_35, ONE_TO_18.slice(0, 9), [["White", 66, 116]]);
    const t = await tournament({ venues: [f.first, nine], one: { courseId: nine }, two: { courseId: nine, holes: 9 } });
    const right = { one: { par: 70, strokes: [17, 17] }, two: { par: 35, strokes: [9, 9] } };
    expect({ one: await read(t, t.one), two: await read(t, t.two) }).toEqual(right);
    await play(t, t.one);
    await play(t, t.two, 9);
    expect({ one: await read(t, t.one), two: await read(t, t.two) }).toEqual(right);
  });

  inAClub("a back nine moved to the second course is that course's back nine, 12 strokes", async () => {
    const t = await tournament({ two: { holes: 9, nine: "back" } });
    expect(await read(t, t.two), "fixture").toEqual({ par: 35, strokes: [11, 11] });
    expect(await press(() => setStageCourse(t.two, f.second))).toEqual(DONE);
    await play(t, t.two, 9);
    expect(await read(t, t.two)).toEqual({ par: 36, strokes: [12, 12] });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.two } })).nine).toBe("back");
    expect(await read(t, t.one), "Round 1 stays at the first course").toEqual({ par: 71, strokes: [22, 22] });
  });
});

describe("players choose their course", () => {
  inAClub("a match named at a second course does not take the card off a medal already played at the only one", async () => {
    const t = await tournament({ event: { courseMode: "open" }, two: MATCHES });
    const [m] = await matches(t, t.two);
    await play(t, t.one);
    expect(await read(t, t.one), "fixture: played at the only course").toEqual({ par: 71, strokes: [22, 22] });
    const named = await press(() => setMatchCourse(m, f.second));
    expect({ named, match: await readMatch(t, m), played: await read(t, t.one) }).toMatchObject({
      match: { strokes: 25, index: TURNED }, played: { par: 71, strokes: [22, 22] },
    });
  });

  inAClub("nor does a player naming where HE played take it off another pair's match", async () => {
    const t = await tournament({ event: { courseMode: "open" }, one: MATCHES, golfers: [{}, {}, {}, {}] });
    const [theirs, his] = await matches(t, t.one);
    expect(await matchCards(theirs), "fixture: the cards are taken").toEqual([DONE, DONE]);
    const before = { match: await readMatch(t, theirs), par: (await read(t, t.one)).par };
    expect(before, "fixture: played at the only course").toEqual({ match: { strokes: 22, index: ONE_TO_18 }, par: 71 });
    const { email, name } = await prisma.player.findUniqueOrThrow({ where: { id: t.players[2] } });
    session.current = { email, name, eventId: t.event, role: "player", viewRole: "player" };
    expect(await press(() => nameMatchVenue(his, { courseId: f.second })), "fixture: he may say where he played").toEqual(DONE);
    expect({ match: await readMatch(t, theirs), par: (await read(t, t.one)).par }).toEqual(before);
  });
});

describe("the directory's card taken over one that has been played", () => {
  const fromTheDirectory = () =>
    prisma.course.update({ where: { id: f.first }, data: { sourceUrl: `https://api.opengolfapi.org/api/v1/courses/${DIRECTORY_ID}` } });

  inAClub("'Keep those results': the round played stays on the old card and the round to come is on the new one", async () => {
    await fromTheDirectory();
    const t = await tournament({ event: await own(f.first) });
    await play(t, t.one);
    expect(await applySourceCard(f.first), "fixture: it asks first").toMatchObject({ ok: false, needsConfirm: true });
    expect(await read(t, t.two), "fixture: nothing is written while it asks").toEqual({ par: 71, strokes: [22, 22] });
    expect(await press(() => applySourceCard(f.first, "keep-history")), "fixture").toEqual(DONE);
    expect({ played: await read(t, t.one), next: await read(t, t.two) }).toEqual({
      played: { par: 71, strokes: [22, 22] }, next: { par: 72, strokes: [21, 21] },
    });
  });

  inAClub("where the round played names the course itself, keeping is refused in words and nothing is written", async () => {
    await fromTheDirectory();
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.first }, two: { courseId: f.second } });
    await play(t, t.one);
    const kept = await press(() => applySourceCard(f.first, "keep-history"));
    expect(kept).toMatchObject({ ok: false, error: expect.stringContaining("cannot keep the old card") });
    expect((await prisma.course.findUniqueOrThrow({ where: { id: f.first } })).pars).toBe(JSON.stringify(PAR_71));
    expect({ one: await read(t, t.one), two: await read(t, t.two) }).toEqual({ one: { par: 71, strokes: [22, 22] }, two: { par: 72, strokes: [25, 25] } });
  });
});

describe("a flight on its own tees, with rounds at two courses", () => {
  inAClub("putting it on its tees at the second course does not take it off them at the first", async () => {
    const t = await tournament({ venues: [f.first, f.second], one: { courseId: f.first }, two: { courseId: f.second }, event: { teePolicy: "flight" } });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} Championship`, position: 0 } });
    await prisma.player.updateMany({ where: { eventId: t.event }, data: { groupId: flight.id } });
    const [firstBlue, secondBlue] = [await teeOf(f.first, "Blue"), await teeOf(f.second, "Blue")];
    expect(await press(() => setFlightTee(flight.id, firstBlue)), "fixture").toEqual(DONE);
    expect(await read(t, t.one), "fixture: the flight is off Blue in Round 1").toEqual({ par: 71, strokes: [26, 26] });
    const chosen = await press(() => setFlightTee(flight.id, secondBlue));
    // Refused, or both rounds off Blue: never one at the other's cost, with nothing said.
    expect({ chosen, one: await read(t, t.one), two: await read(t, t.two) }).toMatchObject({
      one: { par: 71, strokes: [26, 26] }, two: { par: 72, strokes: [chosen.ok ? 27 : 25, chosen.ok ? 27 : 25] },
    });
  });
});

describe("two presses at once, each seen to wait", () => {
  inAClub("CONTROL: a round's course waits for the event and is then written", async () => {
    const t = await tournament();
    const [moved] = await whileHeld(holdEvent(t.event), [() => press(() => setStageCourse(t.two, f.second))], async () => {});
    expect(moved).toEqual(DONE);
    expect(await read(t, t.two)).toEqual({ par: 72, strokes: [25, 25] });
  });

  inAClub("cards that come in while the round's course is being changed stay on the card they were played on", async () => {
    const t = await tournament();
    const [moved] = await whileHeld(holdEvent(t.event), [() => press(() => setStageCourse(t.two, f.second))], () => play(t, t.two));
    expect({ moved, played: await read(t, t.two) }).toMatchObject({ played: { par: 71, strokes: [22, 22] } });
  });

  inAClub("two rounds given two new courses at once: each is where its press said, or the press was refused and it stayed", async () => {
    const t = await tournament();
    const said = await whileHeld(
      holdEvent(t.event),
      [() => press(() => setStageCourse(t.one, f.second)), () => press(() => setStageCourse(t.two, f.third))],
      async () => {},
    );
    const where = (a: Answer) => (a.ok ? { par: 72, strokes: [25, 25] } : { par: 71, strokes: [22, 22] });
    expect(said.some((a) => a.ok), "neither press was taken").toBe(true);
    expect(said.every((a) => a.ok || a.error !== ""), "refused without a word").toBe(true);
    expect({ one: await read(t, t.one), two: await read(t, t.two) }).toEqual({ one: where(said[0]), two: where(said[1]) });
  });

  inAClub("cards that come in while the course's card is being corrected are not re-scored without the question", async () => {
    const t = await tournament({ event: await own(f.first) });
    const name = await courseName(f.first);
    const [saved] = await whileHeld(
      holdCourse(f.first),
      [() => press(() => saveClubCourse({ id: f.first, name, city: "", pars: CORRECTED, yards: LENGTHS, strokeIndex: ONE_TO_18 }))],
      () => play(t, t.one),
    );
    expect({ saved, played: await read(t, t.one) }).toMatchObject({ played: { par: 71, strokes: [22, 22] } });
  });
});
