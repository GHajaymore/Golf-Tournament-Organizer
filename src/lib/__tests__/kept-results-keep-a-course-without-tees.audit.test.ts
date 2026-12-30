import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { signedInNow } from "../../../scripts/session-cookie.mjs";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (round E, the tees group): D19-29-FOR-21 "29 strokes given instead of 21 after a
 * course change", on real rows, through the presses a secretary makes.
 *
 * The tournament's own course has a card and NO tees (typed into the library that way). A second course, with tees, is
 * ticked. The first course's card is corrected and "Keep those results" pressed: the old card is copied onto the
 * tournament and its link to the course is cut. A round that names no course then has no course its tees can be looked
 * for at, and the second course's sets come through (`teeForPlay` with no course lets any set by): the set somebody
 * chose there, or its first rated one. Priced against the first course's par 71, which is not where they are.
 * Found by the Principal Engineer, 19 Dec (pe-review-course-corrections, 2(a)), with a second door needing no scores: a
 * typed card, its only course without tees, a second course with tees ticked (`roundsKeepTheOnlyCourse` keeps "the set in
 * use", and there is none).
 *
 * THE RIGHT ANSWER: the round is played on the first course's card, at the first course, and the club holds no rating
 * for it. With no Course Rating and Slope there is nothing to convert with, so the Handicap Index is played as it is
 * (Rules of Handicapping 6.1 needs both; the app's rule, docs/claude/handicaps-and-tees.md, "a course with no rated set
 * gives the Handicap Index unconverted"): 20.6 at 100% is 21. The wrong answers, by hand on the card's par 71:
 *   off the second course's Blue  74.9 / 137: 2822.2 / 113 = 24.975; + 3.9 = 28.875  ->  29
 *   off the second course's White 72.9 / 131: 2698.6 / 113 = 23.881; + 1.9 = 25.781  ->  26
 * The second course's sets are par 72 (its own card), not 71: the app prices them against the card's par 71 (GP-1a),
 * which gives 29 and 26. Against the sets' own par 72 they would be 28 (27.875) and 25 (24.781): a red printing 28 or
 * 25 is the same fault, not a new one.
 *
 * And the member's record: a round at a course with no rating is counted out (Rule 5.1 needs the rating of the tees
 * played), as `unrated-tee`, the reason the panel names. After the press it was rated off the Blue at a course nobody
 * played: a 90 is 113 / 137 x (90 - 74.9) = 12.45, 12.5.
 *
 * K6-K13, A SET CHOSEN AFTER "NO SET" WAS KEPT (the Principal Engineer's review of #1892, 23 Dec, item 1, SERIOUS; item 2).
 * The cure marks a tournament that keeps no set (`defaultTeeKept` with no `defaultTeeId`), and choosing a set on Event
 * details wrote `{ defaultTeeId: <set>, defaultTeeKept: false }`: the mark was gone, a round naming no course was given every
 * set again, and 20.6 was 29 for 21 once more. The Golf Product Lead, 23 Dec ("Keeps no set"): Rules of Handicapping 6.1, a
 * Course Handicap comes from the tees of the round played, so such a tournament has no "tournament's tees"; tees belong to
 * each round, at that round's own course, and THE MARK IS NEVER CLEARED BY CHOOSING A SET. Choosing Blue at the second course
 * puts it on every round there that has not started and has no tees of its own:
 *   "Saved: Blue for Round 2 at zz Second Links. Round 1 stays on the Handicap Index, because its course has no tees."
 * and a round there that has started keeps its own ("Round 2 keeps White, because it has started."). Where no round can take
 * it, nothing is saved:
 *   "No round is played at zz Second Links yet, so there is nothing to put on Blue. Name the course on a round first, on Rounds & formats."
 * A round AT the second course is scored on the second course's own card, par 72 (`courseForMatch`: the round's course
 * first), so its figures are worked on 72: off Blue 2822.2 / 113 = 24.975; + 2.9 = 27.875 -> 28; off White 2698.6 / 113 =
 * 23.881; + 0.9 = 24.781 -> 25. (The ruling's K11 says "26 on par 71"; a round that names the second course is not on the
 * card's par 71, so 25 is the figure here, and the row asserts that it does not move.)
 * Item 2, the roster (flights, registration, flights made by handicap): none from any set, the Handicap Index as it is.
 * Asserted through the one roster reader a door reaches, flights made by handicap (Divisions, two flights). They are cut on the
 * exact figure (since 22 Dec), and a whole field moved to one set keeps its order, so one of them names a set of his own: Yan,
 * 16.0, on Blue, is 22.298 on Blue's own card wherever the others are. The golfer's 20.6 is below that on the index and above it
 * off either set (24.781, 27.875), so the flights show which he was drawn on.
 *
 * K15-K17, THE PRINCIPAL ENGINEER'S SECOND READ OF #1892's CURE (23 Dec, C1 SERIOUS, C2, C3), written by somebody other than
 * the builder. K15: another door still wiped the mark. The course with no tees unticked once nothing names it, the tournament
 * has one venue (the second course) and a card of its own; ANY other course then arriving (ticked, a round named there, a match
 * named there) asks `keepTheSetInUse` to keep "the set in use" at the second course, and it wrote its first set, White, over
 * the mark. A round naming no course was then given White again: 20.6 x 131 / 113 = 23.881; + (72.9 - 71) = 25.781 -> 26,
 * where the index as it is, 21, is right; and the member's record took White's course as where the round was played and rated
 * it: (90 - 72.9) x 113 / 131 = 14.75, a permanent differential for a round at a course with no rating (Rule 5.1). K16: the
 * answer names only the rounds the set is written on (a round that NAMES the course; the write is by `Stage.courseId`). K17: a
 * started round on tees an earlier press wrote is said to keep them "because it has started" (section 6: started wins).
 *
 * F-A1, F-A2: A DRAFT THAT KEEPS NO SET, ON A TYPED CARD, IS PUBLISHED (the Principal Engineer's F-A, SERIOUS, 23 Dec; written before
 * the cure, which lands in #1892's join onto #1881). Their own block at the end of the file says what each proves. F-A3, the same
 * cure's other half: where such a draft DOES owe tees (a round naming a rated course), they are asked of that round on Rounds &
 * formats, never of the tournament on Event details.
 *
 * Rows are this file's, under `zz-kept-no-tees`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/kept-results-keep-a-course-without-tees.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
/**
 * The desk's session, set by `weekend`. Where `current` is null, `read` answers instead: K15d's player, signed in by a cookie
 * (`signedInNow`) and read by the app's own `getSession`.
 */
const session: { current: Session | null; read: (() => Promise<Session | null>) | null } = { current: null, read: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current ?? (session.read ? await session.read() : null), setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));

const { nameMatchVenue, saveClubCourse, setEventCourses, setEventDefaultTee, setMatchCourse, setPlayerTee, setStageCourse } = await import("@/app/actions/courses");
const { addStage, publishToPlayers, regenGroups, setTournamentDates } = await import("@/app/actions/tournament");
const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { setStageAllowance } = await import("@/app/actions/teams");
const { setupRailFor, tournamentStatusNow } = await import("@/lib/services/tournament-status");
const { markOf: fieldMarkOf } = await import("@/lib/domain/setup-field");
const { clubToday } = await import("@/lib/domain/club-clock");
const { loadEventState } = await import("@/lib/services/tournament");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");
const { memberHandicapRecord } = await import("@/lib/services/handicap-record");
const { playedFromDoor } = await import("@/lib/services/tees-in-use");

const prisma = new PrismaClient();
const TAG = "zz-kept-no-tees";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

/** The first course's card, zz Ardmore's: par 71. */
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);
/** The card put right: holes 1 and 2 swapped, the same par 71. It scores differently and moves no Course Handicap. */
const CORRECTED = [5, 4, ...PARS.slice(2)];
const YARDS = new Array<number>(18).fill(380);
/** The second course's own card, par 72. */
const PAR_72 = new Array<number>(18).fill(4);

const BARE_INDEX = 21;
const OFF_THEIR_BLUE = byTheRule(206, 749, 137, CARD_PAR);
const OFF_THEIR_WHITE = byTheRule(206, 729, 131, CARD_PAR);
/** A round AT the second course, on its own card, par 72. */
const SECOND_PAR = PAR_72.reduce((a, b) => a + b, 0);
const BLUE_THERE = byTheRule(206, 749, 137, SECOND_PAR);
const WHITE_THERE = byTheRule(206, 729, 131, SECOND_PAR);

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface Made {
  event: string;
  first: string;
  firstName: string;
  second: string;
  secondName: string;
  white: string;
  blue: string;
  one: string;
  two: string;
  /** A third round, where asked for (`third`). */
  three: string | null;
  player: string;
  /** Where Round 1 is a round of matches: the golfer's match, still to play, against Dan (10.2). */
  pair: { match: string; dan: string } | null;
}

/**
 * The first course with a card and no tees; the second with White 72.9 / 131 first and Blue 74.9 / 137 second. A
 * two-round medal, the golfer 20.6. `typedCard`: the tournament has the first course's card typed onto it and names no
 * course (the second door); otherwise the first course is the tournament's own. `roundOne: "matches"`: Round 1 is a round of
 * matches instead, Abe beat Ben on the 18th (hole by hole, no card), and the golfer and Dan are still to play. `third`: a
 * third round, a medal, naming no course until a test names one.
 */
async function weekend(over: { typedCard?: boolean; roundOne?: "medal" | "matches"; third?: boolean } = {}): Promise<Made> {
  made += 1;
  const firstName = `${TAG} first links ${made}`;
  const first = await prisma.course.create({
    data: { organizationId: f.org, name: firstName, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
  const secondName = `${TAG} second links ${made}`;
  const second = await prisma.course.create({
    data: {
      organizationId: f.org, name: secondName, city: "",
      pars: JSON.stringify(PAR_72), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const white = await prisma.tee.create({ data: { courseId: second.id, name: `${TAG} White`, courseRating: 72.9, slopeRating: 131, par: 72, position: 0 } });
  const blue = await prisma.tee.create({ data: { courseId: second.id, name: `${TAG} Blue`, courseRating: 74.9, slopeRating: 137, par: 72, position: 1 } });
  const ownCard = over.typedCard
    ? { course: `${TAG} typed links`, customPars: JSON.stringify(PARS), customYards: JSON.stringify(YARDS), customStrokeIndex: JSON.stringify(SI) }
    : { courseId: first.id };
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), teePolicy: "own", ...ownCard,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: first.id } });
  const round = (position: number, kind: "medal" | "matches" = "medal") =>
    prisma.stage.create({
      data: {
        eventId: event.id, position, holes: 18, scoringBasis: "net", handicapAllowance: 100, nine: "full",
        ...(kind === "matches" ? { type: "Round Robin", format: "Match Play" } : { type: "Stroke Play Round", format: "Stroke Play" }),
      },
    });
  const one = await round(0, over.roundOne ?? "medal");
  const two = await round(1);
  const three = over.third ? await round(2) : null;
  const entrant = (name: string, handicap: number, seed: number) =>
    prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email: `${TAG}-${name.toLowerCase()}-${made}-${RUN}@example.invalid`, seed, status: "confirmed", handicap },
    });
  const player = await entrant("golfer", 20.6, 1);
  let pair: Made["pair"] = null;
  if (over.roundOne === "matches") {
    const flight = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 } });
    const [dan, abe, ben] = [await entrant("Dan", 10.2, 2), await entrant("Abe", 12.0, 3), await entrant("Ben", 14.0, 4)];
    await prisma.match.create({
      data: { eventId: event.id, stageId: one.id, groupId: flight.id, round: 1, playerAId: abe.id, playerBId: ben.id, holes: JSON.stringify(["A", ...new Array(17).fill("H")]) },
    });
    const toPlay = await prisma.match.create({ data: { eventId: event.id, stageId: one.id, groupId: flight.id, round: 1, playerAId: player.id, playerBId: dan.id, holes: "[]" } });
    pair = { match: toPlay.id, dan: dan.id };
  }
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  return {
    event: event.id, first: first.id, firstName, second: second.id, secondName, white: white.id, blue: blue.id,
    one: one.id, two: two.id, three: three?.id ?? null, player: player.id, pair,
  };
}

const strokes = async (t: Made, round: string) => (await loadEventState(t.event))!.strokeHandicapFor(t.player, round);
/** A round played by the golfer: a 90, and the round frozen at that card, as the save door does. */
async function cardIn(t: Made, stageId: string, approved = false) {
  await prisma.scorecard.create({
    data: { eventId: t.event, stageId, playerId: t.player, strokes: JSON.stringify(new Array(18).fill(5)), ...(approved ? { status: "approved" } : {}) },
  });
  await freezeRoundHandicaps(t.event, stageId);
}
/** Round 1 played. */
const roundOneIn = (t: Made, approved = false) => cardIn(t, t.one, approved);
/** The first course's card put right, "Keep those results" answered. */
const keepThose = (t: Made) =>
  saveClubCourse({ id: t.first, name: t.firstName, city: "", pars: CORRECTED, yards: YARDS, strokeIndex: SI, played: "keep-history" });

/** The golfer and Dan, in the match of Round 1 they still have to play. */
async function pairStrokes(t: Made): Promise<number[]> {
  const state = (await loadEventState(t.event))!;
  return [state.matchHandicapFor(t.player, t.pair!.match), state.matchHandicapFor(t.pair!.dan, t.pair!.match)];
}
/** What the tournament holds: "keeps no set" is `defaultTeeKept` with no `defaultTeeId`. */
const markOf = (t: Made) => prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { defaultTeeId: true, defaultTeeKept: true } });
const KEEPS_NO_SET = { defaultTeeId: null, defaultTeeKept: true };
const roundTees = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeId: true } })).teeId;

type Answer = Awaited<ReturnType<typeof setEventDefaultTee>>;
/** Every word of a press's answer but its error, whatever field the cure puts them in, as one line. */
function asOneLine(res: Answer): string {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const [key, value] of Object.entries(res)) if (key !== "error") walk(value);
  return out.join(" ").replace(/\s+/g, " ").trim();
}
/** The Golf Product Lead, 23 Dec ("Keeps no set", 3): no round at the second course can take Blue, so nothing is saved. */
const nothingToPutOnBlue = (t: Made) =>
  `No round is played at ${t.secondName} yet, so there is nothing to put on ${TAG} Blue. Name the course on a round first, on Rounds & formats.`;
/** The same, the press taken: Blue goes on the rounds there, said with the rounds that stay on the index. */
const STAYS = "Round 1 stays on the Handicap Index, because its course has no tees.";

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
  it("20.6 is 21 off no rating, 29 off the Blue and 26 off the White on the card's par 71", () => {
    expect(CARD_PAR).toBe(71);
    expect(CORRECTED.reduce((a, b) => a + b, 0)).toBe(CARD_PAR);
    expect([Math.round(20.6), OFF_THEIR_BLUE, OFF_THEIR_WHITE]).toEqual([BARE_INDEX, 29, 26]);
    expect(Math.abs((20.6 * 137) / 113 + (74.9 - 71) - 28.875)).toBeLessThan(0.001);
  });

  it("a round AT the second course, on its own par 72: 28 off Blue, 25 off White", () => {
    expect(SECOND_PAR).toBe(72);
    expect([BLUE_THERE, WHITE_THERE]).toEqual([28, 25]);
    // The absolute row, in decimals: 20.6 x 137 / 113 + (74.9 - 72) = 27.875.
    expect(Math.abs((20.6 * 137) / 113 + (74.9 - 72) - 27.875)).toBeLessThan(0.001);
  });

  it("the roster's pair: 20.6 on the index is below Yan's 16.0 on Blue, and above it off either set", () => {
    // In 1/1130ths of a stroke, so no float decides: index x slope + (rating - par) x 113, all in tenths.
    const exact = (indexTenths: number, ratingTenths: number, slope: number) => indexTenths * slope + (ratingTenths - SECOND_PAR * 10) * 113;
    const yan = exact(160, 749, 137);
    // 16.0 x 137 / 113 + (74.9 - 72) = 22.298.
    expect(Math.abs(yan / 1130 - 22.298)).toBeLessThan(0.001);
    expect(206 * 113).toBeLessThan(yan);
    // The second course's White and Blue, rating in tenths and slope.
    for (const [rating, slope] of [[729, 131], [749, 137]] as const) {
      expect(exact(206, rating, slope)).toBeGreaterThan(yan);
      // And 5.0 and 30.0 stay below and above them both.
      expect(exact(50, rating, slope)).toBeLessThan(206 * 113);
      expect(exact(300, rating, slope)).toBeGreaterThan(exact(206, rating, slope));
    }
  });

  it("K15: 21 on the index; 26 off the White kept over the mark, on the card's par 71; and the 14.75 the record must never take", () => {
    expect([Math.round(20.6), OFF_THEIR_WHITE]).toEqual([BARE_INDEX, 26]);
    // Rules of Handicapping 6.1, the absolute row in decimals: 20.6 x 131 / 113 + (72.9 - 71) = 23.881 + 1.9 = 25.781.
    expect(Math.abs((20.6 * 131) / 113 + (72.9 - 71) - 25.781)).toBeLessThan(0.001);
    // Rule 5.1, the differential a 90 rated off that White would be: (90 - 72.9) x 113 / 131 = 1932.3 / 131 = 14.750.
    expect(Math.abs(((90 - 72.9) * 113) / 131 - 14.75)).toBeLessThan(0.001);
  });
});

describe("D19-29-FOR-21: 'Keep those results' on a course with no tees, a second course with tees beside it", () => {
  it("the Blue chosen at the second course: Round 2, still to play, keeps 21 (it was given 29)", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    await roundOneIn(t);
    expect([await strokes(t, t.one), await strokes(t, t.two)], "the fixture: both rounds on the bare index before the press").toEqual([BARE_INDEX, BARE_INDEX]);
    const saved = await keepThose(t);
    expect(saved, saved.error).toMatchObject({ ok: true });
    expect(await strokes(t, t.two), `29 is the second course's Blue against the card's par 71 (28 against the set's own par 72): the same fault`).toBe(BARE_INDEX);
  });

  it("CONTROL: Round 1, played, keeps the 21 it froze at", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    await roundOneIn(t);
    expect(await keepThose(t)).toMatchObject({ ok: true });
    expect(await strokes(t, t.one)).toBe(BARE_INDEX);
  });

  it("the member's record counts Round 1 out as 'unrated-tee' before the press and after: no rating was played, never the Blue's 12.5", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    const member = await prisma.member.create({
      data: { organizationId: f.org, name: `${TAG} golfer ${made}`, email: `${TAG}-member-${made}-${RUN}@example.invalid`, handicap: 20.6 },
    });
    await prisma.player.update({ where: { id: t.player }, data: { memberId: member.id } });
    await roundOneIn(t, true);
    // Counted out BY ITS REASON (the Golf Product Lead, 22 Dec, 5): an empty list alone passes on any reason (no card,
    // the wrong format), so the one round is asserted to be skipped as `unrated-tee`, before and after.
    const record = async () => {
      const r = await memberHandicapRecord(f.org, member.id);
      return { differentials: r?.differentials ?? null, unratedTee: r?.skipped["unrated-tee"] ?? null };
    };
    expect(await record(), "the fixture: counted out before the press, for want of a rating").toEqual({ differentials: [], unratedTee: 1 });
    expect(await keepThose(t)).toMatchObject({ ok: true });
    expect(await record()).toEqual({ differentials: [], unratedTee: 1 });
  });

  it("nobody chose any tees: Round 2 keeps 21 (it was given the second course's first set, 26)", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    await roundOneIn(t);
    expect(await strokes(t, t.two), "the fixture").toBe(BARE_INDEX);
    const saved = await keepThose(t);
    expect(saved, saved.error).toMatchObject({ ok: true });
    expect(await strokes(t, t.two), `26 is the second course's White against the card's par 71 (25 against the set's own par 72): the same fault`).toBe(BARE_INDEX);
  });
});

describe("D19-29-FOR-21, the second door: a typed card, its only course with no tees, a second course ticked (no scores)", () => {
  it("Round 1 keeps 21 when the second course is ticked (it was given the second course's first set, 26)", async () => {
    const t = await weekend({ typedCard: true });
    expect(await strokes(t, t.one), "the fixture: the bare index while the first course is the only one").toBe(BARE_INDEX);
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await strokes(t, t.one), `26 is the second course's White against the card's par 71 (25 against the set's own par 72): the same fault`).toBe(BARE_INDEX);
  });
});

describe("K6-K9: a set chosen after 'no set' was kept, where no round is played at its course: refused, the mark kept, 21", () => {
  it("K6: the second door (K5's set-up), then Blue chosen: refused in the ruled words, the mark kept, Round 1 21 (it was given 29)", async () => {
    const t = await weekend({ typedCard: true });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    const res = await setEventDefaultTee(t.blue);
    expect(res, "no round names the second course, so there is nothing to put Blue on, and nothing is saved").toMatchObject({ ok: false, error: nothingToPutOnBlue(t) });
    expect(await markOf(t), "the mark is never cleared by choosing a set").toEqual(KEEPS_NO_SET);
    expect(await strokes(t, t.one), "29 is the second course's Blue against the card's par 71: the mark was wiped").toBe(BARE_INDEX);
    expect(await strokes(t, t.two)).toBe(BARE_INDEX);
    expect([await roundTees(t.one), await roundTees(t.two)], "nothing written on the rounds either").toEqual([null, null]);
  });

  it("K7: K1's set-up, Round 1's scores cleared after the keeping press, then Blue chosen: refused, Rounds 1 and 2 21", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    await roundOneIn(t);
    expect(await keepThose(t)).toMatchObject({ ok: true });
    // The way out the frozen round's refusal gives ("Clear Round 1's scores"), pressed as the secretary would.
    expect(await clearRoundScores(t.one)).toMatchObject({ ok: true });
    const res = await setEventDefaultTee(t.blue);
    expect(res, "with Round 1 cleared nothing started refuses it, and still no round names the second course").toMatchObject({ ok: false, error: nothingToPutOnBlue(t) });
    expect(await markOf(t)).toEqual(KEEPS_NO_SET);
    expect([await strokes(t, t.one), await strokes(t, t.two)], "29 and 29 off the second course's Blue: the mark was wiped").toEqual([BARE_INDEX, BARE_INDEX]);
  });

  it("K8: a round of matches with one result, Keep those results, then Blue chosen: refused, the pair still to play 21 and 10", async () => {
    const t = await weekend({ roundOne: "matches" });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await pairStrokes(t), "the fixture: the first course has no tees, so both play off the index").toEqual([BARE_INDEX, 10]);
    const saved = await keepThose(t);
    expect(saved, saved.error).toMatchObject({ ok: true });
    const res = await setEventDefaultTee(t.blue);
    expect(res, "a round of matches never refused the tees; here no round names the second course").toMatchObject({ ok: false, error: nothingToPutOnBlue(t) });
    expect(await markOf(t)).toEqual(KEEPS_NO_SET);
    // Dan 10.2 off Blue on par 71: 1397.4 / 113 = 12.367; + 3.9 = 16.267, 16. The golfer: 28.875, 29.
    expect(await pairStrokes(t), "29 and 16 are the second course's Blue: the matches still to play were moved off the index").toEqual([BARE_INDEX, 10]);
  });

  it("K9: the member's record, through K8's door: Round 2 played after the refused press is counted out as 'unrated-tee', never rated off Blue", async () => {
    const t = await weekend({ roundOne: "matches" });
    const member = await prisma.member.create({
      data: { organizationId: f.org, name: `${TAG} golfer ${made}`, email: `${TAG}-member-${made}-${RUN}@example.invalid`, handicap: 20.6 },
    });
    await prisma.player.update({ where: { id: t.player }, data: { memberId: member.id } });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await keepThose(t)).toMatchObject({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: false, error: nothingToPutOnBlue(t) });
    // Round 2, a medal at the first course (it names none), played and approved after the press.
    await cardIn(t, t.two, true);
    expect(await strokes(t, t.two), "29 off the second course's Blue").toBe(BARE_INDEX);
    const r = await memberHandicapRecord(f.org, member.id);
    // Rated off the second course's Blue: (90 - 74.9) x 113 / 137 = 1706.3 / 137 = 12.455, 12.5, a permanent record.
    expect({ differentials: r?.differentials ?? null, unratedTee: r?.skipped["unrated-tee"] ?? null }).toEqual({ differentials: [], unratedTee: 1 });
  });
});

describe("K10-K13: a set chosen after 'no set' was kept, where a round IS played at its course: on that round, the mark kept", () => {
  it("K10: Round 2 names the second course; Blue chosen: taken, on Round 2 as its own tees (28 on its par 72), the mark kept, Round 1 21", async () => {
    const t = await weekend({ typedCard: true });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setStageCourse(t.two, t.second)).toMatchObject({ ok: true });
    expect(await strokes(t, t.two), "the fixture: Round 2 at the second course, its first set (White) on its own par 72").toBe(WHITE_THERE);
    const res = await setEventDefaultTee(t.blue);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await markOf(t), "the mark is never cleared by choosing a set: Blue goes on the round, not the tournament").toEqual(KEEPS_NO_SET);
    expect(await roundTees(t.two), "Round 2 holds Blue as its own tees").toBe(t.blue);
    expect(await strokes(t, t.two)).toBe(BLUE_THERE);
    expect(await strokes(t, t.one), "29 is Blue against the card's par 71: the round with no tees was moved onto it").toBe(BARE_INDEX);
    expect(asOneLine(res), "the answer says where Blue went and who stays on the index").toContain(
      `Saved: ${TAG} Blue for Round 2 at ${t.secondName}. ${STAYS}`,
    );
  });

  it("K11: as K10, and Round 2 at the second course has STARTED on its fallback White: it keeps White (25), Blue goes on Round 3", async () => {
    const t = await weekend({ typedCard: true, third: true });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setStageCourse(t.two, t.second)).toMatchObject({ ok: true });
    expect(await setStageCourse(t.three!, t.second)).toMatchObject({ ok: true });
    await cardIn(t, t.two);
    // 25 on the second course's own par 72 (24.781); the ruling's "26 on par 71" is not the card this round is scored on.
    expect(await strokes(t, t.two), "the fixture: Round 2 frozen off White at its first card").toBe(WHITE_THERE);
    const res = await setEventDefaultTee(t.blue);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await markOf(t)).toEqual(KEEPS_NO_SET);
    expect([await roundTees(t.two), await strokes(t, t.two)], "Round 2 keeps the White it started on, unchanged").toEqual([t.white, WHITE_THERE]);
    expect([await roundTees(t.three!), await strokes(t, t.three!)], "Round 3, not started, takes Blue").toEqual([t.blue, BLUE_THERE]);
    expect(await strokes(t, t.one)).toBe(BARE_INDEX);
    const words = asOneLine(res);
    expect(words).toContain(`Saved: ${TAG} Blue for Round 3 at ${t.secondName}.`);
    expect(words).toContain(STAYS);
    expect(words, "section 6's line, unchanged").toContain(`Round 2 keeps ${TAG} White, because it has started.`);
  });

  it("K12: as K10, then a round ADDED that names no course: 21, never 28 or 29 (the mark survived the press)", async () => {
    const t = await weekend({ typedCard: true });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setStageCourse(t.two, t.second)).toMatchObject({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    // Rounds & formats' Add a round, then its allowance line at 100%, as this file's rounds are (a medal recommends 95%).
    const added = await addStage("Stroke Play Round", { format: "Stroke Play" });
    expect(added.error, "the fixture: the round is added").toBeUndefined();
    expect(await setStageAllowance(added.id!, 100)).toMatchObject({ ok: true });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: added.id! }, select: { courseId: true } })).courseId, "the fixture: it names no course").toBeNull();
    expect(await strokes(t, added.id!), "29 is Blue on the card's par 71 (28 on its own 72): the tournament had taken Blue").toBe(BARE_INDEX);
    expect(await strokes(t, t.one)).toBe(BARE_INDEX);
  });

  it("K13: the roster (flights made by handicap) has 20.6 on his index, off no set, before and after K10's press", async () => {
    const t = await weekend({ typedCard: true });
    const entrant = async (name: string, handicap: number, seed: number) =>
      (await prisma.player.create({
        data: { eventId: t.event, name: `${TAG} ${name}`, email: `${TAG}-${name.toLowerCase()}-${made}-${RUN}@example.invalid`, seed, status: "confirmed", handicap },
      })).id;
    const yan = await entrant("Yan", 16.0, 2);
    const zed = await entrant("Zed", 5.0, 3);
    const wes = await entrant("Wes", 30.0, 4);
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setStageCourse(t.two, t.second)).toMatchObject({ ok: true });
    /**
     * Divisions, two flights: lowest first. Yan is named on Blue: 22.298 (the figures row). The rest are on the index, so
     * 5 / 20.6 / 22.298 / 30: the golfer is drawn with Zed. Off either set at the second course he is above Yan, and with Wes.
     */
    const drawn = async () => {
      expect(await regenGroups("divisions", "count", 2)).toMatchObject({ ok: true });
      const flightOf = new Map((await prisma.player.findMany({ where: { eventId: t.event }, select: { id: true, groupId: true } })).map((p) => [p.id, p.groupId]));
      return {
        flights: new Set(flightOf.values()).size,
        golferWithZed: flightOf.get(t.player) === flightOf.get(zed),
        yanWithWes: flightOf.get(yan) === flightOf.get(wes),
      };
    };
    const onTheIndex = { flights: 2, golferWithZed: true, yanWithWes: true };
    expect(await setPlayerTee(yan, t.blue)).toEqual({ ok: true });
    expect(await drawn(), "before the press: 24.781 off the second course's White (its first set) puts the golfer with Wes").toEqual(onTheIndex);
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    expect(await drawn(), "after the press: 27.875 off Blue puts the golfer with Wes").toEqual(onTheIndex);
  });

  /**
   * K14 (the builder's, 23 Dec, added to the list for review): the step BEFORE the press. Round 1, at the course with no tees, has
   * STARTED; Round 2 names the second course. No set the box offers moves Round 1 (it stays on the index), so Played from is open
   * (`playedFromDoor` null) and the press is taken, as K10's. Drawn shut, the secretary could not reach the press at all: the door
   * asked the rounds rule of Round 1 because it has no set to keep, and a started medal refuses.
   */
  it("K14: Round 1 at the course with no tees has started; Played from is open and the press is taken (Round 1 21, Round 2 Blue 28)", async () => {
    const t = await weekend({ typedCard: true });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setStageCourse(t.two, t.second)).toMatchObject({ ok: true });
    await roundOneIn(t);
    expect(await strokes(t, t.one), "the fixture: Round 1 frozen on the index at its first card").toBe(BARE_INDEX);
    expect(await playedFromDoor(t.event), "no set the box offers moves Round 1, so nothing shuts it").toBeNull();
    const res = await setEventDefaultTee(t.blue);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await markOf(t)).toEqual(KEEPS_NO_SET);
    expect([await roundTees(t.one), await strokes(t, t.one)], "Round 1 keeps the index it started on, nothing written on it").toEqual([null, BARE_INDEX]);
    expect([await roundTees(t.two), await strokes(t, t.two)]).toEqual([t.blue, BLUE_THERE]);
    expect(asOneLine(res)).toContain(`Saved: ${TAG} Blue for Round 2 at ${t.secondName}. ${STAYS}`);
  });
});

/** A third course of the club's with one rated set, Red 70.1 / 125, on a card of its own (par 71). */
async function thirdCourse(): Promise<string> {
  const course = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} third links ${made}`, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
  await prisma.tee.create({ data: { courseId: course.id, name: `${TAG} Red`, courseRating: 70.1, slopeRating: 125, par: 71, position: 0 } });
  return course.id;
}
/** The golfer as a member of the club, 20.6, so his record can be read. */
async function memberFor(t: Made): Promise<string> {
  const member = await prisma.member.create({
    data: { organizationId: f.org, name: `${TAG} golfer ${made}`, email: `${TAG}-member-${made}-${RUN}@example.invalid`, handicap: 20.6 },
  });
  await prisma.player.update({ where: { id: t.player }, data: { memberId: member.id } });
  return member.id;
}
/** The member's record, by its reason: an empty list alone passes on any reason, so the round is asserted counted out as `unrated-tee`. */
async function recordOf(memberId: string) {
  const r = await memberHandicapRecord(f.org, memberId);
  return { differentials: r?.differentials ?? null, unratedTee: r?.skipped["unrated-tee"] ?? null };
}
const OUT_OF_RECORD = { differentials: [], unratedTee: 1 };
/** After Keep those results: the course with no tees unticked on Event details. Nothing names it, so it may come off. */
async function untickTheCourseWithNoTees(t: Made): Promise<void> {
  expect(await markOf(t), "the fixture: Keep those results kept no set").toEqual(KEEPS_NO_SET);
  expect(await setEventCourses([t.second]), "the fixture: nothing names the course with no tees").toEqual({ ok: true });
  expect(await markOf(t), "the fixture: unticking it writes nothing on the tournament").toEqual(KEEPS_NO_SET);
  expect(await prisma.eventCourse.count({ where: { eventId: t.event } }), "the fixture: one venue, the second course").toBe(1);
}

describe("K15-K17: the second read of the cure (C1, C2, C3)", () => {
  /**
   * K15 (C1, SERIOUS): the mark kept, the course with no tees unticked, then ANY other course arriving. The tournament has one venue
   * and a card of its own, so `roundsKeepTheOnlyCourse` keeps "the set in use" at the only venue before the second is added: there
   * the second course's first set, White, was written over the mark. The event must still keep no set, a round naming no course
   * must stay on 21 (never 26), and the member's record must not rate the round (never 14.75 off White). Four ways in, each its own row:
   * ticked, a round named there, a match named there at the desk, and a match named there by the player himself.
   */
  it("K15a: a third course TICKED: the mark kept, Round 2 21 (it was given White's 26), Round 1 out of the record", async () => {
    const t = await weekend();
    const member = await memberFor(t);
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    await roundOneIn(t, true);
    expect(await keepThose(t)).toMatchObject({ ok: true });
    await untickTheCourseWithNoTees(t);
    expect(await strokes(t, t.two), "the fixture: Round 2 names no course, the index as it is").toBe(BARE_INDEX);
    const third = await thirdCourse();
    expect(await setEventCourses([t.second, third])).toEqual({ ok: true });
    expect(await markOf(t), "the mark is never cleared: White was written over it as the set in use").toEqual(KEEPS_NO_SET);
    expect(await strokes(t, t.two), "26 is the second course's White, kept on the tournament, against the card's par 71").toBe(BARE_INDEX);
    expect(await strokes(t, t.one), "CONTROL: Round 1 keeps the 21 it froze at").toBe(BARE_INDEX);
    expect(await recordOf(member), "rated off the kept White: (90 - 72.9) x 113 / 131 = 14.75, a permanent record").toEqual(OUT_OF_RECORD);
  });

  it("K15b: a ROUND named at a third course: the mark kept, Round 3 (names none) 21, never 26, Round 1 out of the record", async () => {
    const t = await weekend({ third: true });
    const member = await memberFor(t);
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    await roundOneIn(t, true);
    expect(await keepThose(t)).toMatchObject({ ok: true });
    await untickTheCourseWithNoTees(t);
    expect(await strokes(t, t.three!), "the fixture: Round 3 names no course, the index as it is").toBe(BARE_INDEX);
    const third = await thirdCourse();
    // Rounds & formats: Round 2 played at the third course, which adds it to the tournament.
    expect(await setStageCourse(t.two, third)).toMatchObject({ ok: true });
    expect(await markOf(t), "the mark is never cleared: White was written over it as the set in use").toEqual(KEEPS_NO_SET);
    expect(await strokes(t, t.three!), "26 is the second course's White, kept on the tournament, against the card's par 71").toBe(BARE_INDEX);
    expect(await recordOf(member), "rated off the kept White: (90 - 72.9) x 113 / 131 = 14.75, a permanent record").toEqual(OUT_OF_RECORD);
  });

  it("K15c: a MATCH named at a third course (Score entry): the mark kept, Round 2 played after it 21, never 26, out of the record", async () => {
    const t = await weekend({ roundOne: "matches" });
    const member = await memberFor(t);
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await keepThose(t)).toMatchObject({ ok: true });
    await untickTheCourseWithNoTees(t);
    expect(await pairStrokes(t), "the fixture: the pair still to play on the index").toEqual([BARE_INDEX, 10]);
    const third = await thirdCourse();
    // Where the golfer and Dan's match is played, corrected at the desk: the course is added to the tournament first.
    expect(await setMatchCourse(t.pair!.match, third)).toMatchObject({ ok: true });
    expect(await markOf(t), "the mark is never cleared: White was written over it as the set in use").toEqual(KEEPS_NO_SET);
    // Round 2, a medal naming no course, played and approved after the press.
    await cardIn(t, t.two, true);
    expect(await strokes(t, t.two), "26 is the second course's White, kept on the tournament, against the card's par 71").toBe(BARE_INDEX);
    expect(await recordOf(member), "rated off the kept White: (90 - 72.9) x 113 / 131 = 14.75, a permanent record").toEqual(OUT_OF_RECORD);
  });

  /**
   * K15d: the player's own door. The golfer, a confirmed player signed in on his phone (a session cookie, `signedInNow`, read by the
   * app's own `getSession`), names where his match with Dan is played (`nameMatchVenue`), and the third course arrives that way. It
   * reaches the same `addVenue` as the desk's correction, so the same three answers hold.
   */
  it("K15d: the golfer names his match's course (nameMatchVenue, signed in as a player): the mark kept, Round 2 21, never 26, out of the record", async () => {
    const t = await weekend({ roundOne: "matches" });
    const golferEmail = `${TAG}-golfer-${made}-${RUN}@example.invalid`;
    const member = await memberFor(t);
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await keepThose(t)).toMatchObject({ ok: true });
    await untickTheCourseWithNoTees(t);
    expect(await pairStrokes(t), "the fixture: the pair still to play on the index").toEqual([BARE_INDEX, 10]);
    const third = await thirdCourse();
    const user = await prisma.user.create({ data: { email: golferEmail, name: `${TAG} golfer`, password: "x", emailVerifiedAt: new Date() } });
    await prisma.account.create({ data: { eventId: t.event, email: golferEmail, name: `${TAG} golfer`, role: "player" } });
    const auth = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
    const desk = session.current;
    try {
      session.current = null;
      session.read = auth.getSession;
      jar.set("ng_session", auth.sign(signedInNow(user.id)));
      jar.set("ng_active_event", auth.sign(t.event));
      const signedIn = await auth.getSession();
      expect([signedIn?.role, signedIn?.eventId], "the fixture: the golfer is signed in as a player of this tournament").toEqual(["player", t.event]);
      const named = await nameMatchVenue(t.pair!.match, { courseId: third });
      expect(named, named.error).toMatchObject({ ok: true });
    } finally {
      session.current = desk;
      session.read = null;
      jar.clear();
    }
    expect(await prisma.match.findUniqueOrThrow({ where: { id: t.pair!.match }, select: { courseId: true } }), "the fixture: the match is at the third course").toEqual({ courseId: third });
    expect(await markOf(t), "the mark is never cleared: White was written over it as the set in use").toEqual(KEEPS_NO_SET);
    // Round 2, a medal naming no course, played and approved after the press.
    await cardIn(t, t.two, true);
    expect(await strokes(t, t.two), "26 is the second course's White, kept on the tournament, against the card's par 71").toBe(BARE_INDEX);
    expect(await recordOf(member), "rated off the kept White: (90 - 72.9) x 113 / 131 = 14.75, a permanent record").toEqual(OUT_OF_RECORD);
  });

  /**
   * K16 (C2): the answer names the rounds the write REACHES. `putTheSetOnItsRounds` writes by `Stage.courseId`, the course a round
   * names ("names", the ruling's word); asking the course played instead (the round's, else the tournament's) counted a round that
   * names none, at the tournament's own course, as taking the set, and said "Saved: Blue for Rounds 1 and 2" with nothing written on
   * Round 1. No door writes the mark with the tournament's own course named today, so the row plants that state on the row itself.
   */
  it("K16: the mark with the tournament's own course named: 'Saved: Blue for Round 2' only, never Round 1, which names no course", async () => {
    const t = await weekend();
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    await prisma.event.update({ where: { id: t.event }, data: { courseId: t.second, defaultTeeId: null, defaultTeeKept: true } });
    expect(await setStageCourse(t.two, t.second)).toMatchObject({ ok: true });
    expect([await strokes(t, t.one), await strokes(t, t.two)], "the fixture: both at the second course, on White, par 72").toEqual([WHITE_THERE, WHITE_THERE]);
    const res = await setEventDefaultTee(t.blue);
    expect(res, res.error).toMatchObject({ ok: true });
    expect(await markOf(t)).toEqual(KEEPS_NO_SET);
    expect([await roundTees(t.one), await roundTees(t.two)], "the write reaches the round that names the course").toEqual([null, t.blue]);
    expect(asOneLine(res), "'Rounds 1 and 2' says Blue went on Round 1, which was not written").toContain(`Saved: ${TAG} Blue for Round 2 at ${t.secondName}.`);
    expect([await strokes(t, t.one), await strokes(t, t.two)]).toEqual([WHITE_THERE, BLUE_THERE]);
  });

  /**
   * K17 (C3): section 6, started wins where both apply. Round 2 started on its fallback White; the first press wrote White on it as
   * kept, so at the next press it is on tees of its own AND started, and was said to keep White "because it has its own tees".
   */
  it("K17: at the next press, a started round on the White an earlier press kept says 'because it has started'", async () => {
    const t = await weekend({ typedCard: true, third: true });
    expect(await setEventCourses([t.first, t.second])).toEqual({ ok: true });
    expect(await setStageCourse(t.two, t.second)).toMatchObject({ ok: true });
    expect(await setStageCourse(t.three!, t.second)).toMatchObject({ ok: true });
    await cardIn(t, t.two);
    expect(await setEventDefaultTee(t.blue)).toMatchObject({ ok: true });
    expect(await roundTees(t.two), "the fixture: the first press wrote the White Round 2 started on").toBe(t.white);
    // Round 1 named at the second course too, so a round there can take the set when it is chosen again.
    expect(await setStageCourse(t.one, t.second)).toMatchObject({ ok: true });
    const res = await setEventDefaultTee(t.blue);
    expect(res, res.error).toMatchObject({ ok: true });
    const words = asOneLine(res);
    expect(words).toContain(`Saved: ${TAG} Blue for Round 1 at ${t.secondName}.`);
    expect(words, "section 6: started wins").toContain(`Round 2 keeps ${TAG} White, because it has started.`);
    expect(words).not.toContain(`Round 2 keeps ${TAG} White, because it has its own tees.`);
    expect([await roundTees(t.two), await strokes(t, t.two)], "Round 2 keeps the White it started on").toEqual([t.white, WHITE_THERE]);
    expect([await roundTees(t.one), await strokes(t, t.one)]).toEqual([t.blue, BLUE_THERE]);
    expect(await markOf(t)).toEqual(KEEPS_NO_SET);
  });
});

/** Event details' Save dates, a week ahead of the club's day: the date Publish asks for, by the press that writes it. */
async function datedOnEventDetails(_t: Made): Promise<void> {
  const { timeZone } = await prisma.organization.findUniqueOrThrow({ where: { id: f.org }, select: { timeZone: true } });
  const [y, m, d] = clubToday(timeZone).split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d + 7, 12)).toISOString().slice(0, 10);
  const saved = await setTournamentDates(day, day, false);
  expect(saved, saved.error ?? "Event details' Save dates was refused").toMatchObject({ ok: true });
}

/**
 * What the secretary sees of a draft that keeps no set, once it is dated: nothing refuses Publish, no word of "Choose the tees"
 * anywhere the status speaks (the button, its reason, the steps), Event details does not hold her (the step is not held and its
 * Played from box is not marked as needed before publishing, so the button sends her nowhere), and Publish is taken. Both rounds
 * are priced on the Handicap Index as it is, before and after.
 */
async function publishesOnTheIndex(t: Made): Promise<void> {
  expect([await strokes(t, t.one), await strokes(t, t.two)], "the fixture: both rounds on the index as it is").toEqual([BARE_INDEX, BARE_INDEX]);
  const { status, facts } = (await tournamentStatusNow(t.event))!;
  expect(status.refusals.launch, "Publish is refused: the dead end is 'Choose the tees first. Handicaps are worked from the tees played.'").toBeNull();
  expect(JSON.stringify(status), "the tees sentence, anywhere the status says it").not.toContain("Choose the tees");
  expect(facts.teesOwed ?? null, "a round naming no course is played where nothing is rated: no tees are owed").toBeNull();
  const details = status.setup.steps.find((s) => s.key === "event");
  expect({ holds: details?.holds, holdsOn: details?.holdsOn ?? null }, "Event details holds her for tees its press refuses").toEqual({ holds: false, holdsOn: null });
  expect(fieldMarkOf("tees", status, "", null), "Played from is marked as needed before publishing").not.toBe("required-before-launch");
  expect(status.nextAction, "the button").toMatchObject({ kind: "launch", enabled: true, disabledBecause: null, wayOut: null });
  expect((await setupRailFor(t.event))!.launch.refusal, "the launch box").toBeNull();
  const res = await publishToPlayers(t.event);
  expect(res, res.error).toMatchObject({ ok: true });
  expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { status: true } })).status).toBe("live");
  expect([await strokes(t, t.one), await strokes(t, t.two)], "26 is zz Second Links' White against the typed card's par 71").toEqual([BARE_INDEX, BARE_INDEX]);
}

/** The ruled sentence for two rounds owed their course (the Golf Product Lead, 23 Dec 2026, section 2), typed out, never read from the code. */
const OWED_THEIR_COURSE =
  "Round 1 and Round 2 have no course, so their players would get strokes off the Handicap Index as it is. Choose each one's course on Rounds & formats before publishing.";

/**
 * The same draft with ONE course left on it, every set of it rated: no tees are asked and Event details does not hold her, as before;
 * and its rounds are asked for their course (the ruling of 23 Dec, section 1: "One course left on a tournament that keeps no set:
 * Asked. The app never names the course itself."; its PC7). Publish is refused in that sentence on every surface and at the door,
 * nothing is published, and both rounds stay on the Handicap Index as it is.
 */
async function askedForItsRoundsCourse(t: Made): Promise<void> {
  expect([await strokes(t, t.one), await strokes(t, t.two)], "the fixture: both rounds on the index as it is").toEqual([BARE_INDEX, BARE_INDEX]);
  const { status, facts } = (await tournamentStatusNow(t.event))!;
  expect(status.refusals.launch, "the gate: the rounds are asked for their course").toBe(OWED_THEIR_COURSE);
  expect(JSON.stringify(status), "the tees sentence, anywhere the status says it").not.toContain("Choose the tees");
  expect(facts.teesOwed ?? null, "a round naming no course is played where nothing is rated: no tees are owed").toBeNull();
  const details = status.setup.steps.find((s) => s.key === "event");
  expect({ holds: details?.holds, holdsOn: details?.holdsOn ?? null }, "Event details holds her for a job that is on Rounds & formats").toEqual({ holds: false, holdsOn: null });
  expect(fieldMarkOf("tees", status, "", null), "Played from is marked as needed before publishing").not.toBe("required-before-launch");
  expect((await setupRailFor(t.event))!.launch.refusal, "the launch box").toBe(OWED_THEIR_COURSE);
  const res = await publishToPlayers(t.event);
  expect({ ok: res.ok, error: res.error }, "the door").toEqual({ ok: false, error: OWED_THEIR_COURSE });
  expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { status: true } })).status, "a refused press published it").not.toBe("live");
  expect(await prisma.stage.count({ where: { eventId: t.event, courseId: { not: null } } }), "the app named the course itself").toBe(0);
  expect([await strokes(t, t.one), await strokes(t, t.two)], "a refused press moved a figure").toEqual([BARE_INDEX, BARE_INDEX]);
}

/**
 * F-A, THE DEAD END BETWEEN #1881 AND #1892 (the Principal Engineer's design and review of "publish asks course", 23 Dec, F-A,
 * SERIOUS). Written before the cure by somebody other than its builder; lifted from PC5 and PC7's tees half
 * (`publish-asks-a-rounds-course.audit.test.ts`) onto this file's own fixture.
 *
 * A DRAFT that keeps no set, scored on a card typed onto it. With #1881's `typedCard` in, a round naming no course on such a
 * tournament is owed tees whenever any set on its courses is rated, and owed them ON EVENT DETAILS: "Choose the tees first.
 * Handicaps are worked from the tees played.", where the press that would answer it, Played from, is refused (K6: no round is
 * played at that course). It could never be published. #1892 alone has the one-course half: the only course stands in as the
 * tournament's, with the same sentence. The ruled state (the Golf Product Lead, "Keeps no set"; K12): a round naming no course is
 * played where nothing is rated, on the Handicap Index as it is, so no tees are owed and the draft publishes.
 *
 * By design: F-A1 holds on #1892 alone (two courses, so no course stands in) and is red on #1892 joined with #1881 until the cure;
 * F-A2 is red on #1892 alone and on the join until the cure. "Publish asks course" has landed (K2a, 27 Dec 2026), and F-A2 is asked
 * for its rounds' course instead, as this block said it would be: the ruling of 23 Dec, section 1, "One course left on a tournament
 * that keeps no set: Asked. The app never names the course itself." (its PC7). Its tees half stands as written: no tees asked, Event
 * details not held. F-A1 still publishes: a course of its tournament has no tees, so nothing is asked (PC5).
 */
describe("F-A1, F-A2: a draft that keeps no set, on a typed card, is published on the index", () => {
  it("F-A's figure: 100% of 20.6 with no rated set where it is played is 21; zz Second Links' White on the typed card's par 71 would be 26", () => {
    // Rules of Handicapping 6.1 needs a Course Rating and Slope; with none the Handicap Index stands. 6.2, the allowance taken of
    // it and rounded once, in hundredths of a stroke, integers only: 2060 x 100 / 100 = 2060, and 2060 rounds to 21 (not a half).
    expect(Math.floor((2 * ((2060 * 100) / 100) + 100) / 200)).toBe(BARE_INDEX);
    expect(BARE_INDEX).toBe(21);
    // The dead end's price had it been played off White: 20.6 x 131 / 113 + (72.9 - 71) = 25.781, 26 (the K15 row's absolute row).
    expect(OFF_THEIR_WHITE).toBe(26);
  });

  it("F-A1 (PC5): the typed card's own course with no tees, zz Second Links rated beside it: no tees asked, Event details not held, published, 21", async () => {
    const t = await weekend({ typedCard: true });
    expect(await setEventCourses([t.first, t.second]), "the fixture: zz Second Links ticked").toEqual({ ok: true });
    expect(await markOf(t), "the fixture: the only course had no tees, so the tournament keeps no set").toEqual(KEEPS_NO_SET);
    expect(await prisma.eventCourse.count({ where: { eventId: t.event } }), "the fixture: two courses, neither the tournament's own").toBe(2);
    await datedOnEventDetails(t);
    await publishesOnTheIndex(t);
  });

  it("F-A2 (PC7): zz Second Links the ONLY course, the typed card's own unticked: no tees asked, Event details not held; its rounds are asked for their course, nothing published, 21", async () => {
    const t = await weekend({ typedCard: true });
    expect(await setEventCourses([t.first, t.second]), "the fixture: zz Second Links ticked").toEqual({ ok: true });
    expect(await markOf(t), "the fixture: the tournament keeps no set").toEqual(KEEPS_NO_SET);
    // Event details: the course with no tees unticked. Nothing names it, so it may come off; one course is left on the tournament.
    expect(await setEventCourses([t.second]), "the fixture: nothing names the course with no tees").toEqual({ ok: true });
    expect(await markOf(t), "the fixture: unticking it writes nothing on the tournament").toEqual(KEEPS_NO_SET);
    expect(await prisma.eventCourse.count({ where: { eventId: t.event } }), "the fixture: one course, zz Second Links").toBe(1);
    expect(await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { courseId: true } }), "the fixture: the tournament names no course, its card is typed").toEqual({ courseId: null });
    expect(await prisma.stage.count({ where: { eventId: t.event, courseId: { not: null } } }), "the fixture: no round names a course").toBe(0);
    await datedOnEventDetails(t);
    await askedForItsRoundsCourse(t);
  });
});

/**
 * F-A3, WHERE THE TEES ARE ASKED FOR (the F-A cure's `on:` line, `teesOwedFact`: "a tournament that keeps no set has no tournament's
 * tees to answer it with: the round's own are asked for"; the Golf Product Lead, 23 Dec, "Keeps no set": tees belong to each round,
 * at that round's own course, chosen on Rounds & formats, never on Event details). Written before the cure by somebody other than its
 * builder.
 *
 * The draft keeps no set (F-A1's fixture), and Round 2 is named at zz Second Links, whose two rated sets nobody chose. Round 2 IS owed
 * tees: with none chosen it would be priced off the first set by position (White, 25 on its par 72), a set nobody named (RD-39,
 * Rules of Handicapping 6.1: the tees PLAYED). So Publish is refused, rightly. What the secretary is then shown depends on the `on:`
 * line alone: the refusal names Round 2, the button's way out opens Round 2 on Rounds & formats, that step holds with "Round 2 has no
 * tees chosen.", and Event details does not hold her (its Played from box is not marked as needed). Without the cure the tournament
 * is asked for "the tees", on Event details, as if it had a set of its own to choose. The step after: Round 2's tees chosen on
 * Rounds & formats, Publish is taken, Round 2 is 28 off zz Blue on its own par 72 (the figures row: 27.875) and Round 1 21.
 *
 * By design: red on #1892 alone (f5b7456aa has no `keepsNoSet` in `on:`, so the ask is the event's) and on the join until the cure;
 * green once the cure is in. "Publish asks course" leaves it as it is: its course ask is null here (zz first links has no rated set).
 */
describe("F-A3: a draft that keeps no set owes a round's tees: asked of the round on Rounds & formats, never on Event details", () => {
  it("F-A3: Round 2 named at zz Second Links, no tees chosen: refused for Round 2, its way out opens Round 2, Event details not held; chosen there, published, 28 and 21", async () => {
    const t = await weekend({ typedCard: true });
    expect(await setEventCourses([t.first, t.second]), "the fixture: zz Second Links ticked").toEqual({ ok: true });
    // Rounds & formats: Round 2 is played at zz Second Links. No tees are named for it.
    expect(await setStageCourse(t.two, t.second), "the fixture: Round 2 named at zz Second Links").toMatchObject({ ok: true });
    expect(await markOf(t), "the fixture: the tournament keeps no set").toEqual(KEEPS_NO_SET);
    expect([await roundTees(t.one), await roundTees(t.two)], "the fixture: no round names tees").toEqual([null, null]);
    expect(await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { courseId: true } }), "the fixture: the tournament names no course").toEqual({ courseId: null });
    await datedOnEventDetails(t);

    const ROUNDS_ASK = "Choose the tees for Round 2 first. Handicaps are worked from the tees played.";
    const { status, facts } = (await tournamentStatusNow(t.event))!;
    expect(facts.teesOwed, "Round 2 alone is owed tees, and they are the ROUND's: 'event' asks a tournament that keeps no set for a set of its own").toEqual({
      rounds: [{ id: t.two, label: "Round 2" }],
      on: "round",
    });
    expect(status.refusals.launch, "the refusal names the round ('Choose the tees first.' is the tournament's ask)").toBe(ROUNDS_ASK);
    expect(status.nextAction, "the button's way out opens Round 2 on Rounds & formats, never Event details' Played from (/event#default-tee)").toMatchObject({
      kind: "launch",
      enabled: false,
      disabledBecause: ROUNDS_ASK,
      wayOut: { says: expect.stringMatching(/^Choose Round 2’s tees on /), href: `/stages?round=${encodeURIComponent(t.two)}` },
    });
    const step = (key: string) => status.setup.steps.find((s) => s.key === key);
    expect({ holds: step("event")?.holds, holdsOn: step("event")?.holdsOn ?? null }, "Event details holds her for the tournament's tees, which it does not have").toEqual({
      holds: false,
      holdsOn: null,
    });
    expect(fieldMarkOf("tees", status, "", null), "Played from on Event details is marked as needed before publishing").not.toBe("required-before-launch");
    expect({ holds: step("stages")?.holds, missing: step("stages")?.missing }, "Rounds & formats holds, and says which round").toEqual({
      holds: true,
      missing: "Round 2 has no tees chosen.",
    });
    expect(fieldMarkOf("rounds", status, "", null), "the rounds are what Publish waits on").toBe("required-before-launch");
    expect((await setupRailFor(t.event))!.launch.refusal, "the launch box says the round's ask").toBe(ROUNDS_ASK);
    expect(await publishToPlayers(t.event), "the press is refused in the same words").toEqual({ ok: false, error: ROUNDS_ASK });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { status: true } })).status).toBe("draft");

    // The way out, pressed: Round 2's tees chosen on Rounds & formats (its course restated, the set named).
    expect(await setStageCourse(t.two, t.second, undefined, false, t.blue), "Round 2's tees chosen on its own row").toMatchObject({ ok: true });
    expect(await markOf(t), "choosing a round's tees writes nothing on the tournament").toEqual(KEEPS_NO_SET);
    const after = (await tournamentStatusNow(t.event))!;
    expect(after.facts.teesOwed ?? null, "nothing is owed once Round 2 has its tees").toBeNull();
    expect(after.status.refusals.launch).toBeNull();
    const res = await publishToPlayers(t.event);
    expect(res, res.error).toMatchObject({ ok: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: t.event }, select: { status: true } })).status).toBe("live");
    expect([await strokes(t, t.one), await strokes(t, t.two)], "Round 1 on the index as it is; Round 2 off zz Blue on zz Second Links' par 72").toEqual([BARE_INDEX, BLUE_THERE]);
  });
});
