import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * THE ROSTER FIGURE FOR A NAMED SET, WHERE THE TOURNAMENT KEEPS NO SET, on real rows and through the presses a secretary
 * makes (the Golf Product Lead's ruling, 23 Dec 2026, "roster tees keeps no set": the screens rows). Written by the test
 * engineer before the build. The arithmetic and R1-R9 are `roster-tees-keeps-no-set.test.ts`.
 *
 * THE TOURNAMENT keeps no set (`defaultTeeKept`, no `defaultTeeId`), as the second door leaves it: a card typed for it
 * (zz first links' card, par 71), names no course, zz first links (no tees) and zz second links (its own card, par 72;
 * White 72.9 / 131 first, Blue 74.9 / 137 second) ticked. One medal round naming no course, 18 holes, 100%.
 *
 * THE RULE (Rules of Handicapping 6.1): a set a player or a flight NAMES is priced by its own rating and slope against the
 * par of its own course's card, never the kept card's, which belongs to the course with no tees. Nobody else takes a set
 * from it: a player and a flight naming none stay on the Handicap Index (K13).
 *   20.6 Blue  20.6 x 137 / 113 = 24.97522 + (74.9 - 72) = 27.87522 -> 28   (on the kept par 71: + 3.9 = 28.87522 -> 29, wrong)
 *   10.2 Blue  10.2 x 137 / 113 = 12.36637 + 2.9         = 15.26637 -> 15   (on 71: 16.26637 -> 16, wrong)
 *   Zed 5.0, Kit 28.6, Wes 36.0 name no set: 5, 29, 36, the index as it is.
 *
 * WHAT IS READ, AND WHERE. The three roster screens named by the ruling take their figure from two builders: flights made by
 * handicap (`divisionHandicaps`, the Generate flights press on Flights & groups) and the event-wide map of `loadEventState`
 * (`tournament.ts`, `teesForRoster` + `rosterTeeId`), the state Registration and Flights & groups are drawn from. That map is
 * read as `strokeHandicapPartsFor(player, <no round>)`: a round the state does not hold is answered by the event-wide map
 * (`strokeHandicapPartsResolver`), at 100% with no par strokes, so `courseExact` is the roster's exact figure.
 * (Registration and Flights & groups draw each player's Handicap Index and tees' NAME, not a Course Handicap: read 23 Dec at
 * cd7fca222, `indexLabel` in `RegistrationClient.tsx` and `FlightBoard.tsx`. So "shows 28" is asserted on the figure those
 * screens are built from, and "sorts on 28" on the draw.)
 *
 * Rows are this file's, under `zz-roster-no-set`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/roster-tees-keeps-no-set.audit.test.ts
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const { setFlightTee, setPlayerTee } = await import("@/app/actions/courses");
const { regenGroups } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");
const { keepsNoSet } = await import("@/lib/services/handicaps");

const prisma = new PrismaClient();
const TAG = "zz-roster-no-set";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${TAG}-sec-${RUN}@example.invalid`;

/** zz first links' card, typed onto the tournament: par 71. */
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
/** zz second links' own card: par 72 (the 17th a five). */
const PAR_72 = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4];
const YARDS = new Array<number>(18).fill(380);

// By hand, Rules of Handicapping 6.1, decimals (above).
const BLUE_206 = 27.8752212389; // 20.6 x 137 / 113 + (74.9 - 72): 28
const BLUE_102 = 15.2663716814; // 10.2 x 137 / 113 + (74.9 - 72): 15

/** No round the state holds: answered by the event-wide (roster) map. */
const NO_ROUND = `${TAG}-no-round`;

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

interface Made {
  event: string;
  blue: string;
  /** The entrants, by first name. */
  player: Record<string, string>;
}

/**
 * The tournament that keeps no set (above), its policy `teePolicy`, and the field in seed order: `[first name, index]`. The
 * secretary is signed in on it.
 */
async function weekend(teePolicy: "own" | "flight", field: Array<[string, number]>): Promise<Made> {
  made += 1;
  const first = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} first links ${made}`, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
  const second = await prisma.course.create({
    data: { organizationId: f.org, name: `${TAG} second links ${made}`, city: "", pars: JSON.stringify(PAR_72), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(SI) },
  });
  await prisma.tee.create({ data: { courseId: second.id, name: `${TAG} White`, courseRating: 72.9, slopeRating: 131, par: 72, position: 0 } });
  const blue = await prisma.tee.create({ data: { courseId: second.id, name: `${TAG} Blue`, courseRating: 74.9, slopeRating: 137, par: 72, position: 1 } });
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} weekend ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), teePolicy,
      course: `${TAG} typed links`, customPars: JSON.stringify(PARS), customYards: JSON.stringify(YARDS), customStrokeIndex: JSON.stringify(SI),
      defaultTeeId: null, defaultTeeKept: true,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: first.id } });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: second.id } });
  await prisma.stage.create({
    data: { eventId: event.id, position: 0, holes: 18, scoringBasis: "net", handicapAllowance: 100, nine: "full", type: "Stroke Play Round", format: "Stroke Play" },
  });
  const player: Record<string, string> = {};
  for (const [i, [name, handicap]] of field.entries()) {
    player[name] = (await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email: `${TAG}-${name.toLowerCase()}-${made}-${RUN}@example.invalid`, seed: i + 1, status: "confirmed", handicap },
    })).id;
  }
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${TAG} secretary`, eventId: event.id, role: "admin", viewRole: "admin" };
  const mark = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { courseId: true, defaultTeeId: true, defaultTeeKept: true } });
  expect([mark.courseId, keepsNoSet(mark)], "the fixture: names no course and keeps no set").toEqual([null, true]);
  return { event: event.id, blue: blue.id, player };
}

/** The roster's figure for each entrant, from the state the roster screens are drawn from (see the head of the file). */
async function rosterOf(t: Made): Promise<(name: string) => { exact: number; whole: number }> {
  const state = (await loadEventState(t.event))!;
  return (name) => {
    const parts = state.strokeHandicapPartsFor(t.player[name], NO_ROUND);
    return { exact: parts.courseExact, whole: parts.playing };
  };
}

/** Generate flights on Flights & groups: Divisions, two flights, lowest first (ties keep seed order). Who is drawn with whom. */
async function drawn(t: Made): Promise<(a: string, b: string) => boolean> {
  expect(await regenGroups("divisions", "count", 2)).toMatchObject({ ok: true });
  const flightOf = new Map((await prisma.player.findMany({ where: { eventId: t.event }, select: { id: true, groupId: true } })).map((p) => [p.id, p.groupId]));
  return (a, b) => flightOf.get(t.player[a]) !== null && flightOf.get(t.player[a]) === flightOf.get(t.player[b]);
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

describe("the roster screens, a tournament that keeps no set: a named set on its own course's par (ruling 23 Dec)", () => {
  it("Registration: the Tees box puts 20.6 on Blue; the roster has him on 27.8752, 28 (was 29), the others on their index", async () => {
    const t = await weekend("own", [["Zed", 5.0], ["Kit", 28.6], ["Golfer", 20.6], ["Wes", 36.0]]);
    const before = await rosterOf(t);
    expect(before("Golfer").exact, "the step before: naming no set, the index as it is").toBeCloseTo(20.6, 9);
    expect(before("Golfer").whole).toBe(21);
    const res = await setPlayerTee(t.player.Golfer, t.blue);
    expect(res, res.error).toEqual({ ok: true });
    const figure = await rosterOf(t);
    // 20.6 x 137 / 113 + (74.9 - 72) = 27.87522 -> 28; on the kept card's par 71 it would be 28.87522 -> 29.
    expect(figure("Golfer").exact, "Blue on its own course's par 72, never the kept card's 71").toBeCloseTo(BLUE_206, 9);
    expect(figure("Golfer").whole).toBe(28);
    // Zed 5.0, Kit 28.6, Wes 36.0 name no set: 5, 29, 36. Never zz second links' first set (White) for them.
    for (const [name, index, whole] of [["Zed", 5, 5], ["Kit", 28.6, 29], ["Wes", 36, 36]] as const) {
      expect(figure(name).exact, `${name} on his index`).toBeCloseTo(index, 9);
      expect(figure(name).whole).toBe(whole);
    }
  });

  it("Flights & groups: a flight's Tees box puts it on Blue; the roster has 20.6 on 28 and 10.2 on 15, and Generate flights sorts on them", async () => {
    // Seeds: Dan 1, Kit 2, the golfer 3, Wes 4. Level whole strokes keep seed order.
    const t = await weekend("flight", [["Dan", 10.2], ["Kit", 28.6], ["Golfer", 20.6], ["Wes", 36.0]]);
    // The step before: everybody on the index, 10, 29, 21, 36: Division A is Dan and the golfer.
    const first = await drawn(t);
    expect([first("Golfer", "Dan"), first("Kit", "Wes")], "the fixture: the golfer is drawn with Dan").toEqual([true, true]);
    const flight = (await prisma.player.findUniqueOrThrow({ where: { id: t.player.Golfer }, select: { groupId: true } })).groupId!;
    const res = await setFlightTee(flight, t.blue);
    expect(res, res.error).toEqual({ ok: true });
    const figure = await rosterOf(t);
    // 20.6 x 137 / 113 + 2.9 = 27.87522 -> 28 (29 on the kept 71); 10.2 x 137 / 113 + 2.9 = 15.26637 -> 15 (16 on 71).
    expect(figure("Golfer").exact).toBeCloseTo(BLUE_206, 9);
    expect(figure("Dan").exact).toBeCloseTo(BLUE_102, 9);
    expect([figure("Golfer").whole, figure("Dan").whole]).toEqual([28, 15]);
    // Kit and Wes are in the flight that names no set: their index, 29 and 36.
    expect(figure("Kit").exact, "Kit on his index").toBeCloseTo(28.6, 9);
    expect(figure("Wes").exact, "Wes on his index").toBeCloseTo(36, 9);
    expect([figure("Kit").whole, figure("Wes").whole]).toEqual([29, 36]);
    /**
     * Generate flights again: 15, 28, 29, 36 keeps the golfer with Dan. On the kept par 71 the golfer is 29, level with Kit
     * (seed 2 before his 3), so Division A would be Dan and Kit and the golfer would go down with Wes.
     */
    const again = await drawn(t);
    expect([again("Golfer", "Dan"), again("Kit", "Wes")], "sorted on 28, never 29").toEqual([true, true]);
  });

  it("flights made by handicap: 20.6 put on Blue at Registration is drawn on 28 (with Zed 5), never 29 (with Wes 36)", async () => {
    // Seeds: Zed 1, Kit 2, the golfer 3, Wes 4.
    const t = await weekend("own", [["Zed", 5.0], ["Kit", 28.6], ["Golfer", 20.6], ["Wes", 36.0]]);
    expect(await setPlayerTee(t.player.Golfer, t.blue)).toEqual({ ok: true });
    /**
     * Divisions, two flights, lowest first: Zed 5, the golfer 28 (27.87522), Kit 29 (28.6), Wes 36: Zed and the golfer, then
     * Kit and Wes. On the kept par 71 the golfer is 29 (28.87522), level with Kit, and seed order puts Kit above him: Zed and
     * Kit, then the golfer and Wes.
     */
    const flights = await drawn(t);
    expect([flights("Golfer", "Zed"), flights("Kit", "Wes"), flights("Golfer", "Wes")], "drawn on 28").toEqual([true, true, false]);
  });

  it("flights made by handicap, Kit 24.0: 20.6 put on Blue is drawn below him (27.8752, with Wes), never above him on his bare index", async () => {
    // Round 1 names no course, so its own cards are on the index; the flights are the roster's figure (ruling 23 Dec).
    const t = await weekend("own", [["Zed", 5.0], ["Golfer", 20.6], ["Kit", 24.0], ["Wes", 36.0]]);
    // The step before: nobody on a set, 5 / 20.6 / 24 / 36: the golfer is drawn with Zed.
    const first = await drawn(t);
    expect([first("Golfer", "Zed"), first("Kit", "Wes")], "the fixture: on the index the golfer is above Kit").toEqual([true, true]);
    expect(await setPlayerTee(t.player.Golfer, t.blue)).toEqual({ ok: true });
    // 5 / 24 / 27.8752 / 36: Kit goes up with Zed, the golfer down with Wes.
    const again = await drawn(t);
    expect([again("Kit", "Zed"), again("Golfer", "Wes")], "drawn on Blue's 27.8752, not on 20.6").toEqual([true, true]);
  });
});
