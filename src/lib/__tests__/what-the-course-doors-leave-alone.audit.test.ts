import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import {
  courseJustRemovedFor,
  flightHasOneSet,
  matchesPlayedOff,
  roundsPlayedOff,
  THIS_MATCH,
  typedCardOnFinished,
} from "@/lib/domain/course-after-scores-words";
import { openCorrectionOn } from "./correction-fixture";
import { everyRowOf, tablesWritten } from "./every-row-of-a-club";

/**
 * WHAT THE COURSE DOORS LEAVE ALONE, on real rows (20 Dec 2026). `the-other-doors-that-give-a-scored-round-a-course.audit.test.ts` holds
 * the hard cases, written before the doors were changed. Here is what else those changes came to decide: what another desk does during
 * the press, whose rounds a set of tees or a typed card reaches, what is stored together or not at all, and what is still allowed.
 *
 * BY HAND, Rules of Handicapping 6.1a, index 20.6, as there: first links, par 71, White 22, Blue 26; its 4th corrected to a par 5, 21;
 * a set of 69.0 / 120 at par 71, 20.
 *
 * The rows are this file's own, under `zz-coursealone`: a club for each test, deleted in its `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/what-the-course-doors-leave-alone.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

/** Another desk's write, landing once, just before the door opens its first transaction: its reading is done and it holds no row yet. */
const lands = vi.hoisted(() => ({ run: null as null | (() => Promise<unknown>), ran: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient: Client } = await import("@prisma/client");
  const { landsFreely } = await import("./lands-in-between");
  const client = new Client();
  const open = client.$transaction.bind(client) as unknown as (...args: unknown[]) => Promise<unknown>;
  const opened = async (...args: unknown[]) => {
    const run = lands.run;
    if (run) {
      lands.run = null;
      await landsFreely(run);
      lands.ran += 1;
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

const { deleteTee, nameMatchVenue, saveClubCourse, setEventCourses, setFlightTee, setMatchCourse } = await import("@/app/actions/courses");
const { saveEvent, saveMatchScorecard, saveScorecard } = await import("@/app/actions/tournament");
const { loadEventState } = await import("../services/tournament");
const { ROUND_CLOSED_REFUSAL } = await import("../services/scorecard-write");

const prisma = new PrismaClient();
const TAG = "zz-coursealone";
const RUN = randomBytes(4).toString("hex");

const PAR_71 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const FOURTH_A_FIVE = PAR_71.map((p, i) => (i === 3 ? 5 : p));
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const LENGTHS = new Array<number>(18).fill(380);
const FOURS = new Array<number>(18).fill(4);
const FIVES = new Array<number>(18).fill(5);
const SINGLES = { type: "Round Robin", format: "Match Play" };
const DONE = { ok: true, error: "" };

const FIRST = `${TAG} first links`;
const SECOND = `${TAG} second links`;
const BARE = `${TAG} bare links`;
const NO_CARD = `${BARE} has no course card its format can score against — par and stroke index. Add the card in the course library on Event details, then choose the course again.`;

let made = 0;
const f = {} as { org: string; email: string; club: string; first: string; second: string; bare: string };

async function course(name: string, pars: number[], index: number[], sets: [string, number, number][]): Promise<string> {
  const stored = pars.length > 0 ? { pars: JSON.stringify(pars), yards: JSON.stringify(LENGTHS), strokeIndex: JSON.stringify(index) } : { pars: "", yards: "", strokeIndex: "" };
  const { id } = await prisma.course.create({ data: { organizationId: f.org, name, city: "", ...stored } });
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
      f.first = await course(FIRST, PAR_71, ONE_TO_18, [["White", 70.1, 125], ["Blue", 72.4, 133]]);
      f.second = await course(SECOND, FOURS, [...ONE_TO_18].reverse(), [["White", 72.9, 131]]);
      f.bare = await course(BARE, [], [], []);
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
  name: string;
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
async function tournament(want: Wanted = {}, called = "weekend"): Promise<Made> {
  const name = `${TAG} ${called} ${made} ${RUN}`;
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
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
  return { event, name, rounds, players };
}

/** The first two players of the list against each other, then the next two. */
async function singles(t: Made, more: Record<string, unknown> = {}): Promise<string[]> {
  const group = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
  const ids: string[] = [];
  for (let i = 0; i + 1 < t.players.length; i += 2) {
    const m = await prisma.match.create({
      data: { eventId: t.event, stageId: t.rounds[0], groupId: group.id, round: i / 2 + 1, playerAId: t.players[i], playerBId: t.players[i + 1], holes: "[]", ...more },
    });
    ids.push(m.id);
  }
  return ids;
}

/** From here on the presses are the first player's own. */
async function thePlayerPresses(t: Made) {
  const { email, name } = await prisma.player.findUniqueOrThrow({ where: { id: t.players[0] } });
  session.current = { email, name, eventId: t.event, role: "player", viewRole: "player" };
}

type Act = () => Promise<{ ok?: boolean; error?: string }>;
/** An action's answer, a thrown refusal being a refusal too. */
async function press(act: Act): Promise<{ ok: boolean; error: string }> {
  try {
    const r = await act();
    return { ok: r.ok ?? !r.error, error: r.error ?? "" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
/** Two cards of fives in a round, as Score entry saves them. */
async function play(t: Made, round = 1) {
  for (const id of t.players.slice(0, 2)) expect(await press(() => saveScorecard(t.rounds[round - 1], id, FIVES)), "fixture: a card is taken").toEqual(DONE);
}
/** The same for a tournament nobody here is looking at. */
async function playElsewhere(t: Made) {
  for (const playerId of t.players) await prisma.scorecard.create({ data: { eventId: t.event, stageId: t.rounds[0], playerId, strokes: JSON.stringify(FIVES) } });
}
async function playMatch(matchId: string) {
  expect(await press(() => saveMatchScorecard(matchId, "A", FOURS)), "fixture: a card is taken").toEqual(DONE);
  expect(await press(() => saveMatchScorecard(matchId, "B", FIVES)), "fixture: a card is taken").toEqual(DONE);
}
const close = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });

/** Refused in these words, and not one row of the club is written. */
async function refusedWhole(act: Act, error: string) {
  const held = await everyRowOf(prisma, f.club);
  const answer = await press(act);
  expect({ answer, written: tablesWritten(held, await everyRowOf(prisma, f.club)) }).toEqual({ answer: { ok: false, error }, written: [] });
}
/** The press, with another desk's write landing between its reading and its first lock: its answer, and what was written after that. */
async function whilePressed(act: Act, landing: () => Promise<unknown>) {
  let held = new Set<string>();
  lands.ran = 0;
  lands.run = async () => {
    await landing();
    held = await everyRowOf(prisma, f.club);
  };
  const answer = await press(act);
  expect(lands.ran, `fixture: the other desk's write landed (${answer.error})`).toBe(1);
  return { answer, written: tablesWritten(held, await everyRowOf(prisma, f.club)) };
}
const refusedIn = (error: string) => ({ answer: { ok: false, error }, written: [] });

/** The par and the strokes of a round, as the board reads them. */
async function roundReads(t: Made, round = 1) {
  const state = (await loadEventState(t.event))!;
  const id = t.rounds[round - 1];
  return [state.strokeCourseFor(id).pars.reduce((a, b) => a + b, 0), t.players.map((p) => state.strokeHandicapFor(p, id))];
}
const ownCourse = () => ({ courseId: f.first, course: FIRST });

beforeAll(() => cleanup());
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the courses ticked for the tournament, and the one on Event details", () => {
  inAClub("the course is removed from the club's list while it is being ticked: said in words, and nothing is written", async () => {
    await tournament();
    const pressed = whilePressed(() => setEventCourses([f.first]), () => prisma.course.delete({ where: { id: f.first } }));
    expect(await pressed).toEqual(refusedIn(courseJustRemovedFor("the tournament", FIRST)));
  });

  inAClub("a course with no card may be the only one ticked for a draft, and for a casual round", async () => {
    for (const [called, event] of [["draft", { status: "draft" }], ["game", { shape: "match" }]] as const) {
      const t = await tournament({ venues: [f.first], event }, called);
      expect(await press(() => setEventCourses([f.bare])), called).toEqual(DONE);
      expect(await prisma.eventCourse.findMany({ where: { eventId: t.event }, select: { courseId: true } }), called).toEqual([{ courseId: f.bare }]);
    }
  });

  inAClub("a published tournament already at a course with no card is not refused over it when it is ticked as it was, nor when it is unticked", async () => {
    await tournament({ venues: [f.bare] });
    expect(await press(() => setEventCourses([f.bare]))).toEqual(DONE);
    expect(await press(() => setEventCourses([]))).toEqual(DONE);
  });

  inAClub("Event details: a course with no card and a new name in one press: neither is saved, and the way to save the name is said", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first] });
    await openCorrectionOn(prisma, t.event, "details");
    const { format, city, address, playerCountMode, courseMode } = await prisma.event.findUniqueOrThrow({ where: { id: t.event } });
    const saves = () => saveEvent({ name: `${t.name} again`, format, course: BARE, courseId: f.bare, city, address, playerCountMode, courseMode });
    await refusedWhole(saves, `Round 1 stays where it is: ${NO_CARD} Put the course back as it was to save your other changes.`);
  });
});

describe("where one match was played", () => {
  const typed = { name: BARE, city: "", address: "", pars: PAR_71, yards: LENGTHS, strokeIndex: INDEX };

  inAClub("the course is removed from the club's list while it is being chosen for a match: said in words, and nothing is written", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t);
    const pressed = whilePressed(() => setMatchCourse(m, f.second), () => prisma.course.delete({ where: { id: f.second } }));
    expect(await pressed).toEqual(refusedIn(courseJustRemovedFor(THIS_MATCH, SECOND)));
  });

  inAClub("a match is put back to its round's course: saved, and not where the tournament is completed meanwhile", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }], golfers: [{}, {}, {}, {}] });
    const [one, two] = await singles(t, { courseId: f.second });
    expect(await press(() => setMatchCourse(one, null))).toEqual(DONE);
    const { answer, written } = await whilePressed(() => setMatchCourse(two, null), () => prisma.event.update({ where: { id: t.event }, data: { status: "completed" } }));
    expect({ ok: answer.ok, completed: /completed/i.test(answer.error), written }).toEqual({ ok: false, completed: true, written: [] });
    const now = await prisma.match.findMany({ where: { id: { in: [one, two] } }, orderBy: { round: "asc" }, select: { courseId: true } });
    expect(now).toEqual([{ courseId: null }, { courseId: f.second }]);
  });

  inAClub("the round is closed while a match of it is being named: a player is told it is closed, and an Organizer's is saved", async () => {
    const t = await tournament({ event: { courseMode: "open" }, venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t);
    const secretary = session.current;
    await thePlayerPresses(t);
    expect(await whilePressed(() => nameMatchVenue(m, { courseId: f.first }), () => close(t.rounds[0]))).toEqual(refusedIn(ROUND_CLOSED_REFUSAL));
    session.current = secretary;
    expect(await press(() => setMatchCourse(m, f.first))).toEqual(DONE);
  });

  inAClub("a match of a closed round that has a course is still corrected by the staff", async () => {
    const t = await tournament({ venues: [f.first, f.second], rounds: [{ ...SINGLES, courseId: f.first }] });
    const [m] = await singles(t);
    await playMatch(m);
    await close(t.rounds[0]);
    expect(await press(() => setMatchCourse(m, f.second))).toEqual(DONE);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: m } })).courseId).toBe(f.second);
  });

  inAClub("a net match may be at a course with no card while the tournament is a draft, is left there once it is published, and may be put there with its result in", async () => {
    const draft = await tournament({ venues: [f.first], rounds: [SINGLES], event: { status: "draft" } }, "draft");
    const [planned] = await singles(draft);
    expect(await press(() => setMatchCourse(planned, f.bare)), "a draft's").toEqual(DONE);
    await prisma.event.update({ where: { id: draft.event }, data: { status: "live" } });
    expect(await press(() => setMatchCourse(planned, f.bare)), "published, and saved as it stands").toEqual(DONE);
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const holes = JSON.stringify(new Array(18).fill("A"));
    const [decided] = await singles(t, { holes });
    expect(await press(() => setMatchCourse(decided, f.bare)), "one decided hole by hole").toEqual(DONE);
    expect(await prisma.match.findUniqueOrThrow({ where: { id: decided }, select: { courseId: true, holes: true } })).toEqual({ courseId: f.bare, holes });
  });

  inAClub("a card and a set of tees are typed with the match: all three are stored, and the next match is given that set and not a second one", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES], golfers: [{}, {}, {}, {}] });
    const [one, two] = await singles(t);
    const tee = { name: `${TAG} Green`, courseRating: 69, slopeRating: 120 };
    expect(await press(() => nameMatchVenue(one, { newCourse: typed, tee }))).toEqual(DONE);
    expect(await press(() => nameMatchVenue(two, { courseId: f.bare, tee: { ...tee, name: tee.name.toUpperCase() } }))).toEqual(DONE);
    const sets = await prisma.tee.findMany({ where: { courseId: f.bare }, select: { id: true, name: true, par: true } });
    expect(sets.map(({ name, par }) => ({ name, par }))).toEqual([{ name: tee.name, par: 71 }]);
    expect(JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: f.bare } })).pars)).toEqual(PAR_71);
    const at = await prisma.match.findMany({ where: { eventId: t.event }, orderBy: { round: "asc" }, select: { courseId: true, teeId: true } });
    expect(at).toEqual([{ courseId: f.bare, teeId: sets[0].id }, { courseId: f.bare, teeId: sets[0].id }]);
    const state = (await loadEventState(t.event))!;
    expect([one, two].map((m, i) => state.matchHandicapFor(t.players[2 * i], m))).toEqual([20, 20]);
  });

  inAClub("two people type the card of one course at once: the first is kept, and the second is told and writes nothing", async () => {
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t);
    const theirs = { pars: JSON.stringify(FOURTH_A_FIVE), strokeIndex: JSON.stringify(ONE_TO_18) };
    const pressed = await whilePressed(() => nameMatchVenue(m, { newCourse: typed }), () => prisma.course.update({ where: { id: f.bare }, data: theirs }));
    expect(pressed).toEqual(refusedIn("This card was changed by somebody else while you were saving it, so yours was not saved. Open the course again and check its card."));
    expect(await prisma.course.findUniqueOrThrow({ where: { id: f.bare }, select: { pars: true, strokeIndex: true } })).toEqual(theirs);
  });

  inAClub("a card is typed for a course where another tournament finished with none: refused for that tournament, at either desk", async () => {
    const autumn = await tournament({ rounds: [{}] }, "autumn");
    await play(autumn);
    await prisma.eventCourse.create({ data: { eventId: autumn.event, courseId: f.bare } });
    await prisma.stage.update({ where: { id: autumn.rounds[0] }, data: { courseId: f.bare } });
    await prisma.event.update({ where: { id: autumn.event }, data: { status: "completed" } });
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t);
    const names: Act = () => nameMatchVenue(m, { newCourse: typed });
    await refusedWhole(names, typedCardOnFinished(`Round 1 of ${autumn.name}`, BARE, "may-edit"));
    const assistant = { email: `${TAG}-asst-${made}-${RUN}@example.invalid`, name: `${TAG} assistant`, role: "assistant" };
    await prisma.account.create({ data: { eventId: t.event, ...assistant } });
    session.current = { ...assistant, eventId: t.event, viewRole: "assistant" };
    await refusedWhole(names, typedCardOnFinished(`Round 1 of ${autumn.name}`, BARE, "assistant"));
  });
});

describe("a set of tees removed from a course", () => {
  // The Golf Product Lead, 23 Dec (golf-ruling-remove-tees): a set a tournament of the club still to play names is HELD, scored off or
  // not. Removing Blue would move golfer 3 to White, 26 -> 22, with nothing said. The cure is one press: his tees, then Remove.
  inAClub("a set a player still to play is on is held; once he is on other tees it goes, and the round played keeps its strokes", async () => {
    const blue = await teeOf(f.first, "Blue");
    const t = await tournament({ event: { ...ownCourse(), teePolicy: "own" }, venues: [f.first], golfers: [{}, {}, { teeId: blue }] });
    await play(t);
    expect((await roundReads(t))[1], "fixture: two off White, and one off Blue").toEqual([22, 22, 26]);
    const golfer3 = `${TAG} golfer 3`;
    await refusedWhole(() => deleteTee(blue), `${golfer3} in ${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for ${golfer3} first.`);
    expect((await prisma.player.findUniqueOrThrow({ where: { id: t.players[2] } })).teeId, "he is still on Blue").toBe(blue);
    expect((await roundReads(t))[1], "and still reads 26 off it").toEqual([22, 22, 26]);
    await prisma.player.update({ where: { id: t.players[2] }, data: { teeId: null } });
    expect(await press(() => deleteTee(blue)), "nobody is on Blue now").toEqual(DONE);
    expect(((await roundReads(t))[1] as number[]).slice(0, 2)).toEqual([22, 22]);
  });

  inAClub("two rounds were played off it: refused, and both are counted", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first], rounds: [{}, {}] });
    await play(t, 1);
    await play(t, 2);
    const white = await teeOf(f.first, "White");
    await refusedWhole(() => deleteTee(white), roundsPlayedOff(2, null, `${TAG} White`));
  });

  inAClub("a member's casual round was played off it: refused, and neither the round nor the member is named", async () => {
    const { id: member } = await prisma.organization.create({ data: { name: `${f.club} member`, kind: "personal" } });
    await playElsewhere(await tournament({ venues: [f.first], event: { organizationId: member, shape: "match" }, rounds: [{ courseId: f.first }] }, "quiet game"));
    // The secretary is at the club's own tournament.
    await tournament();
    const white = await teeOf(f.first, "White");
    await refusedWhole(() => deleteTee(white), roundsPlayedOff(1, null, `${TAG} White`));
  });

  inAClub("one match was played off it, on tees of its own: refused for the match, and the round's own set is held until the tournament names other tees", async () => {
    const [white, blue] = [await teeOf(f.first, "White"), await teeOf(f.first, "Blue")];
    const t = await tournament({ venues: [f.first], rounds: [SINGLES] });
    const [m] = await singles(t, { courseId: f.first, teeId: blue });
    await playMatch(m);
    await refusedWhole(() => deleteTee(blue), matchesPlayedOff(1, t.name, `${TAG} Blue`));
    // The Golf Product Lead, 23 Dec: the tournament is live and its field is priced off White by the fallback, so White is held.
    await refusedWhole(() => deleteTee(white), `${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for ${t.name} first.`);
    await prisma.event.update({ where: { id: t.event }, data: { defaultTeeId: blue } });
    expect(await press(() => deleteTee(white)), "the tournament names Blue now").toEqual(DONE);
  });

  inAClub("a side's one card counts for both partners, a partner's own card for him alone, and a card filed under a match for that match", async () => {
    const [white, blue] = [await teeOf(f.first, "White"), await teeOf(f.first, "Blue")];
    const t = await tournament({ event: { ...ownCourse(), teePolicy: "own" }, venues: [f.first], rounds: [{ format: "Scramble" }], golfers: [{}, { teeId: blue }] });
    const members = { create: t.players.map((playerId, position) => ({ playerId, position })) };
    const { id: teamId } = await prisma.team.create({ data: { eventId: t.event, stageId: t.rounds[0], name: `${TAG} side`, members } });
    const { id: card } = await prisma.teamScorecard.create({ data: { eventId: t.event, stageId: t.rounds[0], teamId, strokes: JSON.stringify(FIVES) } });
    await refusedWhole(() => deleteTee(blue), roundsPlayedOff(1, { round: "Round 1", tournament: t.name }, `${TAG} Blue`));
    await prisma.teamScorecard.update({ where: { id: card }, data: { playerId: t.players[0] } });
    // Nobody on Blue has a score now, but golfer 2 still names it (the Golf Product Lead, 23 Dec): held until he is on other tees.
    const golfer2 = `${TAG} golfer 2`;
    await refusedWhole(() => deleteTee(blue), `${golfer2} in ${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for ${golfer2} first.`);
    await prisma.player.update({ where: { id: t.players[1] }, data: { teeId: null } });
    expect(await press(() => deleteTee(blue)), "nobody on Blue has a score now, nor is set to play off it").toEqual(DONE);
    const [matchId] = await singles(t, { playerAId: "", playerBId: "", teamAId: teamId, courseId: f.first, teeId: white });
    await prisma.teamScorecard.update({ where: { id: card }, data: { matchId } });
    await refusedWhole(() => deleteTee(white), matchesPlayedOff(1, t.name, `${TAG} White`));
  });

  inAClub("the first scores off it land while it is being removed: refused, and the set is still there", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first] });
    const white = await teeOf(f.first, "White");
    const pressed = await whilePressed(() => deleteTee(white), () => play(t));
    expect(pressed).toEqual(refusedIn(roundsPlayedOff(1, { round: "Round 1", tournament: t.name }, `${TAG} White`)));
  });

  // R2 (the Golf Product Lead, 23 Dec): a game that is not the club's neither holds a set nor is named. The secretary cannot reach it, and may not
  // be shown its name. The game is made FIRST, so a holder list that kept it would put it ahead of the club's draft, or count it ("and 1 more").
  inAClub("R2: a member's own game names it on a player, nobody has scored: only the club's draft holds it, and once that names none it goes; the game is never named", async () => {
    const blue = await teeOf(f.first, "Blue");
    const { id: member } = await prisma.organization.create({ data: { name: `${f.club} member`, kind: "personal" } });
    const game = await tournament({ venues: [f.first], event: { organizationId: member, shape: "match", teePolicy: "own" }, rounds: [{ courseId: f.first }], golfers: [{ teeId: blue }, {}] }, "quiet game");
    // The secretary is at the club's own draft, which names Blue itself.
    const t = await tournament({ event: { ...ownCourse(), status: "draft", defaultTeeId: blue }, venues: [f.first] }, "spring draft");
    const answers = [await press(() => deleteTee(blue))];
    expect(answers[0], "the club's draft holds Blue, and only it is named").toEqual({ ok: false, error: `${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for ${t.name} first.` });
    await prisma.event.update({ where: { id: t.event }, data: { defaultTeeId: null } });
    answers.push(await press(() => deleteTee(blue)));
    expect(answers[1], "nothing of the club's is set to play off Blue now").toEqual(DONE);
    expect(answers.filter((a) => a.error.includes(game.name)), "the member's game is never named").toEqual([]);
    expect(await prisma.player.findUniqueOrThrow({ where: { id: game.players[0] }, select: { teeId: true } }), "the foreign key emptied his tees").toEqual({ teeId: null });
  });

  // R3 (the Golf Product Lead, 23 Dec, point 3): the holder read is under the lock. The other desk's write lands where `whilePressed` puts it,
  // as the door opens its transaction: after anything it read outside, before anything it reads under the lock.
  inAClub("R3: a player is put on it while it is being removed: refused, and the set is still there", async () => {
    const t = await tournament({ event: { ...ownCourse(), teePolicy: "own" }, venues: [f.first] });
    const blue = await teeOf(f.first, "Blue");
    const golfer1 = `${TAG} golfer 1`;
    const pressed = await whilePressed(() => deleteTee(blue), () => prisma.player.update({ where: { id: t.players[0] }, data: { teeId: blue } }));
    expect(pressed).toEqual(refusedIn(`${golfer1} in ${t.name} is set to play off these tees, so they cannot be removed. Choose other tees for ${golfer1} first.`));
    expect(await prisma.tee.count({ where: { id: blue } }), "Blue stays").toBe(1);
  });
});

describe("a flight's set of tees", () => {
  const flightOf = async (t: Made, teeId: string | null) =>
    (await prisma.group.create({ data: { eventId: t.event, name: `${TAG} championship`, position: 0, teeId } })).id;
  const twoCourses = () => tournament({ event: { teePolicy: "flight" }, venues: [f.first, f.second], rounds: [{ courseId: f.first }, { courseId: f.second }] });

  inAClub("another desk puts the flight on a set at the first course while it is being put on one at the second: refused, and theirs stays", async () => {
    const t = await twoCourses();
    const flight = await flightOf(t, null);
    const [theirs, mine] = [await teeOf(f.first, "Blue"), await teeOf(f.second, "White")];
    const says = flightHasOneSet(`${TAG} championship`, { set: `${TAG} Blue`, course: FIRST }, { set: `${TAG} White`, course: SECOND }, ["Round 2"]);
    const pressed = await whilePressed(() => setFlightTee(flight, mine), () => prisma.group.update({ where: { id: flight }, data: { teeId: theirs } }));
    expect(pressed).toEqual(refusedIn(says));
  });

  inAClub("the set is removed from its course while the flight is being put on it: said in words, and nothing is written", async () => {
    const t = await twoCourses();
    const flight = await flightOf(t, null);
    const blue = await teeOf(f.first, "Blue");
    const pressed = await whilePressed(() => setFlightTee(flight, blue), () => prisma.tee.delete({ where: { id: blue } }));
    expect(pressed).toEqual(refusedIn("Those tees aren't on this tournament's course."));
  });

  inAClub("another set at the same course is saved, and so is none, and then one at the second course", async () => {
    const t = await twoCourses();
    const flight = await flightOf(t, await teeOf(f.first, "Blue"));
    for (const teeId of [await teeOf(f.first, "White"), null, await teeOf(f.second, "White")]) {
      expect(await press(() => setFlightTee(flight, teeId))).toEqual(DONE);
      expect((await prisma.group.findUniqueOrThrow({ where: { id: flight } })).teeId).toBe(teeId);
    }
  });
});

describe("a course's card corrected", () => {
  const corrects = (more: Partial<Parameters<typeof saveClubCourse>[0]> = {}) =>
    saveClubCourse({ id: f.first, name: FIRST, city: "", pars: FOURTH_A_FIVE, yards: LENGTHS, strokeIndex: ONE_TO_18, ...more });

  inAClub("kept, at a tournament that has the course and not among its ticked ones: the round to play is still given the corrected card", async () => {
    const t = await tournament({ event: ownCourse(), rounds: [{}, {}] });
    await play(t);
    expect(await press(() => corrects({ played: "keep-history" }))).toEqual(DONE);
    expect([await roundReads(t, 1), await roundReads(t, 2)]).toEqual([[71, [22, 22]], [72, [21, 21]]]);
  });

  inAClub("kept, while its stroke index is taken away: the round to play is not sent to a course that has no card now", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first], rounds: [{}, {}] });
    await play(t);
    expect(await press(() => corrects({ strokeIndex: new Array(18).fill(0), played: "keep-history" }))).toEqual(DONE);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.rounds[1] } })).courseId).toBeNull();
    expect(await roundReads(t)).toEqual([71, [22, 22]]);
  });

  inAClub("one tournament's results are kept while another's first scores land: the card waits until those are asked about, and then both are kept", async () => {
    const other = await tournament({ event: ownCourse(), venues: [f.first] }, "other");
    const t = await tournament({ event: ownCourse(), venues: [f.first] });
    await play(t);
    const before = { courseId: f.first, customPars: "", customStrokeIndex: "", defaultTeeId: null };
    lands.ran = 0;
    lands.run = () => playElsewhere(other);
    const answer = await corrects({ played: "keep-history" });
    expect(lands.ran, "fixture: they landed").toBe(1);
    // Both are in the question again, by name, and neither is kept yet.
    expect(answer).toMatchObject({ ok: false, needsConfirm: true, cards: 4, events: [other.name, t.name], cannotKeep: { away: [], noCard: [] } });
    expect(await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { courseId: true, customPars: true, customStrokeIndex: true, defaultTeeId: true } }), "the first one is not kept yet").toEqual(before);
    expect(JSON.parse((await prisma.course.findUniqueOrThrow({ where: { id: f.first } })).pars), "the card is not written yet").toEqual(PAR_71);
    expect(await press(() => corrects({ played: "keep-history" }))).toEqual(DONE);
    expect([await roundReads(t), await roundReads(other)]).toEqual([[71, [22, 22]], [71, [22, 22]]]);
  });

  inAClub("the first scores land while its stroke index is being taken away: refused, for they would have nothing to be read against", async () => {
    const t = await tournament({ event: ownCourse(), venues: [f.first] });
    const { answer, written } = await whilePressed(() => corrects({ strokeIndex: new Array(18).fill(0), played: "rescore" }), () => play(t));
    expect({ ok: answer.ok, says: /would take away its pars or stroke index/.test(answer.error), written }).toEqual({ ok: false, says: true, written: [] });
    expect(await roundReads(t)).toEqual([71, [22, 22]]);
  });
});
