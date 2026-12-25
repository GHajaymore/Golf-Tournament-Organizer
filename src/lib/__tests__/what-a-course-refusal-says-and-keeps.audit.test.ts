import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { resolveMatch } from "@/lib/domain/match";
import { bracketDraws } from "@/lib/domain/my-tie";
import { everyRowOf, tablesWritten as written } from "./every-row-of-a-club";
import { pressedWhileHeld } from "./pressed-while-held";

/**
 * WHAT IS SAID, AND WHAT IS KEPT, WHEN A COURSE IS CHANGED OR TAKEN AWAY AFTER THE SCORES EXIST, on real rows (20 Dec 2026). The rows
 * the golf ruling of 20 Dec 2026 on course piece 3 asks for and `a-course-changed-or-taken-away-after-scores` does not have. Its lines
 * are quoted above the rows that rest on them. Three doors: the card typed at Score entry (`saveCustomCourse`), a round's course
 * (`setStageCourse`) and a course deleted from the club's list (`deleteClubCourse`).
 *
 * NOTHING AT ALL IS WRITTEN BY A REFUSAL. Every row of every table that belongs to the club, to one of its tournaments or to a member's
 * own casual rounds is read before the press and after it, the audit log included.
 *
 * A test called CONTROL holds today. The others are red until the group is built. A red on a line marked "fixture" is the test's own.
 * The sentences are those of the two golf rulings of 20 Dec 2026: the first, and the one that decided its nine open words.
 *
 * BY HAND. Rules of Handicapping 6.1a, index 20.6: index x slope / 113, then Course Rating less par, rounded once.
 *   first links, par 71, White 70.1 / 125    22.788 - 0.9 = 21.888   22
 *   second links, par 72, White 72.9 / 131   23.881 + 0.9 = 24.781   25      no course, or a typed card: the index itself   21
 *
 * The rows are this file's own, under `zz-coursewords`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/what-a-course-refusal-says-and-keeps.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * ANOTHER DESK'S WRITE, BETWEEN THE DOOR'S READ AND ITS WRITE. It lands once, just before the door opens its first transaction, or
 * before it writes the tournament where it has none. The door holds no row yet, so the staging waits for nothing, whether the door asks
 * its questions before its lock or after it.
 */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0, failed: "" }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const first = async () => {
    const run = lands.run;
    if (!run) return;
    lands.run = null;
    try {
      await landsFreely(run);
      lands.ran += 1;
    } catch (e) {
      lands.failed = e instanceof Error ? e.message : String(e);
      throw e;
    }
  };
  const client = new Client().$extends({
    query: {
      event: {
        async update({ args, query }) {
          await first();
          return query(args);
        },
      },
    },
  });
  const open = client.$transaction.bind(client) as unknown as (...args: unknown[]) => Promise<unknown>;
  const opened = async (...args: unknown[]) => {
    await first();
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

const { chooseCoursePlayed, deleteClubCourse, setStageCourse } = await import("@/app/actions/courses");
const { applyMatchResult, divideIntoFlights, openCorrection, saveCustomCourse, saveScorecard, setBracketWinner } = await import("@/app/actions/tournament");
const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { saveRound } = await import("@/app/actions/rounds");
const { loadEventState } = await import("../services/tournament");
const { roundToPutRight, roundsToPutRight } = await import("../services/course-not-chosen");
const { recentChanges } = await import("../services/recent-changes");

const prisma = new PrismaClient();
const MARK = "zz-coursewords";
const RUN = randomBytes(4).toString("hex");

const LEVEL = new Array<number>(18).fill(4);
const PAR_71 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const TURNED = [...ONE_TO_18].reverse();
const LENGTHS = new Array<number>(18).fill(380);
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
/** The typed card with its 4th a par 5: a change to the card, where another name is none. */
const FOURTH_A_FIVE = LEVEL.map((p, i) => (i === 3 ? 5 : p));
const OLD_NAME = "zz typed links";
const NEW_NAME = "zz harbour course";
const TYPED = { course: OLD_NAME, customPars: JSON.stringify(LEVEL), customYards: JSON.stringify(LENGTHS), customStrokeIndex: JSON.stringify(INDEX) };
const FIVES = new Array<number>(18).fill(5);
const SINGLES = { type: "Round Robin", format: "Match Play" };
const DONE = { ok: true, error: "" };

const FIRST = `${MARK} first links`;
const SECOND = `${MARK} second links`;
let made = 0;
/** What the tournament a test is about is called. Any other is given a name of its own. */
const itsName = () => `${MARK} weekend ${made} ${RUN}`;
const another = () => ({ name: `${MARK} other weekend ${made} ${RUN}` });

/** THE WORDS OF THE GOLF RULING OF 20 DEC 2026, each a whole sentence. A typed card is refused, and the last part is the one that fits: */
const scoredWords = (round: string, way: string) =>
  `Somebody has already entered scores in ${round}, so your card was not saved. Those scores and their card have not changed. If that card is wrong, ${way}`;
const NEEDS = "because the tournament is published.";
const byAnOrganizer = (round = "Round 1") =>
  scoredWords(round, `clear ${round}'s scores on Score entry first, then choose the right course in Event details. Each needs a committee correction, ${NEEDS}`);
const byAnOrganizerClosed = (round = "Round 1") =>
  scoredWords(round, `untick “This round is finished” on ${round} first. Then clear ${round}'s scores on Score entry and choose the right course in Event details. Clearing and choosing each need a committee correction, ${NEEDS}`);
/** Several rounds were scored on the card: the first in playing order is named, and every one of them is to be cleared. */
const everyRoundOpen = (round = "Round 1") =>
  scoredWords(round, `clear the scores of every round played on it first, then choose the right course in Event details. Each needs a committee correction, ${NEEDS}`);
const everyRoundOneClosed = (round = "Round 1") =>
  scoredWords(round, `untick “This round is finished” on every round played on it first. Then clear their scores and choose the right course in Event details. Clearing and choosing each need a committee correction, ${NEEDS}`);
const onTheBracket = (round = "Round 1") =>
  scoredWords(round, `clear ${round}'s results on the Bracket first, then choose the right course in Event details. Event details needs a committee correction, ${NEEDS}`);
const onTheBracketClosed = (round = "Round 1") =>
  scoredWords(round, `untick “This round is finished” on ${round} first. Then clear ${round}'s results on the Bracket and choose the right course in Event details. Event details needs a committee correction, ${NEEDS}`);
/** A casual round has no Clear scores button. */
const inACasualRound = (round = "Round 1") => scoredWords(round, "start a new round with the right course.");
const byAnAssistant = (round = "Round 1") => scoredWords(round, "tell an Organizer before more scores go in.");
const whileStillAsked = (round = "Round 1") => scoredWords(round, `choose the course ${round} was played on, on Rounds & formats.`);
const closedWithNone = (round: string) =>
  `${round} is closed and was scored with no course card, so this card would change its results. It was not saved. Untick “This round is finished” on ${round} first.`;
const FINISHED = "The tournament is completed, so your card was not saved and its results stay as they are. An Organizer can reopen it on the dashboard first.";
const hasItsCard = (course: string, way = "correct it in Event details → Courses.") =>
  `This tournament is played at ${course}, which has its own card, so the card you typed was not saved. Nothing has changed. If ${course}'s card is wrong, ${way}`;
const HAS_ITS_COURSES =
  "This tournament already has its courses, so the card you typed was not saved. Nothing has changed. Choose each round's course on Rounds & formats.";
/** A course is not deleted: */
const KEPT = "worked out from this card. Nothing was removed. You can rename the course instead.";
const scoredHere = (round: string) => `${round} of ${itsName()} was played here, and its scores are ${KEPT}`;
const severalHere = (n: number) => `${n} rounds were played here, and their scores are ${KEPT}`;
const matchHere = () => `A match in ${itsName()} was played here, and its result is ${KEPT}`;
const CASUAL_ROUND_HERE = `A casual round was played here, and its scores are ${KEPT}`;
const closedWithNoneHere = (round: string) =>
  `${round} of ${itsName()} is closed and was scored with no course card, so removing this course would change its results. Nothing was removed. Untick “This round is finished” on ${round} first.`;
const finishedWithNoneHere = () =>
  `${itsName()} is completed and was scored with no course card, so removing this course would change its results. Nothing was removed. An Organizer can reopen it on the dashboard first.`;
/** A round's course is not changed, for the closed Round 2 scored with none, or for scores that landed during the press: */
const ROUND_2_CLOSED_WITH_NONE =
  "Round 2 is closed and was scored with no course card, so choosing Round 1's course would change Round 2's results. Nothing was saved. Untick “This round is finished” on Round 2 first.";
/** The round is open, the tournament is published and an Organizer is pressing: the ways out, for its course and for its tees or its nine alone. */
const CLEAR_FIRST = "clear Round 1's scores on Score entry first, then";
const CLEARING_NEEDS = `Clearing them needs a committee correction, ${NEEDS}`;
const justScoredItsTees = (more = "") =>
  `Somebody has just entered scores in Round 1, so its tees were not changed. If those tees are wrong, ${CLEAR_FIRST} choose them again. ${CLEARING_NEEDS}${more}`;
const justScoredItsNine = (more = "") =>
  `Somebody has just entered scores in Round 1, so its nine was not changed. If that nine is wrong, ${CLEAR_FIRST} choose it again. ${CLEARING_NEEDS}${more}`;
const ON_THE_BRACKET_FIRST = "clear Round 1's results on the Bracket first, then choose its course again.";
/** A closed round keeps its results whatever the card, and its side games would not: */
const roundsCourseMovesMoney = (game: string) =>
  `Round 2 is closed. Choosing Round 1's course would change Round 2's side-game money: ${game}. Untick “This round is finished” on Round 2 first.`;
const typedCardMovesMoney = (game: string) =>
  `Round 2 is closed. This card would change Round 2's side-game money: ${game}. The card was not saved. Untick “This round is finished” on Round 2 first, then save the card again.`;
const justScoredAt = (course: string, way: string) => `Somebody has just entered scores in Round 1, so it stays at ${course}. If that course is wrong, ${way}`;
const JUST_SCORED_WITH_NONE =
  "Somebody has just entered scores in Round 1, so its course was not saved. Choose the course it was played on, at the top of Rounds & formats.";
/** What a database says when nobody caught it, which is not an answer to a person. */
const RAW = /prisma|invocation|constraint|P20\d\d/i;

const f = {} as { org: string; email: string; club: string; first: string; second: string };

async function course(organizationId: string, name: string, pars: number[], index: number[], white: [number, number]): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId, name: `${MARK} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(LENGTHS), strokeIndex: JSON.stringify(index) },
  });
  const par = pars.reduce((a, b) => a + b, 0);
  await prisma.tee.create({ data: { courseId: id, name: `${MARK} White`, position: 0, courseRating: white[0], slopeRating: white[1], par, gender: "any" } });
  return id;
}
const whiteOf = async (courseId: string) => (await prisma.tee.findFirstOrThrow({ where: { courseId } })).id;

async function cleanup(mark = MARK) {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: mark } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
}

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
      f.first = await course(f.org, "first links", PAR_71, ONE_TO_18, [70.1, 125]);
      f.second = await course(f.org, "second links", LEVEL, TURNED, [72.9, 131]);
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
  rounds: string[];
  players: string[];
}
interface Wanted {
  venues?: string[];
  event?: Record<string, unknown>;
  rounds?: Record<string, unknown>[];
  golfers?: number;
}

/** A live tournament with the rounds asked for and two golfers of 20.6, or as many as asked, and the secretary looking at it. */
async function tournament(want: Wanted = {}): Promise<Made> {
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name: itsName(), status: "live", shape: "single", format: "stroke", formationRule: "balanced",
      dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), ...want.event,
    },
  });
  for (const courseId of want.venues ?? []) await prisma.eventCourse.create({ data: { eventId: event, courseId } });
  const rounds: string[] = [];
  for (const [position, more] of (want.rounds ?? [{}]).entries()) {
    const s = await prisma.stage.create({
      data: {
        eventId: event, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100,
        playedOn: `2031-05-0${position + 3}`, nine: "full", description: `Round ${position + 1}`, ...more,
      },
    });
    rounds.push(s.id);
  }
  const players: string[] = [];
  for (let n = 1; n <= (want.golfers ?? 2); n += 1) {
    const email = `${MARK}-g${n}-${randomBytes(4).toString("hex")}-${RUN}@example.invalid`;
    players.push((await prisma.player.create({ data: { eventId: event, name: `${MARK} golfer ${n}`, email, seed: n, status: "confirmed", handicap: 20.6 } })).id);
  }
  await prisma.account.create({ data: { eventId: event, email: f.email, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: f.email, name: `${MARK} secretary`, eventId: event, role: "admin", viewRole: "admin" };
  return { event, rounds, players };
}

/** From here on the presses are an assistant's, at the tournament given. */
async function anAssistantPresses(t: Made) {
  const email = `${MARK}-asst-${made}-${RUN}@example.invalid`;
  const name = `${MARK} assistant`;
  await prisma.account.create({ data: { eventId: t.event, email, name, role: "assistant" } });
  session.current = { email, name, eventId: t.event, role: "assistant", viewRole: "assistant" };
}

/** From here on the presses are those of an Organizer of this tournament who has no part in the club, so may not edit its courses. */
async function anOutsideOrganizerPresses(t: Made) {
  const email = `${MARK}-org-${made}-${RUN}@example.invalid`;
  const name = `${MARK} visiting organizer`;
  await prisma.account.create({ data: { eventId: t.event, email, name, role: "admin" } });
  session.current = { email, name, eventId: t.event, role: "admin", viewRole: "admin" };
}

/** The first two players of the list against each other, then the next two, in the first round or in the one given. */
async function singles(t: Made, round = 1): Promise<string[]> {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${MARK} flight`, position: 0 } });
  const ids: string[] = [];
  for (let i = 0; i + 1 < t.players.length; i += 2) {
    const m = await prisma.match.create({
      data: { eventId: t.event, stageId: t.rounds[round - 1], groupId: group.id, round: i / 2 + 1, playerAId: t.players[i], playerBId: t.players[i + 1], holes: "[]" },
    });
    ids.push(m.id);
  }
  return ids;
}

type Act = () => Promise<{ ok?: boolean; error?: string }>;
type Answer = { ok: boolean; error: string };
/** An action's answer, a thrown refusal being a refusal too. */
async function press(act: Act): Promise<Answer> {
  try {
    const r = await act();
    return { ok: r.ok ?? !r.error, error: r.error ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
/** The card typed at Score entry. With nothing said, the one these tournaments have with its 4th a par 5. */
const typeCard = (pars: readonly number[] = FOURTH_A_FIVE, index: readonly number[] = INDEX, name = OLD_NAME): Act => () =>
  saveCustomCourse(name, "", [...pars], LENGTHS, [...index]);

/** Everybody's card in each round given, as Score entry saves them. */
async function play(t: Made, ...rounds: number[]) {
  for (const n of rounds) {
    for (const p of t.players) expect(await press(() => saveScorecard(t.rounds[n - 1], p, FIVES)), `fixture: a card in Round ${n}`).toEqual(DONE);
  }
}
const typedResult = async (matchId: string) => expect(await press(() => applyMatchResult(matchId, "A", "3&2")), "fixture: a typed result").toEqual(DONE);
const close = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
const complete = (t: Made) => prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
const offer = async (t: Made, ...courses: string[]) => {
  for (const courseId of courses) await prisma.eventCourse.create({ data: { eventId: t.event, courseId } });
};

/** Every row the club has, its tournaments' and its members' own. */
const everything = () => everyRowOf(prisma, f.club);

/** The press is refused, says why (a whole sentence, or a piece of one), and nothing at all is written. */
async function isRefused(act: Act, ...says: (RegExp | string)[]) {
  const was = await everything();
  const { ok, error } = await press(act);
  const unsaid = ok ? [] : says.filter((w) => (typeof w === "string" ? w !== error : !w.test(error))).map(String);
  expect({ refused: !ok, unsaid, written: written(was, await everything()) }, `it answered: ${error || "saved"}`).toEqual({ refused: true, unsaid: [], written: [] });
  expect(error, "in words for a person").not.toMatch(RAW);
  expect(error).not.toBe("");
}

/** The press, with another desk's write landing between its read and its write: its answer, and what was written after that. */
async function whilePressed(act: Act, landing: () => Promise<unknown>) {
  let stood = new Set<string>();
  lands.ran = 0;
  lands.failed = "";
  lands.run = async () => {
    await landing();
    stood = await everything();
  };
  const answer = await press(act);
  lands.run = null;
  expect({ landed: lands.ran, failed: lands.failed }, "fixture: the other desk's write landed").toEqual({ landed: 1, failed: "" });
  return { answer, after: written(stood, await everything()) };
}

/**
 * The press, made while another desk holds the event with a first card written and not yet committed: it is seen waiting behind that desk,
 * and only then is the card there to be read. Its answer, and every table written by either of them.
 */
async function pressedAsACardGoesIn(t: Made, act: Act) {
  const was = await everything();
  const card = { eventId: t.event, stageId: t.rounds[0], playerId: t.players[0], strokes: JSON.stringify(FIVES) };
  const { answer, waited } = await pressedWhileHeld(prisma, t.event, (tx) => tx.scorecard.create({ data: card }), () => press(act));
  expect(waited, "fixture: the press waited for the other desk").toBe(true);
  return { answer, written: written(was, await everything()) };
}

const stateOf = async (t: Made) => (await loadEventState(t.event))!;
const strokesIn = async (t: Made, round = 1) => {
  const state = await stateOf(t);
  return t.players.map((p) => state.strokeHandicapFor(p, t.rounds[round - 1]));
};
/** Is each round still asked for the course it was played on: by the round itself, and on Home. */
async function asked(t: Made) {
  const rounds: boolean[] = [];
  for (const id of t.rounds) rounds.push((await roundToPutRight(id)) !== null);
  return { rounds, home: (await roundsToPutRight(await stateOf(t))).map((r) => r.round) };
}

/** A closed medal with everything a club settles on it: a birdie pot, net skins, a prize and a payment. */
async function settledMedal(want: Wanted): Promise<Made> {
  const t = await tournament({ ...want, golfers: 3 });
  const [stageId] = t.rounds;
  const entrants = { create: t.players.map((playerId) => ({ playerId })) };
  await prisma.sideGame.create({ data: { eventId: t.event, stageId, kind: "birdies", buyInCents: 1000, entrants } });
  await prisma.skinsPot.create({ data: { eventId: t.event, stageId, net: true, buyInCents: 1000, entrants } });
  await play(t, 1);
  await prisma.prize.create({ data: { eventId: t.event, category: "Best net", position: 0, amount: 50, winnerId: t.players[0] } });
  await prisma.settlement.create({ data: { eventId: t.event, fromPlayerId: t.players[2], toPlayerId: t.players[0], cents: 1000 } });
  await close(stageId);
  return t;
}

/** The rounds given are scored with no course on the tournament, and closed. */
async function closedWithNoCourse(want: Wanted, ...rounds: number[]): Promise<Made> {
  const t = await tournament(want);
  await play(t, ...rounds);
  for (const n of rounds) await close(t.rounds[n - 1]);
  return t;
}

/** Four in a knockout on the typed card, and the first tie has its winner, as the Bracket records him: with the two players its page drew (n14). */
async function knockoutOnTheTypedCard(): Promise<Made> {
  const t = await tournament({ event: { ...TYPED, bracketMode: "single" }, rounds: [{ type: "Bracket Stage", format: "Match Play" }], golfers: 4 });
  const [tie] = (await stateOf(t)).brackets.winners.rounds[0].matches;
  expect(await press(() => setBracketWinner(tie.key, tie.a.playerId!, [tie.a.playerId!, tie.b.playerId!], "")), "fixture: a tie has its winner").toEqual(DONE);
  expect(await prisma.bracketWinner.count({ where: { eventId: t.event } }), "fixture: one result").toBe(1);
  return t;
}

type Game = "birdies" | "net skins";
/** What the money screens call each. */
const GAME_NAME: Record<Game, string> = { birdies: "Birdie pot", "net skins": "Skins (Net)" };
const GAMES = ["birdies", "net skins"] as const;

/**
 * Gross singles scored with no course and closed, in the round given (the second, with the first still to play): who won each hole is told
 * without a card, so its results stand at any course. With a side game read off the card, or with none.
 */
async function grossSinglesClosed(game: Game | null, want: Wanted = {}, round = 2): Promise<Made> {
  const gross = { ...SINGLES, scoringBasis: "gross" };
  const t = await tournament({ ...want, rounds: round === 1 ? [gross] : [{}, gross] });
  const stageId = t.rounds[round - 1];
  const entrants = { create: t.players.map((playerId) => ({ playerId })) };
  if (game === "birdies") await prisma.sideGame.create({ data: { eventId: t.event, stageId, kind: "birdies", buyInCents: 1000, entrants } });
  if (game === "net skins") await prisma.skinsPot.create({ data: { eventId: t.event, stageId, net: true, buyInCents: 1000, entrants } });
  await typedResult((await singles(t, round))[0]);
  await close(stageId);
  return t;
}
const holesStored = async (t: Made) => (await prisma.match.findMany({ where: { eventId: t.event }, select: { holes: true } })).map((m) => m.holes);

const KNOCKOUT = { type: "Bracket Stage", format: "Match Play" };
/** Four in a knockout at the first links with both courses on the tournament, and its first tie: nobody has won it yet. */
async function knockoutAtTheFirst() {
  const t = await tournament({ venues: [f.first, f.second], event: { bracketMode: "single" }, rounds: [{ ...KNOCKOUT, courseId: f.first }], golfers: 4 });
  const [tie] = (await stateOf(t)).brackets.winners.rounds[0].matches;
  return { t, decide: () => decideATie(tie) };
}
/** A tie has its winner, as the Bracket records him: with the two players its page drew (n14). */
async function decideATie(tie: { key: string; a: { playerId: string | null }; b: { playerId: string | null } }) {
  expect(await press(() => setBracketWinner(tie.key, tie.a.playerId!, [tie.a.playerId!, tie.b.playerId!], "")), "fixture: a tie has its winner").toEqual(DONE);
}
/** The first tie of the first round's knockout is decided, on the rows: the draw as it was made, and who won. */
async function tieDecidedIn(t: Made) {
  await prisma.event.update({ where: { id: t.event }, data: { bracketDraw: JSON.stringify(t.players) } });
  await prisma.bracketWinner.create({ data: { eventId: t.event, key: "winners-0-0", winnerId: t.players[0], result: "3&2" } });
}

/** A member's own game, kept in the member's own name and not the club's, at a course the club has. It has been scored, or not yet. */
async function casualRound(n: number, courseId: string, round: Record<string, unknown>, scored = true): Promise<Made> {
  const { id: organizationId } = await prisma.organization.create({ data: { name: `${f.club} member ${n}`, kind: "personal" } });
  const event = { organizationId, shape: "match", name: `${MARK} quiet game ${n} ${RUN}` };
  const t = await tournament({ venues: [courseId], event, rounds: [{ description: "", ...round }] });
  if (!scored) return t;
  if (round.type === SINGLES.type) {
    const [m] = await singles(t);
    await prisma.match.update({ where: { id: m }, data: { holes: JSON.stringify(LEVEL.map(() => "A")) } });
  } else {
    for (const playerId of t.players) await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.rounds[0], playerId, strokes: JSON.stringify(FIVES) } });
  }
  return t;
}

/** It was set up the hours given ago. */
const setUpHoursAgo = (t: Made, hours: number) => prisma.event.update({ where: { id: t.event }, data: { createdAt: new Date(Date.now() - hours * 3_600_000) } });
/** The lines of the record with the action given, in the tournament's own words. */
const linesOf = async (t: Made, action: string) => (await prisma.auditLog.findMany({ where: { eventId: t.event, action }, orderBy: { createdAt: "asc" } })).map((l) => l.detail);
/** Recent changes as the Organizer reads it: the heading, and what is said. */
const changesOf = async (t: Made) => (await recentChanges(t.event)).map(({ kind, what }) => ({ kind, what }));

beforeAll(() => cleanup());
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the words a typed card is refused with (saveCustomCourse)", () => {
  // "the first in playing order ... the ending clears them all"
  inAClub("two rounds of three have scores: the first is named, and every round played on the card is to be cleared", async () => {
    const t = await tournament({ event: TYPED, rounds: [{}, {}, {}] });
    await play(t, 1, 2);
    await isRefused(typeCard(), everyRoundOpen());
  });

  inAClub("two rounds have scores and only the second is closed: every round is to be unticked first", async () => {
    const t = await tournament({ event: TYPED, rounds: [{}, {}] });
    await play(t, 1, 2);
    await close(t.rounds[1]);
    await isRefused(typeCard(), everyRoundOneClosed());
  });

  // "A casual round ... (it has no Clear scores button)"
  inAClub("a casual round has scores: a new round is the way out, since it has no Clear scores button", async () => {
    const t = await tournament({ event: { ...TYPED, shape: "match" } });
    for (const playerId of t.players) await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.rounds[0], playerId, strokes: JSON.stringify(FIVES) } });
    await isRefused(typeCard(), inACasualRound());
  });

  for (const stands of ["open", "closed"] as const) {
    inAClub(`a knockout has one result (${stands}): it is cleared on the Bracket, and not on Score entry`, async () => {
      const t = await knockoutOnTheTypedCard();
      if (stands === "closed") await close(t.rounds[0]);
      await isRefused(typeCard(), stands === "closed" ? onTheBracketClosed() : onTheBracket());
    });
  }

  inAClub("one match of three has a result: that is a score, and its round is named", async () => {
    const t = await tournament({ event: TYPED, rounds: [SINGLES], golfers: 6 });
    await typedResult((await singles(t))[1]);
    await isRefused(typeCard(), byAnOrganizer());
  });

  // "an assistant: If that card is wrong, tell an Organizer before more scores go in."
  inAClub("an assistant is told to tell an Organizer, and not to clear the scores, which an assistant may not do", async () => {
    const t = await tournament({ event: TYPED });
    await play(t, 1);
    await anAssistantPresses(t);
    await isRefused(typeCard(), byAnAssistant());
  });

  inAClub("an assistant at a completed tournament is told who can reopen it", async () => {
    const t = await tournament({ event: TYPED });
    await play(t, 1);
    await complete(t);
    await anAssistantPresses(t);
    await isRefused(typeCard(), FINISHED);
  });

  inAClub("an assistant, with a closed round scored with no course, is told to untick it, which an assistant may do", async () => {
    const t = await closedWithNoCourse({ rounds: [{}, {}] }, 2);
    await anAssistantPresses(t);
    await isRefused(typeCard(), closedWithNone("Round 2"));
  });

  inAClub("CONTROL: an assistant's card before any score is saved, and only the tournament's own row is written", async () => {
    const t = await tournament({ event: TYPED });
    await anAssistantPresses(t);
    const was = await everything();
    const answer = await press(typeCard());
    const kept = JSON.parse((await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).customPars);
    expect({ answer, kept, written: written(was, await everything()) }).toEqual({ answer: DONE, kept: FOURTH_A_FIVE, written: ["Event"] });
  });

  // "Ask in this order: finished; closed with none; has a course (g); scored."
  inAClub("completed, at a course with its own card: the tournament being completed is said first", async () => {
    const t = await tournament({ venues: [f.first] });
    await play(t, 1);
    await complete(t);
    await isRefused(typeCard(), FINISHED);
  });

  inAClub("completed, with a closed round scored with no course: the tournament being completed is said first", async () => {
    const t = await closedWithNoCourse({}, 1);
    await complete(t);
    await isRefused(typeCard(), FINISHED);
  });

  inAClub("two courses, none chosen, and a closed round scored with neither: the closed round is said before the courses", async () => {
    await offer(await closedWithNoCourse({}, 1), f.first, f.second);
    await isRefused(typeCard(), closedWithNone("Round 1"));
  });

  inAClub("Round 1 is open and Round 2 closed, both scored with no course: Round 2 is named, which is the one in the way", async () => {
    const t = await closedWithNoCourse({ rounds: [{}, {}] }, 2);
    await play(t, 1);
    await isRefused(typeCard(), closedWithNone("Round 2"));
  });

  // "Several courses: This tournament already has its courses, so the card you typed was not saved."
  for (const stands of ["before any score", "with scores in"] as const) {
    inAClub(`a tournament with two courses, ${stands}: sent to Rounds & formats, and neither course is named as the one`, async () => {
      const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.second }] });
      if (stands === "with scores in") await play(t, 1);
      await isRefused(typeCard(), HAS_ITS_COURSES);
    });
  }

  // "Same card and name: answered as saved, nothing written."
  inAClub("the only course's own card typed again under its own name is answered as saved, and nothing is written", async () => {
    await tournament({ venues: [f.first] });
    const was = await everything();
    const answer = await press(typeCard(PAR_71, ONE_TO_18, FIRST));
    expect({ answer, written: written(was, await everything()) }).toEqual({ answer: DONE, written: [] });
  });

  inAClub("the only course's own card typed under another name is refused: the course keeps its name", async () => {
    await tournament({ venues: [f.first] });
    await isRefused(typeCard(PAR_71, ONE_TO_18, NEW_NAME), hasItsCard(FIRST));
  });

  // "the last sentence follows the person"
  inAClub("the course has its own card, and an assistant types one: sent to an Organizer, who may correct it", async () => {
    await anAssistantPresses(await tournament({ venues: [f.first] }));
    await isRefused(typeCard(), hasItsCard(FIRST, "ask an Organizer to correct it in Event details → Courses."));
  });

  inAClub("the course has its own card, and an Organizer who may not edit the club's courses types one: sent to the club", async () => {
    await anOutsideOrganizerPresses(await tournament({ venues: [f.first] }));
    await isRefused(typeCard(), hasItsCard(FIRST, "ask the club's Commissioner or an Admin to correct it."));
  });

  inAClub("a closed medal with pots, a prize and a payment: refused, and not one row of any table is written", async () => {
    await settledMedal({ event: TYPED });
    await isRefused(typeCard(), byAnOrganizerClosed());
  });

  inAClub("the first scores land while the card is being saved: refused, and nothing is written after them", async () => {
    const t = await tournament({ event: TYPED });
    expect(await whilePressed(typeCard(), () => play(t, 1))).toEqual({ answer: { ok: false, error: byAnOrganizer() }, after: [] });
  });

  inAClub("the first card is being saved by another desk: this one waits for it, is refused, and the card on the tournament is the old one", async () => {
    const t = await tournament({ event: TYPED });
    expect(await pressedAsACardGoesIn(t, typeCard())).toEqual({ answer: { ok: false, error: byAnOrganizer() }, written: ["Scorecard"] });
  });

  inAClub("Round 1 is still to play and Round 2 was scored on the card: Round 2 is named, and it is the only one to be cleared", async () => {
    const t = await tournament({ event: TYPED, rounds: [{}, {}] });
    await play(t, 2);
    await isRefused(typeCard(), byAnOrganizer("Round 2"));
  });

  // "finished; closed with none; has a course (g); scored."
  inAClub("Round 1 is open and scored at a course, and Round 2 closed and scored with none: Round 2 is the one that is said", async () => {
    const t = await tournament({ rounds: [{}, {}] });
    await play(t, 2);
    await close(t.rounds[1]);
    await offer(t, f.first, f.second);
    await prisma.stage.update({ where: { id: t.rounds[0] }, data: { courseId: f.first } });
    await play(t, 1);
    await isRefused(typeCard(), closedWithNone("Round 2"));
  });

  inAClub("closed gross singles with no side game were scored with no course: no card can change who won a hole, so the card is saved", async () => {
    const t = await grossSinglesClosed(null);
    const was = await holesStored(t);
    expect(await press(typeCard())).toEqual(DONE);
    const { customPars } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
    expect({ pars: JSON.parse(customPars), holes: await holesStored(t) }).toEqual({ pars: FOURTH_A_FIVE, holes: was });
  });

  for (const game of GAMES) {
    inAClub(`closed gross singles with ${game === "birdies" ? "a birdie pot" : game} were scored with no course: the card would move that money, so it is refused and the game is named`, async () => {
      await grossSinglesClosed(game);
      await isRefused(typeCard(), typedCardMovesMoney(GAME_NAME[game]));
    });
  }

  // "Course renamed from zz A to zz B. No score changed."
  for (const stands of ["open", "closed", "completed"] as const) {
    inAClub(`the typed course is renamed with scores in (${stands}): Recent changes keeps the old name and the new one`, async () => {
      const t = await tournament({ event: TYPED });
      await play(t, 1);
      if (stands !== "open") await close(t.rounds[0]);
      if (stands === "completed") await complete(t);
      const answer = await press(typeCard(LEVEL, INDEX, NEW_NAME));
      const { course: name } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
      const says = (await recentChanges(t.event)).map((c) => c.what);
      const said = says.some((s) => s.includes(`Course renamed from ${OLD_NAME} to ${NEW_NAME}. No score changed.`));
      expect({ answer, name, said }, `Recent changes: ${says.join(" | ")}`).toEqual({ answer: DONE, name: NEW_NAME, said: true });
    });
  }
});

describe("still asked for its course: a round scored ON a typed card and one scored with none look the same in the rows", () => {
  // Scored on it: nothing in the ruling asks such a round for a course, and its words for a changed card are the Organizer's.
  for (const scoringBasis of ["net", "gross"]) {
    inAClub(`scored on the typed card (${scoringBasis}): it is not asked, and a changed card waits for the scores to be cleared`, async () => {
      const t = await tournament({ event: TYPED, rounds: [{ scoringBasis }] });
      await play(t, 1);
      expect(await asked(t)).toEqual({ rounds: [false], home: [] });
      await isRefused(typeCard(), byAnOrganizer());
    });
  }

  // "Strokes do not move: a typed card has no rating. So `Choose the course it was played on` stays, net or gross"
  const WITH_NONE: [string, Record<string, unknown>][] = [
    ["net Stableford", { format: "Stableford" }],
    ["gross Stableford", { format: "Stableford", scoringBasis: "gross" }],
    ["a net match with a typed result", SINGLES],
  ];
  for (const [what, round] of WITH_NONE) {
    inAClub(`scored with no course, then a card is typed (${what}): the strokes stay, it is still asked, and a second card is refused with that way out`, async () => {
      const t = await tournament({ rounds: [round] });
      const match = round === SINGLES ? (await singles(t))[0] : "";
      if (match) await typedResult(match);
      else await play(t, 1);
      expect(await asked(t), "fixture: the round is waiting for its course").toEqual({ rounds: [true], home: ["Round 1"] });
      const played = async () => {
        if (!match) return strokesIn(t);
        const state = await stateOf(t);
        const { holes } = await prisma.match.findUniqueOrThrow({ where: { id: match } });
        return [...t.players.map((p) => state.matchHandicapFor(p, match)), resolveMatch(JSON.parse(holes), 1).lead];
      };
      const was = await played();
      expect(await press(typeCard(LEVEL)), "the first card is taken").toEqual(DONE);
      expect({ played: await played(), ...(await asked(t)) }).toEqual({ played: was, rounds: [true], home: ["Round 1"] });
      await isRefused(typeCard(), whileStillAsked());
    });
  }

  // "the same words as an Organizer, and the assistant may do it"
  inAClub("scored with no course, then a card is typed: an assistant is sent to choose the course too, which an assistant may do", async () => {
    const t = await tournament();
    await play(t, 1);
    expect(await press(typeCard(LEVEL)), "the first card is taken").toEqual(DONE);
    await anAssistantPresses(t);
    await isRefused(typeCard(), whileStillAsked());
  });

  // "If any is still asked for its course, the first of those is named. The opening and the ending never name different rounds."
  inAClub("Round 2 was scored with none and Round 1 on the card typed after it: Round 2 is named, which is still asked for its course", async () => {
    const t = await tournament({ rounds: [{}, {}] });
    await play(t, 2);
    expect(await press(typeCard(LEVEL)), "the first card is taken").toEqual(DONE);
    await play(t, 1);
    await isRefused(typeCard(), whileStillAsked("Round 2"));
  });

  inAClub("Round 1 scored with none and Round 2 on the card typed after it: only Round 1 is asked", async () => {
    const t = await tournament({ rounds: [{}, {}] });
    await play(t, 1);
    expect(await press(typeCard(LEVEL)), "the card is taken").toEqual(DONE);
    await play(t, 2);
    expect(await asked(t)).toEqual({ rounds: [true, false], home: ["Round 1"] });
  });

  inAClub("scored with none, the card typed, the scores cleared and entered again on it: it is a round scored on the card", async () => {
    const t = await tournament();
    await play(t, 1);
    expect(await press(typeCard(LEVEL)), "the card is taken").toEqual(DONE);
    expect(await press(() => openCorrection("rounds", "The card was set wrongly by the committee")), "fixture: a correction is open").toEqual(DONE);
    expect(await press(() => clearRoundScores(t.rounds[0])), "fixture: the scores are cleared").toEqual(DONE);
    await play(t, 1);
    expect(await asked(t)).toEqual({ rounds: [false], home: [] });
    await isRefused(typeCard(), byAnOrganizer());
  });

  inAClub("the way out works: the course it was played on is chosen, 21 strokes become 22, and it is not asked again", async () => {
    const t = await tournament();
    await play(t, 1);
    expect(await press(typeCard(LEVEL)), "the card is taken").toEqual(DONE);
    expect(await strokesIn(t), "no tees, so the index itself").toEqual([21, 21]);
    const white = await whiteOf(f.first);
    const question = await chooseCoursePlayed(t.rounds[0], f.first, white, null);
    expect(question).toMatchObject({ ok: false, needsConfirm: true });
    const seen = "seen" in question ? question.seen : null;
    expect(await press(() => chooseCoursePlayed(t.rounds[0], f.first, white, seen))).toEqual(DONE);
    expect({ strokes: await strokesIn(t), ...(await asked(t)) }).toEqual({ strokes: [22, 22], rounds: [false], home: [] });
  });

  inAClub("CONTROL: Round 1 is given its course while Round 2, open, was scored with none: Round 2 keeps its 21 strokes and is still asked", async () => {
    const t = await tournament({ rounds: [{}, {}] });
    await play(t, 2);
    expect(await press(() => setStageCourse(t.rounds[0], f.first))).toEqual(DONE);
    expect({ strokes: await strokesIn(t, 2), ...(await asked(t)) }).toEqual({ strokes: [21, 21], rounds: [false, true], home: ["Round 2"] });
  });
});

describe("a round's course (setStageCourse)", () => {
  // "Every other row stands, all of Door 2 included": row 2.1, a closed round scored with none, for two rounds and for an assistant.
  inAClub("two other rounds are closed and were scored with no course: refused, and the first of the two is named", async () => {
    const t = await closedWithNoCourse({ rounds: [{}, {}, {}] }, 2, 3);
    await isRefused(() => setStageCourse(t.rounds[0], f.first), ROUND_2_CLOSED_WITH_NONE);
  });

  inAClub("an assistant is refused in the same way where Round 2 is closed and was scored with no course", async () => {
    const t = await closedWithNoCourse({ rounds: [{}, {}] }, 2);
    await anAssistantPresses(t);
    await isRefused(() => setStageCourse(t.rounds[0], f.first), ROUND_2_CLOSED_WITH_NONE);
  });

  inAClub("CONTROL: an assistant moves a round to play, and not one with scores", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.first }] });
    await play(t, 1);
    await anAssistantPresses(t);
    expect(await press(() => setStageCourse(t.rounds[1], f.second))).toEqual(DONE);
    expect([await strokesIn(t, 1), await strokesIn(t, 2)]).toEqual([[22, 22], [25, 25]]);
    await isRefused(() => setStageCourse(t.rounds[0], f.second));
  });

  inAClub("CONTROL: a closed medal with pots, a prize and a payment: course, nine and tees are refused together, and not one row is written", async () => {
    const t = await settledMedal({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    const white = await whiteOf(f.second);
    await isRefused(() => setStageCourse(t.rounds[0], f.second, "back", false, white));
  });

  inAClub("the first cards land while the course is being changed: refused, and nothing is written after them", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    const says = justScoredAt(FIRST, `clear Round 1's scores on Score entry first, then choose its course again. Clearing them needs a committee correction, ${NEEDS}`);
    expect(await whilePressed(() => setStageCourse(t.rounds[0], f.second), () => play(t, 1))).toEqual({ answer: { ok: false, error: says }, after: [] });
  });

  inAClub("the first cards land while an assistant is changing the course: sent to an Organizer, and nothing is written after them", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    await anAssistantPresses(t);
    const says = justScoredAt(FIRST, "tell an Organizer before more scores go in.");
    expect(await whilePressed(() => setStageCourse(t.rounds[0], f.second), () => play(t, 1))).toEqual({ answer: { ok: false, error: says }, after: [] });
  });

  inAClub("the first cards land while the round is being given its first course: it is not saved, and the round is asked for the course it was played on", async () => {
    const t = await tournament();
    const { answer, after } = await whilePressed(() => setStageCourse(t.rounds[0], f.first), () => play(t, 1));
    expect({ answer, after, ...(await asked(t)) }).toEqual({ answer: { ok: false, error: JUST_SCORED_WITH_NONE }, after: [], rounds: [true], home: ["Round 1"] });
  });

  inAClub("the first card is being saved by another desk: this one waits for it, is refused, and the round is where it was", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    const says = justScoredAt(FIRST, `${CLEAR_FIRST} choose its course again. ${CLEARING_NEEDS}`);
    expect(await pressedAsACardGoesIn(t, () => setStageCourse(t.rounds[0], f.second))).toEqual({ answer: { ok: false, error: says }, written: ["Scorecard"] });
  });

  inAClub("the first cards land while a round on a card nobody named is being moved: it stays on a card typed by hand", async () => {
    const t = await tournament({ event: { ...TYPED, course: "" } });
    const says = `Somebody has just entered scores in Round 1, so it stays on a card typed by hand. If that card is wrong, ${CLEAR_FIRST} choose its course again. ${CLEARING_NEEDS}`;
    expect(await whilePressed(() => setStageCourse(t.rounds[0], f.first), () => play(t, 1))).toEqual({ answer: { ok: false, error: says }, after: [] });
  });

  inAClub("the course is removed from the club's list while a round is being given it: the round stays where it was, and nothing was saved", async () => {
    const t = await tournament({ venues: [f.first], rounds: [{ courseId: f.first }] });
    const { answer, after } = await whilePressed(() => setStageCourse(t.rounds[0], f.second), async () => {
      expect(await press(() => deleteClubCourse(f.second)), "fixture: the course is removed").toEqual(DONE);
    });
    const error = `Somebody has just removed ${SECOND}, so Round 1 stays where it was. Nothing was saved. Choose another course for it.`;
    expect({ answer, after }).toEqual({ answer: { ok: false, error }, after: [] });
  });

  /** The two doors a round's course is changed at: its own menu, and the one Save of Rounds & formats. */
  const DOORS: [string, (stageId: string, courseId: string) => Act][] = [
    ["its own menu", (stageId, courseId) => () => setStageCourse(stageId, courseId)],
    ["the one Save", (stageId, courseId) => () => saveRound(stageId, { course: { courseId } })],
  ];
  for (const [door, toCourse] of DOORS) {
    // A tie decided on the Bracket is a score, with no card to count.
    inAClub(`a tie is decided on the Bracket while the knockout's course is being changed (${door}): it is not moved, and the way out is the Bracket`, async () => {
      const { t, decide } = await knockoutAtTheFirst();
      const says = justScoredAt(FIRST, ON_THE_BRACKET_FIRST);
      expect(await whilePressed(toCourse(t.rounds[0], f.second), decide)).toEqual({ answer: { ok: false, error: says }, after: [] });
    });

    inAClub(`CONTROL: a tie was decided before the press (${door}): refused in the ordinary words, and nobody "has just" done anything`, async () => {
      const { t, decide } = await knockoutAtTheFirst();
      await decide();
      await isRefused(toCourse(t.rounds[0], f.second), /^(?!Somebody).*on the Bracket first\.$/);
    });

    inAClub(`CONTROL: a knockout with nobody through is moved (${door})`, async () => {
      const { t } = await knockoutAtTheFirst();
      expect(await press(toCourse(t.rounds[0], f.second))).toEqual(DONE);
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[0] } })).courseId).toBe(f.second);
    });

    inAClub(`closed gross singles with no side game were scored with no course (${door}): the other round is given its course, and they keep their result`, async () => {
      const t = await grossSinglesClosed(null);
      const was = await holesStored(t);
      expect(await press(toCourse(t.rounds[0], f.first))).toEqual(DONE);
      const { courseId } = await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[0] } });
      expect({ courseId, holes: await holesStored(t) }).toEqual({ courseId: f.first, holes: was });
    });

    for (const game of GAMES) {
      inAClub(`closed gross singles with ${game === "birdies" ? "a birdie pot" : game} were scored with no course (${door}): refused, and the game is named`, async () => {
        const t = await grossSinglesClosed(game);
        await isRefused(toCourse(t.rounds[0], f.first), roundsCourseMovesMoney(GAME_NAME[game]));
      });
    }
  }

  inAClub("three flights, each its own knockout, and one tie decided in the second: the round is refused before the press and during it alike", async () => {
    const flights = { venues: [f.first, f.second], event: { bracketMode: "flights" }, rounds: [{ ...KNOCKOUT, courseId: f.first }], golfers: 6 };
    const t = await tournament(flights);
    expect(await press(() => divideIntoFlights("handicap", [2, 2, 2])), "fixture: three flights of two").toEqual(DONE);
    const draws = bracketDraws((await stateOf(t)).brackets);
    expect(draws.length, "fixture: three draws").toBe(3);
    const [tie] = draws[1].view.rounds[0].matches;
    const during = await whilePressed(() => setStageCourse(t.rounds[0], f.second), () => decideATie(tie));
    expect(during).toEqual({ answer: { ok: false, error: justScoredAt(FIRST, ON_THE_BRACKET_FIRST) }, after: [] });
    await isRefused(() => setStageCourse(t.rounds[0], f.second), /^(?!Somebody).*on the Bracket first\.$/);
  });

  // A knockout decided on the Bracket has no card in it, and is worked off the tournament's first course all the same once there is one.
  inAClub("a closed knockout was decided with no course, and another round is given the first one: refused, and the knockout is named", async () => {
    const t = await tournament({ event: { bracketMode: "single" }, rounds: [KNOCKOUT, {}], golfers: 4 });
    await tieDecidedIn(t);
    await close(t.rounds[0]);
    const says = "Round 1 is closed and was scored with no course card, so choosing Round 2's course would change Round 1's results. Nothing was saved. Untick “This round is finished” on Round 1 first.";
    for (const [, toCourse] of DOORS) await isRefused(toCourse(t.rounds[1], f.first), says);
  });

  for (const decided of [true, false]) {
    inAClub(`players choose, and a second course is added for another round: a knockout ${decided ? "with a tie decided keeps the one course it was played at" : "nobody is through in names none, as before"}`, async () => {
      // Where players choose: in a tournament at one course every round naming none is given it, decided or not.
      const t = await tournament({ venues: [f.first], event: { bracketMode: "single", courseMode: "open" }, rounds: [KNOCKOUT, {}], golfers: 4 });
      if (decided) await tieDecidedIn(t);
      expect(await press(() => setStageCourse(t.rounds[1], f.second))).toEqual(DONE);
      const { courseId } = await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[0] } });
      expect(courseId).toBe(decided ? f.first : null);
    });
  }

  // Only the tees, or only the nine: the refusal is about what she changed, and not about a course nobody touched. Tees are sent with the
  // course they are on, as the screen sends them.
  const PUT_BACK = { tees: " Put the tees back as they were to save your other changes.", nine: " Put the nine back as it was to save your other changes." };
  const ALONE: [string, (white: string) => Parameters<typeof saveRound>[1], string][] = [
    ["only its tees", (teeId) => ({ course: { courseId: f.first, teeId } }), justScoredItsTees()],
    ["only its nine", () => ({ course: { nine: "back" } }), justScoredItsNine()],
    ["its tees and its day", (teeId) => ({ course: { courseId: f.first, teeId }, playedOn: "2031-05-04" }), justScoredItsTees(PUT_BACK.tees)],
    ["its nine and its day", () => ({ course: { nine: "back" }, playedOn: "2031-05-04" }), justScoredItsNine(PUT_BACK.nine)],
  ];
  for (const [what, change, says] of ALONE) {
    inAClub(`the first cards land while ${what} ${what.includes(" and ") ? "are" : "is"} being changed: the refusal says what was not changed`, async () => {
      const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
      const sent = change(await whiteOf(f.first));
      expect(await whilePressed(() => saveRound(t.rounds[0], sent), () => play(t, 1))).toEqual({ answer: { ok: false, error: says }, after: [] });
    });
  }

  // The same at the round's own course menu (`setStageCourse`), which sends the course it is at with its tees or its nine.
  for (const [what, says] of [["tees", justScoredItsTees()], ["nine", justScoredItsNine()]] as const) {
    inAClub(`the first cards land while only its ${what} ${what === "tees" ? "are" : "is"} being changed on its own menu: the refusal says what was not changed`, async () => {
      const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
      const white = await whiteOf(f.first);
      const changes = () => (what === "tees" ? setStageCourse(t.rounds[0], f.first, undefined, false, white) : setStageCourse(t.rounds[0], f.first, "back"));
      expect(await whilePressed(changes, () => play(t, 1))).toEqual({ answer: { ok: false, error: says }, after: [] });
    });
  }

  inAClub("the first cards land while the round is being given its first course and another day: neither was saved, and she is told to make the other change again", async () => {
    const t = await tournament();
    const sent = { course: { courseId: f.first }, playedOn: "2031-05-04" };
    const error = "Somebody has just entered scores in Round 1, so nothing was saved. Choose the course it was played on, at the top of Rounds & formats, then make your other changes again.";
    expect(await whilePressed(() => saveRound(t.rounds[0], sent), () => play(t, 1))).toEqual({ answer: { ok: false, error }, after: [] });
  });

  inAClub("a round on a card nobody named is moved to a course: Recent changes says it was a card typed by hand", async () => {
    const t = await tournament({ event: { ...TYPED, course: "" } });
    expect(await press(() => setStageCourse(t.rounds[0], f.first))).toEqual(DONE);
    expect(await linesOf(t, "round.course-changed")).toEqual([`Round 1 moved from a card typed by hand to ${FIRST}.`]);
  });

  inAClub("CONTROL: no such line where the round stays at its course and only its nine, or its tees, are changed", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    const white = await whiteOf(f.first);
    expect(await press(() => setStageCourse(t.rounds[0], f.first, "back"))).toEqual(DONE);
    expect(await press(() => setStageCourse(t.rounds[0], f.first, undefined, false, white))).toEqual(DONE);
    const { nine, teeId } = await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[0] } });
    expect({ nine, teeId, lines: await linesOf(t, "round.course-changed") }).toEqual({ nine: "back", teeId: white, lines: [] });
  });

  // "Round 2 moved from zz Ardmore to zz Heath." / "Round 2 is now at zz Heath." Heading Rounds.
  const MOVED: [string, () => Record<string, unknown>, string][] = [
    ["is moved to another course", () => ({ courseId: f.first }), `Round 2 moved from ${FIRST} to ${SECOND}.`],
    ["is given its first course", () => ({}), `Round 2 is now at ${SECOND}.`],
  ];
  for (const [how, round, says] of MOVED) {
    inAClub(`a published round still to play ${how}: Recent changes says so, under Rounds`, async () => {
      const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, round()] });
      expect(await press(() => setStageCourse(t.rounds[1], f.second))).toEqual(DONE);
      expect({ lines: await linesOf(t, "round.course-changed"), changes: await changesOf(t) }).toEqual({ lines: [says], changes: [{ kind: "Rounds", what: says }] });
    });
  }

  inAClub("CONTROL: no such line for a draft's round, for the course a round already has, or for a press that is refused", async () => {
    const draft = await tournament({ event: { ...another(), status: "draft" }, venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    expect(await press(() => setStageCourse(draft.rounds[0], f.second)), "a draft's round is moved").toEqual(DONE);
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.first }] });
    expect(await press(() => setStageCourse(t.rounds[1], f.first)), "the course it already has").toEqual(DONE);
    await play(t, 1);
    expect((await press(() => setStageCourse(t.rounds[0], f.second))).ok, "a scored round").toBe(false);
    expect([await linesOf(draft, "round.course-changed"), await linesOf(t, "round.course-changed")]).toEqual([[], []]);
  });
});

describe("the words a deletion is refused with, and what it keeps (deleteClubCourse)", () => {
  // "Several ... opening `3 rounds were played here, and their scores are`"
  inAClub("three rounds of a tournament were played there", async () => {
    const at = { courseId: f.second };
    const t = await tournament({ venues: [f.first, f.second], rounds: [at, at, at] });
    await play(t, 1, 2, 3);
    await isRefused(() => deleteClubCourse(f.second), severalHere(3));
  });

  inAClub("a round in each of two tournaments was played there: counted together", async () => {
    for (const event of [another(), {}]) await play(await tournament({ event, venues: [f.second], rounds: [{ courseId: f.second }] }), 1);
    await isRefused(() => deleteClubCourse(f.second), severalHere(2));
  });

  inAClub("two rounds that name no course were played at the tournament's only one: counted too", async () => {
    await play(await tournament({ venues: [f.second], rounds: [{}, {}] }), 1, 2);
    await isRefused(() => deleteClubCourse(f.second), severalHere(2));
  });

  // "A match in zz Spring Medal was played here, and its result is"
  inAClub("one match was played there, in a round at another course", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }] });
    const [m] = await singles(t);
    await prisma.match.update({ where: { id: m }, data: { courseId: f.second } });
    await typedResult(m);
    await isRefused(() => deleteClubCourse(f.second), matchHere());
  });

  inAClub("two matches were played there, in a round at another course: counted", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: 4 });
    for (const m of await singles(t)) {
      await prisma.match.update({ where: { id: m }, data: { courseId: f.second } });
      await typedResult(m);
    }
    await isRefused(() => deleteClubCourse(f.second), `2 matches were played here, and their results are ${KEPT}`);
  });

  // "a member's casual round (never named, it is private)": "A casual round was played here, and its scores are"
  const CASUAL: [string, (second: string) => Record<string, unknown>][] = [
    ["the round names the course", (courseId) => ({ courseId })],
    ["it is only the game's one course", () => ({})],
    ["it was match play", (courseId) => ({ ...SINGLES, courseId })],
  ];
  for (const [how, round] of CASUAL) {
    inAClub(`a member's casual round, kept in the member's own name, was played there (${how}): refused, and nobody is named`, async () => {
      await casualRound(1, f.second, round(f.second));
      // The secretary is at the club's own tournament.
      await tournament();
      await isRefused(() => deleteClubCourse(f.second), CASUAL_ROUND_HERE);
    });
  }

  inAClub("two members' casual rounds were played there: counted, and nobody is named", async () => {
    for (const n of [1, 2]) await casualRound(n, f.second, { courseId: f.second });
    await tournament();
    await isRefused(() => deleteClubCourse(f.second), severalHere(2));
  });

  inAClub("a round of the club's and a member's casual one were played there: counted together, and the member is not named", async () => {
    await casualRound(1, f.second, { courseId: f.second });
    await play(await tournament({ venues: [f.second], rounds: [{ courseId: f.second }] }), 1);
    await isRefused(() => deleteClubCourse(f.second), severalHere(2));
  });

  inAClub("CONTROL: a casual round at another course keeps nobody from deleting this one, and the casual round is not touched", async () => {
    await casualRound(1, f.first, { courseId: f.first });
    await tournament();
    const was = await everything();
    expect(await press(() => deleteClubCourse(f.second))).toEqual(DONE);
    expect(written(was, await everything())).toEqual(["Course", "Tee"]);
  });

  // "It stops the deletion for 24 hours after it was set up, then it does not." Counted from when it was set up.
  inAClub("a casual round was set up there today and has no score: refused until tomorrow, and nobody is named", async () => {
    await casualRound(1, f.second, { courseId: f.second }, false);
    await tournament();
    await isRefused(
      () => deleteClubCourse(f.second),
      "A casual round is to be played here. Nothing was removed. Try again tomorrow, or rename the course instead.",
    );
  });

  inAClub("CONTROL: a casual round was set up there 25 hours ago and was never scored: the course goes", async () => {
    await setUpHoursAgo(await casualRound(1, f.second, { courseId: f.second }, false), 25);
    await tournament();
    expect(await press(() => deleteClubCourse(f.second))).toEqual(DONE);
    expect(await prisma.course.count({ where: { id: f.second } })).toBe(0);
  });

  // "count them, and name the first"
  inAClub("two rounds of a published tournament are to be played there: counted, and the first is named", async () => {
    await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.second }, { courseId: f.second }] });
    await isRefused(
      () => deleteClubCourse(f.second),
      `2 rounds are to be played here, starting with Round 1 of ${itsName()}. Nothing was removed. Choose another course for each of them on Rounds & formats first.`,
    );
  });

  // "The tournament has only this course (no Course to pick on Rounds & formats)"
  inAClub("a round is to be played there and it is the tournament's only course: sent to Event details, where another is chosen", async () => {
    await tournament({ venues: [f.second] });
    await isRefused(
      () => deleteClubCourse(f.second),
      `Round 1 of ${itsName()} is to be played here. Nothing was removed. Choose another course in that tournament's Event details first, which needs a committee correction.`,
    );
  });

  inAClub("players choose the course, and one match is to be played there: sent to Score entry, where that match's course is chosen", async () => {
    const t = await tournament({ venues: [f.first, f.second], event: { courseMode: "open" }, rounds: [SINGLES] });
    const [m] = await singles(t);
    await prisma.match.update({ where: { id: m }, data: { courseId: f.second } });
    await isRefused(
      () => deleteClubCourse(f.second),
      `A match in ${itsName()} is to be played here. Nothing was removed. Choose another course for that match on Score entry first.`,
    );
  });

  // "the scored words, and nothing about the round to play"
  inAClub("Round 1 was played there and Round 2 is to be: the scored round is the one that is said", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.second }, { courseId: f.second }] });
    await play(t, 1);
    await isRefused(() => deleteClubCourse(f.second), scoredHere("Round 1"));
  });

  // "One line on each tournament that had it. None on an archived tournament or a member's casual round." Heading Settings.
  inAClub("two tournaments offer the course and neither is to play there: it goes, and each is told on its own record", async () => {
    const venues = [f.first, f.second];
    const old = await tournament({ event: { name: `${MARK} last year ${made} ${RUN}`, archivedAt: new Date() }, venues, rounds: [{ courseId: f.first }] });
    const quiet = await casualRound(1, f.second, { courseId: f.second }, false);
    await setUpHoursAgo(quiet, 25);
    const other = await tournament({ event: another(), venues, rounds: [{ courseId: f.first }] });
    const t = await tournament({ venues, rounds: [{ courseId: f.first }] });
    expect(await press(() => deleteClubCourse(f.second))).toEqual(DONE);
    const says = `${SECOND} was removed from the club's courses, so it is no longer one of this tournament's.`;
    const lines: string[][] = [];
    for (const each of [t, other, old, quiet]) lines.push(await linesOf(each, "course.removed"));
    expect({ lines, changes: await changesOf(t) }).toEqual({ lines: [[says], [says], [], []], changes: [{ kind: "Settings", what: says }] });
  });

  // "two courses, none chosen, where one would be left: if a round scored with none is closed, or the tournament finished"
  for (const stands of ["closed", "completed"] as const) {
    const refusal = () => (stands === "completed" ? finishedWithNoneHere() : closedWithNoneHere("Round 1"));
    /** Three courses and none chosen. The secretary is at the club's other tournament. The third course, which is not yet in the way. */
    const threeAndNoneChosen = async () => {
      const t = await closedWithNoCourse({}, 1);
      const third = await course(f.org, "third links", LEVEL, ONE_TO_18, [70, 113]);
      await offer(t, f.first, f.second, third);
      if (stands === "completed") await complete(t);
      await tournament({ event: another() });
      return third;
    };

    inAClub(`three courses, none chosen, and two are deleted one after the other: the second would leave one, so it is refused (${stands})`, async () => {
      const third = await threeAndNoneChosen();
      expect(await press(() => deleteClubCourse(third)), "fixture: two are left, so it goes").toEqual(DONE);
      await isRefused(() => deleteClubCourse(f.second), refusal());
    });

    inAClub(`three courses, none chosen, and two desks delete one each at the same time: the second is refused (${stands})`, async () => {
      const third = await threeAndNoneChosen();
      const { answer, after } = await whilePressed(() => deleteClubCourse(f.second), async () => {
        expect(await press(() => deleteClubCourse(third)), "fixture: the other desk's").toEqual(DONE);
      });
      expect({ answer, after }).toEqual({ answer: { ok: false, error: refusal() }, after: [] });
    });
  }

  inAClub("Round 1 was played there, and its going would give the closed Round 2 a card: what was scored there is what is said", async () => {
    const t = await tournament({ rounds: [{}, {}] });
    await play(t, 2);
    await close(t.rounds[1]);
    await offer(t, f.first, f.second);
    await prisma.stage.update({ where: { id: t.rounds[0] }, data: { courseId: f.second } });
    await play(t, 1);
    await isRefused(() => deleteClubCourse(f.second), scoredHere("Round 1"));
  });

  // At the door (`deleteClubCourse`, which asks `mayBeDeleted`): gross singles scored with neither of two courses, and one of the two goes.
  for (const stands of ["closed", "completed"] as const) {
    const played = async (game: Game | null) => {
      const t = await grossSinglesClosed(game, {}, 1);
      await offer(t, f.first, f.second);
      if (stands === "completed") await complete(t);
    };
    inAClub(`gross singles with no side game were scored with no course (${stands}): one of two courses goes, since nothing would change`, async () => {
      await played(null);
      expect(await press(() => deleteClubCourse(f.second))).toEqual(DONE);
      expect(await prisma.course.findUnique({ where: { id: f.second }, select: { id: true } }), "the course is gone").toBeNull();
    });

    for (const game of GAMES) {
      inAClub(`gross singles with ${game === "birdies" ? "a birdie pot" : game} were scored with no course (${stands}): the course stays, and the game is named`, async () => {
        await played(game);
        const name = GAME_NAME[game];
        const says = {
          closed: `Round 1 of ${itsName()} is closed. Removing this course would change its side-game money: ${name}. Nothing was removed. Untick “This round is finished” on Round 1 first, then remove the course.`,
          completed: `${itsName()} is completed. Removing this course would change its side-game money: ${name}. Nothing was removed. An Organizer can reopen it on the dashboard first.`,
        };
        await isRefused(() => deleteClubCourse(f.second), says[stands]);
      });
    }
  }

  inAClub("one tournament would let it go with a line on its record, another was scored there: refused, and the line is not left behind", async () => {
    const letsItGo = await tournament({ event: another() });
    await play(letsItGo, 1);
    await offer(letsItGo, f.first, f.second);
    await play(await tournament({ venues: [f.second], rounds: [{ courseId: f.second }] }), 1);
    await isRefused(() => deleteClubCourse(f.second), scoredHere("Round 1"));
  });

  inAClub("a closed medal with pots, a prize and a payment was played there: refused, and not one row of any table is written", async () => {
    await settledMedal({ venues: [f.first, f.second], rounds: [{ courseId: f.second }] });
    await isRefused(() => deleteClubCourse(f.second), scoredHere("Round 1"));
  });

  inAClub("the first cards land while it is being deleted: refused, and nothing is written after them", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.second }] });
    expect(await whilePressed(() => deleteClubCourse(f.second), () => play(t, 1))).toEqual({ answer: { ok: false, error: scoredHere("Round 1") }, after: [] });
  });

  inAClub("the first card is being saved by another desk: the deletion waits for it, is refused, and the course is still there", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.second }] });
    expect(await pressedAsACardGoesIn(t, () => deleteClubCourse(f.second))).toEqual({ answer: { ok: false, error: scoredHere("Round 1") }, written: ["Scorecard"] });
  });

  inAClub("CONTROL: an assistant deletes no course, played on or not", async () => {
    const t = await tournament({ venues: [f.first], rounds: [{ courseId: f.first }] });
    await play(t, 1);
    await anAssistantPresses(t);
    for (const courseId of [f.first, f.second]) await isRefused(() => deleteClubCourse(courseId), /organizer/i);
  });

  // "In a draft it goes, as today"
  inAClub("CONTROL: a draft's round to play is at it: it goes, and the round names no course", async () => {
    const t = await tournament({ venues: [f.first, f.second], event: { status: "draft" }, rounds: [{ courseId: f.second }] });
    expect(await press(() => deleteClubCourse(f.second))).toEqual(DONE);
    expect(await prisma.course.count({ where: { id: f.second } })).toBe(0);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[0] } })).courseId).toBeNull();
  });

  // "Archived stays read-only."
  inAClub("CONTROL: an archived tournament: no door writes, not even a name", async () => {
    const t = await tournament({ event: TYPED });
    await play(t, 1);
    await prisma.event.update({ where: { id: t.event }, data: { archivedAt: new Date() } });
    const doors: Act[] = [typeCard(LEVEL, INDEX, NEW_NAME), () => setStageCourse(t.rounds[0], f.first), () => deleteClubCourse(f.second)];
    for (const door of doors) await isRefused(door, /read-only/);
  });
});
