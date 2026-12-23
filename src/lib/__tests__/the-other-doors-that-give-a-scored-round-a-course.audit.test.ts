import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { resolveMatch } from "@/lib/domain/match";
import { readResultOnly } from "@/lib/domain/result-only";
import { openCorrectionOn } from "./correction-fixture";
import { everyRowOf, tablesWritten } from "./every-row-of-a-club";

/**
 * THE OTHER DOORS THAT CAN PUT A COURSE ON A ROUND THAT ALREADY HAS SCORES, on real rows (20 Dec 2026): the hard cases for the SECOND
 * group of course piece 3, written before it is built. The courses ticked for the tournament (`setEventCourses`), one save for a whole
 * round (`saveRound`), where one match was played (`setMatchCourse`, `nameMatchVenue`, and `matchPlayedAt` behind both), and a course with
 * no saved card chosen on Event details (`saveEvent`). With them the four cases of the second course hunt that nobody has put right. The
 * first group's doors are in `a-course-changed-or-taken-away-after-scores.audit.test.ts`.
 *
 * WHAT IS ASKED OF EACH, as of the first group. A score belongs to the course, tees and card it was made on. A closed round that was
 * scored with no course is never given a first one behind its back. A published round is not put at a course it cannot be scored on. A
 * refusal writes nothing at all, and what another desk did during the press is seen. The words are the golf rulings' of 20 Dec 2026, the
 * first group's and this one's, whole sentences; where neither gives any, only that nothing moved and that the person is told.
 *
 * REFUSED, AND THEN A WAY OUT. Every press below that would change what is closed, scored or cannot be scored is refused whole, a player's
 * too. One test walks the way out: the round is opened, the same player presses again, and it is saved.
 *
 * A test called CONTROL holds today. The others are red until the group is built. A red on a line marked "fixture" is the test's own.
 *
 * BY HAND. Rules of Handicapping 6.1a, index 20.6: index x slope / 113, then Course Rating less par, rounded once.
 *   first links, par 71    White 70.1 / 125   22.788 - 0.9 = 21.888   22      Blue 72.4 / 133   24.246 + 1.4 = 25.646   26
 *                          Red   68.0 / 118   21.512 - 3.0 = 18.512   19
 *                          and with its 4th a par 5, par 72, White    22.788 - 1.9 = 20.888   21
 *   second links, par 72   White 72.9 / 131   23.881 + 0.9 = 24.781   25      Blue 74.4 / 137   24.975 + 2.4 = 27.375   27
 *   third links, par 71    White 69.0 / 120   21.876 - 2.0 = 19.876   20      no course: the index itself               21
 *
 * THE BIRDIE POT, $10 each, two in. Ann has 4s and a 3 on the 10th. Ben has 5 on the 1, 3, 5, 7, 10, 11, 13, 15 and 17, else 4. With no
 * course there is no par, so no birdie, and each has the stake back. At the first links the 2nd, 8th and 13th are par 5s: Ann would have
 * four birdies and Ben two, and a pot already settled would pay her.
 *
 * The rows are this file's own, under `zz-coursedoors`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-other-doors-that-give-a-scored-round-a-course.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/**
 * ANOTHER DESK'S WRITE, BETWEEN THE DOOR'S READ AND ITS WRITE. It lands once, just before the door opens its first transaction, or
 * before it writes a course's card where it has none. The door holds no row yet, so the staging waits for nothing, whether the door
 * asks its questions before its lock or after it. `after` lets that many of the door's own go by first: a match is allowed its course in
 * one, and moved there in the next.
 */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), after: 0, ran: 0, failed: "" }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const first = async () => {
    const run = lands.run;
    if (!run) return;
    if (lands.after > 0) {
      lands.after -= 1;
      return;
    }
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
      course: {
        async updateMany({ args, query }) {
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

const { deleteTee, nameMatchVenue, saveClubCourse, setEventCourses, setFlightTee, setMatchCourse } = await import("@/app/actions/courses");
const { saveRound } = await import("@/app/actions/rounds");
const { saveEvent, saveMatchScorecard, saveScorecard, setRoundClosed } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { roundToPutRight } = await import("../services/course-not-chosen");
const { CARDS_NEED_A_FULL_CARD } = await import("../services/match-from-cards");
const { recentChanges } = await import("../services/recent-changes");
const { sidePotOutcomes } = await import("../services/expenses");

const prisma = new PrismaClient();
const TAG = "zz-coursedoors";
const RUN = randomBytes(4).toString("hex");

const LEVEL = new Array<number>(18).fill(4);
const PAR_71 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
/** The first links with its 4th corrected to a par 5: 72. */
const FOURTH_A_FIVE = PAR_71.map((p, i) => (i === 3 ? 5 : p));
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const TURNED = [...ONE_TO_18].reverse();
const LENGTHS = new Array<number>(18).fill(380);
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const TYPED = { course: "zz typed links", customPars: JSON.stringify(LEVEL), customYards: JSON.stringify(LENGTHS), customStrokeIndex: JSON.stringify(INDEX) };

/** Level 4s, but for the holes given. */
const foursBut = (other: Record<number, number>) => LEVEL.map((p, i) => other[i + 1] ?? p);
const ANN = foursBut({ 10: 3 });
const BEN = foursBut({ 1: 5, 3: 5, 5: 5, 7: 5, 10: 5, 11: 5, 13: 5, 15: 5, 17: 5 });
const CAL = LEVEL;
const FIVES = new Array<number>(18).fill(5);

const SINGLES = { type: "Round Robin", format: "Match Play" };
const GROSS_SINGLES = { ...SINGLES, scoringBasis: "gross" };
const POINTS = { format: "Stableford" };
const ANN_BEN_CAL = [{ handicap: 0 }, { handicap: 9 }, { handicap: 0 }];
const ANN_BEN = ANN_BEN_CAL.slice(0, 2);
const DONE = { ok: true, error: "" };
/** What a database says when nobody caught it, which is not an answer to a person. */
const RAW = /prisma|invocation|constraint|P20\d\d/i;

let made = 0;
const f = {} as { org: string; email: string; club: string; first: string; second: string };
const FIRST = `${TAG} first links`;
const SECOND = `${TAG} second links`;
const BARE = `${TAG} bare links`;

/** THE WORDS OF THE TWO GOLF RULINGS OF 20 DEC 2026, whole sentences. These four are the first group's, as its doors say them. */
const closedWords = (closed = "Round 2", chosen = "Round 1") =>
  `${closed} is closed and was scored with no course card, so choosing ${chosen}'s course would change ${closed}'s results. Nothing was saved. Untick “This round is finished” on ${closed} first.`;
const justScoredAt = (way: string) => `Somebody has just entered scores in Round 1, so it stays at ${FIRST}. If that course is wrong, ${way}`;
const CLEAR_IT = "clear Round 1's scores on Score entry first, then choose its course again. Clearing them needs a committee correction, because the tournament is published.";
const JUST_SCORED_WITH_NONE =
  "Somebody has just entered scores in Round 1, so its course was not saved. Choose the course it was played on, at the top of Rounds & formats.";
const JUST_REMOVED = `Somebody has just removed ${SECOND}, so Round 1 stays where it was. Nothing was saved. Choose another course for it.`;
/** A match's, without "Nothing was saved": the scores typed beside it are. */
const JUST_REMOVED_FOR_A_MATCH = `Somebody has just removed ${SECOND}, so this match stays where it was. Choose another course for it.`;

/** And these are the second ruling's, by the number of its question. 1: the courses ticked. 2 and 3: one match's, for staff and for a player. */
const TICKED_OVER_CLOSED =
  "Round 2 is closed and was scored with no course card, so choosing the tournament's course would change its results. Nothing was saved. Untick “This round is finished” on Round 2 first.";
const MATCH_OVER_CLOSED = closedWords("Round 2", "this match");
const PLAYER_OVER_CLOSED =
  "Round 2 is closed and was scored with no course card, so choosing this match's course would change Round 2's results. Nothing was saved. Ask an Organizer to untick “This round is finished” on Round 2, then choose the course again.";
/** 4: a match of the closed round itself. */
const ITS_OWN_ROUND_CLOSED = "Round 2 is closed, so its results stand. Untick “This round is finished” on Round 2 first, then choose its course.";
/** A closed round whose results stand at any course, and whose side games would not: by the game, for the round, for this match and for a match of its own. */
const MOVES_MONEY = (game: string, chosen: string) => `Round 2 is closed. Choosing ${chosen}'s course would change Round 2's side-game money: ${game}.`;
const UNTICK_2 = "Untick “This round is finished” on Round 2 first";
const gamesOver = (chosen = "Round 1", game = "Birdie pot") => `${MOVES_MONEY(game, chosen)} ${UNTICK_2}.`;
const gamesOfItsOwn = (game = "Birdie pot") => `${MOVES_MONEY(game, "this match")} ${UNTICK_2}, then choose this match's course.`;
const PLAYER_GAMES_OVER = `${MOVES_MONEY("Birdie pot", "this match")} Ask an Organizer to untick “This round is finished” on Round 2, then choose the course again.`;
/** The match was allowed its course, and the tournament was completed, or its round closed, before it was worked again there. */
const COMPLETED_MEANWHILE =
  "The tournament was completed while you were saving, so this match's course and result did not change. An Organizer can reopen the tournament on the dashboard first, then choose the course again.";
const CLOSED_MEANWHILE =
  "Round 1 was closed while you were saving, so this match's course and result did not change. Ask an Organizer to untick “This round is finished” on Round 1, then choose the course again.";
/** 5: a course with no card. */
const noCardFor = (which: string) =>
  `${which} stays where it is: ${BARE} has no course card its format can score against — par and stroke index. Add the card in the course library on Event details, then choose the course again.`;
/** 6: the press held a new day as well. */
const PUT_IT_BACK = " Put the course back as it was to save your other changes.";
/** 7: a card typed for a match, where another round was scored on a different one. */
const CARD_NOT_SAVED = "so the card you typed was not saved. Nothing has changed.";
const ADD_IT = "Add its card in Event details → Courses instead.";
const ASK_TO_ADD_IT = "Ask an Organizer to add its card in Event details → Courses.";
const ASK_THE_CLUB = "Ask the club's Commissioner or an Admin to add its card.";
const scoredOnAnother = (way: string) => `Round 1 was scored on another card at ${BARE}, ${CARD_NOT_SAVED} ${way}`;
const finishedWithNoCard = (event: string, way: string) => `Round 1 of ${event} is finished and was scored at ${BARE} with no card, ${CARD_NOT_SAVED} ${way}`;
/** 9: a set in use, and a flight's set at a second course. */
const setInUse = (event: string) =>
  `Round 1 of ${event} was played off ${TAG} Red, and its scores are worked out from this set. Nothing was removed. You can rename the tees instead.`;
const ONE_SET_A_FLIGHT = `${TAG} championship plays off ${TAG} Blue at ${FIRST}, and a flight can have one set of tees. ${TAG} Blue at ${SECOND} was not saved, and nothing has changed. At ${SECOND} choose the tees for the whole round, on Score entry.`;
const ONE_SET_A_FLIGHT_NONE_THERE = ONE_SET_A_FLIGHT.replace(`At ${SECOND} choose the tees`, `Once a round is at ${SECOND}, choose its tees`);

async function course(name: string, pars: number[], index: number[], sets: [string, number, number][]): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} ${name}`, city: "", pars: JSON.stringify(pars), yards: JSON.stringify(LENGTHS), strokeIndex: JSON.stringify(index) },
  });
  const par = pars.reduce((a, b) => a + b, 0);
  for (const [position, [set, courseRating, slopeRating]] of sets.entries()) {
    await prisma.tee.create({ data: { courseId: id, name: `${TAG} ${set}`, position, courseRating, slopeRating, par, gender: "any" } });
  }
  return id;
}
/** A course the club has the name of and nothing else. */
const bareCourse = async () =>
  (await prisma.course.create({ data: { organizationId: f.org, name: BARE, city: "", pars: "", yards: "", strokeIndex: "" } })).id;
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
      f.first = await course("first links", PAR_71, ONE_TO_18, [["White", 70.1, 125], ["Blue", 72.4, 133], ["Red", 68, 118]]);
      f.second = await course("second links", LEVEL, TURNED, [["White", 72.9, 131], ["Blue", 74.4, 137]]);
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

/** A live tournament with the rounds and players asked for, and the secretary looking at it. */
async function tournament(want: Wanted = {}): Promise<Made> {
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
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
  for (const [i, more] of (want.golfers ?? [{}, {}]).entries()) {
    const email = `${TAG}-g${i + 1}-${randomBytes(4).toString("hex")}-${RUN}@example.invalid`;
    const p = await prisma.player.create({ data: { eventId: event, name: `${TAG} golfer ${i + 1}`, email, seed: i + 1, status: "confirmed", handicap: 20.6, ...more } });
    players.push(p.id);
  }
  await prisma.account.create({ data: { eventId: event, email: f.email, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: f.email, name: `${TAG} secretary`, eventId: event, role: "admin", viewRole: "admin" };
  return { event, rounds, players };
}

/** The first two players of the list against each other, then the next two. */
async function singles(t: Made, stageId: string): Promise<string[]> {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight ${stageId}`, position: 0 } });
  const ids: string[] = [];
  for (let i = 0; i + 1 < t.players.length; i += 2) {
    const m = await prisma.match.create({
      data: { eventId: t.event, stageId, groupId: group.id, round: i / 2 + 1, playerAId: t.players[i], playerBId: t.players[i + 1], holes: "[]" },
    });
    ids.push(m.id);
  }
  return ids;
}

/** From here on the presses are an assistant's. */
async function anAssistantPresses(t: Made) {
  const email = `${TAG}-asst-${made}-${RUN}@example.invalid`;
  const name = `${TAG} assistant`;
  await prisma.account.create({ data: { eventId: t.event, email, name, role: "assistant" } });
  session.current = { email, name, eventId: t.event, role: "assistant", viewRole: "assistant" };
}
/** From here on the presses are those of an Organizer of this tournament who has no part in the club, so may not edit its courses. */
async function anOutsideOrganizerPresses(t: Made) {
  const email = `${TAG}-org-${made}-${RUN}@example.invalid`;
  const name = `${TAG} visiting organizer`;
  await prisma.account.create({ data: { eventId: t.event, email, name, role: "admin" } });
  session.current = { email, name, eventId: t.event, role: "admin", viewRole: "admin" };
}
/** From here on the presses are the first player's own. */
async function thePlayerPresses(t: Made) {
  const { email, name } = await prisma.player.findUniqueOrThrow({ where: { id: t.players[0] } });
  session.current = { email, name, eventId: t.event, role: "player", viewRole: "player" };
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
async function playMatch(matchId: string, a: number[] = ANN, b: number[] = BEN) {
  expect(await press(() => saveMatchScorecard(matchId, "A", a)), "fixture: a card is taken").toEqual(DONE);
  expect(await press(() => saveMatchScorecard(matchId, "B", b)), "fixture: a card is taken").toEqual(DONE);
}

type Figures = Record<string, unknown>;

/** Every golf figure a person could read: each round's par, stroke index and strokes, the places, the matches and the pots. */
async function figures(t: Made): Promise<Figures> {
  const state = (await loadEventState(t.event))!;
  const where = { eventId: t.event };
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
  for (const m of await prisma.match.findMany({ where })) {
    out[`match of ${m.id}`] = {
      holes: m.holes, typed: readResultOnly(m), conceded: m.forfeitedBy, status: m.scoreStatus, index: state.countbackCardFor({ id: m.id }).join(" "),
      strokes: [m.playerAId, m.playerBId].map((id) => state.matchHandicapFor(id, m.id)),
    };
  }
  for (const game of await prisma.sideGame.findMany({ where })) {
    const nets = (await sidePotOutcomes(t.event, game.stageId)).get(game.id)?.nets;
    out["birdie pot"] = nets ? t.players.map((p) => nets.find((n) => n.playerId === p)?.netCents ?? 0) : "not settled";
  }
  return out;
}

/** Each figure that is not what it was, in words a failure can be read by. */
const moved = (was: Figures, now: Figures): string[] =>
  [...new Set([...Object.keys(was), ...Object.keys(now)])]
    .filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k]))
    .map((k) => `${k}: ${JSON.stringify(was[k])} became ${JSON.stringify(now[k])}`);
/** The same, leaving out what starts with the words given: the round or the match whose course the press is about. */
const movedBesides = (lines: readonly string[], ...itsOwn: string[]) => lines.filter((m) => !itsOwn.some((own) => m.startsWith(own)));
const strokesOf = (now: Figures, matchId: string) => (now[`match of ${matchId}`] as { strokes: number[] }).strokes;

/** Told in words, and not in a database's. */
const inWords = ({ error }: Answer) => error !== "" && !RAW.test(error);

/** Refused, in the words given where a ruling gives them, and not one row of the club is written nor one golf figure moved. */
async function refusedWhole(t: Made, act: Act, says?: string | RegExp) {
  const golf = await figures(t);
  const held = await everyRowOf(prisma, f.club);
  const answer = await press(act);
  const written = tablesWritten(held, await everyRowOf(prisma, f.club));
  const said = says === undefined ? inWords(answer) : typeof says !== "string" && says.test(answer.error) ? String(says) : answer.error;
  expect({ refused: !answer.ok, said, written, moved: moved(golf, await figures(t)) }, `it answered: ${answer.error || "saved"}`).toEqual({
    refused: true, said: says === undefined ? true : String(says), written: [], moved: [],
  });
}

/**
 * The press, with another desk's write landing between its read and its write, or between the first of its two writes and the second
 * (`after` 1): its answer, and what moved and was written after that.
 */
async function whilePressed(t: Made, act: Act, landing: () => Promise<unknown>, after = 0) {
  let stood: Figures = {};
  let held = new Set<string>();
  lands.ran = 0;
  lands.after = after;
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
/** What a press refused after another desk's write leaves, where no ruling gives the words. */
const REFUSED_AFTER_IT = { refused: true, told: true, after: [], written: [] };
const asRefused = ({ answer, after, written }: Awaited<ReturnType<typeof whilePressed>>) => ({ refused: !answer.ok, told: inWords(answer), after, written });
/** The same with the words, where a ruling gives them. */
const refusedIn = (error: string) => ({ answer: { ok: false, error }, after: [], written: [] });
/** Refused because the tournament is completed, in the words that door has for one: shown whole where they are not those. */
const asCompleted = ({ answer, after, written }: Awaited<ReturnType<typeof whilePressed>>) => ({
  refused: !answer.ok, says: /completed/i.test(answer.error) && !RAW.test(answer.error) ? "completed" : answer.error, after, written,
});
const COMPLETED_AFTER_IT = { refused: true, says: "completed", after: [], written: [] };

const close = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
const complete = (t: Made) => prisma.event.update({ where: { id: t.event }, data: { status: "completed" } });

async function playAndClosePoints(t: Made, round = 2) {
  await play(t, t.rounds[round - 1], [ANN, BEN, CAL]);
  await close(t.rounds[round - 1]);
}
/** Round 1 is to play, as asked for. Round 2 is a Stableford round scored with no course, and closed. */
async function closedPoints(one: Record<string, unknown> = {}, event: Record<string, unknown> = {}): Promise<Made> {
  const t = await tournament({ event, rounds: [one, POINTS], golfers: ANN_BEN_CAL });
  await playAndClosePoints(t);
  return t;
}
/** Round 1 is to play, as asked for. Round 2 is gross singles scored with no course, with a birdie pot settled on them or the game asked for, and closed. */
async function closedSingles(one: Record<string, unknown> = {}, game: "birdies" | "net skins" | null = "birdies"): Promise<Made & { theirs: string }> {
  const t = await tournament({ rounds: [one, GROSS_SINGLES], golfers: ANN_BEN });
  const [theirs] = await singles(t, t.rounds[1]);
  const entrants = { create: t.players.map((playerId) => ({ playerId })) };
  if (game === "birdies") await prisma.sideGame.create({ data: { eventId: t.event, stageId: t.rounds[1], kind: "birdies", buyInCents: 1000, entrants } });
  if (game === "net skins") await prisma.skinsPot.create({ data: { eventId: t.event, stageId: t.rounds[1], net: true, buyInCents: 1000, entrants } });
  await playMatch(theirs);
  await close(t.rounds[1]);
  if (game === "birdies") expect((await figures(t))["birdie pot"], "fixture: no par, so no birdie, and each has the stake back").toEqual([0, 0]);
  return { ...t, theirs };
}
/** With what is said of each where Round 1 is given the course. */
const CLOSED_WITH_NONE: [string, () => Promise<Made>, string][] = [
  ["a closed Stableford round", () => closedPoints(), closedWords()],
  ["closed gross singles with a birdie pot", () => closedSingles(), gamesOver()],
];
/** What is stored of a match's result: who won each hole, and how it was left. */
const resultOf = async (matchId: string) =>
  prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true, scoreStatus: true, resultOnly: true, forfeitedBy: true } });
/** The tournament's own course is the first links. */
const ownCourse = () => ({ courseId: f.first, course: FIRST });

beforeAll(() => cleanup());
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the courses ticked for the tournament (setEventCourses)", () => {
  const ticks = (...ids: string[]): Act => () => setEventCourses(ids);

  // Where its results stand whatever the card, what would change is its side-game money, and that is what is said (`whatTheCardWouldChange`).
  const TICKED_WITH_NONE: [string, () => Promise<Made>, string][] = [
    ["a closed Stableford round", () => closedPoints(), TICKED_OVER_CLOSED],
    ["closed gross singles with a birdie pot", () => closedSingles(), gamesOver("the tournament")],
  ];
  for (const [what, build, says] of TICKED_WITH_NONE) {
    inAClub(`the first course is ticked, and ${what} was scored with none: refused, and its results stay`, async () => {
      const t = await build();
      await refusedWhole(t, ticks(f.first), says);
    });
  }

  inAClub("the first course is ticked, and closed gross singles with net skins were scored with none: refused, and the game is named", async () => {
    const t = await closedSingles({}, "net skins");
    await refusedWhole(t, ticks(f.first), gamesOver("the tournament", "Skins (Net)"));
  });

  inAClub("the first course is ticked, and closed gross singles with no side game were scored with none: no card changes who won a hole, so it is saved", async () => {
    const t = await closedSingles({}, null);
    const was = await resultOf(t.theirs);
    expect(await press(ticks(f.first))).toEqual(DONE);
    const ticked = await prisma.eventCourse.findMany({ where: { eventId: t.event }, select: { courseId: true } });
    expect({ ticked: ticked.map((c) => c.courseId), theirs: await resultOf(t.theirs) }).toEqual({ ticked: [f.first], theirs: was });
  });

  inAClub("two courses are ticked and one is unticked again, which leaves the closed round one to read: refused, and its results stay", async () => {
    const t = await closedPoints();
    expect(await press(ticks(f.first, f.second)), "fixture: two ticked, and no round reads either").toEqual(DONE);
    await refusedWhole(t, ticks(f.first), TICKED_OVER_CLOSED);
  });

  inAClub("one round scored with none is open and another is closed: the first course is refused for the closed one, and both stay", async () => {
    const t = await tournament({ rounds: [{}, POINTS], golfers: ANN_BEN_CAL });
    await play(t, t.rounds[0], [ANN, BEN, CAL]);
    await playAndClosePoints(t);
    await refusedWhole(t, ticks(f.first), TICKED_OVER_CLOSED);
  });

  inAClub("a round is scored with no course and closed while the first course is being ticked: refused, and nothing is written after it", async () => {
    const t = await tournament({ rounds: [{}, POINTS], golfers: ANN_BEN_CAL });
    expect(await whilePressed(t, ticks(f.first), () => playAndClosePoints(t))).toEqual(refusedIn(TICKED_OVER_CLOSED));
  });

  inAClub("a published tournament's only course is changed for one with no saved card, with a round still to play there: refused", async () => {
    const t = await tournament({ venues: [f.first] });
    const bare = await bareCourse();
    await refusedWhole(t, ticks(bare), noCardFor("Round 1"));
  });

  inAClub("CONTROL: two courses ticked at once move no figure of the closed round, which reads neither", async () => {
    const t = await closedPoints();
    const was = await figures(t);
    expect(await press(ticks(f.first, f.second))).toEqual(DONE);
    expect(movedBesides(moved(was, await figures(t)), "round 1 ")).toEqual([]);
  });

  inAClub("CONTROL: a completed tournament scored with no course is not given its first, and neither is one completed while it is being ticked", async () => {
    const t = await tournament();
    await play(t, t.rounds[0]);
    expect(asRefused(await whilePressed(t, ticks(f.first), () => complete(t)))).toEqual(REFUSED_AFTER_IT);
    await refusedWhole(t, ticks(f.first), /completed/i);
  });

  inAClub("CONTROL: an open round scored with no course: the first is ticked, the strokes stay 21, and the round is still asked for its own", async () => {
    const t = await tournament();
    await play(t, t.rounds[0]);
    expect(await press(ticks(f.first))).toEqual(DONE);
    expect((await figures(t))["round 1 strokes"]).toEqual([21, 21]);
    expect(await roundToPutRight(t.rounds[0])).not.toBeNull();
  });

  inAClub("CONTROL: the only course is changed for another after scores, and while they land: refused both times, and the round stays at 71 off 22", async () => {
    const t = await tournament({ venues: [f.first] });
    expect(asRefused(await whilePressed(t, ticks(f.second), () => play(t, t.rounds[0])))).toEqual(REFUSED_AFTER_IT);
    await refusedWhole(t, ticks(f.second), /Round 1 was played at/);
    const now = await figures(t);
    expect([now["round 1 par"], now["round 1 strokes"]]).toEqual([71, [22, 22]]);
  });

  inAClub("CONTROL: nothing is scored: the only course is changed for another, and 22 becomes 25", async () => {
    const t = await tournament({ venues: [f.first] });
    expect((await figures(t))["round 1 strokes"], "fixture: at the first links").toEqual([22, 22]);
    expect(await press(ticks(f.second))).toEqual(DONE);
    const now = await figures(t);
    expect([now["round 1 par"], now["round 1 strokes"]]).toEqual([72, [25, 25]]);
  });
});

describe("one save for a round (saveRound)", () => {
  const saves = (t: Made, sent: Parameters<typeof saveRound>[1], round = 1): Act => () => saveRound(t.rounds[round - 1], sent);
  const at = (courseId: string) => ({ course: { courseId } });
  const ANOTHER_DAY = "2031-05-02";
  /** Two courses on the tournament, and Round 1 at the first of them. */
  const atTheFirst = (): Wanted => ({ venues: [f.first, f.second], rounds: [{ courseId: f.first }] });

  for (const [what, build, says] of CLOSED_WITH_NONE) {
    inAClub(`Round 1 is given the first course, and ${what} was scored with none: refused in the ruling's words, and its results stay`, async () => {
      const t = await build();
      await refusedWhole(t, saves(t, at(f.first)), says);
    });
  }

  inAClub("the same with a new day in the same press: neither the course nor the day is saved", async () => {
    const t = await closedPoints();
    await refusedWhole(t, saves(t, { ...at(f.first), playedOn: ANOTHER_DAY }), closedWords());
  });

  inAClub("the same from an assistant, in the same words", async () => {
    const t = await closedPoints();
    await anAssistantPresses(t);
    await refusedWhole(t, saves(t, at(f.first)), closedWords());
  });

  inAClub("Round 2 was scored with none and is open, Round 3 was and is closed: the words name Round 3", async () => {
    const t = await tournament({ rounds: [{}, {}, POINTS], golfers: ANN_BEN_CAL });
    await play(t, t.rounds[1], [ANN, BEN, CAL]);
    await playAndClosePoints(t, 3);
    await refusedWhole(t, saves(t, at(f.first)), closedWords("Round 3"));
  });

  inAClub("Round 2 is scored with no course and closed while Round 1's is being saved: refused, and nothing is written after it", async () => {
    const t = await tournament({ rounds: [{}, POINTS], golfers: ANN_BEN_CAL });
    expect(await whilePressed(t, saves(t, at(f.first)), () => playAndClosePoints(t))).toEqual({ answer: { ok: false, error: closedWords() }, after: [], written: [] });
  });

  inAClub("the first scores land while the round's course is being changed: it stays at 71 off 22, in the ruling's words", async () => {
    const t = await tournament(atTheFirst());
    const says = justScoredAt(CLEAR_IT);
    expect(await whilePressed(t, saves(t, at(f.second)), () => play(t, t.rounds[0]))).toEqual({ answer: { ok: false, error: says }, after: [], written: [] });
  });

  inAClub("the same from an assistant, who may not clear scores: sent to an Organizer", async () => {
    const t = await tournament(atTheFirst());
    await anAssistantPresses(t);
    const says = justScoredAt("tell an Organizer before more scores go in.");
    expect(await whilePressed(t, saves(t, at(f.second)), () => play(t, t.rounds[0]))).toEqual({ answer: { ok: false, error: says }, after: [], written: [] });
  });

  inAClub("the first scores land while the round is being given its first course: it is not saved, and the round is asked for the one it was played on", async () => {
    const t = await tournament();
    const pressed = await whilePressed(t, saves(t, at(f.first)), () => play(t, t.rounds[0]));
    expect({ ...pressed, stillAsked: (await roundToPutRight(t.rounds[0])) !== null }).toEqual({
      answer: { ok: false, error: JUST_SCORED_WITH_NONE }, after: [], written: [], stillAsked: true,
    });
  });

  inAClub("the first scores land while its course and its day are being changed together: neither is saved", async () => {
    const t = await tournament(atTheFirst());
    const both = saves(t, { ...at(f.second), playedOn: ANOTHER_DAY });
    expect(await whilePressed(t, both, () => play(t, t.rounds[0]))).toEqual(refusedIn(justScoredAt(CLEAR_IT) + PUT_IT_BACK));
  });

  inAClub("the course is removed from the club's list while it is being chosen: said in the ruling's words, and nothing is written", async () => {
    const t = await tournament({ venues: [f.first] });
    expect(await whilePressed(t, saves(t, at(f.second)), () => prisma.course.delete({ where: { id: f.second } }))).toEqual({
      answer: { ok: false, error: JUST_REMOVED }, after: [], written: [],
    });
  });

  inAClub("the tournament is completed while a round's course is being changed: refused, and nothing is written after it", async () => {
    const t = await tournament(atTheFirst());
    expect(asCompleted(await whilePressed(t, saves(t, at(f.second)), () => complete(t)))).toEqual(COMPLETED_AFTER_IT);
  });

  const linesOf = async (t: Made) => {
    const ids = (await prisma.auditLog.findMany({ where: { eventId: t.event, action: "round.course-changed" }, select: { id: true } })).map((l) => l.id);
    return (await recentChanges(t.event)).filter((c) => ids.includes(c.id)).map(({ kind, what }) => ({ kind, what }));
  };
  const MOVED: [string, () => Record<string, unknown>, string][] = [
    ["is moved to another course", () => ({ courseId: f.first }), `Round 2 moved from ${FIRST} to ${SECOND}.`],
    ["is given its first course", () => ({}), `Round 2 is now at ${SECOND}.`],
  ];
  for (const [how, round, what] of MOVED) {
    inAClub(`a published round still to play ${how}: Recent changes says so, under Rounds, as it does at the round's own door`, async () => {
      const t = await tournament({ venues: [f.first, f.second], rounds: [{ courseId: f.first }, round()] });
      expect(await press(saves(t, at(f.second), 2)), "fixture: it is saved").toEqual(DONE);
      expect(await linesOf(t)).toEqual([{ kind: "Rounds", what }]);
    });
  }

  inAClub("CONTROL: no such line for a draft, nor for a new day alone, nor for a press that is refused", async () => {
    const t = await tournament(atTheFirst());
    expect(await press(saves(t, { playedOn: ANOTHER_DAY })), "a day alone").toEqual(DONE);
    await play(t, t.rounds[0]);
    expect((await press(saves(t, at(f.second)))).ok, "a scored round").toBe(false);
    const draft = await tournament({ ...atTheFirst(), event: { status: "draft", name: `${TAG} other weekend ${made} ${RUN}` } });
    expect(await press(saves(draft, at(f.second))), "a draft's round is moved").toEqual(DONE);
    expect([await linesOf(t), await linesOf(draft)]).toEqual([[], []]);
  });

  inAClub("CONTROL: a scored round's course and day are sent together: refused, and neither is saved", async () => {
    const t = await tournament(atTheFirst());
    await play(t, t.rounds[0]);
    await refusedWhole(t, saves(t, { ...at(f.second), playedOn: ANOTHER_DAY }), /Round 1/);
  });

  inAClub("CONTROL: a round scored with no course is not given one here: it has its own press for that", async () => {
    const t = await tournament();
    await play(t, t.rounds[0]);
    await refusedWhole(t, saves(t, at(f.first)), /Round 1/);
  });

  inAClub("CONTROL: a published round is not moved to a course with no saved card", async () => {
    const t = await tournament(atTheFirst());
    const bare = await bareCourse();
    await refusedWhole(t, saves(t, at(bare)), /has no course card/);
  });

  inAClub("CONTROL: nothing is scored: the course and the day are both saved, and 22 becomes 25", async () => {
    const t = await tournament(atTheFirst());
    expect((await figures(t))["round 1 strokes"], "fixture: at the first links").toEqual([22, 22]);
    expect(await press(saves(t, { ...at(f.second), playedOn: ANOTHER_DAY }))).toEqual(DONE);
    const { courseId, playedOn } = await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[0] } });
    expect({ strokes: (await figures(t))["round 1 strokes"], courseId, playedOn }).toEqual({ strokes: [25, 25], courseId: f.second, playedOn: ANOTHER_DAY });
  });

  inAClub("CONTROL: Round 2 was scored with no course and is open: Round 1 takes its course, Round 2's strokes stay 21, and it is still asked for its own", async () => {
    const t = await tournament({ rounds: [{}, {}] });
    await play(t, t.rounds[1]);
    expect(await press(saves(t, at(f.first)))).toEqual(DONE);
    const now = await figures(t);
    expect([now["round 1 strokes"], now["round 2 strokes"]]).toEqual([[22, 22], [21, 21]]);
    expect(await roundToPutRight(t.rounds[1])).not.toBeNull();
  });
});

describe("where one match was played (setMatchCourse, nameMatchVenue)", () => {
  const putAt = (matchId: string, courseId: string): Act => () => setMatchCourse(matchId, courseId);
  const names = (matchId: string, input: Parameters<typeof nameMatchVenue>[1]): Act => () => nameMatchVenue(matchId, input);
  const typed = (name: string) => ({ newCourse: { name, city: "", address: "", pars: PAR_71, yards: LENGTHS, strokeIndex: INDEX } });
  const OPEN = { courseMode: "open" };

  // Round 1 is singles still to play and Round 2 was scored with no course and closed. Where a match of Round 1 was played is said, and
  // with no course on the tournament that one becomes its only one, which Round 2 then reads.
  // Refused before anything is written: the course a player types is not on the club's list either.
  const WHO: [string, Record<string, unknown>, (t: Made) => Promise<void>, (matchId: string) => Act, string][] = [
    ["an Organizer chooses a match's course", {}, async () => {}, (m) => putAt(m, f.first), MATCH_OVER_CLOSED],
    ["an Organizer chooses a match's course where players choose", OPEN, async () => {}, (m) => putAt(m, f.first), MATCH_OVER_CLOSED],
    ["a player says where he played, from the club's list", OPEN, thePlayerPresses, (m) => names(m, { courseId: f.first }), PLAYER_OVER_CLOSED],
    ["a player types the course he played, new to the club", OPEN, thePlayerPresses, (m) => names(m, typed("zz Harbour Point")), PLAYER_OVER_CLOSED],
  ];
  for (const [how, event, who, act, says] of WHO) {
    inAClub(`${how}: refused for another round, closed and scored with no course, which keeps its results`, async () => {
      const t = await closedPoints(SINGLES, event);
      const [m] = await singles(t, t.rounds[0]);
      await who(t);
      await refusedWhole(t, act(m), says);
    });
  }

  inAClub("a player is refused for closed Round 2, the secretary opens it, and he presses again: saved, his match at 22, Round 2 still on 21 and still asked", async () => {
    const t = await tournament({ event: OPEN, rounds: [SINGLES, POINTS], golfers: [{}, {}, {}] });
    await playAndClosePoints(t);
    const [m] = await singles(t, t.rounds[0]);
    const secretary = session.current;
    const saysWhere = names(m, { courseId: f.first });
    await thePlayerPresses(t);
    expect(await press(saysWhere), "refused first").toEqual({ ok: false, error: PLAYER_OVER_CLOSED });
    session.current = secretary;
    expect(await press(() => setRoundClosed(t.rounds[1], false)), "fixture: Round 2 is opened").toEqual(DONE);
    await thePlayerPresses(t);
    expect(await press(saysWhere), "then saved").toEqual(DONE);
    const now = await figures(t);
    expect([strokesOf(now, m), now["round 2 strokes"]]).toEqual([[22, 22], [21, 21, 21]]);
    expect(await roundToPutRight(t.rounds[1]), "Round 2 is still asked for its course").not.toBeNull();
  });

  inAClub("an Organizer chooses a match's course: refused for closed gross singles scored with no course, which keep what their birdie pot paid", async () => {
    const t = await closedSingles(SINGLES);
    const [m] = await singles(t, t.rounds[0]);
    await refusedWhole(t, putAt(m, f.first), gamesOver("this match"));
  });

  inAClub("a player says where he played, where closed gross singles have a birdie pot: refused, and he is sent to an Organizer", async () => {
    const t = await closedSingles(SINGLES);
    const [m] = await singles(t, t.rounds[0]);
    await prisma.event.update({ where: { id: t.event }, data: OPEN });
    await thePlayerPresses(t);
    await refusedWhole(t, names(m, { courseId: f.first }), PLAYER_GAMES_OVER);
  });

  inAClub("the same where their side game is net skins: refused, and it is named", async () => {
    const t = await closedSingles(SINGLES, "net skins");
    const [m] = await singles(t, t.rounds[0]);
    await refusedWhole(t, putAt(m, f.first), gamesOver("this match", "Skins (Net)"));
  });

  inAClub("the same with no side game: no card can change who won a hole, so the match is given its course and their result stands", async () => {
    const t = await closedSingles(SINGLES, null);
    const [m] = await singles(t, t.rounds[0]);
    const was = await resultOf(t.theirs);
    expect(await press(putAt(m, f.first))).toEqual(DONE);
    const { courseId } = await prisma.match.findUniqueOrThrow({ where: { id: m } });
    expect({ courseId, theirs: await resultOf(t.theirs) }).toEqual({ courseId: f.first, theirs: was });
  });

  const BOTH_DOORS: [string, (m: string) => Act][] = [
    ["chosen on Score entry", (m) => putAt(m, f.first)],
    ["named", (m) => names(m, { courseId: f.first })],
  ];
  /** Gross singles won 2&1 (two holes up with one to play), scored with no course in Round 2 and closed, with no side game on them. */
  async function twoUp(one: Record<string, unknown> = {}, golfers = ANN_BEN): Promise<Made & { theirs: string }> {
    const t = await tournament({ rounds: [one, GROSS_SINGLES], golfers });
    const [theirs] = await singles(t, t.rounds[1]);
    await playMatch(theirs, foursBut({ 1: 3, 2: 3 }), LEVEL);
    await close(t.rounds[1]);
    return { ...t, theirs };
  }
  for (const [how, to] of BOTH_DOORS) {
    inAClub(`a match of a closed gross round with no side game is given its course (${how}): saved, and it is still won 2&1`, async () => {
      const t = await twoUp();
      const was = await resultOf(t.theirs);
      expect(resolveMatch(JSON.parse(was.holes)).resultText, "fixture: won 2&1").toBe("2&1");
      expect(await press(to(t.theirs))).toEqual(DONE);
      const { courseId } = await prisma.match.findUniqueOrThrow({ where: { id: t.theirs } });
      expect({ courseId, result: await resultOf(t.theirs) }).toEqual({ courseId: f.first, result: was });
    });

    inAClub(`the same beside a closed Stableford round that names no course (${how}): refused for that one`, async () => {
      const t = await twoUp(POINTS, ANN_BEN_CAL);
      await playAndClosePoints(t, 1);
      await refusedWhole(t, to(t.theirs), closedWords("Round 1", "this match"));
    });

    inAClub(`a net match of a closed round scored with no course (${how}): refused, and its results stand`, async () => {
      const t = await tournament({ rounds: [{}, SINGLES], golfers: ANN_BEN });
      const [m] = await singles(t, t.rounds[1]);
      // As an older row stands: a net match takes no score today where there is no course.
      await prisma.match.update({ where: { id: m }, data: { holes: JSON.stringify(LEVEL.map((_, i) => (i < 2 ? "A" : "H"))) } });
      await close(t.rounds[1]);
      await refusedWhole(t, to(m), ITS_OWN_ROUND_CLOSED);
    });

    inAClub(`a player gives his own match of a closed gross round its course (${how}): refused as any score is there`, async () => {
      const t = await twoUp();
      await prisma.event.update({ where: { id: t.event }, data: OPEN });
      await thePlayerPresses(t);
      await refusedWhole(t, to(t.theirs), /closed|finished/i);
    });
  }

  inAClub("a match of the closed round itself is given its course, at either door: refused, and what its birdie pot paid stays", async () => {
    const t = await closedSingles();
    await refusedWhole(t, putAt(t.theirs, f.first), gamesOfItsOwn());
    await refusedWhole(t, names(t.theirs, { courseId: f.first }), gamesOfItsOwn());
    expect((await figures(t))["birdie pot"]).toEqual([0, 0]);
  });

  inAClub("a round is scored with no course and closed while a match is being given its course: refused, and nothing is written after it", async () => {
    const t = await tournament({ rounds: [SINGLES, POINTS], golfers: ANN_BEN_CAL });
    const [m] = await singles(t, t.rounds[0]);
    expect(await whilePressed(t, putAt(m, f.first), () => playAndClosePoints(t))).toEqual(refusedIn(MATCH_OVER_CLOSED));
  });

  inAClub("a net match with its cards in is sent to a course with no saved card: “Nothing was changed”, and nothing was", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES], golfers: ANN_BEN });
    const [m] = await singles(t, t.rounds[0]);
    await playMatch(m);
    const bare = await bareCourse();
    await refusedWhole(t, putAt(m, bare), CARDS_NEED_A_FULL_CARD);
  });

  inAClub("a published net match still to play is sent to a course with no saved card: refused, as a round is", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t, t.rounds[0]);
    const bare = await bareCourse();
    await refusedWhole(t, putAt(m, bare), noCardFor("This match"));
  });

  inAClub("the tournament is completed while a scored match is being sent to another course: refused, and its result stays", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: ANN_BEN });
    const [m] = await singles(t, t.rounds[0]);
    await playMatch(m);
    expect(asCompleted(await whilePressed(t, putAt(m, f.second), () => complete(t)))).toEqual(COMPLETED_AFTER_IT);
  });

  // Two steps: the course is allowed, and then the match is moved there and worked again. What lands between them is asked about too.
  inAClub("the tournament is completed after the course was allowed and before the match is moved: its holes, its result and its prize stay", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: ANN_BEN });
    const [m] = await singles(t, t.rounds[0]);
    await playMatch(m);
    await prisma.prize.create({ data: { eventId: t.event, category: `${TAG} winner`, winnerId: t.players[0] } });
    expect(await whilePressed(t, putAt(m, f.second), () => complete(t), 1)).toEqual(refusedIn(COMPLETED_MEANWHILE));
  });

  inAClub("the same while a match is being put back to no course of its own", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: ANN_BEN });
    const [m] = await singles(t, t.rounds[0]);
    expect(await press(putAt(m, f.second)), "fixture: at a course of its own").toEqual(DONE);
    await playMatch(m);
    expect(await whilePressed(t, () => setMatchCourse(m, null), () => complete(t), 1)).toEqual(refusedIn(COMPLETED_MEANWHILE));
  });

  inAClub("the round is closed between the two while a player is saying where he played: refused, and he is sent to an Organizer", async () => {
    const t = await tournament({ event: OPEN, venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: ANN_BEN });
    const [m] = await singles(t, t.rounds[0]);
    await thePlayerPresses(t);
    const closes = () => close(t.rounds[0]);
    expect(await whilePressed(t, names(m, { courseId: f.second }), closes, 1)).toEqual(refusedIn(CLOSED_MEANWHILE));
  });

  inAClub("CONTROL: the round is closed between the two while staff are pressing: they may still say where a match was played", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: ANN_BEN });
    const [m] = await singles(t, t.rounds[0]);
    expect((await whilePressed(t, putAt(m, f.second), () => close(t.rounds[0]), 1)).answer).toEqual(DONE);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: m } })).courseId).toBe(f.second);
  });

  inAClub("the course is removed from the club's list while a match is being sent there: the match stays, and nobody is told that nothing was saved", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t, t.rounds[0]);
    const removed = () => prisma.course.delete({ where: { id: f.second } });
    expect(await whilePressed(t, putAt(m, f.second), removed)).toEqual(refusedIn(JUST_REMOVED_FOR_A_MATCH));
  });

  /** As an older row stands: Round 1 names a course with no card, so its scores are worked out from the tournament's typed one. */
  async function scoredOnTheTypedCard(): Promise<{ t: Made; bare: string }> {
    const bare = await bareCourse();
    const t = await tournament({ event: TYPED, venues: [bare], rounds: [{}, SINGLES], golfers: ANN_BEN });
    await play(t, t.rounds[0], [ANN, BEN]);
    await prisma.stage.update({ where: { id: t.rounds[0] }, data: { courseId: bare } });
    expect((await figures(t))["round 1 par"], "fixture: scored on the typed card").toBe(72);
    return { t, bare };
  }

  inAClub("a card is typed for a course the club had only the name of, and a round that names it was scored on the tournament's typed card: refused", async () => {
    const { t } = await scoredOnTheTypedCard();
    const [m] = await singles(t, t.rounds[1]);
    await refusedWhole(t, names(m, typed(BARE)), scoredOnAnother(ADD_IT));
  });

  // Who may put the card right is another person's press for each of them.
  const NOT_THE_CLUBS_OWN: [string, (t: Made) => Promise<void>, string][] = [
    ["a player", thePlayerPresses, ASK_TO_ADD_IT],
    ["an assistant", anAssistantPresses, ASK_TO_ADD_IT],
    ["an Organizer from outside the club", anOutsideOrganizerPresses, ASK_THE_CLUB],
  ];
  for (const [who, presses, way] of NOT_THE_CLUBS_OWN) {
    inAClub(`${who} types that card, over scores on another one: refused, and sent to whoever may add it`, async () => {
      const { t } = await scoredOnTheTypedCard();
      const [m] = await singles(t, t.rounds[1]);
      await prisma.event.update({ where: { id: t.event }, data: OPEN });
      await presses(t);
      await refusedWhole(t, names(m, typed(BARE)), scoredOnAnother(way));
    });
  }

  for (const [who, presses, way] of [["the club's own Organizer", async () => {}, ADD_IT], ...NOT_THE_CLUBS_OWN] as typeof NOT_THE_CLUBS_OWN) {
    inAClub(`${who} types a card for a course where another tournament's finished round was scored with none: refused, and sent to whoever may add it`, async () => {
      const bare = await bareCourse();
      const name = `${TAG} other weekend ${made} ${RUN}`;
      const theirs = await tournament({ event: { name, status: "completed" }, venues: [bare] });
      // As older rows stand: nobody scores a round today where its course has no card.
      for (const playerId of theirs.players) {
        await prisma.scorecard.create({ data: { eventId: theirs.event, stageId: theirs.rounds[0], playerId, strokes: JSON.stringify(FIVES) } });
      }
      const t = await tournament({ event: OPEN, venues: [bare], rounds: [SINGLES] });
      const [m] = await singles(t, t.rounds[0]);
      await presses(t);
      await refusedWhole(t, names(m, typed(BARE)), finishedWithNoCard(name, way));
    });
  }

  for (const [who, presses] of NOT_THE_CLUBS_OWN.slice(0, 2)) {
    inAClub(`${who} sends a published net match still to play to a course with no saved card: refused, and sent to an Organizer for it`, async () => {
      const t = await tournament({ event: OPEN, venues: [f.first], rounds: [SINGLES] });
      const [m] = await singles(t, t.rounds[0]);
      const bare = await bareCourse();
      await presses(t);
      const says = `This match stays where it is: ${BARE} has no pars and stroke index yet. ${ASK_TO_ADD_IT.slice(0, -1)}, then choose the course again.`;
      await refusedWhole(t, putAt(m, bare), says);
    });
  }

  // The way out those words give an Organizer: the course library on Event details asks about the cards already in before it saves one.
  inAClub("CONTROL: the same card typed in Event details' course library asks first, about both cards of Round 1, and nothing is written", async () => {
    const { t, bare } = await scoredOnTheTypedCard();
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { name: true } });
    const card = { id: bare, name: BARE, city: "", pars: PAR_71, yards: LENGTHS, strokeIndex: INDEX };
    const golf = await figures(t);
    const held = await everyRowOf(prisma, f.club);
    expect(await saveClubCourse(card)).toMatchObject({ ok: false, needsConfirm: true, cards: 2, events: [name], cannotKeep: { away: [name], noCard: [] } });
    expect(await press(() => saveClubCourse({ ...card, played: "keep-history" })), "the old card cannot be kept").toMatchObject({ ok: false, error: `${name} was played on this course away from its own course, so it cannot keep the old card. Re-score it, or add the corrected card as a new course.` });
    expect({ written: tablesWritten(held, await everyRowOf(prisma, f.club)), moved: moved(golf, await figures(t)) }).toEqual({ written: [], moved: [] });
  });

  inAClub("CONTROL: a course with no saved card, named for a match with none typed, is refused in words and nothing is written", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t, t.rounds[0]);
    const bare = await bareCourse();
    const says = `${BARE} is in this club's library with no card yet. Add its pars and stroke index here, and every later round played there will have them.`;
    await refusedWhole(t, names(m, { courseId: bare }), says);
  });

  inAClub("CONTROL: a match of gross singles needs no card, so it may be at a course that has none", async () => {
    const t = await tournament({ venues: [f.first], rounds: [GROSS_SINGLES] });
    const [m] = await singles(t, t.rounds[0]);
    const bare = await bareCourse();
    expect(await press(putAt(m, bare))).toEqual(DONE);
  });

  inAClub("CONTROL: a completed tournament's match is not moved, at either door", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: ANN_BEN });
    const [m] = await singles(t, t.rounds[0]);
    await playMatch(m);
    await complete(t);
    await refusedWhole(t, putAt(m, f.second), /completed/i);
    await refusedWhole(t, names(m, { courseId: f.second }), /completed/i);
  });

  inAClub("CONTROL: three matches each at a course of their own have 22, 25 and 20: the one to play is moved, and the two played keep theirs", async () => {
    const third = await course("third links", PAR_71, TURNED, [["White", 69, 120]]);
    const t = await tournament({ venues: [f.first, f.second, third], rounds: [SINGLES], golfers: [{}, {}, {}, {}, {}, {}] });
    const [one, two, three] = await singles(t, t.rounds[0]);
    for (const [m, courseId] of [[one, f.first], [two, f.second], [three, third]]) expect(await press(putAt(m, courseId)), "fixture: each is given its own").toEqual(DONE);
    const before = await figures(t);
    expect([one, two, three].map((m) => strokesOf(before, m)), "each at its own course").toEqual([[22, 22], [25, 25], [20, 20]]);
    await playMatch(one);
    await playMatch(two);
    const was = await figures(t);
    expect(await press(putAt(three, f.second))).toEqual(DONE);
    const now = await figures(t);
    expect({ moved: movedBesides(moved(was, now), `match of ${three}`), strokes: [one, two, three].map((m) => strokesOf(now, m)) }).toEqual({
      moved: [], strokes: [[22, 22], [25, 25], [25, 25]],
    });
  });

  inAClub("CONTROL: another pair's cards land at the only course while a match is being sent to a second one: theirs stays at the first", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES], golfers: [{}, {}, {}, {}] });
    const [theirs, mine] = await singles(t, t.rounds[0]);
    const { answer, after } = await whilePressed(t, putAt(mine, f.second), () => playMatch(theirs));
    expect({ answer, after: movedBesides(after, `match of ${mine}`) }).toEqual({ answer: DONE, after: [] });
    const now = await figures(t);
    expect([strokesOf(now, theirs), strokesOf(now, mine)]).toEqual([[22, 22], [25, 25]]);
  });
});

describe("a course with no saved card, chosen on Event details (saveEvent)", () => {
  /** Event details saved with the bare course. Every other field is sent as it stands, as both of its screens send them. */
  const chooses = (t: Made, courseId: string): Act => async () => {
    const { name, format, city, address, playerCountMode, courseMode } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
    return saveEvent({ name, format, course: BARE, courseId, city, address, playerCountMode, courseMode });
  };
  const home = (rounds: Record<string, unknown>[] = [{}], status = "live"): Wanted => ({ event: { ...ownCourse(), status }, venues: [f.first], rounds });

  inAClub("published, with nothing scored: refused, as Rounds & formats refuses it for a round", async () => {
    const bare = await bareCourse();
    const t = await tournament(home());
    await openCorrectionOn(prisma, t.event, "details");
    await refusedWhole(t, chooses(t, bare), noCardFor("Round 1"));
  });

  inAClub("published, with Round 1 scored and Round 2 to play: refused for Round 2, the one that needs a card, and neither moves", async () => {
    const bare = await bareCourse();
    const t = await tournament(home([{}, {}]));
    await play(t, t.rounds[0]);
    await openCorrectionOn(prisma, t.event, "details");
    await refusedWhole(t, chooses(t, bare), noCardFor("Round 2"));
  });

  inAClub("CONTROL: a draft may be given it, and its card after", async () => {
    const bare = await bareCourse();
    const t = await tournament(home([{}], "draft"));
    expect(await press(chooses(t, bare))).toEqual(DONE);
  });

  inAClub("CONTROL: a published tournament of gross singles alone may be given it, for it needs no card", async () => {
    const bare = await bareCourse();
    const t = await tournament(home([GROSS_SINGLES]));
    await openCorrectionOn(prisma, t.event, "details");
    expect(await press(chooses(t, bare))).toEqual(DONE);
  });
});

describe("what the second course hunt found and nobody has put right", () => {
  const cardOf = (now: Figures, round: number) => [now[`round ${round} par`], now[`round ${round} strokes`]];
  const corrects = (more: Partial<Parameters<typeof saveClubCourse>[0]> = {}) =>
    saveClubCourse({ id: f.first, name: FIRST, city: "", pars: FOURTH_A_FIVE, yards: LENGTHS, strokeIndex: ONE_TO_18, ...more });

  inAClub("hunt 5: the ladies' set is deleted after Round 1 was played off it: refused, and she has 19 in both rounds", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first], rounds: [{}, {}], golfers: [{}, { gender: "female" }] });
    const red = await teeOf(f.first, "Red");
    await prisma.tee.update({ where: { id: red }, data: { gender: "women" } });
    await play(t, t.rounds[0]);
    const was = await figures(t);
    expect([cardOf(was, 1), cardOf(was, 2)], "fixture: he is off White and she off Red").toEqual([[71, [22, 19]], [71, [22, 19]]]);
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { name: true } });
    await refusedWhole(t, () => deleteTee(red), setInUse(name));
  });

  inAClub("hunt 17: a card is corrected and the results kept: Round 1 stays at 71 off 22, and Round 2, to play, is at 72 off 21", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first], rounds: [{}, {}] });
    await play(t, t.rounds[0]);
    expect(await corrects(), "fixture: it asks first").toMatchObject({ ok: false, needsConfirm: true });
    expect(await press(() => corrects({ played: "keep-history" })), "fixture: the results are kept").toEqual(DONE);
    const now = await figures(t);
    expect([cardOf(now, 1), cardOf(now, 2)]).toEqual([[71, [22, 22]], [72, [21, 21]]]);
  });

  inAClub("hunt 19: a flight off Blue at the first course is put on Blue at the second: refused, and it keeps 26 at the first and 25 at the second", async () => {
    const t = await tournament({ event: { teePolicy: "flight" }, venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.second }] });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} championship`, position: 0 } });
    await prisma.player.updateMany({ where: { eventId: t.event }, data: { groupId: flight.id } });
    const [firstBlue, secondBlue] = [await teeOf(f.first, "Blue"), await teeOf(f.second, "Blue")];
    expect(await press(() => setFlightTee(flight.id, firstBlue)), "fixture: off Blue at the first").toEqual(DONE);
    expect(cardOf(await figures(t), 1), "fixture: off Blue in Round 1").toEqual([71, [26, 26]]);
    await refusedWhole(t, () => setFlightTee(flight.id, secondBlue), ONE_SET_A_FLIGHT);
    const now = await figures(t);
    expect([cardOf(now, 1), cardOf(now, 2)]).toEqual([[71, [26, 26]], [72, [25, 25]]]);
  });

  inAClub("the same where no round is at the second course yet: refused, and the words are for a round still to be put there", async () => {
    const t = await tournament({ event: { teePolicy: "flight" }, venues: [f.first, f.second], rounds: [{ courseId: f.first }] });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} championship`, position: 0 } });
    await prisma.player.updateMany({ where: { eventId: t.event }, data: { groupId: flight.id } });
    const [firstBlue, secondBlue] = [await teeOf(f.first, "Blue"), await teeOf(f.second, "Blue")];
    expect(await press(() => setFlightTee(flight.id, firstBlue)), "fixture: off Blue at the first").toEqual(DONE);
    await refusedWhole(t, () => setFlightTee(flight.id, secondBlue), ONE_SET_A_FLIGHT_NONE_THERE);
  });

  inAClub("hunt 23: the first scores land while the course's card is being corrected: they stay on the card they were made on until somebody is asked", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first] });
    const { answer, after, written } = await whilePressed(t, () => corrects(), () => play(t, t.rounds[0]));
    expect({ after, written: answer.ok ? [] : written }).toEqual({ after: [], written: [] });
  });
});
