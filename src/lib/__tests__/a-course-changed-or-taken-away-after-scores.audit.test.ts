import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { readResultOnly } from "@/lib/domain/result-only";
import { resolveMatch } from "@/lib/domain/match";
import { openCorrectionOn } from "./correction-fixture";
import { everyRowOf, tablesWritten } from "./every-row-of-a-club";
import { pressedWhileHeld } from "./pressed-while-held";

/**
 * A COURSE IS CHANGED OR TAKEN AWAY AFTER THE SCORES EXIST, on real rows (20 Dec 2026): the hard cases for the first group of course
 * piece 3, written before it is built. Four doors: the card typed at Score entry (`saveCustomCourse`), a round's course
 * (`setStageCourse`), a course deleted from the club's list (`deleteClubCourse`) and the tournament's course on Event details
 * (`saveEvent`). The last has a golf ruling of its own, also of 20 Dec 2026: a scored round is kept where it was and the rounds still to
 * play move, and where none is left to move, or the card is a typed one, the press is refused and no row of the club is written.
 *
 * WHAT IS ASKED OF EACH. Strokes and results follow one course. A score belongs to the course and tees it was made on, so a round with
 * scores keeps its card: the press is refused, in the words of the golf ruling of 20 Dec 2026, and a refusal writes nothing. A closed
 * round and a completed tournament are never given a first course. A course with scores on it is not deleted, nor one that a published
 * tournament is still to play. A name, a city and lengths score nothing, so they may be put right at any time.
 *
 * A test called CONTROL holds today. The others are red until the group is built. A red on a line marked "fixture" is the test's own.
 *
 * BY HAND. Rules of Handicapping 6.1a, index 20.6: index x slope / 113, then Course Rating less par, rounded once.
 *   first links, par 71    White 70.1 / 125   22.788 - 0.9 = 21.888   22      Blue 72.4 / 133   24.246 + 1.4 = 25.646   26
 *                          Red   68.0 / 118   21.512 - 3.0 = 18.512   19
 *                          index 0 off White   0 - 0.9 = -0.9   -1        index 9   9.956 - 0.9 = 9.056   9
 *   second links, par 72   White 72.9 / 131   23.881 + 0.9 = 24.781   25      no course: the index itself               21
 *
 * THE TYPED CARD, every hole a par 4, and no tees, so a player has his index: Ann 0, Ben 9, Cal 0. The stroke index is
 *   7 15 3 11 1 17 5 13 9 | 10 4 16 2 12 8 18 6 14
 * and the correction changes over the 9th (9) and the 10th (10). Ben's nine strokes fall on the holes of index 1 to 9, so his last is
 * on the 9th before it and on the 10th after it. The other correction makes the 4th a par 5.
 *   Ann    4s and a 3 on the 10th: 71.    Cal    4s: 72.    Ben    5 on the 1, 3, 5, 7, 10, 11, 13, 15 and 17, else 4: 81, net 72.
 *   Net skins   Nobody is alone on the 1st to the 8th. Ben's 4 less one is alone on the 9th and takes nine skins; Ann's 3 on the 10th
 *               takes one. Corrected, the 9th is halved too and Ann's 3 takes all ten.
 *   Birdie pot  $10 each, three in. Ann has the only birdie: up $20. With the 4th a par 5 each of the three has one there as well.
 *   Match       Ben wins the 9th, Ann the 10th, the rest are halved: all square. Corrected, Ann is 1 up.
 *   Stableford  Ben with 5 on the 1, 3, 5, 7, 11, 13, 15 and 17, a 4 on the 9th and a 7 on the 10th: sixteen net pars 32, a net 3 on
 *               the 9th 3, nothing on the 10th: 35. Cal's 4s with a 5 on the 17th and 18th: 34. Corrected, Ben has 34 and they tie.
 *   Foursomes   Two pairs, 0 and 0 against 9 and 9: half of each pair together, 0 and 9. The match above.
 *
 * AND WITH TEES: the first links with no card of its own, and the typed card with its 4th a par 5, par 73. Index 20.6 off White 70.1 / 125
 * is 22.788 - 2.9 = 19.888, so 20. Off a par of 71 it is 22, and with no tees 21.
 *
 * The rows are this file's own, under `zz-coursethree`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-course-changed-or-taken-away-after-scores.audit.test.ts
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

const { deleteClubCourse, setStageCourse } = await import("@/app/actions/courses");
const { addCupMatch, createCupTeams, publishCupLineup, setCupPlayerTeam } = await import("@/app/actions/cup");
const { applyMatchResult, saveCustomCourse, saveEvent, saveMatchScorecard, saveScorecard, saveTeamScorecard, setBracketWinner, setRoundClosed } =
  await import("@/app/actions/tournament");
const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { loadEventState } = await import("../services/tournament");
const { roundToPutRight } = await import("../services/course-not-chosen");
const { recentChanges } = await import("../services/recent-changes");
const { skinsPotFor } = await import("../services/skins-pot");
const { sidePotOutcomes } = await import("../services/expenses");
const { teamsByMatch } = await import("../services/teams");

const prisma = new PrismaClient();
const TAG = "zz-coursethree";
const RUN = randomBytes(4).toString("hex");

const LEVEL = new Array<number>(18).fill(4);
const PAR_71 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const TURNED = [...ONE_TO_18].reverse();
const LENGTHS = new Array<number>(18).fill(380);
/** The typed card's stroke index, and the same with the 9th and the 10th changed over. */
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const INDEX_CORRECTED = INDEX.map((v, i) => (i === 8 ? INDEX[9] : i === 9 ? INDEX[8] : v));
/** The typed card with its 4th a par 5. */
const FOURTH_A_FIVE = LEVEL.map((p, i) => (i === 3 ? 5 : p));
const TYPED = { course: "zz typed links", customPars: JSON.stringify(LEVEL), customYards: JSON.stringify(LENGTHS), customStrokeIndex: JSON.stringify(INDEX) };

/** Level 4s, but for the holes given. */
const foursBut = (other: Record<number, number>) => LEVEL.map((p, i) => other[i + 1] ?? p);
const ANN = foursBut({ 10: 3 });
const BEN = foursBut({ 1: 5, 3: 5, 5: 5, 7: 5, 10: 5, 11: 5, 13: 5, 15: 5, 17: 5 });
const CAL = LEVEL;
const BENS_POINTS = foursBut({ 1: 5, 3: 5, 5: 5, 7: 5, 10: 7, 11: 5, 13: 5, 15: 5, 17: 5 });
const CALS_POINTS = foursBut({ 17: 5, 18: 5 });
const FIVES = new Array<number>(18).fill(5);

const SINGLES = { type: "Round Robin", format: "Match Play" };
const ANN_BEN_CAL = [{ handicap: 0 }, { handicap: 9 }, { handicap: 0 }];
const DONE = { ok: true, error: "" };

let made = 0;
/** What the tournament a test is about is called. Any other of the club is given a name of its own: a club has one of a name. */
const itsName = () => `${TAG} weekend ${made} ${RUN}`;
const another = () => ({ name: `${TAG} other weekend ${made} ${RUN}` });

/** THE WORDS OF THE GOLF RULING OF 20 DEC 2026. Each is the whole sentence, not a piece of it. A typed card is refused: */
const NEEDS = "because the tournament is published.";
const scoredWords = (
  round = "Round 1",
  way = `clear ${round}'s scores on Score entry first, then choose the right course in Event details. Each needs a committee correction, ${NEEDS}`,
) => `Somebody has already entered scores in ${round}, so your card was not saved. Those scores and their card have not changed. If that card is wrong, ${way}`;
const THE_CLOSED_WAY = `untick “This round is finished” on Round 1 first. Then clear Round 1's scores on Score entry and choose the right course in Event details. Clearing and choosing each need a committee correction, ${NEEDS}`;
const CLOSED_WITH_NONE =
  "Round 2 is closed and was scored with no course card, so this card would change its results. It was not saved. Untick “This round is finished” on Round 2 first.";
/** A closed round that keeps its results whatever the card is, but not the money of its birdie pot. */
const CARD_MOVES_ITS_POT =
  "Round 2 is closed. This card would change Round 2's side-game money: Birdie pot. The card was not saved. Untick “This round is finished” on Round 2 first, then save the card again.";
const FINISHED = "The tournament is completed, so your card was not saved and its results stay as they are. An Organizer can reopen it on the dashboard first.";
const hasItsCard = (course: string) =>
  `This tournament is played at ${course}, which has its own card, so the card you typed was not saved. Nothing has changed. If ${course}'s card is wrong, correct it in Event details → Courses.`;
/** A course is not deleted, for the round given of the tournament given: */
const scoredHere = (round: string) =>
  `${round} of ${itsName()} was played here, and its scores are worked out from this card. Nothing was removed. You can rename the course instead.`;
const CASUAL_ROUND_HERE = "A casual round was played here, and its scores are worked out from this card. Nothing was removed. You can rename the course instead.";
const toPlayHere = (round: string) =>
  `${round} of ${itsName()} is to be played here. Nothing was removed. Choose another course for that round on Rounds & formats first.`;
const closedWithNoneHere = (round: string) =>
  `${round} of ${itsName()} is closed and was scored with no course card, so removing this course would change its results. Nothing was removed. Untick “This round is finished” on ${round} first.`;
const finishedWithNoneHere = () =>
  `${itsName()} is completed and was scored with no course card, so removing this course would change its results. Nothing was removed. An Organizer can reopen it on the dashboard first.`;
/** A refusal names the round that keeps it from being done, as the tournament or the round's own format calls it. */
const THE_ROUND = /(Round|Session) 1|Stroke Play Round|Round Robin|Team Session/;
/** What a database says when nobody caught it, which is not an answer to a person. */
const RAW = /prisma|invocation|constraint|P20\d\d/i;

const f = {} as { org: string; email: string; club: string; first: string; second: string };
const FIRST = `${TAG} first links`;
const SECOND = `${TAG} second links`;

async function course(organizationId: string, name: string, pars: number[], index: number[], sets: [string, number, number][]): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(LENGTHS), strokeIndex: JSON.stringify(index) },
  });
  const par = pars.reduce((a, b) => a + b, 0);
  for (const [position, [set, courseRating, slopeRating]] of sets.entries()) {
    await prisma.tee.create({ data: { courseId: id, name: `${TAG} ${set}`, position, courseRating, slopeRating, par, gender: "any" } });
  }
  return id;
}
const teeOf = async (courseId: string, name: string) => (await prisma.tee.findFirstOrThrow({ where: { courseId, name: `${TAG} ${name}` } })).id;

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
    f.club = `${TAG} club ${made} ${RUN}`;
    f.email = `${TAG}-sec-${made}-${RUN}@example.invalid`;
    try {
      f.org = (await prisma.organization.create({ data: { name: f.club, kind: "club" } })).id;
      const user = await prisma.user.create({ data: { email: f.email, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
      await prisma.organizationMember.create({ data: { organizationId: f.org, userId: user.id, role: "owner" } });
      f.first = await course(f.org, "first links", PAR_71, ONE_TO_18, [["White", 70.1, 125], ["Blue", 72.4, 133], ["Red", 68, 118]]);
      f.second = await course(f.org, "second links", LEVEL, TURNED, [["White", 72.9, 131]]);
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
  golfers?: Record<string, unknown>[];
}

async function golfer(event: string, n: number, more: Record<string, unknown> = {}): Promise<string> {
  const email = `${TAG}-g${n}-${randomBytes(4).toString("hex")}-${RUN}@example.invalid`;
  return (await prisma.player.create({ data: { eventId: event, name: `${TAG} golfer ${n}`, email, seed: n, status: "confirmed", handicap: 20.6, ...more } })).id;
}

/** A live tournament with the rounds and players asked for, and the secretary looking at it. */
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
  for (const [i, more] of (want.golfers ?? [{}, {}]).entries()) players.push(await golfer(event, i + 1, more));
  await prisma.account.create({ data: { eventId: event, email: f.email, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: f.email, name: `${TAG} secretary`, eventId: event, role: "admin", viewRole: "admin" };
  return { event, rounds, players };
}

/** The first two players of the list against each other, then the next two. */
async function singles(t: Made, stageId: string): Promise<string[]> {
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

/** The cards given, in the players' order, as Score entry saves them. */
async function play(t: Made, stageId: string, cards: number[][] = t.players.map(() => FIVES)) {
  for (const [i, strokes] of cards.entries()) expect(await press(() => saveScorecard(stageId, t.players[i], strokes)), "fixture: a card is taken").toEqual(DONE);
}
async function playMatch(matchId: string, a: number[], b: number[]) {
  expect(await press(() => saveMatchScorecard(matchId, "A", a)), "fixture: a card is taken").toEqual(DONE);
  expect(await press(() => saveMatchScorecard(matchId, "B", b)), "fixture: a card is taken").toEqual(DONE);
}
const matchRow = (id: string) => prisma.match.findUniqueOrThrow({ where: { id } });
/** Holes up for the first side, off the holes on the match's row. */
const holesUp = async (id: string) => resolveMatch(JSON.parse((await matchRow(id)).holes), 1).lead;

type Figures = Record<string, unknown>;

/** Every golf figure a person could read: each round's par, stroke index and strokes, the places, the matches, the games, the prizes. */
async function figures(t: Made): Promise<Figures> {
  const state = (await loadEventState(t.event))!;
  const where = { eventId: t.event };
  const orderBy = { id: "asc" } as const;
  const out: Figures = {};
  for (const [i, id] of t.rounds.entries()) {
    const card = state.strokeCourseFor(id);
    out[`round ${i + 1} par`] = card.pars.reduce((a, b) => a + b, 0);
    out[`round ${i + 1} index`] = card.holeDifficulty.join(" ");
    out[`round ${i + 1} strokes`] = t.players.map((p) => state.strokeHandicapFor(p, id));
  }
  out.places = t.players.map((p) => {
    const row = state.strokeStandings.find((s) => s.player.id === p);
    return row ? { net: row.net, toPar: row.toParShown, points: row.points, place: row.rank } : null;
  });
  for (const [i, m] of (await prisma.match.findMany({ where, orderBy })).entries()) {
    const stage = await prisma.stage.findUniqueOrThrow({ where: { id: m.stageId } });
    const sides = m.teamAId ? (await teamsByMatch(t.event, stage.id, stage.format, stage.handicapAllowance, stage.holes, null, [m]))(m.id) : null;
    out[`match ${i + 1}`] = {
      holes: m.holes, typed: readResultOnly(m), conceded: m.forfeitedBy, status: m.scoreStatus, index: state.countbackCardFor({ id: m.id }).join(" "),
      strokes: sides ? [m.teamAId, m.teamBId].map((id) => sides.get(id)?.playingHandicap) : [m.playerAId, m.playerBId].map((id) => state.matchHandicapFor(id, m.id)),
    };
  }
  for (const game of await prisma.sideGame.findMany({ where, orderBy })) {
    const nets = (await sidePotOutcomes(t.event, game.stageId)).get(game.id)?.nets;
    out[`pot: ${game.kind}`] = nets ? t.players.map((p) => nets.find((n) => n.playerId === p)?.netCents ?? 0) : "not settled";
  }
  for (const pot of await prisma.skinsPot.findMany({ where, orderBy })) {
    const holes = (await skinsPotFor(t.event, pot.stageId, pot.net, "full", ""))?.holes ?? [];
    out["pot: skins"] = t.players.map((p) => holes.filter((h) => h.playerId === p).reduce((sum, h) => sum + h.value, 0));
  }
  out.prizes = (await prisma.prize.findMany({ where, orderBy })).map((p) => ({ for: p.category, to: p.winnerId, amount: p.amount }));
  out.payments = (await prisma.settlement.findMany({ where, orderBy })).map((p) => ({ from: p.fromPlayerId, to: p.toPlayerId, cents: p.cents }));
  return out;
}

/** What a refusal must leave as it was: the tournament's card and courses, and each round's and match's own. */
async function rows(t: Made): Promise<Figures> {
  const where = { eventId: t.event };
  const orderBy = { id: "asc" } as const;
  const { course: name, city, courseId, customPars, customYards, customStrokeIndex } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
  return {
    "the tournament": { name, city, courseId, customPars, customYards, customStrokeIndex },
    "its courses": await prisma.eventCourse.findMany({ where, orderBy: { courseId: "asc" }, select: { courseId: true } }),
    "its rounds": await prisma.stage.findMany({ where, orderBy, select: { id: true, courseId: true, teeId: true, nine: true, closedAt: true } }),
    "its matches": await prisma.match.findMany({ where, orderBy, select: { id: true, courseId: true, teeId: true, courseKept: true } }),
  };
}
const all = async (t: Made): Promise<Figures> => ({ ...(await figures(t)), ...(await rows(t)) });

/** Each thing that is not what it was, in words a failure can be read by. */
const moved = (was: Figures, now: Figures): string[] =>
  [...new Set([...Object.keys(was), ...Object.keys(now)])]
    .filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k]))
    .map((k) => `${k}: ${JSON.stringify(was[k])} became ${JSON.stringify(now[k])}`);

/** The press is refused, says why (a whole sentence, or a piece of one), and nothing at all is written. */
async function isRefused(t: Made, act: Act, ...says: (RegExp | string)[]) {
  const was = await all(t);
  const { ok, error } = await press(act);
  const unsaid = ok ? [] : says.filter((w) => (typeof w === "string" ? w !== error : !w.test(error))).map(String);
  expect({ refused: !ok, unsaid, moved: moved(was, await all(t)) }, `it answered: ${error || "saved"}`).toEqual({ refused: true, unsaid: [], moved: [] });
  expect(error, "in words for a person").not.toMatch(RAW);
  expect(error).not.toBe("");
}

/** The press is refused in words with nothing written, or it is done and no golf figure moved. */
async function noFigureMoves(t: Made, act: Act): Promise<Answer> {
  const was = { golf: await figures(t), kept: await rows(t) };
  const answer = await press(act);
  expect(moved(was.golf, await figures(t)), `it answered: ${answer.error || "saved"}`).toEqual([]);
  if (!answer.ok) {
    expect(answer.error, "in words for a person").not.toMatch(RAW);
    expect(answer.error).not.toBe("");
    expect(moved(was.kept, await rows(t)), "a refusal writes nothing").toEqual([]);
  }
  return answer;
}

/** The press, with another desk's write landing between its read and its write: its answer, and what moved and was written after that. */
async function whilePressed(t: Made, act: Act, landing: () => Promise<unknown>) {
  let stood: Figures = {};
  let held = new Set<string>();
  lands.ran = 0;
  lands.failed = "";
  lands.run = async () => {
    await landing();
    stood = await figures(t);
    held = await everyRowOf(prisma, f.club);
  };
  const answer = await press(act);
  lands.run = null;
  expect({ landed: lands.ran, failed: lands.failed }, "fixture: the other desk's write landed").toEqual({ landed: 1, failed: "" });
  const written = tablesWritten(held, await everyRowOf(prisma, f.club));
  return { answer, after: moved(stood, await figures(t)), written };
}

const close = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
const complete = (t: Made) => prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });
const everybody = (t: Made) => ({ create: t.players.map((playerId) => ({ playerId })) });

const KINDS = ["medal", "Stableford", "match", "pairs"] as const;
type Kind = (typeof KINDS)[number];

/** The tournament's own course is the first links, and a round that names none is played there. */
const ownCourse = () => ({ courseId: f.first, course: FIRST });

/** One round scored: on the typed card, at the course given, or on the tournament's own course, which the round does not name. */
async function scored(kind: Kind, at?: string, own = false): Promise<Made> {
  const venues = at || own ? [f.first, f.second] : [];
  const event: Record<string, unknown> = own ? ownCourse() : at ? {} : TYPED;
  const here = at ? { courseId: at } : {};
  if (kind === "medal" || kind === "Stableford") {
    const points = kind === "Stableford";
    const t = await tournament({ venues, event, rounds: [{ ...here, format: points ? "Stableford" : "Stroke Play" }], golfers: ANN_BEN_CAL });
    await play(t, t.rounds[0], points ? [ANN, BENS_POINTS, CALS_POINTS] : [ANN, BEN, CAL]);
    return t;
  }
  if (kind === "match") {
    const t = await tournament({ venues, event, rounds: [{ ...here, ...SINGLES }], golfers: ANN_BEN_CAL.slice(0, 2) });
    const [m] = await singles(t, t.rounds[0]);
    await playMatch(m, ANN, BEN);
    return t;
  }
  const t = await tournament({
    venues, event: { ...event, status: "draft" }, rounds: [{ ...here, type: "Team Session", format: "Foursomes", handicapAllowance: 50 }],
    golfers: [{ handicap: 0 }, { handicap: 0 }, { handicap: 9 }, { handicap: 9 }],
  });
  expect(await press(() => createCupTeams("zz blues", "zz whites")), "fixture: the teams").toEqual(DONE);
  const [a, b] = await prisma.group.findMany({ where: { eventId: t.event }, orderBy: { position: "asc" } });
  for (const [i, p] of t.players.entries()) expect(await press(() => setCupPlayerTeam(p, i < 2 ? a.id : b.id)), "fixture: a player's team").toEqual(DONE);
  await prisma.event.update({ where: { id: t.event }, data: { status: "live" } });
  expect(await press(() => addCupMatch(t.rounds[0], t.players.slice(0, 2), t.players.slice(2))), "fixture: the match").toEqual(DONE);
  expect(await press(() => publishCupLineup(t.rounds[0])), "fixture: the lineup").toEqual(DONE);
  const m = await prisma.match.findFirstOrThrow({ where: { stageId: t.rounds[0] } });
  expect(await press(() => saveTeamScorecard(m.teamAId, "", m.id, ANN)), "fixture: a pair's card").toEqual(DONE);
  expect(await press(() => saveTeamScorecard(m.teamBId, "", m.id, BEN)), "fixture: a pair's card").toEqual(DONE);
  return t;
}

/** The figures worked by hand at the top of this file, on the typed card before it is corrected. */
async function asWorkedByHand(kind: Kind, t: Made) {
  const now = await figures(t);
  expect([now["round 1 par"], now["round 1 index"]], "fixture: the typed card").toEqual([72, INDEX.join(" ")]);
  if (kind === "medal") expect((now.places as { net: number }[]).map((p) => p.net), "fixture: net").toEqual([71, 72, 72]);
  if (kind === "Stableford") expect((now.places as { points: number }[]).slice(1).map((p) => p.points), "fixture: points").toEqual([35, 34]);
  if (kind === "match" || kind === "pairs") {
    const m = await prisma.match.findFirstOrThrow({ where: { eventId: t.event } });
    expect((now["match 1"] as { strokes: number[] }).strokes, "fixture: strokes").toEqual([0, 9]);
    expect(await holesUp(m.id), "fixture: all square").toBe(0);
  }
}

/** Ann on her flight's Blue, Ben on the course's own set, Cal on Red, which is his own: 26, 22 and 19 at the first links. */
async function offThreeSets(more: Wanted): Promise<Made> {
  const t = await tournament({ ...more, golfers: [{}, {}, {}] });
  const blues = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} championship`, position: 0, teeId: await teeOf(f.first, "Blue") } });
  await prisma.player.update({ where: { id: t.players[0] }, data: { groupId: blues.id } });
  await prisma.player.update({ where: { id: t.players[2] }, data: { teeId: await teeOf(f.first, "Red") } });
  return t;
}

/** A closed medal with everything a club settles on it: a birdie pot, net skins, a prize and a payment. */
async function settledMedal(want: Wanted): Promise<Made> {
  const t = await tournament({ golfers: ANN_BEN_CAL, ...want });
  const [stageId] = t.rounds;
  await prisma.sideGame.create({ data: { eventId: t.event, stageId, kind: "birdies", buyInCents: 1000, entrants: everybody(t) } });
  await prisma.skinsPot.create({ data: { eventId: t.event, stageId, net: true, buyInCents: 1000, entrants: everybody(t) } });
  await play(t, stageId, [ANN, BEN, CAL]);
  await prisma.prize.create({ data: { eventId: t.event, category: "Best net", position: 0, amount: 50, winnerId: t.players[0] } });
  await prisma.settlement.create({ data: { eventId: t.event, fromPlayerId: t.players[2], toPlayerId: t.players[0], cents: 1000 } });
  await close(stageId);
  return t;
}

/** Round 1 to play. Round 2 is a Stableford round scored with no course, and closed. */
async function closedPointsWithNoCourse(): Promise<Made> {
  const t = await tournament({ rounds: [{}, { format: "Stableford" }], golfers: ANN_BEN_CAL });
  await play(t, t.rounds[1], [ANN, BENS_POINTS, CALS_POINTS]);
  await close(t.rounds[1]);
  return t;
}
/** Round 1 to play. Round 2 is gross singles scored with no course and closed, with a side game worked off the card on them, or none. */
async function closedSinglesWithNoCourse(game: "birdies" | "net skins" | null = "birdies"): Promise<Made> {
  const t = await tournament({ rounds: [{}, { ...SINGLES, scoringBasis: "gross" }], golfers: ANN_BEN_CAL.slice(0, 2) });
  const [m] = await singles(t, t.rounds[1]);
  const pot = { eventId: t.event, stageId: t.rounds[1], buyInCents: 1000, entrants: everybody(t) };
  if (game === "birdies") await prisma.sideGame.create({ data: { ...pot, kind: "birdies" } });
  if (game === "net skins") await prisma.skinsPot.create({ data: { ...pot, net: true } });
  await playMatch(m, ANN, BEN);
  await close(t.rounds[1]);
  if (game === "birdies") expect((await figures(t))["pot: birdies"], "fixture: no par, so no birdie, and each has his stake back").toEqual([0, 0]);
  return t;
}
/** The way out `setStageCourse` names where another round is closed. */
const OPEN_ROUND_2 = [/Round 2/, /Untick/];

const typeCard = (pars: readonly number[], index: readonly number[], name = "zz typed links", yards = LENGTHS, city = ""): Act => () =>
  saveCustomCourse(name, city, [...pars], yards, [...index]);

beforeAll(() => cleanup());
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the card typed at Score entry (saveCustomCourse), once there are scores", () => {
  const CHANGES: [string, number[], number[]][] = [
    ["the 9th and 10th change stroke index", LEVEL, INDEX_CORRECTED],
    ["the 4th becomes a par 5", FOURTH_A_FIVE, INDEX],
  ];

  for (const kind of KINDS) {
    for (const [change, pars, index] of CHANGES) {
      inAClub(`a ${kind} round with scores keeps its card: ${change}`, async () => {
        const t = await scored(kind);
        await asWorkedByHand(kind, t);
        await isRefused(t, typeCard(pars, index), scoredWords(kind === "pairs" ? "Session 1" : "Round 1"));
      });
    }
  }

  for (const [change, pars, index] of CHANGES) {
    inAClub(`a closed round keeps its birdie pot, net skins, prize and payment: ${change}`, async () => {
      const t = await settledMedal({ event: TYPED });
      const was = await figures(t);
      expect([was["pot: birdies"], was["pot: skins"]], "fixture: the pots as worked by hand").toEqual([[2000, -1000, -1000], [1, 9, 0]]);
      await isRefused(t, typeCard(pars, index), scoredWords("Round 1", THE_CLOSED_WAY));
    });

    inAClub(`a completed tournament keeps its results: ${change}`, async () => {
      const t = await scored("Stableford");
      await asWorkedByHand("Stableford", t);
      await close(t.rounds[0]);
      await complete(t);
      await isRefused(t, typeCard(pars, index), FINISHED);
    });
  }

  inAClub("a result in dispute is still the result in dispute", async () => {
    const t = await scored("match");
    await prisma.match.updateMany({ where: { eventId: t.event }, data: { scoreStatus: "disputed" } });
    await isRefused(t, typeCard(LEVEL, INDEX_CORRECTED), scoredWords());
  });

  inAClub("a card put in front of the only course is refused, and neither round moves: a flight's tees, the course's and a player's own all stay", async () => {
    const t = await offThreeSets({ venues: [f.first], rounds: [{}, {}] });
    await play(t, t.rounds[0]);
    const was = await figures(t);
    const here = [71, ONE_TO_18.join(" "), [26, 22, 19]];
    expect([1, 2].map((n) => ["par", "index", "strokes"].map((x) => was[`round ${n} ${x}`])), "fixture: three sets").toEqual([here, here]);
    // The course has rated tees and a typed card has none, so Round 2, still to play, does not move to it either.
    await isRefused(t, typeCard(FOURTH_A_FIVE, INDEX), hasItsCard(FIRST));
  });

  inAClub("the tournament names its own course: a card nobody would read is not called saved, and the course keeps its name", async () => {
    const t = await tournament({ venues: [f.first], event: { courseId: f.first, course: FIRST } });
    await isRefused(t, typeCard(FOURTH_A_FIVE, INDEX, "zz other links"), hasItsCard(FIRST));
  });

  inAClub("a closed Stableford round scored with no course is not given its first one", async () => {
    await isRefused(await closedPointsWithNoCourse(), typeCard(LEVEL, INDEX), CLOSED_WITH_NONE);
  });

  inAClub("closed gross singles scored with no course keep what their birdie pot paid", async () => {
    await isRefused(await closedSinglesWithNoCourse(), typeCard(LEVEL, INDEX), CARD_MOVES_ITS_POT);
  });

  inAClub("a completed tournament scored with no course is not given its first one", async () => {
    const t = await tournament({ rounds: [{ format: "Stableford" }], golfers: ANN_BEN_CAL });
    await play(t, t.rounds[0], [ANN, BENS_POINTS, CALS_POINTS]);
    await complete(t);
    await isRefused(t, typeCard(LEVEL, INDEX), FINISHED);
  });

  inAClub("an open Stableford round scored with no course takes the card: points appear, the strokes stay, and it is still asked for its course", async () => {
    const asked: Record<string, unknown> = {};
    for (const scoringBasis of ["net", "gross"]) {
      const event = scoringBasis === "gross" ? another() : {};
      const t = await tournament({ event, rounds: [{ format: "Stableford", scoringBasis }], golfers: ANN_BEN_CAL });
      await play(t, t.rounds[0], [ANN, BENS_POINTS, CALS_POINTS]);
      expect(await roundToPutRight(t.rounds[0]), "fixture: the round is waiting for its course").not.toBeNull();
      const strokes = (await figures(t))["round 1 strokes"];
      if (scoringBasis === "net") expect(strokes, "fixture: no tees, so the index itself").toEqual([0, 9, 0]);
      const answer = await press(typeCard(LEVEL, INDEX));
      const now = await figures(t);
      // Ann's seventeen 4s are 2 each and her 3 is 3.
      // Stableford is played off handicap (ruling of 28 Sep 2026, `basisFor`). No screen stores one as gross, but a row older than the
      // ruling may say so, and it is scored with its strokes all the same. So Ben has the 35 worked at the top of this file on both.
      // With no strokes he would have 26: eight 5s at 1, nine 4s at 2 and nothing for the 7.
      asked[scoringBasis] = {
        answer, points: (now.places as { points: number }[]).map((p) => p.points), strokesMoved: JSON.stringify(strokes) !== JSON.stringify(now["round 1 strokes"]),
        stillAsked: (await roundToPutRight(t.rounds[0])) !== null,
      };
    }
    const saved = { answer: DONE, strokesMoved: false, stillAsked: true };
    expect(asked).toEqual({ net: { ...saved, points: [37, 35, 34] }, gross: { ...saved, points: [37, 35, 34] } });
  });

  inAClub("the first scores land while the card is being saved: the round keeps the card it was scored on", async () => {
    const t = await tournament({ event: TYPED, golfers: ANN_BEN_CAL });
    const { answer, after } = await whilePressed(t, typeCard(FOURTH_A_FIVE, INDEX_CORRECTED), () => play(t, t.rounds[0], [ANN, BEN, CAL]));
    expect({ answer, after }).toEqual({ answer: { ok: false, error: scoredWords() }, after: [] });
  });

  inAClub("CONTROL: before any score the card is saved, and the round is scored on it", async () => {
    const t = await tournament({ golfers: ANN_BEN_CAL });
    expect(await press(typeCard(FOURTH_A_FIVE, INDEX))).toEqual(DONE);
    await play(t, t.rounds[0], [ANN, BEN, CAL]);
    const now = await figures(t);
    expect([now["round 1 par"], now["round 1 index"], now["round 1 strokes"]]).toEqual([73, INDEX.join(" "), [0, 9, 0]]);
    // 71, 72 and 72 net against 73.
    expect((now.places as { toPar: number }[]).map((p) => p.toPar)).toEqual([-2, -1, -1]);
  });

  inAClub("CONTROL: the only course has no card: before any score one is typed, and the round is played on it off the course's tees", async () => {
    const bare = await prisma.course.create({ data: { organizationId: f.org, name: `${TAG} bare links`, city: "", pars: "", yards: "", strokeIndex: "" } });
    await prisma.tee.create({ data: { courseId: bare.id, name: `${TAG} White`, position: 0, courseRating: 70.1, slopeRating: 125, par: 71, gender: "any" } });
    const t = await tournament({ venues: [bare.id] });
    expect(await press(typeCard(FOURTH_A_FIVE, INDEX))).toEqual(DONE);
    const now = await figures(t);
    expect([now["round 1 par"], now["round 1 index"], now["round 1 strokes"]]).toEqual([73, INDEX.join(" "), [20, 20]]);
  });

  for (const stands of ["open", "closed", "completed"] as const) {
    inAClub(`CONTROL: the same pars and index with another name, city and lengths are saved, and no figure moves (${stands})`, async () => {
      const t = stands === "open" ? await scored("medal") : await settledMedal({ event: TYPED });
      if (stands === "completed") await complete(t);
      const was = await figures(t);
      const longer = LENGTHS.map((y) => y + 11);
      const answer = await press(typeCard(LEVEL, INDEX, "zz typed links, renamed", longer, "zz Harbour Town"));
      const { course: name, city, customPars, customYards, customStrokeIndex } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
      const card = [customPars, customStrokeIndex, customYards].map((holes) => JSON.parse(holes));
      expect({ answer, moved: moved(was, await figures(t)), name, city, card }).toEqual({
        answer: DONE, moved: [], name: "zz typed links, renamed", city: "zz Harbour Town", card: [LEVEL, INDEX, longer],
      });
    });
  }

  inAClub("every round names its own course: a card nobody would read is refused, not called saved", async () => {
    const t = await tournament({ venues: [f.second], rounds: [{ courseId: f.second }] });
    await play(t, t.rounds[0]);
    expect((await figures(t))["round 1 strokes"], "fixture: the second links").toEqual([25, 25]);
    await isRefused(t, typeCard(FOURTH_A_FIVE, INDEX), hasItsCard(SECOND));
  });

  inAClub("CONTROL: a card that is no card is refused, and nothing is written", async () => {
    const t = await scored("medal");
    await isRefused(t, typeCard(LEVEL.map((p, i) => (i >= 4 && i < 8 ? 5 : p)), INDEX), /par 5s in a row/);
    await isRefused(t, typeCard(LEVEL, INDEX.map((v, i) => (i === 9 ? 9 : v))));
  });

  inAClub("CONTROL: another tournament of the club, on the same typed card, is not touched", async () => {
    const other = await scored("match");
    const was = await all(other);
    await tournament({ event: { ...TYPED, ...another() } });
    expect(await press(typeCard(FOURTH_A_FIVE, INDEX_CORRECTED))).toEqual(DONE);
    expect(moved(was, await all(other))).toEqual([]);
  });

  inAClub("a round of results typed with no holes, typed over two cards, and conceded keeps its card, and each stays as it was given", async () => {
    const t = await tournament({ event: TYPED, rounds: [SINGLES], golfers: [...ANN_BEN_CAL, ...ANN_BEN_CAL] });
    const [typed, replaced, conceded] = await singles(t, t.rounds[0]);
    expect(await press(() => applyMatchResult(typed, "A", "3&2")), "fixture: typed").toEqual(DONE);
    await playMatch(replaced, ANN, ANN);
    expect(await press(() => applyMatchResult(replaced, "B", "2&1")), "fixture: typed over the cards").toEqual(DONE);
    await prisma.match.update({ where: { id: conceded }, data: { forfeitedBy: t.players[5] } });
    const given = async () => {
      const out: { up: number; typed: boolean; holes: string; conceded: string }[] = [];
      for (const id of [typed, replaced, conceded]) {
        const m = await matchRow(id);
        out.push({ up: await holesUp(id), typed: readResultOnly(m) !== null, holes: m.holes, conceded: m.forfeitedBy });
      }
      return out;
    };
    const was = await given();
    expect(was.map((m) => [m.up, m.typed]).slice(0, 2), "fixture: 3 and 2 to the first side, 2 and 1 to the second").toEqual([[3, true], [-2, true]]);
    await isRefused(t, typeCard(FOURTH_A_FIVE, INDEX_CORRECTED), scoredWords());
    expect(await given()).toEqual(was);
  });

  inAClub("CONTROL: two desks type two cards at once before any score: the tournament has one of them whole", async () => {
    const t = await tournament({ event: TYPED });
    await Promise.all([press(typeCard(FOURTH_A_FIVE, INDEX)), press(typeCard(LEVEL, INDEX_CORRECTED))]);
    const now = await figures(t);
    expect([`73 ${INDEX.join(" ")}`, `72 ${INDEX_CORRECTED.join(" ")}`]).toContain(`${now["round 1 par"]} ${now["round 1 index"]}`);
  });
});

describe("a round's course (setStageCourse), once there are scores", () => {
  inAClub("a closed Stableford round scored with no course is not given one by Round 1's", async () => {
    const t = await closedPointsWithNoCourse();
    await isRefused(t, () => setStageCourse(t.rounds[0], f.first), ...OPEN_ROUND_2);
  });

  inAClub("closed gross singles scored with no course keep what their birdie pot paid when Round 1 is given its course", async () => {
    const t = await closedSinglesWithNoCourse();
    await isRefused(t, () => setStageCourse(t.rounds[0], f.first), ...OPEN_ROUND_2);
  });

  inAClub("the first cards land while the round's course is being changed: it keeps the course it was scored at", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    const { after } = await whilePressed(t, () => setStageCourse(t.rounds[0], f.second), () => play(t, t.rounds[0]));
    expect(after).toEqual([]);
    expect((await figures(t))["round 1 strokes"]).toEqual([22, 22]);
  });

  inAClub("the course is deleted while the round is being given it: refused in words, and the round stays where it was", async () => {
    const t = await tournament({ venues: [f.first], rounds: [{ courseId: f.first }] });
    const { answer, after } = await whilePressed(t, () => setStageCourse(t.rounds[0], f.second), async () => {
      expect(await press(() => deleteClubCourse(f.second)), "fixture: nothing uses it, so it goes").toEqual(DONE);
    });
    const error = `Somebody has just removed ${SECOND}, so Round 1 stays where it was. Nothing was saved. Choose another course for it.`;
    expect({ answer, after }).toEqual({ answer: { ok: false, error }, after: [] });
  });

  for (const kind of KINDS) {
    inAClub(`CONTROL: a ${kind} round with scores keeps its course, open or closed`, async () => {
      const t = await scored(kind, f.first);
      await isRefused(t, () => setStageCourse(t.rounds[0], f.second));
      await close(t.rounds[0]);
      await isRefused(t, () => setStageCourse(t.rounds[0], f.second));
    });
  }

  inAClub("CONTROL: a round whose only score is a typed result, with a dispute open, keeps its course", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }] });
    const [m] = await singles(t, t.rounds[0]);
    expect(await press(() => applyMatchResult(m, "A", "3&2")), "fixture: typed").toEqual(DONE);
    await prisma.match.update({ where: { id: m }, data: { scoreStatus: "disputed" } });
    await isRefused(t, () => setStageCourse(t.rounds[0], f.second));
  });

  inAClub("CONTROL: a completed tournament's round is not moved, played or not", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.first }] });
    await play(t, t.rounds[0]);
    await complete(t);
    for (const stageId of t.rounds) await isRefused(t, () => setStageCourse(stageId, f.second), /completed/i);
  });

  inAClub("CONTROL: a round to play moves, the round played stays, and a set that is not at the new course is not used there", async () => {
    const t = await offThreeSets({ venues: [f.first], rounds: [{}, {}] });
    await play(t, t.rounds[0]);
    expect(await press(() => setStageCourse(t.rounds[1], f.second))).toEqual(DONE);
    const now = await figures(t);
    expect([1, 2].map((n) => [now[`round ${n} par`], now[`round ${n} strokes`]])).toEqual([[71, [26, 22, 19]], [72, [25, 25, 25]]]);
  });

  inAClub("CONTROL: the course it already has is taken; another club's course, and tees from another course, are not", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.first }] });
    await play(t, t.rounds[0]);
    expect(await noFigureMoves(t, () => setStageCourse(t.rounds[0], f.first))).toEqual(DONE);
    const { id: other } = await prisma.organization.create({ data: { name: `${f.club} neighbours`, kind: "club" } });
    const theirs = await course(other, "their links", LEVEL, TURNED, [["White", 72.9, 131]]);
    await isRefused(t, () => setStageCourse(t.rounds[1], theirs));
    const white = await teeOf(f.first, "White");
    await isRefused(t, () => setStageCourse(t.rounds[1], f.second, undefined, false, white));
  });

  inAClub("CONTROL: two desks send a round to two courses at once: it is at one of them, par and strokes alike", async () => {
    const third = await course(f.org, "third links", LEVEL, ONE_TO_18, [["White", 70, 113]]);
    const t = await tournament({ venues: [f.first, f.second, third], rounds: [{ courseId: third }] });
    const answers = await Promise.all([f.first, f.second].map((id) => press(() => setStageCourse(t.rounds[0], id))));
    expect(answers.some((a) => a.ok), "one of them is done").toBe(true);
    const { courseId } = await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[0] } });
    const now = await figures(t);
    const byHand = courseId === f.first ? [71, [22, 22]] : courseId === f.second ? [72, [25, 25]] : "neither";
    expect([now["round 1 par"], now["round 1 strokes"]]).toEqual(byHand);
  });
});

describe("a course deleted from the club's list (deleteClubCourse)", () => {
  /** Refused in these words, and the course is still the club's. */
  const keepsTheCourse = async (t: Made, courseId: string, words: string) => {
    await isRefused(t, () => deleteClubCourse(courseId), words);
    expect(await prisma.course.count({ where: { id: courseId } }), "the course is still there").toBe(1);
  };

  inAClub("a coming round of a published tournament is at it: refused, and the round keeps its 25 strokes", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.second }] });
    await play(t, t.rounds[0]);
    expect((await figures(t))["round 2 strokes"], "fixture: the second links").toEqual([25, 25]);
    await keepsTheCourse(t, f.second, toPlayHere("Round 2"));
  });

  inAClub("the only course of a live tournament, one round played and one to play: a flight's tees, the course's and a player's own all stay", async () => {
    const t = await offThreeSets({ venues: [f.first], rounds: [{}, {}] });
    await play(t, t.rounds[0]);
    expect((await figures(t))["round 2 strokes"], "fixture: three sets").toEqual([26, 22, 19]);
    // Round 1 is scored there and Round 2 is to play there. The scores are said first: moving Round 2 would not free the course.
    await keepsTheCourse(t, f.first, scoredHere("Round 1"));
  });

  inAClub("the tees a scored round was played off are not deleted: a late entry is given 26 off Blue as the others were", async () => {
    const t = await tournament({ venues: [f.first], rounds: [{ teeId: await teeOf(f.first, "Blue") }] });
    await play(t, t.rounds[0]);
    expect((await figures(t))["round 1 strokes"], "fixture: off Blue").toEqual([26, 26]);
    await keepsTheCourse(t, f.first, scoredHere("Round 1"));
    t.players.push(await golfer(t.event, 3));
    expect((await figures(t))["round 1 strokes"]).toEqual([26, 26, 26]);
  });

  for (const stands of ["a closed round", "a completed tournament"] as const) {
    inAClub(`one of two courses, neither chosen: ${stands} scored with no course is not given the one that is left`, async () => {
      const t = await tournament({ rounds: [{ format: "Stableford" }], golfers: ANN_BEN_CAL });
      await play(t, t.rounds[0], [ANN, BENS_POINTS, CALS_POINTS]);
      for (const courseId of [f.first, f.second]) await prisma.eventCourse.create({ data: { eventId: t.event, courseId } });
      await close(t.rounds[0]);
      if (stands === "a completed tournament") await complete(t);
      expect((await figures(t))["round 1 par"], "fixture: neither is chosen").toBe(0);
      // Pressed from the club's other tournament, as it would be: nobody has this one open any more.
      await tournament({ event: another() });
      await keepsTheCourse(t, f.second, stands === "a completed tournament" ? finishedWithNoneHere() : closedWithNoneHere("Round 1"));
    });
  }

  inAClub("players choose the course, and a medal has been played at the only one: the medal keeps its card", async () => {
    const t = await tournament({ venues: [f.first], event: { courseMode: "open" } });
    await play(t, t.rounds[0]);
    expect((await figures(t))["round 1 par"], "fixture: scored at the only course").toBe(71);
    await keepsTheCourse(t, f.first, scoredHere("Round 1"));
  });

  inAClub("a member's casual round was played at it: refused, and neither the round nor the member is named", async () => {
    // Kept in the member's own name, not the club's, at a course the club offered him.
    const { id: member } = await prisma.organization.create({ data: { name: `${f.club} member`, kind: "personal" } });
    const t = await tournament({
      venues: [f.second], event: { organizationId: member, shape: "match", name: `${TAG} quiet game ${RUN}` }, rounds: [{ courseId: f.second }],
    });
    for (const playerId of t.players) {
      await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.rounds[0], playerId, strokes: JSON.stringify(FIVES) } });
    }
    const was = await figures(t);
    expect([was["round 1 par"], was["round 1 strokes"]], "fixture: the second links").toEqual([72, [25, 25]]);
    // The secretary is at the club's own tournament.
    await tournament();
    await keepsTheCourse(t, f.second, CASUAL_ROUND_HERE);
  });

  inAClub("the first cards of a round at it land while it is being deleted: the round keeps the course it was scored at", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.second }] });
    const { answer, after } = await whilePressed(t, () => deleteClubCourse(f.second), () => play(t, t.rounds[1]));
    expect({ answer, after }).toEqual({ answer: { ok: false, error: scoredHere("Round 2") }, after: [] });
    expect(await prisma.course.count({ where: { id: f.second } }), "the course is still there").toBe(1);
  });

  inAClub("a round is put at it while it is being deleted: the round is there, as that desk was told", async () => {
    const t = await tournament({ venues: [f.first], rounds: [{ courseId: f.first }] });
    const { answer, after } = await whilePressed(t, () => deleteClubCourse(f.second), async () => {
      expect(await press(() => setStageCourse(t.rounds[0], f.second)), "fixture: the round is moved").toEqual(DONE);
    });
    // It has the first links too, so the round can be given another course where its own is chosen.
    expect({ answer, after }).toEqual({ answer: { ok: false, error: toPlayHere("Round 1") }, after: [] });
  });

  inAClub("two desks delete it at once: the second is answered in words", async () => {
    const t = await tournament({ venues: [f.first] });
    const { answer } = await whilePressed(t, () => deleteClubCourse(f.second), async () => {
      expect(await press(() => deleteClubCourse(f.second)), "fixture: the other desk's").toEqual(DONE);
    });
    expect(answer).toEqual({ ok: false, error: `Somebody else has just removed ${SECOND}. There is nothing more to do.` });
  });

  for (const kind of KINDS) {
    inAClub(`CONTROL: a ${kind} round was played at it: refused, and nothing moves`, async () => {
      const t = await scored(kind, f.second);
      await isRefused(t, () => deleteClubCourse(f.second), THE_ROUND);
    });
  }

  inAClub("CONTROL: a round whose only score is a typed result was played at it, with a dispute open: refused", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.second }] });
    const [m] = await singles(t, t.rounds[0]);
    expect(await press(() => applyMatchResult(m, "B", "2&1")), "fixture: typed").toEqual(DONE);
    await prisma.match.update({ where: { id: m }, data: { scoreStatus: "disputed" } });
    await isRefused(t, () => deleteClubCourse(f.second), THE_ROUND);
  });

  inAClub("CONTROL: a match was played at it, in a round at another course: refused", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }] });
    const [m] = await singles(t, t.rounds[0]);
    await prisma.match.update({ where: { id: m }, data: { courseId: f.second } });
    await playMatch(m, FIVES, FIVES);
    await isRefused(t, () => deleteClubCourse(f.second), /match/i);
  });

  inAClub("the only course of a closed medal: refused, and par, strokes, places, pots, prize and payment stay", async () => {
    const t = await settledMedal({ venues: [f.first] });
    await keepsTheCourse(t, f.first, scoredHere("Round 1"));
  });

  inAClub("the only course of a completed medal off three sets: refused, and 26, 22 and 19 stay", async () => {
    const t = await offThreeSets({ venues: [f.first] });
    await play(t, t.rounds[0]);
    await complete(t);
    await keepsTheCourse(t, f.first, scoredHere("Round 1"));
    expect((await figures(t))["round 1 strokes"]).toEqual([26, 22, 19]);
  });

  inAClub("CONTROL: a course no round uses goes, and no figure moves; another club's does not", async () => {
    const t = await tournament({ venues: [f.first] });
    await play(t, t.rounds[0]);
    expect(await noFigureMoves(t, () => deleteClubCourse(f.second))).toEqual(DONE);
    expect(await prisma.course.count({ where: { id: f.second } })).toBe(0);
    const { id: other } = await prisma.organization.create({ data: { name: `${f.club} neighbours`, kind: "club" } });
    const theirs = await course(other, "their links", LEVEL, TURNED, [["White", 72.9, 131]]);
    await isRefused(t, () => deleteClubCourse(theirs));
    expect(await prisma.course.count({ where: { id: theirs } })).toBe(1);
  });

  inAClub("CONTROL: a draft nobody has played lets its course go, and reads the one that is left", async () => {
    const t = await tournament({ venues: [f.first, f.second], event: { status: "draft", courseId: f.first } });
    expect((await figures(t))["round 1 strokes"], "fixture: the first links").toEqual([22, 22]);
    expect(await press(() => deleteClubCourse(f.first))).toEqual(DONE);
    const now = await figures(t);
    expect([now["round 1 par"], now["round 1 strokes"]]).toEqual([72, [25, 25]]);
  });
});

describe("the tournament's course on Event details (saveEvent), once there are scores", () => {
  type Details = Partial<Parameters<typeof saveEvent>[0]>;
  type Saves = () => ReturnType<typeof saveEvent>;
  type Said = Answer & { said: string };
  /** Event details saved with the change given. Every other field is sent as it stands, as both of its screens send them. */
  const details = (t: Made, change: Details = {}): Saves => async () => {
    const { name, format, course: called, courseId, city, address, playerCountMode, courseMode } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
    return saveEvent({ name, format, course: called, courseId: courseId ?? "", city, address, playerCountMode, courseMode, ...change });
  };
  const toTheSecond = () => ({ course: SECOND, courseId: f.second });
  /** A published tournament's details are locked, so the Organizer has a committee correction open. */
  const correcting = (t: Made) => openCorrectionOn(prisma, t.event, "details");
  const rowOf = (t: Made) => prisma.event.findUniqueOrThrow({ where: { id: t.event } });
  const roundRow = (t: Made, round: number) => prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[round - 1] } });
  /** At its own course, with the club's other one on it too, and the rounds asked for. */
  const atTheFirst = (...rounds: Record<string, unknown>[]): Wanted => ({ event: ownCourse(), venues: [f.first, f.second], rounds: rounds.length > 0 ? rounds : [{}] });

  /**
   * THE WORDS OF THE GOLF RULING ON EVENT DETAILS, 20 Dec 2026, each a whole sentence. What the screen says after "Course saved for this
   * event." is the answer's `said`. A refusal opens with the round and its card, and ends with the one way out that fits.
   */
  const ON_THE_TYPED = `the card typed for ${TYPED.course}`;
  const ON_A_NAMELESS = "a card typed by hand";
  const AT_FIRST = `${FIRST}'s card`;
  const refusedFor = (card: string, ending: string, round = "Round 1") =>
    `${round} is scored on ${card}, so the tournament's course was not changed. Nothing was saved. ${ending}`;
  /** The last sentence goes where the tournament is not published. */
  const EACH = ` Each needs a committee correction, ${NEEDS}`;
  const CLEARING_AND_CHOOSING = ` Clearing and choosing each need a committee correction, ${NEEDS}`;
  const CHOOSING = ` Choosing it needs a committee correction, ${NEEDS}`;
  const openWay = (round = "Round 1", last = EACH) =>
    `If that is the wrong course, clear ${round}'s scores on Score entry first, then choose the right course here.${last}`;
  const closedWay = (last = CLEARING_AND_CHOOSING) =>
    `If that is the wrong course, untick “This round is finished” on Round 1 first. Then clear Round 1's scores on Score entry and choose the right course here.${last}`;
  const EVERY_ROUND_OPEN = `If that is the wrong course, clear the scores of every round scored on that card first, then choose the right course here.${EACH}`;
  const EVERY_ROUND_ONE_CLOSED = `If that is the wrong course, untick “This round is finished” on every round scored on that card first. Then clear their scores and choose the right course here.${CLEARING_AND_CHOOSING}`;
  const BRACKET_OPEN = `If that is the wrong course, clear Round 1's results on the Bracket first, then choose the right course here.${CHOOSING}`;
  const BRACKET_CLOSED = `If that is the wrong course, untick “This round is finished” on Round 1 first. Then clear Round 1's results on the Bracket and choose the right course here.${CHOOSING}`;
  const CASUAL_WAY = "If that is the wrong course, start a new round with the right course.";
  const STILL_ASKED = "If that is the wrong course, choose the course Round 1 was played on, on Rounds & formats.";
  const PLAYERS_CHOOSE = "Letting players choose the course is possible only before there is a score on that card.";
  const CLEARED = "A tournament with scores on that card needs its course.";
  const TYPED_A_NAME = "Choose a course from the club's list, or add it there, so the rounds still to play have a card.";
  const PUT_IT_BACK = " Put the course back as it was to save your other changes.";
  const CLOSED_HERE_WITH_NONE =
    "Round 2 is closed and was scored with no course card, so choosing the tournament's course would change its results. Nothing was saved. Untick “This round is finished” on Round 2 first.";
  const movesTheMoneyOf = (game: string) =>
    `Round 2 is closed. Choosing the tournament's course would change Round 2's side-game money: ${game}. Untick “This round is finished” on Round 2 first.`;
  const COMPLETED_MEANWHILE = "The tournament is completed, so nothing was saved and its results stay as they are. An Organizer can reopen it on the dashboard first.";
  const TRY_AGAIN = "Something else on this tournament is being saved right now. Try again in a moment.";
  const ROUND_1_STAYS = `Round 1 stays at ${FIRST}, because it already has scores. Round 2 is now at ${SECOND}.`;
  const CARD_KEPT = "The card you typed is kept. If this is a different course, choose it from the club's list instead, or add it there.";
  const CHANGED = `The tournament's course changed from ${FIRST} to ${SECOND}.`;

  /** The answer with what it says beside it: nothing extra is "". */
  async function saved(act: Saves): Promise<Said> {
    let said = "";
    const answer = await press(async () => {
      const r = await act();
      said = r.said ?? "";
      return r;
    });
    return { ...answer, said };
  }
  const doneSaying = (said = ""): Said => ({ ...DONE, said });

  /** Refused in the sentence given, the whole of it, and nothing at all is written: no golf figure moves, and no row of the club does. */
  async function refusedWhole(t: Made, act: Act, says: string | RegExp) {
    const golf = await figures(t);
    const held = await everyRowOf(prisma, f.club);
    const { ok, error } = await press(act);
    const written = tablesWritten(held, await everyRowOf(prisma, f.club));
    const said = typeof says !== "string" && says.test(error) ? String(says) : error;
    expect({ refused: !ok, says: said, written, moved: moved(golf, await figures(t)) }, `it answered: ${error || "saved"}`).toEqual({
      refused: true, says: String(says), written: [], moved: [],
    });
  }
  /** What moved apart from the rounds given, which are still to play and follow the tournament. */
  const movedBesides = (was: Figures, now: Figures, ...toPlay: number[]) => moved(was, now).filter((m) => !toPlay.some((n) => m.startsWith(`round ${n} `)));
  const cardsOf = (now: Figures, ...rounds: number[]) => rounds.map((n) => [now[`round ${n} par`], now[`round ${n} strokes`]]);

  /** The press, and each line it put in Recent changes: its action, its heading, and what the Organizer reads. */
  async function recorded(t: Made, act: Saves) {
    const before = new Set((await recentChanges(t.event)).map((c) => c.id));
    const answer = await saved(act);
    const actions = new Map((await prisma.auditLog.findMany({ where: { eventId: t.event }, select: { id: true, action: true } })).map((l) => [l.id, l.action]));
    const lines = (await recentChanges(t.event)).filter((c) => !before.has(c.id)).map(({ id, kind, what }) => ({ action: actions.get(id), kind, what }));
    return { answer, lines };
  }
  const settingsLine = (action: "course.changed" | "course.renamed", what: string) => ({ action, kind: "Settings", what });

  /** Four in a knockout, and the first tie has its winner, as the Bracket records him: with the two players its page drew (n14). */
  async function knockout(want: Wanted): Promise<Made> {
    const t = await tournament({ ...want, event: { bracketMode: "single", ...want.event }, rounds: [{ type: "Bracket Stage", format: "Match Play" }], golfers: [{}, {}, {}, {}] });
    const [tie] = (await loadEventState(t.event))!.brackets.winners.rounds[0].matches;
    expect(await press(() => setBracketWinner(tie.key, tie.a.playerId!, [tie.a.playerId!, tie.b.playerId!], "")), "fixture: a tie has its winner").toEqual(DONE);
    expect(await prisma.bracketWinner.count({ where: { eventId: t.event } }), "fixture: one result").toBe(1);
    return t;
  }
  /** Scored by its players, each card on its own row, as a casual round's are. */
  async function casual(want: Wanted): Promise<Made> {
    const t = await tournament({ ...want, event: { shape: "match", ...want.event }, rounds: [{ description: "" }] });
    for (const playerId of t.players) {
      await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.rounds[0], playerId, strokes: JSON.stringify(FIVES) } });
    }
    return t;
  }
  /** From here on the presses are an assistant's. */
  async function anAssistantPresses(t: Made) {
    const email = `${TAG}-asst-${made}-${RUN}@example.invalid`;
    const name = `${TAG} assistant`;
    await prisma.account.create({ data: { eventId: t.event, email, name, role: "assistant" } });
    session.current = { email, name, eventId: t.event, role: "assistant", viewRole: "assistant" };
  }
  const isAtTheFirst = async (t: Made) => expect((await figures(t))["round 1 par"], "fixture: it is played at the first links").toBe(71);

  // A typed card belongs to the tournament and to no round, so choosing a course would take it from the round scored on it.
  for (const kind of KINDS) {
    const round = kind === "pairs" ? "Session 1" : "Round 1";
    inAClub(`a ${kind} round was scored on the typed card: choosing a course is refused, and the card and every figure stay`, async () => {
      const t = await scored(kind);
      await asWorkedByHand(kind, t);
      await correcting(t);
      await refusedWhole(t, details(t, toTheSecond()), refusedFor(ON_THE_TYPED, openWay(round), round));
    });

    // Strokes are fixed by the first card: Ann and Cal, index 0, have -1 and Ben, index 9, has 9. What a move would take from the round
    // is its par, 71 to 72, and the holes those strokes fall on: the second links run 18 to 1 where the first run 1 to 18.
    inAClub(`a ${kind} round was scored on the tournament's own course, and none is left to play: another is refused, and its par, index and strokes stay`, async () => {
      const t = await scored(kind, undefined, true);
      if (kind !== "pairs") {
        const given = t.players.map((_, i) => (ANN_BEN_CAL[i].handicap === 9 ? 9 : -1));
        expect((await figures(t))["round 1 strokes"], "fixture: strokes at the first links").toEqual(given);
      }
      await isAtTheFirst(t);
      await correcting(t);
      await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, openWay(round), round));
    });
  }

  inAClub("a closed medal on the typed card keeps its birdie pot, net skins, prize and payment", async () => {
    const t = await settledMedal({ event: TYPED });
    const was = await figures(t);
    expect([was["pot: birdies"], was["pot: skins"]], "fixture: the pots as worked by hand").toEqual([[2000, -1000, -1000], [1, 9, 0]]);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(ON_THE_TYPED, closedWay()));
  });

  inAClub("a closed medal on the tournament's own course: another is refused, and its par, strokes, places, pots, prize and payment stay", async () => {
    const t = await settledMedal(atTheFirst());
    await isAtTheFirst(t);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, closedWay()));
  });

  const FINISHED_ON: [string, () => Wanted][] = [
    ["the typed card", () => ({ event: TYPED })],
    ["its own course", () => ({ event: ownCourse(), venues: [f.first, f.second] })],
    ["no course", () => ({})],
  ];
  for (const [on, want] of FINISHED_ON) {
    inAClub(`CONTROL: a completed tournament scored on ${on}: refused, and nothing moves`, async () => {
      const t = await tournament(want());
      await play(t, t.rounds[0]);
      await complete(t);
      await isRefused(t, details(t, toTheSecond()), /completed/i);
    });
  }

  // Publishing locks nothing of a casual round, so here not even a correction stands between the press and the scores.
  inAClub("a casual round was scored on the typed card: choosing a course is refused, and the card stays", async () => {
    const t = await casual({ event: TYPED });
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(ON_THE_TYPED, CASUAL_WAY));
  });

  inAClub("a casual round was scored on its own course: another is refused, and its par, index and strokes stay", async () => {
    const t = await casual(atTheFirst());
    expect((await figures(t))["round 1 strokes"], "fixture: strokes at the first links").toEqual([22, 22]);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, CASUAL_WAY));
  });

  const DRAWS: [string, (t: Made) => Promise<unknown>, string][] = [
    ["", async () => {}, BRACKET_OPEN],
    [", closed,", (t) => close(t.rounds[0]), BRACKET_CLOSED],
  ];
  for (const [state, then, ending] of DRAWS) {
    inAClub(`a knockout${state} on the typed card has one result: choosing a course is refused, and the card and the result stay`, async () => {
      const t = await knockout({ event: TYPED });
      await then(t);
      await correcting(t);
      await refusedWhole(t, details(t, toTheSecond()), refusedFor(ON_THE_TYPED, ending));
    });
  }

  inAClub("a knockout on the tournament's own course has one result: another is refused, and its par, index and strokes stay", async () => {
    const t = await knockout(atTheFirst());
    await isAtTheFirst(t);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, BRACKET_OPEN));
  });

  inAClub("a closed Stableford round scored with no course is not given the tournament's first one", async () => {
    const t = await closedPointsWithNoCourse();
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), CLOSED_HERE_WITH_NONE);
  });

  // Who won a hole is told from the scores, so such a round keeps its results at any course. Its birdies and net skins do not.
  for (const [game, called] of [["birdies", "Birdie pot"], ["net skins", "Skins (Net)"]] as const) {
    inAClub(`closed gross singles scored with no course keep what their ${game} paid when the tournament is given its course: the game is named`, async () => {
      const t = await closedSinglesWithNoCourse(game);
      await correcting(t);
      await refusedWhole(t, details(t, toTheSecond()), movesTheMoneyOf(called));
      await refusedWhole(t, details(t, { ...toTheSecond(), name: `${TAG} summer weekend ${made} ${RUN}` }), `${movesTheMoneyOf(called)}${PUT_IT_BACK}`);
    });
  }

  inAClub("closed gross singles scored with no course and no side game: the tournament is given its course, and the match stays as it was", async () => {
    const t = await closedSinglesWithNoCourse(null);
    const [m] = await prisma.match.findMany({ where: { eventId: t.event } });
    await correcting(t);
    expect(await saved(details(t, toTheSecond()))).toEqual(doneSaying());
    const { holes, scoreStatus, forfeitedBy } = await matchRow(m.id);
    expect({ holes, scoreStatus, forfeitedBy, course: (await rowOf(t)).courseId, closed: (await roundRow(t, 2)).closedAt !== null }).toEqual({
      holes: m.holes, scoreStatus: m.scoreStatus, forfeitedBy: m.forfeitedBy, course: f.second, closed: true,
    });
  });

  inAClub("Round 1 is scored at the first links and open, and Round 2 was scored with no course and is closed: the closed round is what is said", async () => {
    // Round 2 is scored while the tournament has no course, which a round naming none of two cannot be: both are put on it afterwards.
    const t = await tournament({ rounds: [{}, { format: "Stableford" }], golfers: ANN_BEN_CAL });
    await play(t, t.rounds[1], [ANN, BENS_POINTS, CALS_POINTS]);
    await close(t.rounds[1]);
    await prisma.eventCourse.createMany({ data: [f.first, f.second].map((courseId) => ({ eventId: t.event, courseId })) });
    await prisma.stage.update({ where: { id: t.rounds[0] }, data: { courseId: f.first } });
    await play(t, t.rounds[0], [ANN, BEN, CAL]);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), CLOSED_HERE_WITH_NONE);
  });

  inAClub("CONTROL: an open round scored with no course: the tournament is given one, the strokes stay 21, and the round is still asked for its own", async () => {
    const t = await tournament();
    await play(t, t.rounds[0]);
    expect(await roundToPutRight(t.rounds[0]), "fixture: the round is waiting for its course").not.toBeNull();
    await correcting(t);
    expect(await press(details(t, toTheSecond()))).toEqual(DONE);
    expect((await figures(t))["round 1 strokes"]).toEqual([21, 21]);
    expect(await roundToPutRight(t.rounds[0])).not.toBeNull();
  });

  inAClub("CONTROL: the round played names its own course and the one to play names none: another is chosen, 22 stays 22, and 22 becomes 25", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first, f.second], rounds: [{ courseId: f.first }, {}] });
    await play(t, t.rounds[0]);
    const was = await figures(t);
    expect([was["round 1 strokes"], was["round 2 strokes"]], "fixture: both at the first links").toEqual([[22, 22], [22, 22]]);
    await correcting(t);
    expect(await press(details(t, toTheSecond()))).toEqual(DONE);
    const now = await figures(t);
    expect([now["round 1 par"], now["round 1 strokes"], now["round 2 par"], now["round 2 strokes"]]).toEqual([71, [22, 22], 72, [25, 25]]);
  });

  inAClub("both are played, and only Round 2 follows the tournament: neither moves, and the refusal names Round 2, not Round 1", async () => {
    const t = await tournament(atTheFirst({ courseId: f.first }, {}));
    for (const stageId of t.rounds) await play(t, stageId);
    await isAtTheFirst(t);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, openWay("Round 2"), "Round 2"));
  });

  const BEFORE: [string, () => Wanted, number[]][] = [
    ["the tournament's own course", () => ({ event: ownCourse(), venues: [f.first, f.second] }), [22, 22]],
    ["a typed card", () => ({ event: TYPED }), [21, 21]],
  ];
  for (const [from, want, before] of BEFORE) {
    inAClub(`CONTROL: nothing is scored yet: the tournament moves from ${from}, and everybody has 25 strokes`, async () => {
      const t = await tournament(want());
      expect((await figures(t))["round 1 strokes"], "fixture: before").toEqual(before);
      await correcting(t);
      expect(await press(details(t, toTheSecond()))).toEqual(DONE);
      const now = await figures(t);
      expect([now["round 1 par"], now["round 1 index"], now["round 1 strokes"]]).toEqual([72, TURNED.join(" "), [25, 25]]);
      const { courseId, customPars } = await rowOf(t);
      expect({ courseId, customPars }).toEqual({ courseId: f.second, customPars: "" });
    });
  }

  // The course is not touched: the save goes through whatever is scored, and the round loses nothing.
  const UNTOUCHED: [string, () => Wanted, () => Details][] = [
    ["the typed card", () => ({ event: TYPED }), () => ({})],
    ["its own course", () => ({ event: ownCourse(), venues: [f.first, f.second] }), () => ({})],
    // Event details shows a tournament's only course as its own, and sends it back with any other line. The row has no course yet.
    ["its only course, which the screen sends back", () => ({ venues: [f.first] }), ownCourse],
  ];
  for (const [on, want, sent] of UNTOUCHED) {
    inAClub(`CONTROL: scored on ${on}: another line of Event details is saved, and no figure moves`, async () => {
      const t = await settledMedal(want());
      const was = await figures(t);
      const { customPars } = await rowOf(t);
      await correcting(t);
      expect(await press(details(t, sent())), "nothing is changed").toEqual(DONE);
      expect(await press(details(t, { ...sent(), city: "zz Harbour", address: "1 Links Road" })), "the city and the address").toEqual(DONE);
      expect(moved(was, await figures(t))).toEqual([]);
      const row = await rowOf(t);
      expect([row.city, row.address, row.customPars]).toEqual(["zz Harbour", "1 Links Road", customPars]);
    });
  }

  // A name scores nothing, so it may be put right at any time, and it is not another course.
  const ANOTHER_NAME = "zz typed links, harbour";
  inAClub("the typed course's name is put right with scores in: it is saved, the card is kept, no figure moves, and the record says so", async () => {
    const t = await settledMedal({ event: TYPED });
    const was = await figures(t);
    await correcting(t);
    const { answer, lines } = await recorded(t, details(t, { course: ANOTHER_NAME }));
    const { course: called, customPars } = await rowOf(t);
    expect({ answer, called, customPars, moved: moved(was, await figures(t)), lines }).toEqual({
      answer: doneSaying(), called: ANOTHER_NAME, customPars: TYPED.customPars, moved: [],
      lines: [settingsLine("course.renamed", `Course renamed from ${TYPED.course} to ${ANOTHER_NAME}. No score changed.`)],
    });
  });

  const RENAMED: [string, string][] = [
    ["put right", TYPED.course],
    ["given to a card that had none", ""],
  ];
  for (const [how, from] of RENAMED) {
    inAClub(`36: the typed course's name is ${how} before any score: the card is kept, 21 stays 21, and she is told it is`, async () => {
      const t = await tournament({ event: { ...TYPED, course: from } });
      const was = await figures(t);
      expect(was["round 1 strokes"], "fixture: on the typed card").toEqual([21, 21]);
      await correcting(t);
      const answer = await saved(details(t, { course: ANOTHER_NAME }));
      const { course: called, customPars, customStrokeIndex } = await rowOf(t);
      expect({ answer, called, customPars, customStrokeIndex, moved: moved(was, await figures(t)) }).toEqual({
        answer: doneSaying(CARD_KEPT), called: ANOTHER_NAME, customPars: TYPED.customPars, customStrokeIndex: TYPED.customStrokeIndex, moved: [],
      });
    });
  }

  inAClub("a typed card that had no name is given its first with scores in: it is saved, no figure moves, and the record says what it is called", async () => {
    const t = await tournament({ event: { ...TYPED, course: "" } });
    await play(t, t.rounds[0]);
    const was = await figures(t);
    await correcting(t);
    const { answer, lines } = await recorded(t, details(t, { course: ANOTHER_NAME }));
    const { course: called, customPars } = await rowOf(t);
    expect({ answer, called, customPars, moved: moved(was, await figures(t)), lines }).toEqual({
      answer: doneSaying(), called: ANOTHER_NAME, customPars: TYPED.customPars, moved: [],
      lines: [settingsLine("course.renamed", `The typed course is now called ${ANOTHER_NAME}. No score changed.`)],
    });
  });

  inAClub("CONTROL 36: the typed course's name is cleared before any score: the card goes with it", async () => {
    const t = await tournament({ event: TYPED });
    await correcting(t);
    expect(await press(details(t, { course: "" }))).toEqual(DONE);
    const { course: called, customPars } = await rowOf(t);
    expect({ called, customPars }).toEqual({ called: "", customPars: "" });
  });

  inAClub("the first scores land while another course is being saved: it is refused, and the round keeps the typed card it was scored on", async () => {
    const t = await tournament({ event: TYPED, golfers: ANN_BEN_CAL });
    await correcting(t);
    const { answer, after, written } = await whilePressed(t, details(t, toTheSecond()), () => play(t, t.rounds[0], [ANN, BEN, CAL]));
    expect({ answer, after, written }).toEqual({ answer: { ok: false, error: refusedFor(ON_THE_TYPED, openWay()) }, after: [], written: [] });
  });

  inAClub("the first scores land while another course is being saved: it is refused, and the round keeps the tournament's own course it was scored at", async () => {
    const t = await tournament(atTheFirst());
    await correcting(t);
    const { answer, after, written } = await whilePressed(t, details(t, toTheSecond()), () => play(t, t.rounds[0]));
    expect({ answer, after, written }).toEqual({ answer: { ok: false, error: refusedFor(AT_FIRST, openWay()) }, after: [], written: [] });
  });

  // Here the press waits for the other desk, and the card is there only once it has waited: a question asked before the lock misses it.
  inAClub("another desk holds the tournament with its first card not yet stored: the press waits for it, and the typed card is kept", async () => {
    const t = await tournament({ event: TYPED });
    await correcting(t);
    const held = await everyRowOf(prisma, f.club);
    const card = { eventId: t.event, stageId: t.rounds[0], playerId: t.players[0], strokes: JSON.stringify(FIVES) };
    const { answer, waited } = await pressedWhileHeld(prisma, t.event, (tx) => tx.scorecard.create({ data: card }), () => press(details(t, toTheSecond())));
    expect(waited, "fixture: the press waited for the other desk").toBe(true);
    const written = tablesWritten(held, await everyRowOf(prisma, f.club));
    expect({ answer, written }).toEqual({ answer: { ok: false, error: refusedFor(ON_THE_TYPED, openWay()) }, written: ["Scorecard"] });
  });

  inAClub("the course is removed from the club's list while it is being chosen: refused, and the tournament stays where it was", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first] });
    await correcting(t);
    const { answer, after, written } = await whilePressed(t, details(t, toTheSecond()), async () => {
      expect(await press(() => deleteClubCourse(f.second)), "fixture: nothing uses it, so it goes").toEqual(DONE);
    });
    const error = `Somebody has just removed ${SECOND}, so the tournament stays where it was. Nothing was saved. Choose another course for it.`;
    expect({ answer, after, written }).toEqual({ answer: { ok: false, error }, after: [], written: [] });
  });

  inAClub("the tournament is completed while its city is being saved: refused, its results stay, and she is told it is completed", async () => {
    const t = await tournament(atTheFirst());
    await play(t, t.rounds[0]);
    await correcting(t);
    const { answer, after, written } = await whilePressed(t, details(t, { city: "zz Harbour" }), () => complete(t));
    expect({ answer, after, written }).toEqual({ answer: { ok: false, error: COMPLETED_MEANWHILE }, after: [], written: [] });
  });

  // Only a casual round gets this far once it is completed: nothing of it is ever locked.
  inAClub("a completed casual round is reopened while its city is being saved: asked to try again, and not told it is completed", async () => {
    const t = await casual(atTheFirst());
    await complete(t);
    const { answer, after, written } = await whilePressed(t, details(t, { city: "zz Harbour" }), () =>
      prisma.event.update({ where: { id: t.event }, data: { status: "live" } }));
    expect({ answer, after, written }).toEqual({ answer: { ok: false, error: TRY_AGAIN }, after: [], written: [] });
  });

  inAClub("players are to choose the course from now on: a round scored on the typed card keeps it", async () => {
    const t = await scored("medal");
    await correcting(t);
    await refusedWhole(t, details(t, { courseMode: "open" }), refusedFor(ON_THE_TYPED, PLAYERS_CHOOSE));
  });

  const TAKEN_AWAY: [string, Details, string][] = [
    ["players are to choose the course from now on", { courseMode: "open" }, PLAYERS_CHOOSE],
    ["the course is cleared", { course: "", courseId: "" }, CLEARED],
  ];
  for (const [how, change, ending] of TAKEN_AWAY) {
    inAClub(`${how}: refused, and a round scored on the tournament's own course stays there`, async () => {
      const t = await scored("medal", undefined, true);
      await isAtTheFirst(t);
      await correcting(t);
      await refusedWhole(t, details(t, change), refusedFor(AT_FIRST, ending));
    });
  }

  // The way out the ruling sends an Organizer: untick, clear, then choose. Once no score is left nothing stands in its way.
  inAClub("CONTROL: a closed round on the typed card is unticked and its scores are cleared: the course is chosen, and everybody has 25 strokes", async () => {
    const t = await tournament({ event: TYPED });
    await play(t, t.rounds[0]);
    await close(t.rounds[0]);
    expect(await press(() => setRoundClosed(t.rounds[0], false)), "unticked").toEqual(DONE);
    await openCorrectionOn(prisma, t.event, "rounds");
    expect(await press(() => clearRoundScores(t.rounds[0])), "cleared").toEqual(DONE);
    await correcting(t);
    expect(await press(details(t, toTheSecond())), "chosen").toEqual(DONE);
    const now = await figures(t);
    expect([now["round 1 par"], now["round 1 strokes"]]).toEqual([72, [25, 25]]);
    expect(await prisma.scorecard.count({ where: { eventId: t.event } }), "no score is left").toBe(0);
    expect((await rowOf(t)).customPars, "the typed card went with the course it was typed for").toBe("");
  });

  // ---- The rows of the golf ruling on Event details, 20 Dec 2026, by its own numbers.

  inAClub("24: Round 1 is scored at the tournament's own course and Round 2 is to play: saved, Round 1 is kept with par 71 and 22, and Round 2 has par 72 and 25", async () => {
    const t = await tournament(atTheFirst({}, {}));
    await prisma.eventCourse.deleteMany({ where: { eventId: t.event, courseId: f.second } });
    await play(t, t.rounds[0]);
    const was = await figures(t);
    expect(cardsOf(was, 1, 2), "fixture: both at the first links").toEqual([[71, [22, 22]], [71, [22, 22]]]);
    await correcting(t);
    const answer = await saved(details(t, toTheSecond()));
    const now = await figures(t);
    const offered = (await prisma.eventCourse.findMany({ where: { eventId: t.event } })).map((c) => c.courseId).sort();
    expect({ cards: cardsOf(now, 1, 2), besides: movedBesides(was, now, 2), kept: (await roundRow(t, 1)).courseId, tournament: (await rowOf(t)).courseId, offered, answer }).toEqual({
      cards: [[71, [22, 22]], [72, [25, 25]]], besides: [], kept: f.first, tournament: f.second, offered: [f.first, f.second].sort(), answer: doneSaying(ROUND_1_STAYS),
    });
  });

  // As older tournaments are stored. A round is read at a course of its own only where the tournament has that course on its list.
  inAClub("the tournament's own course is not on its list of courses, and Round 1 is scored there: the course goes on the list, and Round 1 keeps par 71 and 22", async () => {
    const t = await tournament({ event: ownCourse(), rounds: [{}, {}] });
    await play(t, t.rounds[0]);
    expect(cardsOf(await figures(t), 1, 2), "fixture: both at the first links").toEqual([[71, [22, 22]], [71, [22, 22]]]);
    expect(await prisma.eventCourse.count({ where: { eventId: t.event } }), "fixture: the list is empty").toBe(0);
    await correcting(t);
    const answer = await saved(details(t, toTheSecond()));
    const offered = (await prisma.eventCourse.findMany({ where: { eventId: t.event } })).map((c) => c.courseId).sort();
    expect({ cards: cardsOf(await figures(t), 1, 2), offered, answer }).toEqual({
      cards: [[71, [22, 22]], [72, [25, 25]]], offered: [f.first, f.second].sort(), answer: doneSaying(ROUND_1_STAYS),
    });
  });

  inAClub("25: the same with Round 1 closed: its places, birdie pot, net skins, prize and payment stay, and it is still closed", async () => {
    const t = await settledMedal(atTheFirst({}, {}));
    const was = await figures(t);
    const { closedAt } = await roundRow(t, 1);
    await correcting(t);
    const answer = await saved(details(t, toTheSecond()));
    const now = await figures(t);
    const row = await roundRow(t, 1);
    expect({ besides: movedBesides(was, now, 2), par: [now["round 1 par"], now["round 2 par"]], closed: row.closedAt, kept: row.courseId, answer }).toEqual({
      besides: [], par: [71, 72], closed: closedAt, kept: f.first, answer: doneSaying(ROUND_1_STAYS),
    });
  });

  const SEVERAL: [string, () => Record<string, unknown>[], number[], number[], string][] = [
    ["Rounds 1 and 2 are scored and Round 3 is to play", () => [{}, {}, {}], [1, 2], [3],
      `2 rounds stay at ${FIRST}, because they already have scores, starting with Round 1. Round 3 is now at ${SECOND}.`],
    ["three of five are scored", () => [{}, {}, {}, {}, {}], [1, 2, 3], [4, 5],
      `3 rounds stay at ${FIRST}, because they already have scores, starting with Round 1. 2 rounds are now at ${SECOND}, starting with Round 4.`],
    ["only Round 2 is scored", () => [{}, {}], [2], [1], `Round 2 stays at ${FIRST}, because it already has scores. Round 1 is now at ${SECOND}.`],
    // It does not follow the tournament, so it does not move and is not counted.
    ["Round 3, to play, names the first links itself", () => [{}, {}, { courseId: f.first }], [1], [2], ROUND_1_STAYS],
  ];
  for (const [what, rounds, played, toPlay, says] of SEVERAL) {
    inAClub(`26: ${what}: what is scored is kept, the rest moves, and it is counted as it happened`, async () => {
      const t = await tournament(atTheFirst(...rounds()));
      for (const n of played) await play(t, t.rounds[n - 1]);
      const was = await figures(t);
      await correcting(t);
      const answer = await saved(details(t, toTheSecond()));
      const now = await figures(t);
      const kept = await Promise.all(played.map(async (n) => (await roundRow(t, n)).courseId));
      expect({ cards: cardsOf(now, ...played, ...toPlay), besides: movedBesides(was, now, ...toPlay), kept, answer }).toEqual({
        cards: [...played.map(() => [71, [22, 22]]), ...toPlay.map(() => [72, [25, 25]])], besides: [], kept: played.map(() => f.first), answer: doneSaying(says),
      });
    });
  }

  inAClub("27: one match of Round 1's three is scored: all three stay at the first links, and Round 2 moves", async () => {
    const t = await tournament({ ...atTheFirst(SINGLES, {}), golfers: [{}, {}, {}, {}, {}, {}] });
    const matches = await singles(t, t.rounds[0]);
    expect(matches, "fixture: three matches").toHaveLength(3);
    await playMatch(matches[0], ANN, BEN);
    const was = await figures(t);
    await correcting(t);
    const answer = await saved(details(t, toTheSecond()));
    const now = await figures(t);
    expect({ par: [now["round 1 par"], now["round 2 par"]], besides: movedBesides(was, now, 2), answer }).toEqual({ par: [71, 72], besides: [], answer: doneSaying(ROUND_1_STAYS) });
  });

  inAClub("28: a late card in the Round 1 that was kept, from a player in the field and from one who is added afterwards: 22 each, not 25", async () => {
    const t = await tournament({ ...atTheFirst({}, {}), golfers: [{}, {}, {}] });
    await play(t, t.rounds[0], [FIVES, FIVES]);
    await correcting(t);
    const answer = await saved(details(t, toTheSecond()));
    t.players.push(await golfer(t.event, 4));
    for (const p of t.players.slice(2)) expect(await press(() => saveScorecard(t.rounds[0], p, FIVES)), "a late card is taken").toEqual(DONE);
    expect({ cards: cardsOf(await figures(t), 1, 2), answer }).toEqual({ cards: [[71, [22, 22, 22, 22]], [72, [25, 25, 25, 25]]], answer: doneSaying(ROUND_1_STAYS) });
  });

  inAClub("29: Round 1 is scored on the typed card and Round 2 is to play: refused, because no round can hold a typed card", async () => {
    const t = await tournament({ event: TYPED, rounds: [{}, {}] });
    await play(t, t.rounds[0]);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(ON_THE_TYPED, openWay()));
  });

  inAClub("30: Round 1 names a course with no card, so it was scored on the tournament's own; Round 2 is to play: refused", async () => {
    const bare = await course(f.org, "bare links", [], [], []);
    const t = await tournament({ event: ownCourse(), venues: [bare, f.first, f.second], rounds: [{ courseId: f.first }, {}] });
    await play(t, t.rounds[0]);
    // An older row: a first card is not taken there any more (golf ruling, 24 Dec 2026), so the round is moved under its scores.
    await prisma.stage.update({ where: { id: t.rounds[0] }, data: { courseId: bare } });
    const was = await figures(t);
    expect([was["round 1 par"], was["round 1 index"]], "fixture: read from the tournament's own card").toEqual([71, ONE_TO_18.join(" ")]);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, openWay()));
  });

  // With a round to play, what it lacks is a card. With none, the way out is the ordinary one.
  const NAME_TYPED: [string, Record<string, unknown>[], string][] = [
    ["Round 2 is to play", [{}, {}], TYPED_A_NAME],
    ["no round is left to play", [{}], openWay()],
  ];
  for (const [what, rounds, ending] of NAME_TYPED) {
    inAClub(`31: a name is typed in place of the tournament's own course, Round 1 is scored and ${what}: refused`, async () => {
      const t = await tournament(atTheFirst(...rounds));
      await play(t, t.rounds[0]);
      await isAtTheFirst(t);
      await correcting(t);
      await refusedWhole(t, details(t, { course: "zz harbour links", courseId: "" }), refusedFor(AT_FIRST, ending));
    });
  }

  inAClub("CONTROL 32: the only score is in a match with its own course: saved, the match does not move, and its round does", async () => {
    const t = await tournament({ ...atTheFirst(SINGLES), golfers: [{}, {}, {}, {}] });
    const [own] = await singles(t, t.rounds[0]);
    await prisma.match.update({ where: { id: own }, data: { courseId: f.first } });
    await playMatch(own, ANN, BEN);
    const was = await figures(t);
    expect(was["round 1 par"], "fixture: the round is at the first links too").toBe(71);
    await correcting(t);
    const answer = await saved(details(t, toTheSecond()));
    const now = await figures(t);
    expect({ answer, par: now["round 1 par"], at: (await matchRow(own)).courseId, match: now["match 1"] }).toEqual({ answer: doneSaying(), par: 72, at: f.first, match: was["match 1"] });
  });

  inAClub("33: the way out from the tournament's own course: refused, its scores cleared, then chosen, and everybody has 25 strokes", async () => {
    const t = await tournament(atTheFirst());
    await play(t, t.rounds[0]);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, openWay()));
    await openCorrectionOn(prisma, t.event, "rounds");
    expect(await press(() => clearRoundScores(t.rounds[0])), "cleared").toEqual(DONE);
    await correcting(t);
    expect(await saved(details(t, toTheSecond())), "chosen, and no round was kept").toEqual(doneSaying());
    expect(cardsOf(await figures(t), 1)).toEqual([[72, [25, 25]]]);
  });

  inAClub("34: the first scores land in Round 1 of two while another course is being saved: Round 1 is kept, and it is said", async () => {
    const t = await tournament(atTheFirst({}, {}));
    await correcting(t);
    let said = "";
    const choose: Saves = async () => {
      const r = await details(t, toTheSecond())();
      said = r.said ?? "";
      return r;
    };
    const { answer, after } = await whilePressed(t, choose, () => play(t, t.rounds[0]));
    expect({ answer, said, besides: after.filter((m) => !m.startsWith("round 2 ")), cards: cardsOf(await figures(t), 1, 2) }).toEqual({
      answer: DONE, said: ROUND_1_STAYS, besides: [], cards: [[71, [22, 22]], [72, [25, 25]]],
    });
  });

  // A form half saved is worse than one refused. The city and the address go with the course, so they are no other change.
  const IN_THE_SAME_PRESS: [string, () => Details, string][] = [
    ["the tournament's name", () => ({ name: `${TAG} summer weekend ${made} ${RUN}` }), PUT_IT_BACK],
    ["how the overall result is worked out", () => ({ format: "match" }), PUT_IT_BACK],
    ["only the city and the address", () => ({ city: "zz Harbour", address: "1 Links Road" }), ""],
  ];
  for (const [what, change, last] of IN_THE_SAME_PRESS) {
    inAClub(`35: the course is refused and ${what} changed in the same press: neither is saved`, async () => {
      const t = await tournament(atTheFirst());
      await play(t, t.rounds[0]);
      await correcting(t);
      await refusedWhole(t, details(t, { ...toTheSecond(), ...change() }), `${refusedFor(AT_FIRST, openWay())}${last}`);
    });
  }

  // The days take a road of their own, and bring the rounds with them: both are put back with the course.
  const DAYS = { startOn: "2031-05-03", endOn: "2031-05-04" };
  const A_WEEK_ON = { startOn: "2031-05-10", endOn: "2031-05-11" };
  const onItsDays = (): Wanted => ({ ...atTheFirst({}, {}), event: { ...ownCourse(), ...DAYS } });
  const daysOf = async (t: Made) => {
    const { startOn, endOn } = await rowOf(t);
    return { startOn, endOn, rounds: [(await roundRow(t, 1)).playedOn, (await roundRow(t, 2)).playedOn] };
  };
  const bothScored = async (t: Made) => {
    for (const stageId of t.rounds) await play(t, stageId);
  };

  inAClub("the course is refused and the days are a week later in the same press: neither is saved", async () => {
    const t = await tournament(onItsDays());
    await bothScored(t);
    await correcting(t);
    await refusedWhole(t, details(t, { ...toTheSecond(), ...A_WEEK_ON }), `${refusedFor(AT_FIRST, EVERY_ROUND_OPEN)}${PUT_IT_BACK}`);
    expect(await daysOf(t)).toEqual({ ...DAYS, rounds: ["2031-05-03", "2031-05-04"] });
  });

  inAClub("the same, and the first scores land while it is being saved: the rounds were to move with the days, and neither does", async () => {
    const t = await tournament(onItsDays());
    await correcting(t);
    const { answer, after, written } = await whilePressed(t, details(t, { ...toTheSecond(), ...A_WEEK_ON }), () => bothScored(t));
    expect({ answer, after, written, days: await daysOf(t) }).toEqual({
      answer: { ok: false, error: `${refusedFor(AT_FIRST, EVERY_ROUND_OPEN)}${PUT_IT_BACK}` }, after: [], written: [],
      days: { ...DAYS, rounds: ["2031-05-03", "2031-05-04"] },
    });
  });

  inAClub("CONTROL: the days a week later with the course left alone: saved, and both rounds move with them while nothing is scored", async () => {
    const t = await tournament(onItsDays());
    await correcting(t);
    expect(await press(details(t, A_WEEK_ON))).toEqual(DONE);
    expect(await daysOf(t)).toEqual({ ...A_WEEK_ON, rounds: ["2031-05-10", "2031-05-11"] });
  });

  // Only an Organizer changes the tournament's course, and an archived tournament is read-only, whatever is scored.
  const NOT_HERS: [string, () => Wanted, () => Details][] = [
    ["its own course, for another", () => atTheFirst({}, {}), toTheSecond],
    ["the typed card's name", () => ({ event: TYPED }), () => ({ course: ANOTHER_NAME })],
  ];
  for (const [what, want, change] of NOT_HERS) {
    for (const played of [true, false]) {
      const state = played ? "Round 1 scored" : "nothing scored";
      inAClub(`CONTROL 37: an assistant changes ${what}, with ${state}: refused, and nothing is written`, async () => {
        const t = await tournament(want());
        if (played) await play(t, t.rounds[0]);
        await correcting(t);
        await anAssistantPresses(t);
        await refusedWhole(t, details(t, change()), "Organizer access required");
      });

      inAClub(`CONTROL 38: ${what}, changed on an archived tournament with ${state}: refused in the archive's words, and nothing is written`, async () => {
        const t = await tournament(want());
        if (played) await play(t, t.rounds[0]);
        await correcting(t);
        await prisma.event.update({ where: { id: t.event }, data: { archivedAt: new Date() } });
        await refusedWhole(t, details(t, change()), /read-only/);
      });
    }
  }

  // ---- 39: Recent changes. One line for the press, under Settings, and none for a round that only follows.
  const ON_THE_RECORD: [string, () => Wanted, () => Details, ReturnType<typeof settingsLine>][] = [
    ["another course is chosen", () => atTheFirst(), toTheSecond, settingsLine("course.changed", CHANGED)],
    ["its first course is chosen", () => ({}), toTheSecond, settingsLine("course.changed", `The tournament's course is now ${SECOND}.`)],
    ["its course is cleared", () => atTheFirst(), () => ({ course: "", courseId: "" }), settingsLine("course.changed", `The tournament no longer has a course. It was ${FIRST}.`)],
    ["players choose from now on", () => atTheFirst(), () => ({ courseMode: "open" }), settingsLine("course.changed", `Players now choose the course. It was ${FIRST}.`)],
    ["its typed course is renamed", () => ({ event: TYPED }), () => ({ course: ANOTHER_NAME }), settingsLine("course.renamed", `Course renamed from ${TYPED.course} to ${ANOTHER_NAME}.`)],
  ];
  for (const [what, want, change, line] of ON_THE_RECORD) {
    inAClub(`39: a published tournament with nothing scored, and ${what}: one line in Recent changes`, async () => {
      const t = await tournament(want());
      await correcting(t);
      const { answer, lines } = await recorded(t, details(t, change()));
      expect({ ok: answer.ok, lines }).toEqual({ ok: true, lines: [line] });
    });
  }

  for (const status of ["live", "draft"]) {
    inAClub(`39: a round is kept, and the tournament is ${status === "live" ? "published" : "a draft with a score"}: one line, with what stayed and what moved`, async () => {
      const t = await tournament(atTheFirst({}, {}));
      await play(t, t.rounds[0]);
      await prisma.event.update({ where: { id: t.event }, data: { status } });
      if (status === "live") await correcting(t);
      expect(await recorded(t, details(t, toTheSecond()))).toEqual({ answer: doneSaying(ROUND_1_STAYS), lines: [settingsLine("course.changed", `${CHANGED} ${ROUND_1_STAYS}`)] });
    });
  }

  inAClub("CONTROL 39: no line for a draft with no scores, nor where only the city changes", async () => {
    const draft = await tournament({ ...atTheFirst(), event: { ...ownCourse(), ...another(), status: "draft" } });
    const moves = await recorded(draft, details(draft, toTheSecond()));
    const t = await tournament(atTheFirst());
    await correcting(t);
    const city = await recorded(t, details(t, { city: "zz Harbour" }));
    expect([moves, city]).toEqual([{ answer: doneSaying(), lines: [] }, { answer: doneSaying(), lines: [] }]);
  });

  // ---- The endings no numbered row reaches.
  const SEVERAL_SCORED: [string, (t: Made) => Promise<unknown>, string][] = [
    ["both open", async () => {}, EVERY_ROUND_OPEN],
    ["only Round 2 closed", (t) => close(t.rounds[1]), EVERY_ROUND_ONE_CLOSED],
  ];
  const ON_WHICH_CARD: [string, () => Wanted, string][] = [
    ["the typed card", () => ({ event: TYPED, rounds: [{}, {}] }), ON_THE_TYPED],
    ["its own course", () => atTheFirst({}, {}), AT_FIRST],
  ];
  for (const [state, then, ending] of SEVERAL_SCORED) {
    for (const [on, want, card] of ON_WHICH_CARD) {
      inAClub(`two rounds are scored on ${on}, ${state}, and none is left to play: refused, Round 1 is named, and the way out is for both`, async () => {
        const t = await tournament(want());
        for (const stageId of t.rounds) await play(t, stageId);
        await then(t);
        await correcting(t);
        await refusedWhole(t, details(t, toTheSecond()), refusedFor(card, ending));
      });
    }
  }

  inAClub("Round 1 was scored with no course and a card was typed after it, so it is still asked for its course: refused, and sent there", async () => {
    const t = await tournament();
    await play(t, t.rounds[0]);
    expect(await press(typeCard(LEVEL, INDEX)), "fixture: the card is typed").toEqual(DONE);
    expect((await rowOf(t)).customPars, "fixture: and stored").toBe(TYPED.customPars);
    expect(await roundToPutRight(t.rounds[0]), "fixture: the round is waiting for its course").not.toBeNull();
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(ON_THE_TYPED, STILL_ASKED));
  });

  inAClub("the typed card has no name: the refusal says it was typed by hand", async () => {
    const t = await tournament({ event: { ...TYPED, course: "" } });
    await play(t, t.rounds[0]);
    await correcting(t);
    await refusedWhole(t, details(t, toTheSecond()), refusedFor(ON_A_NAMELESS, openWay()));
  });

  for (const closed of [false, true]) {
    inAClub(`the tournament is not published and Round 1 is ${closed ? "closed" : "open"}: refused, and no correction is asked for`, async () => {
      const t = await tournament(atTheFirst());
      await play(t, t.rounds[0]);
      if (closed) await close(t.rounds[0]);
      await prisma.event.update({ where: { id: t.event }, data: { status: "draft" } });
      await refusedWhole(t, details(t, toTheSecond()), refusedFor(AT_FIRST, closed ? closedWay("") : openWay("Round 1", "")));
    });
  }
});
