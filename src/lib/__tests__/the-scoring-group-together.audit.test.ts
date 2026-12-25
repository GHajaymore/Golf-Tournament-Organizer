import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { asShown } from "./as-shown";
import { endCorrectionOn, openCorrectionOn } from "./correction-fixture";

/**
 * THE SCORING AND PRIZE CHANGES, TOGETHER, ON REAL ROWS.
 *
 * Each change of this group has its own tests. These three walks cross them, pressed as the organizer presses them, because a
 * flight carries two things at once (its tees and its prize lines) and a match that kept its course is read by two changes
 * (its strokes and its result).
 *
 * The figures are worked by hand from the Rules of Handicapping, never from the app:
 *   6.1   Course Handicap = Index x Slope / 113 + (Course Rating - par)
 *   6.2   Playing Handicap = Course Handicap x allowance (100% here), rounded once
 *
 *   Course A, par 71: White 70.1 / 125, Red 67.0 / 113.   Course B, par 72: White 72.4 / 130.
 *
 *   Index   A White                        A Red                  B White
 *    5.0     5.531 - 0.9 =  4.631,  5       5.0 - 4 =  1           5.752 + 0.4 =  6.152,  6
 *    8.0     8.850 - 0.9 =  7.950,  8
 *   10.4    11.504 - 0.9 = 10.604, 11      10.4 - 4 =  6.4,  6    11.965 + 0.4 = 12.365, 12
 *   20.6    22.788 - 0.9 = 21.888, 22      20.6 - 4 = 16.6, 17    23.699 + 0.4 = 24.099, 24
 *   22.0    24.336 - 0.9 = 23.436, 23
 *   28.0    30.973 - 0.9 = 30.073, 30      28.0 - 4 = 24
 *   30.0                                   30.0 - 4 = 26
 *
 * Throwaway club, invented names, `@example.invalid`, deleted before and in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-scoring-group-together.audit.test.ts
 */

type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

const { saveClubCourse, setEventCourses, setEventDefaultTee, setFlightTee, setMatchCourse, setStageCourse } = await import("@/app/actions/courses");
const { addPrize, confirmMatch, publishToPlayers, regenGroups, renameGroup, saveMatchScorecard, saveScorecard, setPrizeWinner, setRoundClosed } = await import("@/app/actions/tournament");
const { setPlayerIndex } = await import("@/app/actions/player-index");
const { loadEventState, resultView } = await import("../services/tournament");
const { prizeAwardWhenNow, prizeFieldFor } = await import("../services/prize-field");
const { prizeOrder } = await import("../domain/prize-line");
const { clubToday } = await import("../domain/club-clock");

const prisma = new PrismaClient();
const TAG = "zz-scoregroup";
const ZONE = "UTC";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

// In the order a course is played: saveClubCourse refuses a card whose pars are sorted.
const PAR_71 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const PAR_72 = new Array<number>(18).fill(4);
const ONE_TO_18 = Array.from({ length: 18 }, (_, i) => i + 1);
const TURNED = [...ONE_TO_18].reverse();
const YARDS = new Array<number>(18).fill(380);
const total = (card: number[]) => card.reduce((a, b) => a + b, 0);

/** A card of eighteen holes that adds up to the gross given. */
const cardOf = (gross: number) => Array.from({ length: 18 }, (_, i) => Math.floor(gross / 18) + (i < gross % 18 ? 1 : 0));

const f = {} as { org: string; a: string; b: string; white: string; red: string };
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

const courseName = (name: string) => `${TAG} ${name} ${RUN}`;

async function courseAt(name: string, pars: number[], index: number[] = ONE_TO_18): Promise<string> {
  const { id } = await prisma.course.create({
    data: { organizationId: f.org, name: courseName(name), city: "", pars: JSON.stringify(pars), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(index) },
  });
  return id;
}
const teesAt = async (courseId: string, name: string, position: number, courseRating: number, slopeRating: number, par: number) =>
  (await prisma.tee.create({ data: { courseId, name: `${TAG} ${name}`, position, courseRating, slopeRating, par } })).id;

const clubDayFrom = (days: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};

const signIn = async (eventId: string) => {
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId, role: "admin", viewRole: "admin" };
};

const PRIZE_LINE = "Flight C — Best net";

/**
 * A net medal being set up: one round at each course named, everybody on A White but Flight C, which plays A Red, and
 * a prize for Flight C's best net. The flights are made by the press, from `rule`.
 */
async function medal(rounds: ("a" | "b")[], indexes: number[], rule: "divisions" | "manual") {
  made += 1;
  const { id: event } = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} medal ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced", teePolicy: "flight",
      dates: "Soon", startOn: clubDayFrom(7), endOn: clubDayFrom(6 + rounds.length), moneyMode: "none",
      course: courseName("home"), courseId: f.a, city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"),
    },
  });
  await signIn(event);
  expect(await setEventCourses([f.a, f.b])).toEqual({ ok: true });
  const stages: string[] = [];
  for (const [position, at] of rounds.entries()) {
    const { id } = await prisma.stage.create({
      data: {
        eventId: event, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100,
        playedOn: clubDayFrom(7 + position), nine: "full",
      },
    });
    expect(await setStageCourse(id, f[at])).toMatchObject({ ok: true });
    stages.push(id);
  }
  const players: Record<string, string> = {};
  for (const [i, handicap] of indexes.entries()) {
    const { id } = await prisma.player.create({
      data: {
        eventId: event, name: `${TAG} golfer ${i + 1}`, email: `${TAG}-${made}-${i + 1}-${RUN}@example.invalid`, seed: i + 1, status: "confirmed",
        handicap, handicapSource: "manual", gender: "M",
      },
    });
    players[handicap.toFixed(1)] = id;
  }
  expect(await setEventDefaultTee(f.white)).toEqual({ ok: true });
  expect(await regenGroups(rule, "count", 3)).toMatchObject({ ok: true });
  const t = { event, stages, players };
  const flightC = (await flights(t))[2];
  expect(await setFlightTee(flightC.id, f.red)).toEqual({ ok: true });
  expect(await addPrize(PRIZE_LINE, 50)).toEqual({ ok: true });
  return { ...t, flightC: flightC.id };
}
type Medal = { event: string; stages: string[]; players: Record<string, string> };

/** The flights in their places, with the indexes of who is in each. */
async function flights(t: Medal) {
  const rows = await prisma.group.findMany({ where: { eventId: t.event, isCarrier: false }, orderBy: { position: "asc" } });
  const field = await prisma.player.findMany({ where: { eventId: t.event }, orderBy: { handicap: "asc" } });
  return rows.map((g) => ({ id: g.id, name: g.name, teeId: g.teeId, indexes: field.filter((p) => p.groupId === g.id).map((p) => p.handicap) }));
}

const launch = async (t: Medal) => {
  const res = await publishToPlayers(t.event);
  expect(res, res.error).toMatchObject({ ok: true });
  expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event } })).status).toBe("live");
};

/** Strokes received in a round, by index. */
async function strokes(t: Medal, round: string, indexes: string[]) {
  const state = (await loadEventState(t.event))!;
  return Object.fromEntries(indexes.map((i) => [i, state.strokeHandicapFor(t.players[i], round)]));
}

/** What each player's round was kept at when its first card came in. */
async function kept(t: Medal, round: string, indexes: string[]) {
  const rows = await prisma.roundHandicap.findMany({ where: { stageId: round } });
  return Object.fromEntries(indexes.map((i) => [i, rows.find((r) => r.playerId === t.players[i])?.frozen ?? null]));
}

/** The winner list the organizer is shown for the tournament's one prize line. */
async function winnerList(t: Medal) {
  const { category } = await prisma.prize.findFirstOrThrow({ where: { eventId: t.event } });
  const state = (await loadEventState(t.event))!;
  return { category, list: prizeOrder(category, prizeFieldFor(state, await prizeAwardWhenNow(t.event))) };
}

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club", timeZone: ZONE } })).id;
  await prisma.user.create({ data: { email: EMAIL, name: `${TAG} secretary`, password: "x", emailVerifiedAt: new Date() } });
  f.a = await courseAt("home", PAR_71);
  f.white = await teesAt(f.a, "White", 0, 70.1, 125, 71);
  f.red = await teesAt(f.a, "Red", 1, 67.0, 113, 71);
  f.b = await courseAt("away", PAR_72);
  await teesAt(f.b, "White", 0, 72.4, 130, 72);
});

afterAll(async () => {
  session.current = null;
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("A. a flight renamed before the first card, over two courses", () => {
  /**
   *   P1 20.6  gross 88 and 96: 88 - 17 = 71, 96 - 24 = 72, total 143
   *   P2 10.4  gross 78 and 84: 78 -  6 = 72, 84 - 12 = 72, total 144
   *   P3  5.0  gross 74 and 76: 74 -  5 = 69, 76 -  6 = 70, total 139, and in another flight
   *
   * Refused: 150 each for P1 and P2 (Red's 17 and 6 used again at B: 71 + 79, 72 + 78), and 138 and 139 (the flight's
   * tees lost in the rename: 88 - 22 = 66, + 72; 78 - 11 = 67, + 72).
   */
  it("keeps its tees at home, plays the other course's set there, and its prize opens on its own best net", async () => {
    const t = await medal(["a", "b"], [5.0, 6.0, 7.0, 8.0, 10.4, 20.6], "divisions");
    const [r1, r2] = t.stages;
    expect((await flights(t)).map((g) => g.indexes), "fixture: the two highest are Flight C").toEqual([[5.0, 6.0], [7.0, 8.0], [10.4, 20.6]]);

    expect(await renameGroup(t.flightC, "Seniors")).toMatchObject({ ok: true });
    await launch(t);
    const [p1, p2, p3] = ["20.6", "10.4", "5.0"];
    const cards: [string, number, number][] = [[p1, 88, 96], [p2, 78, 84], [p3, 74, 76]];
    for (const [who, first, second] of cards) {
      expect(await saveScorecard(r1, t.players[who], cardOf(first))).toMatchObject({ ok: true });
      expect(await saveScorecard(r2, t.players[who], cardOf(second))).toMatchObject({ ok: true });
    }
    for (const round of t.stages) expect(await setRoundClosed(round, true, true)).toMatchObject({ ok: true });

    expect(await strokes(t, r1, [p1, p2, p3]), "Round 1: Seniors off A Red").toEqual({ "20.6": 17, "10.4": 6, "5.0": 5 });
    expect(await strokes(t, r2, [p1, p2, p3]), "Round 2: everybody off B White").toEqual({ "20.6": 24, "10.4": 12, "5.0": 6 });

    const rows = resultView((await loadEventState(t.event))!).strokeStandings;
    const totals = [p1, p2, p3].map((who) => {
      const row = rows.find((s) => s.player.id === t.players[who]);
      return [row?.gross, row?.net];
    });
    expect(totals, "gross and net over both rounds").toEqual([[184, 143], [162, 144], [150, 139]]);

    const { category, list } = await winnerList(t);
    expect(category).toBe("Seniors — Best net");
    expect(list.slice(0, 2).map((p) => [p.id, p.place]), "the Seniors' best net, not the field's").toEqual([[t.players[p1], 1], [t.players[p2], 2]]);
  });
});

describe("B. the flights made again after Round 1", () => {
  /**
   * Before: A = 5.0, 8.0 and B = 22.0, 28.0 off White; C = 20.6, 30.0 off Red. Round 1: 5, 8, 23, 30, 17, 26.
   * Made again, lowest Course Handicap first: 5, 8 | 17 (20.6), 23 (22.0) | 26 (30.0), 30 (28.0).
   *
   *   20.6  C to B   Round 1 stays 17   Round 3 off White: 21.888, 22
   *   28.0  B to C   Round 1 stays 30   Round 3 off Red:   24.0,   24
   *   30.0  stays C  Round 1 stays 26   Round 3 off Red:   26.0,   26
   */
  it("leaves the round played as it was, and the next one at the same course goes by the flight each is in now", async () => {
    const t = await medal(["a", "b", "a"], [5.0, 8.0, 22.0, 28.0, 20.6, 30.0], "manual");
    const [r1, , r3] = t.stages;
    const all = ["5.0", "8.0", "22.0", "28.0", "20.6", "30.0"];
    const played = { "5.0": 5, "8.0": 8, "22.0": 23, "28.0": 30, "20.6": 17, "30.0": 26 };
    expect((await flights(t)).map((g) => g.indexes), "fixture: the flights Round 1 is played in").toEqual([[5.0, 8.0], [22.0, 28.0], [20.6, 30.0]]);
    await launch(t);
    for (const who of all) expect(await saveScorecard(r1, t.players[who], cardOf(90))).toMatchObject({ ok: true });
    expect(await kept(t, r1, all), "fixture: Round 1 as it was played").toEqual(played);

    await openCorrectionOn(prisma, t.event, "flights");
    expect(await regenGroups("divisions", "count", 3), "asked first: there are cards in").toMatchObject({ ok: false, needsConfirm: true });
    expect(await regenGroups("divisions", "count", 3, true)).toMatchObject({ ok: true });
    await endCorrectionOn(prisma, t.event);

    const now = await flights(t);
    expect(now.map((g) => g.indexes)).toEqual([[5.0, 8.0], [20.6, 22.0], [28.0, 30.0]]);
    expect(now.map((g) => g.teeId), "the third place keeps its Red tees, and only it").toEqual([null, null, f.red]);

    expect(await kept(t, r1, all)).toEqual(played);
    expect(await strokes(t, r1, all), "Round 1 stands").toEqual(played);
    expect(await strokes(t, r3, ["20.6", "28.0", "30.0"]), "Round 3").toEqual({ "20.6": 22, "28.0": 24, "30.0": 26 });

    const { category, list } = await winnerList(t);
    expect(category, "the unwon line stays with the third place").toBe(PRIZE_LINE);
    expect(list.slice(0, 2).map((p) => p.id).sort(), "and opens on who is in it now").toEqual([t.players["28.0"], t.players["30.0"]].sort());
  });
});

describe("C. the card of the course a match kept is corrected, its prize given", () => {
  /**
   * Ann 20.6 and Ben 10.2 off 70.1 / 125, par 71: 22 and 10 (11.283 - 0.9 = 10.383), so Ann receives 12, on the holes of index 1 to 12.
   * Ann is 5 at every hole. Ben: 4 on 1-6, 3 on 7, 4 on 8-12, 5 on 13-16, 6 on 17 and 18.
   *
   *   index 1-18 (strokes on holes 1-12)    1-6 halved (4 v 4), 7 Ben (4 v 3), 8-12 halved, 13-16 halved (5 v 5),
   *                                         17 and 18 Ann (5 v 6): two holes to one, Ann 1 up
   *   index 18-1 (strokes on holes 7-18)    1-6 Ben (5 v 4), 7 Ben (4 v 3), 8-12 halved, so Ben is 7 up with 6 to
   *                                         play: 7 and 6 (Rule 3.2a(3)). On the cards 13-16 are Ann's (4 v 5) and 17 and 18 (4 v 6)
   *
   * Refused: still Ann 1 up (the match left out of the correction), and Ann 2 and 1 (today's index of 24.0 gives her
   * 26.549 - 0.9 = 25.649, 26, so 16 strokes).
   */
  const ANNS = new Array<number>(18).fill(5);
  const BENS = [4, 4, 4, 4, 4, 4, 3, 4, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6];
  const ANN_1_UP = ["H", "H", "H", "H", "H", "H", "B", "H", "H", "H", "H", "H", "H", "H", "H", "H", "A", "A"];
  const BEN_7_AND_6 = ["B", "B", "B", "B", "B", "B", "B", "H", "H", "H", "H", "H", "A", "A", "A", "A", "A", "A"];

  /** The result read off the holes by hand: won when more up than there are holes left. */
  function scoreline(holes: string[]): string {
    let up = 0;
    for (const [i, h] of holes.entries()) {
      up += h === "A" ? 1 : h === "B" ? -1 : 0;
      const left = holes.length - i - 1;
      if (Math.abs(up) > left) return `${up > 0 ? "Ann" : "Ben"} ${left === 0 ? `${Math.abs(up)} up` : `${Math.abs(up)} and ${left}`}`;
    }
    return "all square";
  }

  it("the result is worked again off the strokes of the day, waits to be signed, and the prize is taken back", async () => {
    // Its own two courses: this case writes over the first one's card.
    const first = await courseAt("links", PAR_71);
    await teesAt(first, "White", 0, 70.1, 125, 71);
    const second = await courseAt("park", PAR_72);
    await teesAt(second, "White", 0, 72.9, 131, 72);

    made += 1;
    const { id: event } = await prisma.event.create({
      data: {
        organizationId: f.org, name: `${TAG} outing ${made} ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "3 May 2031", course: "", city: "", address: "", regDeadline: "", capacity: 40, courseMode: "open", shareToken: randomBytes(10).toString("hex"),
      },
    });
    await signIn(event);
    expect(await setEventCourses([first])).toEqual({ ok: true });
    const { id: singles } = await prisma.stage.create({
      data: { eventId: event, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, playedOn: "2031-05-03", nine: "full" },
    });
    const { id: groupId } = await prisma.group.create({ data: { eventId: event, name: `${TAG} flight`, position: 0 } });
    const player = async (who: string, seed: number, handicap: number) =>
      (await prisma.player.create({ data: { eventId: event, name: `${TAG} ${who}`, email: `${TAG}-${who}-${RUN}@example.invalid`, seed, status: "confirmed", handicap } })).id;
    const [ann, ben, cal, dee] = [await player("ann", 1, 20.6), await player("ben", 2, 10.2), await player("cal", 3, 20.6), await player("dee", 4, 10.2)];
    const pair = async (round: number, playerAId: string, playerBId: string) =>
      (await prisma.match.create({ data: { eventId: event, stageId: singles, groupId, round, playerAId, playerBId, holes: "[]" } })).id;
    const [annBen, calDee] = [await pair(1, ann, ben), await pair(2, cal, dee)];
    const now = async () => {
      const row = await prisma.match.findUniqueOrThrow({ where: { id: annBen } });
      const state = (await loadEventState(event))!;
      const holes = JSON.parse(row.holes) as string[];
      return {
        strokes: [state.matchHandicapFor(ann, annBen), state.matchHandicapFor(ben, annBen)], holes, result: scoreline(holes),
        scoreStatus: row.scoreStatus, at: row.courseId, courseKept: row.courseKept,
      };
    };

    expect(await saveMatchScorecard(annBen, "A", ANNS)).toMatchObject({ ok: true });
    expect(await saveMatchScorecard(annBen, "B", BENS)).toMatchObject({ ok: true });
    expect(await confirmMatch(annBen, await asShown(annBen))).toMatchObject({ ok: true, status: "confirmed" });

    // The other pair play elsewhere, Ann's index goes up, the round is closed and she is given the prize.
    expect(await setMatchCourse(calDee, second)).toMatchObject({ ok: true });
    const raised = await setPlayerIndex(ann, { index: 24, kind: "18", expectedFrom: 20.6, expectedKind: "18", alsoMember: false, reason: "zz fixture: her index went up" });
    expect(raised, raised.error).toMatchObject({ ok: true });
    expect(await setRoundClosed(singles, true, true)).toMatchObject({ ok: true });
    expect(await addPrize("Winner", 50)).toEqual({ ok: true });
    const { id: prize } = await prisma.prize.findFirstOrThrow({ where: { eventId: event } });
    expect(await setPrizeWinner(prize, ann)).toEqual({ ok: true });
    expect(await now(), "fixture: the match stayed where it was played").toEqual({
      strokes: [22, 10], holes: ANN_1_UP, result: "Ann 1 up", scoreStatus: "confirmed", at: first, courseKept: true,
    });

    const saved = await saveClubCourse({ id: first, name: courseName("links"), city: "", pars: PAR_71, yards: YARDS, strokeIndex: TURNED, played: "rescore" });
    expect(saved, saved.error).toMatchObject({ ok: true });

    expect(await now()).toEqual({ strokes: [22, 10], holes: BEN_7_AND_6, result: "Ben 7 and 6", scoreStatus: "pending", at: first, courseKept: true });
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: prize } })).winnerId, "the prize waits to be given again").toBeNull();
    expect(await prisma.auditLog.count({ where: { eventId: event, action: "prize.confirm-again" } }), "and the record says so").toBeGreaterThan(0);
  });

  it("CONTROL: the hand's own reading of the two scorelines", () => {
    expect([scoreline(ANN_1_UP), scoreline(BEN_7_AND_6), total(ANNS), total(BENS)]).toEqual(["Ann 1 up", "Ben 7 and 6", 90, 79]);
  });
});
