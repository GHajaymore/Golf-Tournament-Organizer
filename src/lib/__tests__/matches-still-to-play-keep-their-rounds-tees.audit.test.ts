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
 *   Eve 12.4        13.717 - 0.9 = 12.817, 13   15.253 + 2.5 = 17.753, 18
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
const { addSignup } = await import("@/app/actions/tournament");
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
/** The answer's words as one line (a cure may hand them back as one string or one per round). */
const asOneLine = (res: Answer) => said(res).replace(/\s+/g, " ").trim();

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
    expect([off(124, WHITE), off(124, BLUE)]).toEqual([13, 18]);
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

});

/**
 * N6f-N6i, the same question in stroke play (the Golf Product Lead, 22 Dec, "N6f and 4(a)"): the press is TAKEN, as
 * for matches. A medal round that has started (one card in is enough) keeps the tees it started with for the WHOLE
 * field: cards in, players still out, and anybody let into that round afterwards; a round not yet started takes the new
 * set. The words: "Saved: Blue from Round 2. Round 1 keeps White, because it has started."; with no round still to
 * start, "Saved: Blue, for any round added later. Round 1 keeps White, because it has started."
 *
 * ONE course (White pos 0, Blue pos 1), the tournament on White; Round 1 a medal, Cal's card in (the round frozen at it,
 * as the save door does), Dan still out; Round 2 a medal not started, or none. By hand (6.1a, par 71, 100%):
 *   Cal 15.2  White 70.1 / 125: 15.2 x 125 = 1900.0; / 113 = 16.814; - 0.9 = 15.914 -> 16
 *             Blue  73.5 / 139: 15.2 x 139 = 2112.8; / 113 = 18.697; + 2.5 = 21.197 -> 21
 *   Dan  8.1  White: 8.1 x 125 = 1012.5; / 113 = 8.960; - 0.9 = 8.060 -> 8     Blue: 8.1 x 139 = 1125.9; / 113 = 9.964; + 2.5 = 12.464 -> 12
 *   Eve 12.4  White: 12.4 x 125 = 1550.0; / 113 = 13.717; - 0.9 = 12.817 -> 13  Blue: 12.4 x 139 = 1723.6; / 113 = 15.253; + 2.5 = 17.753 -> 18
 * No figure is within 0.05 of a half.
 *
 * Main REFUSES this press (`field-tees` on a scored round of cards, `round-change.ts`: "Round 1's handicaps were frozen
 * off its tees at its first card..."), so every row here is RED on main at "taken". The ruling opens it only together
 * with the round keeping its tees; opened without that, Eve (let in after the first card, so not in the freeze) goes 18.
 */
describe("n6 in stroke play: a medal round under way keeps its tees for the whole field", () => {
  const KEPT = [off(152, WHITE), off(81, WHITE)];

  async function medalUnderWay(roundTwo: boolean) {
    const ardmore = await course("medal links", [["White", WHITE], ["Blue", BLUE]]);
    const e = await event({ courseId: ardmore.id, defaultTeeId: ardmore.set.White }, [ardmore.id]);
    const medalRound = (position: number) =>
      prisma.stage.create({
        data: { eventId: e, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
      });
    const one = await medalRound(0);
    const two = roundTwo ? await medalRound(1) : null;
    const [cal, dan] = [await golfer(e, "Cal", 15.2, 1), await golfer(e, "Dan", 8.1, 2)];
    /** A card returned, and the round frozen at it, as the save door does. */
    const cardIn = async (playerId: string) => {
      await prisma.scorecard.create({ data: { eventId: e, stageId: one.id, playerId, strokes: JSON.stringify(new Array(18).fill(5)) } });
      await freezeRoundHandicaps(e, one.id);
    };
    const strokes = async (playerId: string, stageId: string) => (await loadEventState(e))!.strokeHandicapFor(playerId, stageId);
    const roundOneNow = async () => [await strokes(cal.id, one.id), await strokes(dan.id, one.id)];
    await cardIn(cal.id);
    expect(await roundOneNow(), "the fixture: Round 1 off White, Cal's card in (16), Dan still out (8)").toEqual(KEPT);
    return { e, blue: ardmore.set.Blue, one: one.id, two: two?.id ?? "", cal: cal.id, dan: dan.id, cardIn, strokes, roundOneNow };
  }

  it("N6f: Cal's card in, Dan out, the tournament's tees set to Blue: taken, 'Saved: Blue from Round 2. Round 1 keeps White, because it has started.'; Cal 16 and Dan 8 off White, before and after Dan's card (never 12 off Blue)", async () => {
    const m = await medalUnderWay(true);
    const res = await setEventDefaultTee(m.blue);
    await taken(m.e, res, m.blue);
    expect(asOneLine(res), "the answer does not say what the press did and what Round 1 keeps").toContain(
      "Saved: Blue from Round 2. Round 1 keeps White, because it has started.",
    );
    expect(await m.roundOneNow(), `Round 1 moved off White while under way: Dan, still out, given ${off(81, BLUE)} off Blue`).toEqual(KEPT);
    await m.cardIn(m.dan);
    expect(await m.roundOneNow(), "Dan's own card, in after the press, was priced off other tees than Cal's").toEqual(KEPT);
  });

  it("N6g: Eve 12.4, let into Round 1 after the press (Registration's Add, a walk-in while the round is in play): 13 off White, before and after her card (never 18 off Blue)", async () => {
    const m = await medalUnderWay(true);
    const res = await setEventDefaultTee(m.blue);
    await taken(m.e, res, m.blue);
    const email = `${TAG}-eve-${made}-${RUN}@example.invalid`;
    const entry = await addSignup({ name: `${TAG} Eve`, email, handicap: 12.4 });
    expect(entry.ok, entry.error).toBe(true);
    const eve = await prisma.player.findFirstOrThrow({ where: { eventId: m.e, email }, select: { id: true, status: true } });
    expect(eve.status, "the fixture: Eve is in the field").toBe("confirmed");
    expect(await m.strokes(eve.id, m.one), `Eve, let in after the press, priced off Blue (${off(124, BLUE)}), not the White Round 1 keeps`).toBe(off(124, WHITE));
    await m.cardIn(eve.id);
    expect(await m.strokes(eve.id, m.one), "Eve's own card froze her off other tees than the field's").toBe(off(124, WHITE));
    expect(await m.roundOneNow(), "Cal and Dan moved off White").toEqual(KEPT);
  });

  it("N6h: Round 2, a medal not yet started, takes Blue from the same press: Cal 21, Dan 12 (they were 16 and 8 off White)", async () => {
    const m = await medalUnderWay(true);
    expect([await m.strokes(m.cal, m.two), await m.strokes(m.dan, m.two)], "the fixture: Round 2 off White before the press").toEqual(KEPT);
    const res = await setEventDefaultTee(m.blue);
    await taken(m.e, res, m.blue);
    expect([await m.strokes(m.cal, m.two), await m.strokes(m.dan, m.two)], "Round 2, not started, was held at White").toEqual([off(152, BLUE), off(81, BLUE)]);
  });

  it("N6i: ONE round, a medal, Cal's card in, the tournament's tees set to Blue: taken; Cal 16, Dan 8; the answer is 'Saved: Blue, for any round added later. Round 1 keeps White, because it has started.', never 'from Round'", async () => {
    const m = await medalUnderWay(false);
    const res = await setEventDefaultTee(m.blue);
    await taken(m.e, res, m.blue);
    const words = asOneLine(res);
    expect(words, "the answer does not say what Blue is for when no round is left to start").toContain(
      "Saved: Blue, for any round added later. Round 1 keeps White, because it has started.",
    );
    expect(words.split("Saved:").length - 1, "the answer says Saved more than once").toBe(1);
    expect(words, "the answer names a round Blue starts from, and there is none").not.toContain("from Round");
    expect(await m.roundOneNow(), `Round 1 moved off White: Cal ${off(152, BLUE)}, Dan ${off(81, BLUE)} off Blue`).toEqual(KEPT);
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
