import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD (round E, the tees group): H13-10 and H13-13, on real rows.
 *
 * H13-10 "Women do not play the women's tees the committee chose" (RD-40). The ladies' default (`ladiesTeeOn`, the
 * lowest-rated women's set) is a rung ABOVE the set named for the tournament, the round or the match. So where the
 * committee names a women's set itself, a woman is moved off it onto another women's set. The cure (PE build note,
 * pe-review-1830-1831 PR 1): a set somebody CHOSE that is on this course and is itself a women's set IS the ladies' set.
 *
 * H13-13 "Women's tees can become the men's standard". Where nobody chose, the default set is the first rated by
 * position (`defaultTeeFor`), whoever it is rated for. A directory card that lists the women's sets first prices the
 * men off a women's rating. The cure: the default skips a women's set while the course has another. A player with no
 * gender recorded is priced like a man (the Golf Product Lead, 22 Dec, 3): 12.4 off the men's White, 13.
 *
 * EVERY FIGURE IS WORKED BY HAND, Rules of Handicapping 6.1a: Course Handicap = Index x Slope / 113 + (Course Rating -
 * Par), with the PAR OF THE CARD the round is scored on (GP-1a), here 71, at 100%, rounded once. The machine works it
 * below in 1/1130ths of a stroke, never through the app's arithmetic:
 *
 *   12.4 off a women's White 75.6 / 134:  1661.6 / 113 = 14.704; + 4.6 = 19.304  ->  19
 *   12.4 off a women's Red   71.0 / 120:  1488.0 / 113 = 13.168; + 0.0 = 13.168  ->  13
 *   12.4 off a men's White   70.1 / 125:  1550.0 / 113 = 13.717; - 0.9 = 12.817  ->  13
 *   12.4 off a women's Red   75.6 / 134 (H13-13's directory card): as the first row, 19
 *
 * Each case reads the board (`strokeHandicapFor`) and the round's own handicap list (`roundHandicapsFor`), or for a
 * match `matchHandicapFor`. Rows are this file's, under `zz-womens-set`, deleted by the mark in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-set-chosen-for-women-is-played.audit.test.ts
 */
vi.mock("@/lib/auth", () => ({ getSession: async () => null, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { loadEventState } = await import("@/lib/services/tournament");
const { roundHandicapsFor } = await import("@/lib/services/round-handicap");

const prisma = new PrismaClient();
const TAG = "zz-womens-set";
const RUN = randomBytes(4).toString("hex");

/** Rule 6.1a in whole numbers: tenths of an index and of a rating, the card's par, rounded once, a half upwards. */
const byTheRule = (indexTenths: number, ratingTenths: number, slope: number, par: number) =>
  Math.floor((2 * (indexTenths * slope + (ratingTenths - par * 10) * 113) + 1130) / 2260);

/** zz Ardmore's card, the Golf Product Lead's of 20 Dec: par 71, a stroke index once each. */
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
const CARD_PAR = PARS.reduce((a, b) => a + b, 0);

const ON_WOMENS_WHITE = byTheRule(124, 756, 134, CARD_PAR);
const ON_WOMENS_RED = byTheRule(124, 710, 120, CARD_PAR);
const ON_MENS_WHITE = byTheRule(124, 701, 125, CARD_PAR);
/** The directory's women's Red carries the same figures as the women's White above, so the same 19. */
const ON_DIRECTORY_RED = byTheRule(124, 756, 134, CARD_PAR);

type SetRow = { name: string; gender: string; rating: number; slope: number };
const MENS_WHITE: SetRow = { name: "White", gender: "men", rating: 70.1, slope: 125 };
const WOMENS_WHITE: SetRow = { name: "White (women)", gender: "women", rating: 75.6, slope: 134 };
const WOMENS_RED: SetRow = { name: "Red", gender: "women", rating: 71.0, slope: 120 };
/** H13-13's card, as a directory lists it: the women's set first. */
const DIRECTORY_RED: SetRow = { name: "Red", gender: "women", rating: 75.6, slope: 134 };

const f = { org: "" };
let made = 0;

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs.map((o) => o.id) } } });
}

/** A course with zz Ardmore's card and the sets given, in that order of position. Returns the course and each set's id by name. */
async function course(label: string, sets: SetRow[]) {
  made += 1;
  const c = await prisma.course.create({
    data: {
      organizationId: f.org, name: `${TAG} ${label} ${made}`, city: "",
      pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(new Array(18).fill(380)),
    },
  });
  const ids: Record<string, string> = {};
  for (const [position, s] of sets.entries()) {
    ids[s.name] = (
      await prisma.tee.create({ data: { courseId: c.id, name: s.name, gender: s.gender, courseRating: s.rating, slopeRating: s.slope, par: CARD_PAR, position } })
    ).id;
  }
  return { id: c.id, set: ids };
}

interface Field {
  event: string;
  round: string;
  eve: string;
  cal: string;
}

/** One tournament at `courseId`: one round, Eve (a woman) and Cal (a man), both 12.4, nobody put on any tees. */
async function tournament(courseId: string, over: { event?: Record<string, unknown>; round?: Record<string, unknown> } = {}): Promise<Field> {
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: f.org, name: `${TAG} ladies day ${made} ${RUN}`, status: "draft", shape: "single", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40,
      shareToken: randomBytes(10).toString("hex"), courseId, teePolicy: "own", ...over.event,
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const round = await prisma.stage.create({
    data: {
      eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net",
      handicapAllowance: 100, ...over.round,
    },
  });
  const golfer = (name: string, gender: string, seed: number) =>
    prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email: `${TAG}-${name.toLowerCase()}-${made}-${RUN}@example.invalid`, seed, status: "confirmed", handicap: 12.4, gender },
    });
  const eve = await golfer("Eve", "F", 1);
  const cal = await golfer("Cal", "M", 2);
  return { event: event.id, round: round.id, eve: eve.id, cal: cal.id };
}

/** What the player is given in the round, read by the board and by the round's own list. Both, because two readers have disagreed before. */
async function given(t: Field, playerId: string): Promise<[number, number | undefined]> {
  const board = (await loadEventState(t.event))!.strokeHandicapFor(playerId, t.round);
  const list = (await roundHandicapsFor(t.event, t.round)).find((r) => r.playerId === playerId)?.handicap;
  return [board, list];
}

beforeAll(async () => {
  await cleanup();
  f.org = (await prisma.organization.create({ data: { name: `${TAG} club ${RUN}`, kind: "club" } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the figures, worked by hand", () => {
  it("12.4 is 19 off the women's White, 13 off the women's Red, 13 off the men's White, on a par-71 card", () => {
    expect(CARD_PAR).toBe(71);
    expect([ON_WOMENS_WHITE, ON_WOMENS_RED, ON_MENS_WHITE]).toEqual([19, 13, 13]);
    // The absolute row, in decimals: 12.4 x 134 / 113 = 14.704, + (75.6 - 71) = 19.304.
    expect(Math.abs((12.4 * 134) / 113 + (75.6 - 71) - 19.304)).toBeLessThan(0.001);
  });
});

describe("H13-10: a women's set the committee CHOSE is the one a woman plays", () => {
  const ladiesCourse = () => course("ladies links", [MENS_WHITE, WOMENS_WHITE, WOMENS_RED]);

  it("chosen for the tournament: Eve plays the women's White, 19, not the lower-rated Red's 13", async () => {
    const c = await ladiesCourse();
    const t = await tournament(c.id, { event: { defaultTeeId: c.set[WOMENS_WHITE.name] } });
    expect(await given(t, t.eve)).toEqual([ON_WOMENS_WHITE, ON_WOMENS_WHITE]);
  });

  it("chosen for the round, with the men's White on the tournament: Eve plays the round's women's White, 19", async () => {
    const c = await ladiesCourse();
    const t = await tournament(c.id, { event: { defaultTeeId: c.set[MENS_WHITE.name] }, round: { teeId: c.set[WOMENS_WHITE.name] } });
    expect(await given(t, t.eve)).toEqual([ON_WOMENS_WHITE, ON_WOMENS_WHITE]);
  });

  it("chosen for a match: Eve plays the match's women's White, 19", async () => {
    const c = await ladiesCourse();
    const t = await tournament(c.id, {
      event: { defaultTeeId: c.set[MENS_WHITE.name] },
      round: { type: "Round Robin", format: "Match Play" },
    });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} flight`, position: 0 } });
    const fay = await prisma.player.create({
      data: { eventId: t.event, name: `${TAG} Fay`, email: `${TAG}-fay-${made}-${RUN}@example.invalid`, seed: 3, status: "confirmed", handicap: 20.6, gender: "F" },
    });
    const m = await prisma.match.create({
      data: { eventId: t.event, stageId: t.round, groupId: flight.id, round: 1, playerAId: t.eve, playerBId: fay.id, holes: "[]", teeId: c.set[WOMENS_WHITE.name] },
    });
    expect((await loadEventState(t.event))!.matchHandicapFor(t.eve, m.id)).toBe(ON_WOMENS_WHITE);
  });

  it("CONTROL: the men's White on the tournament and nothing else said: Eve plays the ladies' set, the Red, 13", async () => {
    const c = await ladiesCourse();
    const t = await tournament(c.id, { event: { defaultTeeId: c.set[MENS_WHITE.name] } });
    expect(await given(t, t.eve)).toEqual([ON_WOMENS_RED, ON_WOMENS_RED]);
    expect(await given(t, t.cal)).toEqual([ON_MENS_WHITE, ON_MENS_WHITE]);
  });

  it("CONTROL: her flight on the women's White: 19, as today", async () => {
    const c = await ladiesCourse();
    const t = await tournament(c.id, { event: { defaultTeeId: c.set[MENS_WHITE.name] } });
    const flight = await prisma.group.create({ data: { eventId: t.event, name: `${TAG} ladies`, position: 0, teeId: c.set[WOMENS_WHITE.name] } });
    await prisma.player.update({ where: { id: t.eve }, data: { groupId: flight.id } });
    expect(await given(t, t.eve)).toEqual([ON_WOMENS_WHITE, ON_WOMENS_WHITE]);
  });

  it("CONTROL: one set for everyone, the women's White: 19, as today", async () => {
    const c = await ladiesCourse();
    const t = await tournament(c.id, { event: { defaultTeeId: c.set[WOMENS_WHITE.name], teePolicy: "one" } });
    expect(await given(t, t.eve)).toEqual([ON_WOMENS_WHITE, ON_WOMENS_WHITE]);
  });
});

describe("H13-13: where nobody chose, a women's set is not the men's default", () => {
  it("the women's Red listed first, the men's White second, nothing chosen: Cal plays the White, 13, not the Red's 19", async () => {
    const c = await course("imported links", [DIRECTORY_RED, MENS_WHITE]);
    const t = await tournament(c.id);
    expect(await given(t, t.cal)).toEqual([ON_MENS_WHITE, ON_MENS_WHITE]);
  });

  it("a player with NO gender recorded on that card, nothing chosen: priced like a man, off the White, 13, not the Red's 19", async () => {
    // The Golf Product Lead, 22 Dec (golf-ruling-tees-round-e, 3): the ladies' set only on a recorded "F"; otherwise
    // the course's first rated set that is not a women's set. Nothing extra is said.
    const c = await course("imported links", [DIRECTORY_RED, MENS_WHITE]);
    const t = await tournament(c.id);
    const kit = await prisma.player.create({
      data: { eventId: t.event, name: `${TAG} Kit`, email: `${TAG}-kit-${made}-${RUN}@example.invalid`, seed: 3, status: "confirmed", handicap: 12.4, gender: "" },
    });
    expect(await given(t, kit.id)).toEqual([ON_MENS_WHITE, ON_MENS_WHITE]);
  });

  it("and a round at a second course listed the same way, nothing chosen for it: Cal plays that course's White, 13", async () => {
    const home = await course("home links", [MENS_WHITE]);
    const away = await course("away links", [DIRECTORY_RED, MENS_WHITE]);
    const t = await tournament(home.id, { event: { defaultTeeId: home.set[MENS_WHITE.name] }, round: { courseId: away.id } });
    await prisma.eventCourse.create({ data: { eventId: t.event, courseId: away.id } });
    expect(await given(t, t.cal)).toEqual([ON_MENS_WHITE, ON_MENS_WHITE]);
  });

  it("CONTROL: Eve on that card plays the ladies' set, the Red, 19, as today", async () => {
    const c = await course("imported links", [DIRECTORY_RED, MENS_WHITE]);
    const t = await tournament(c.id);
    expect(await given(t, t.eve)).toEqual([ON_DIRECTORY_RED, ON_DIRECTORY_RED]);
  });

  it("CONTROL: a course with ONLY a women's set still prices Cal off it, 19, never his bare index", async () => {
    const c = await course("ladies only links", [DIRECTORY_RED]);
    const t = await tournament(c.id);
    expect(await given(t, t.cal)).toEqual([ON_DIRECTORY_RED, ON_DIRECTORY_RED]);
  });

  it("CONTROL: the committee CHOSE the women's Red for the tournament: Cal plays what was chosen, 19", async () => {
    const c = await course("chosen links", [DIRECTORY_RED, MENS_WHITE]);
    const t = await tournament(c.id, { event: { defaultTeeId: c.set[DIRECTORY_RED.name] } });
    expect(await given(t, t.cal)).toEqual([ON_DIRECTORY_RED, ON_DIRECTORY_RED]);
  });
});
