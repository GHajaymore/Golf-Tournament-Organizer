import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (round E, the tees group), on real rows:
 *
 * n6 (QA's L3, 20 Dec, serious): "after new default tees, matches still to play get the wrong strokes". A round of
 * matches that KEEPS its course (Round 1 at the first course, the tournament now at the second) keeps the course and
 * not the tees. Matches are recorded hole by hole with no card, so nothing froze, and the tournament's tees may still be
 * changed (`setEventDefaultTee`: a round of matches does not refuse it). Choosing the second course's Yellow for Round 2
 * moves Round 1 off the White it is being played from to the first course's first set: the result stands, the strokes
 * shown for it change, and the matches still to play are given other strokes from those already played.
 * The Golf Product Lead, 22 Dec (golf-ruling-tees-round-e, 6): the press is TAKEN, for rounds not yet started; a round
 * that has started keeps its tees for every match in it, and the answer says so: "Saved: Yellow from Round 2. Round 1
 * keeps White, because it has started."
 *
 * n7 (the line-3 gap, PE 20 Dec): "a player whose flight has no usable tees gets 8 strokes, not 5, and nothing names
 * him". The tees a player had when the round was scored are not kept, so a reader that works his strokes again reads
 * today's flight. Here the reader is a match of the round that names its own course: it is worked again from the
 * index the round froze (`playersInMatch`), off today's tees. Dan was in a flight on Red when the round froze; his flight
 * then loses its tees (or he is put in one with none). The ruling of 20 Dec (golf-ruling-flights-made-again-then-course):
 * the strokes come from the tees each player had when the round was scored, and "a match of the round played at its own
 * course is priced from the same stored tees".
 *
 * By hand, Rules of Handicapping 6.1a, zz Ardmore's card, par 71, 100%:
 *                   White 70.1 / 125            Blue 73.5 / 139              Red 67.6 / 113    Yellow 68.2 / 118
 *   Abe 20.6        22.788 - 0.9 = 21.888, 22   25.340 + 2.5 = 27.840, 28
 *   Ben 10.2        11.283 - 0.9 = 10.383, 10   12.547 + 2.5 = 15.047, 15
 *   Cal 15.2        16.814 - 0.9 = 15.914, 16   18.697 + 2.5 = 21.197, 21                     15.873 - 2.8 = 13.073, 13
 *   Dan  8.1         8.960 - 0.9 =  8.060,  8   9.964 + 2.5 = 12.464, 12   8.1 - 3.4 = 4.7, 5
 *
 * Rows are this file's, under `zz-to-play`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/matches-still-to-play-keep-their-rounds-tees.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setEventDefaultTee, setFlightTee } = await import("@/app/actions/courses");
const { loadEventState } = await import("@/lib/services/tournament");
const { freezeRoundHandicaps, roundHandicapsFor } = await import("@/lib/services/round-handicap");

const prisma = new PrismaClient();
const TAG = "zz-to-play";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);

type Rating = { rating: number; slope: number };
const WHITE: Rating = { rating: 70.1, slope: 125 };
const BLUE: Rating = { rating: 73.5, slope: 139 };
const RED: Rating = { rating: 67.6, slope: 113 };
const YELLOW: Rating = { rating: 68.2, slope: 118 };
const off = (indexTenths: number, t: Rating) => byTheRule(indexTenths, Math.round(t.rating * 10), t.slope, CARD_PAR);

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/** A course with zz Ardmore's card and the sets given, in order of position. */
async function course(label: string, sets: Array<[string, Rating]>) {
  made += 1;
  const c = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${TAG} ${label} ${made}`, city: "",
      pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)),
    },
  });
  const id: Record<string, string> = {};
  for (const [position, [name, r]] of sets.entries()) {
    id[name] = (await prisma.tee.create({ data: { courseId: c.id, name, gender: "any", courseRating: r.rating, slopeRating: r.slope, par: CARD_PAR, position } })).id;
  }
  return { id: c.id, set: id };
}

async function event(over: Record<string, unknown>, venues: string[]) {
  made += 1;
  const e = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} matchplay ${made} ${RUN}`, status: "live", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), teePolicy: "own", ...over,
    },
  });
  for (const courseId of venues) await prisma.eventCourse.create({ data: { eventId: e.id, courseId } });
  await prisma.account.create({ data: { eventId: e.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: e.id, role: "admin", viewRole: "admin" };
  return e.id;
}

const golfer = (eventId: string, name: string, index: number, seed: number, groupId?: string) =>
  prisma.player.create({
    data: { eventId, name: `${TAG} ${name}`, email: `${TAG}-${name.toLowerCase()}-${made}-${RUN}@example.invalid`, seed, status: "confirmed", handicap: index, gender: "M", groupId },
  });
const matchRound = (eventId: string, position: number, courseId: string | null = null) =>
  prisma.stage.create({
    data: { eventId, position, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, courseId },
  });
const playsOff = async (eventId: string, playerId: string, matchId: string) => (await loadEventState(eventId))!.matchHandicapFor(playerId, matchId);
type Answer = Awaited<ReturnType<typeof setEventDefaultTee>>;
/** Every word of a press's answer but its error, whatever field the cure puts them in (a line, or one per round). */
function said(res: Answer): string {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const [key, value] of Object.entries(res)) if (key !== "error") walk(value);
  return out.join("\n");
}
/** The tees press TAKEN (the Golf Product Lead, 22 Dec, 6): saved, and the tournament's set is now the one pressed. */
async function taken(eventId: string, res: Answer, teeId: string) {
  expect(res, res.error).toMatchObject({ ok: true });
  expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { defaultTeeId: true } })).defaultTeeId).toBe(teeId);
}
/** The ruled answer: "Saved: Yellow from Round 2. Round 1 keeps White, because it has started." */
function saysRoundOneKeepsWhite(res: Answer, newSet: string) {
  const words = said(res);
  expect(words, "the answer says the new set and the round it starts from").toContain(`Saved: ${newSet} from Round 2.`);
  expect(words, "the answer names Round 1 and the White it keeps").toContain("Round 1 keeps White, because it has started.");
}

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the figures, worked by hand", () => {
  it("each row of the table above", () => {
    expect(CARD_PAR).toBe(71);
    expect([206, 102, 152, 81].map((i) => off(i, WHITE))).toEqual([22, 10, 16, 8]);
    expect([206, 102, 152, 81].map((i) => off(i, BLUE))).toEqual([28, 15, 21, 12]);
    expect([off(81, RED), off(152, YELLOW)]).toEqual([5, 13]);
    // The absolute row, in decimals: 8.1 x 113 / 113 + (67.6 - 71) = 4.7.
    expect(Math.abs((8.1 * 113) / 113 + (67.6 - 71) - 4.7)).toBeLessThan(0.001);
  });
});

describe("n6: new tournament tees do not reach a round of matches already under way", () => {
  /**
   * Round 1, matches, keeps the first course (Blue first, White second); the tournament's course is now the second
   * (Yellow), and its tees are the first course's White, chosen when Round 1 began. Abe beat Ben on the 18th, tapped
   * hole by hole with no card. Cal and Dan are still to play. Round 2, a medal, names no course: the second.
   */
  async function underWay() {
    const first = await course("first links", [["Blue", BLUE], ["White", WHITE]]);
    const second = await course("second links", [["Yellow", YELLOW]]);
    const e = await event({ courseId: second.id, defaultTeeId: first.set.White }, [first.id, second.id]);
    const one = await matchRound(e, 0, first.id);
    const two = await prisma.stage.create({
      data: { eventId: e, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
    });
    const flight = await prisma.group.create({ data: { eventId: e, name: `${TAG} flight`, position: 0 } });
    const [abe, ben, cal, dan] = [await golfer(e, "Abe", 20.6, 1), await golfer(e, "Ben", 10.2, 2), await golfer(e, "Cal", 15.2, 3), await golfer(e, "Dan", 8.1, 4)];
    const played = await prisma.match.create({
      data: { eventId: e, stageId: one.id, groupId: flight.id, round: 1, playerAId: abe.id, playerBId: ben.id, holes: JSON.stringify(["A", ...new Array(17).fill("H")]) },
    });
    const toPlay = await prisma.match.create({ data: { eventId: e, stageId: one.id, groupId: flight.id, round: 1, playerAId: cal.id, playerBId: dan.id, holes: "[]" } });
    return { e, second, two: two.id, played, toPlay, abe: abe.id, ben: ben.id, cal: cal.id, dan: dan.id };
  }
  const roundOne = async (r: Awaited<ReturnType<typeof underWay>>) => [
    await playsOff(r.e, r.cal, r.toPlay.id),
    await playsOff(r.e, r.dan, r.toPlay.id),
    await playsOff(r.e, r.abe, r.played.id),
    await playsOff(r.e, r.ben, r.played.id),
  ];
  const OFF_WHITE = [off(152, WHITE), off(81, WHITE), off(206, WHITE), off(102, WHITE)];

  it("CONTROL: before the press, Round 1 is played off White: Cal 16, Dan 8, Abe 22, Ben 10", async () => {
    const r = await underWay();
    expect(await roundOne(r)).toEqual(OFF_WHITE);
  });

  it("the second course's Yellow chosen for the tournament: taken, and the match still to play stays off White, Cal 16 and Dan 8 (it was 21 and 12, off Blue)", async () => {
    const r = await underWay();
    const res = await setEventDefaultTee(r.second.set.Yellow);
    await taken(r.e, res, r.second.set.Yellow);
    const [cal, dan] = await roundOne(r);
    expect([cal, dan]).toEqual([off(152, WHITE), off(81, WHITE)]);
    saysRoundOneKeepsWhite(res, "Yellow");
  });

  it("and the match already played still shows the strokes it was played off, Abe 22 and Ben 10, with its result as it was", async () => {
    const r = await underWay();
    const res = await setEventDefaultTee(r.second.set.Yellow);
    await taken(r.e, res, r.second.set.Yellow);
    const [, , abe, ben] = await roundOne(r);
    expect([abe, ben]).toEqual([off(206, WHITE), off(102, WHITE)]);
    expect((await prisma.match.findUniqueOrThrow({ where: { id: r.played.id }, select: { holes: true } })).holes).toBe(r.played.holes);
    saysRoundOneKeepsWhite(res, "Yellow");
  });

  it("Round 2, at the second course, is off its Yellow once the press is taken: Cal 13, and the answer says Round 1 keeps White", async () => {
    const r = await underWay();
    const res = await setEventDefaultTee(r.second.set.Yellow);
    await taken(r.e, res, r.second.set.Yellow);
    expect((await loadEventState(r.e))!.strokeHandicapFor(r.cal, r.two)).toBe(off(152, YELLOW));
    saysRoundOneKeepsWhite(res, "Yellow");
  });

  /**
   * N6e, the harder case (the Golf Product Lead, 22 Dec, 6): ONE course, so the new set IS at the round's course. Round 1
   * of matches, on the tournament's White, is under way (Abe beat Ben, hole by hole, no card); Cal and Dan still to play.
   * The tournament's tees changed to Blue: every match of Round 1 keeps White; Round 2, not started, takes Blue.
   */
  it("one course, the tournament's tees changed to Blue with Round 1 under way: Round 1 keeps White (16, 8, 22, 10); Round 2 takes Blue (Cal 21, Dan 12)", async () => {
    const ardmore = await course("one links", [["White", WHITE], ["Blue", BLUE]]);
    const e = await event({ courseId: ardmore.id, defaultTeeId: ardmore.set.White }, [ardmore.id]);
    const one = await matchRound(e, 0);
    const two = await prisma.stage.create({
      data: { eventId: e, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
    });
    const flight = await prisma.group.create({ data: { eventId: e, name: `${TAG} flight`, position: 0 } });
    const [abe, ben, cal, dan] = [await golfer(e, "Abe", 20.6, 1), await golfer(e, "Ben", 10.2, 2), await golfer(e, "Cal", 15.2, 3), await golfer(e, "Dan", 8.1, 4)];
    const played = await prisma.match.create({
      data: { eventId: e, stageId: one.id, groupId: flight.id, round: 1, playerAId: abe.id, playerBId: ben.id, holes: JSON.stringify(["A", ...new Array(17).fill("H")]) },
    });
    const toPlay = await prisma.match.create({ data: { eventId: e, stageId: one.id, groupId: flight.id, round: 1, playerAId: cal.id, playerBId: dan.id, holes: "[]" } });
    const roundOneNow = async () => [
      await playsOff(e, cal.id, toPlay.id),
      await playsOff(e, dan.id, toPlay.id),
      await playsOff(e, abe.id, played.id),
      await playsOff(e, ben.id, played.id),
    ];
    const KEPT = [off(152, WHITE), off(81, WHITE), off(206, WHITE), off(102, WHITE)];
    expect(await roundOneNow(), "the fixture: Round 1 off White before the press").toEqual(KEPT);
    const res = await setEventDefaultTee(ardmore.set.Blue);
    await taken(e, res, ardmore.set.Blue);
    expect(await roundOneNow(), "Round 1 moved to Blue (21, 12, 28, 15) while under way").toEqual(KEPT);
    const state = (await loadEventState(e))!;
    expect([state.strokeHandicapFor(cal.id, two.id), state.strokeHandicapFor(dan.id, two.id)]).toEqual([off(152, BLUE), off(81, BLUE)]);
    saysRoundOneKeepsWhite(res, "Blue");
  });

  /**
   * N6f, the same question in stroke play (second read of the ruling, 22 Dec, correction 3): in a medal the whole field
   * plays one course set-up, so a round under way keeps its tees for the players still to come in, not only for the
   * cards already returned. ONE course, Round 1 a medal on the tournament's White; Cal's card is in, Dan is still out;
   * the tournament's tees are then set to Blue. By hand (6.1a, par 71, 100%):
   *   Dan 8.1 off White 70.1 / 125: 8.1 x 125 = 1012.5; / 113 = 8.960; - 0.9 = 8.060  ->  8 (what he keeps)
   *   Dan 8.1 off Blue  73.5 / 139: 8.1 x 139 = 1125.9; / 113 = 9.964; + 2.5 = 12.464 ->  12 (the wrong answer)
   * The press may be taken (then the answer says Round 1 keeps White) or refused (then the refusal names Round 1 and
   * the tournament stays on White); either way Dan plays 8, before and after his own card comes in.
   */
  it("a medal under way, Cal's card in, the tournament's tees set to Blue: Dan, still out, keeps 8 off White (not 12 off Blue), and the answer names Round 1", async () => {
    const ardmore = await course("medal links", [["White", WHITE], ["Blue", BLUE]]);
    const e = await event({ courseId: ardmore.id, defaultTeeId: ardmore.set.White }, [ardmore.id]);
    const one = await prisma.stage.create({
      data: { eventId: e, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
    });
    const [cal, dan] = [await golfer(e, "Cal", 15.2, 1), await golfer(e, "Dan", 8.1, 2)];
    /** A card returned, and the round frozen at it, as the save door does. */
    const cardIn = async (playerId: string) => {
      await prisma.scorecard.create({ data: { eventId: e, stageId: one.id, playerId, strokes: JSON.stringify(new Array(18).fill(5)) } });
      await freezeRoundHandicaps(e, one.id);
    };
    const roundOneNow = async () => {
      const state = (await loadEventState(e))!;
      return [state.strokeHandicapFor(cal.id, one.id), state.strokeHandicapFor(dan.id, one.id)];
    };
    const KEPT = [off(152, WHITE), off(81, WHITE)];
    await cardIn(cal.id);
    expect(await roundOneNow(), "the fixture: Round 1 off White, Cal's card in (16), Dan still out (8)").toEqual(KEPT);
    const res = await setEventDefaultTee(ardmore.set.Blue);
    const tournamentTees = (await prisma.event.findUniqueOrThrow({ where: { id: e }, select: { defaultTeeId: true } })).defaultTeeId;
    if (res.ok) {
      expect(tournamentTees, "the press was answered ok but the tournament's tees did not change").toBe(ardmore.set.Blue);
      expect(said(res), "the press was taken in silence: nothing says Round 1 keeps White").toContain("Round 1 keeps White, because it has started.");
    } else {
      expect(tournamentTees, "the press was refused but the tournament's tees changed").toBe(ardmore.set.White);
      expect(res.error ?? "", "the refusal does not name the round under way").toContain("Round 1");
    }
    expect(await roundOneNow(), `Round 1 moved off White while under way: Dan, still out, given ${off(81, BLUE)} off Blue`).toEqual(KEPT);
    await cardIn(dan.id);
    expect(await roundOneNow(), "Dan's own card, in after the press, was priced off other tees than Cal's").toEqual(KEPT);
  });
});

describe("n7: a match worked again from the frozen index is priced off the tees the player had when the round froze", () => {
  /**
   * One course, zz Ardmore: White, Yellow, Red. The tournament's tees White. Flight A on Red holds Dan 8.1 and Eli 15.2;
   * flight C has no tees. Round 2 is matches; Dan v Eli names zz Ardmore as its course, as a pair says where it played.
   * The round froze at its first card (the save door freezes it), with Dan on Red: 5.
   */
  async function frozenOnRed() {
    const ardmore = await course("ardmore", [["White", WHITE], ["Yellow", YELLOW], ["Red", RED]]);
    const e = await event({ courseId: ardmore.id, defaultTeeId: ardmore.set.White }, [ardmore.id]);
    const round = await matchRound(e, 0);
    const flightA = await prisma.group.create({ data: { eventId: e, name: `${TAG} flight A`, position: 0, teeId: ardmore.set.Red } });
    const flightB = await prisma.group.create({ data: { eventId: e, name: `${TAG} flight B`, position: 1, teeId: ardmore.set.Red } });
    const flightC = await prisma.group.create({ data: { eventId: e, name: `${TAG} flight C`, position: 2 } });
    const dan = await golfer(e, "Dan", 8.1, 1, flightA.id);
    const eli = await golfer(e, "Eli", 15.2, 2, flightA.id);
    const m = await prisma.match.create({
      data: { eventId: e, stageId: round.id, groupId: flightA.id, round: 1, playerAId: dan.id, playerBId: eli.id, holes: "[]", courseId: ardmore.id },
    });
    await freezeRoundHandicaps(e, round.id);
    return { e, round: round.id, flightA: flightA.id, flightB: flightB.id, flightC: flightC.id, dan: dan.id, match: m.id };
  }
  const RIGHT = off(81, RED);

  it("CONTROL: nothing changed since the round froze: Dan plays the match off Red, 5", async () => {
    const r = await frozenOnRed();
    expect(await playsOff(r.e, r.dan, r.match)).toBe(RIGHT);
  });

  it("his flight's tees taken off after the round froze: still 5 off Red (it was 8, off the tournament's White)", async () => {
    const r = await frozenOnRed();
    // TAKEN (the Golf Product Lead, 22 Dec, 4): a flight's tees for later rounds is a normal change. The match he is
    // still to play is priced off the Red he had when the round froze.
    const res = await setFlightTee(r.flightA, null);
    expect(res, res.error).toMatchObject({ ok: true });
    expect((await prisma.group.findUniqueOrThrow({ where: { id: r.flightA }, select: { teeId: true } })).teeId).toBeNull();
    expect(await playsOff(r.e, r.dan, r.match)).toBe(RIGHT);
  });

  it("put in a flight with no tees after the round froze (flights made again): still 5 off Red (it was 8)", async () => {
    const r = await frozenOnRed();
    await prisma.player.update({ where: { id: r.dan }, data: { groupId: r.flightC } });
    expect(await playsOff(r.e, r.dan, r.match)).toBe(RIGHT);
  });

  it("CONTROL: put in another flight on the same Red: 5", async () => {
    const r = await frozenOnRed();
    await prisma.player.update({ where: { id: r.dan }, data: { groupId: r.flightB } });
    expect(await playsOff(r.e, r.dan, r.match)).toBe(RIGHT);
  });

  it("CONTROL: the round's own list keeps the 5 it froze, whatever his flight is now", async () => {
    const r = await frozenOnRed();
    await prisma.player.update({ where: { id: r.dan }, data: { groupId: r.flightC } });
    expect((await roundHandicapsFor(r.e, r.round)).find((x) => x.playerId === r.dan)?.handicap).toBe(RIGHT);
  });
});
