import { beforeEach, describe, expect, it, vi } from "vitest";
import { adjustedGrossScore, clubHandicapFrom, maximumHoleScore, scoreDifferential } from "../domain/handicap-record";
import { indexForHoles } from "../domain/handicap";
import { memberPushRefusal } from "../domain/index-change";

/**
 * THE CLUB HANDICAP RECORD: NO INDEX YET, EXACT HALVES, THE KIND OF INDEX, AND A ROUND WITH NO DAY
 * (the fault hunt's H17, F4, F5, F7 and F8, 11 Dec 2026).
 *
 * The cell `matrix.test.ts` would carry, in its own file as the other `matrix-*.test.ts` do. Worked
 * from the Rules of Handicapping (2024), never from the code:
 *
 *   Rule 3.1a  before a Handicap Index has been established "the maximum score for each hole played is
 *              limited to par + 5 strokes".
 *   Rule 3.1b  after it, net double bogey; and "where a Course Handicap is calculated at more than 54 and
 *              a player receives 4 or more strokes on a hole, the maximum hole score is par + 5".
 *   Rule 5.1a  "rounded to the nearest tenth, with .5 rounded upwards".
 *   Rule 5.1c  a minus differential is rounded "upward towards 0": -1.54 is -1.5, -1.55 is -1.5, -1.56 is -1.6.
 *   Rule 5.2a  the result of the table is rounded to the nearest tenth.
 *   Rule 4.1a  a score is recorded "in the correct chronological order".
 *
 * The services are the real ones, on stand-in rows (no database). `handicap-record.audit.test.ts` holds
 * the same on real rows.
 */

/** Par 72, stroke index in order, 71.0 / 125. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
const SI = PARS.map((_, i) => i + 1);
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
/** A card `n(hole)` over par on each hole. */
const over = (n: (i: number) => number) => PARS.map((p, i) => p + n(i));

type Row = Record<string, unknown>;
const fake = vi.hoisted(() => {
  const db = {
    member: {} as Record<string, unknown>, entries: [] as Record<string, unknown>[], cards: [] as Record<string, unknown>[], stages: [] as Record<string, unknown>[],
    events: [] as Record<string, unknown>[], courses: [] as Record<string, unknown>[], tees: [] as Record<string, unknown>[], frozen: [] as Record<string, unknown>[],
  };
  const prisma = {
    member: {
      findFirst: async () => db.member,
      update: async (a: { data: Record<string, unknown> }) => Object.assign(db.member, a.data),
    },
    player: { findMany: async () => db.entries },
    scorecard: { findMany: async () => db.cards },
    stage: { findMany: async () => db.stages },
    event: { findMany: async () => db.events },
    course: { findMany: async () => db.courses },
    tee: { findMany: async () => db.tees },
    roundHandicap: { findMany: async () => db.frozen },
    group: { findMany: async () => [] },
  };
  return { db, prisma };
});
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/auth", async (orig) => ({
  ...((await orig()) as object),
  getSession: async () => ({ userId: "u", email: "zz@example.invalid", eventId: "", role: "admin" }),
}));
vi.mock("@/lib/services/organization", async (orig) => ({
  ...((await orig()) as object),
  organizationsForOrganizer: async () => [{ id: "org" }],
}));

const { memberHandicapRecord } = await import("@/lib/services/handicap-record");
const { acceptClubHandicap } = await import("@/app/actions/roster");

let n = 0;
/** An approved card in a round of its own: `stage` overrides the round, `row` the card. */
function card(strokes: readonly (number | null)[], stage: Row = {}, row: Row = {}) {
  n += 1;
  fake.db.stages.push({
    id: `s${n}`, eventId: "e", position: n, holes: 18, playedOn: `2026-05-${String(n).padStart(2, "0")}`, courseId: "c", teeId: null,
    nine: "full", format: "Stroke Play", scoringBasis: "gross", type: "Stroke Play Round", handicapAllowance: 100, ...stage,
  });
  fake.db.cards.push({ playerId: "p", stageId: `s${n}`, strokes: JSON.stringify(strokes), status: "approved", pickUpMarks: null, ...row });
}
const entry = (id: string, e: Row = {}): Row => ({
  id, eventId: "e", handicap: 18, teeId: null, groupId: null, handicapType: "18", handicapSource: "manual", gender: "", status: "confirmed", ...e,
});
const noIndex = () => {
  Object.assign(fake.db.member, { handicap: 0, handicapSource: "none" });
  fake.db.entries = [entry("p", { handicap: 0, handicapSource: "none" })];
};

beforeEach(() => {
  n = 0;
  const course = {
    id: "c", name: "zz Course", city: "", pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(PARS.map(() => 400)),
    distanceUnit: "yards", sourceUrl: "",
  };
  Object.assign(fake.db, {
    member: { id: "m", handicap: 18, handicapType: "18", handicapSource: "manual", organizationId: "org", organization: { country: "US" } },
    entries: [entry("p")], cards: [], stages: [], frozen: [], courses: [course],
    events: [{ id: "e", courseId: "c", defaultTeeId: "t", teePolicy: "own", dates: "", startOn: "", courses: [], courseRef: course, customPars: "", customStrokeIndex: "" }],
    tees: [{ id: "t", courseId: "c", name: "White", gender: "men", courseRating: 71.0, slopeRating: 125, par: 72, pars: "", strokeIndex: "", yards: "", course: { pars: JSON.stringify(PARS) } }],
  });
});

describe("a member with no handicap yet is held to par + 5 on each hole (Rule 3.1a)", () => {
  it("12 double bogeys and 6 triples stand as 114: 38.9 a card, and three cards give 36.9", async () => {
    // 72 + 24 + 18 = 114, and no hole is over par + 5. 113 x 43 / 125 = 38.872, so 38.9; 38.9 - 2.0 = 36.9.
    // Capped as a scratch player it was 107, 32.5 a card and 30.5: over six strokes too low.
    noIndex();
    for (let k = 0; k < 3; k += 1) card(over((i) => (i < 6 ? 3 : 2)));
    const r = (await memberHandicapRecord("org", "m"))!;
    expect(r.differentials).toEqual([38.9, 38.9, 38.9]);
    expect(r.suggestion!.handicap).toBe(36.9);
  });

  it("a 12 on a par 4 counts 9, and only that hole is cut", async () => {
    // Bogey golf, 90, but a 12 for the 5 on hole 1: 97 played, 94 counted. 113 x 23 / 125 = 20.792, so 20.8.
    noIndex();
    card(over((i) => (i === 0 ? 8 : 1)));
    expect((await memberHandicapRecord("org", "m"))!.differentials).toEqual([20.8]);
    const adj = adjustedGrossScore({ strokes: over((i) => (i === 0 ? 8 : 1)), pars: PARS, strokeIndex: SI, holes: 18, courseHandicap: null, blankHole: "refuse-card", pickedUp: [] });
    expect(adj).toMatchObject({ adjusted: 94, cappedHoles: [1], usable: true });
  });

  it("strokes the committee gave for the round do not make an index: still par + 5", async () => {
    // Given 20: net double bogey on hole 1 would be 4 + 2 + 2 = 8 and the card 93, 19.9. The Rule turns on the index.
    noIndex();
    card(over((i) => (i === 0 ? 8 : 1)));
    fake.db.frozen = [{ stageId: "s1", playerId: "p", override: 20, frozen: 20, frozenExact: null }];
    expect((await memberHandicapRecord("org", "m"))!.differentials).toEqual([20.8]);
  });

  it("a hole picked up on a Stableford card counts par + 5, marked or blank; a figure nothing was said about is a score", async () => {
    noIndex();
    const points = { format: "Stableford", scoringBasis: "net" };
    const marks = (i: number) => ({ pickUpMarks: JSON.stringify(PARS.map((_, h) => (h === i ? true : null))) });
    // Hole 1 marked as picked up and written 6: 90 - 5 + 9 = 94, so 20.8.
    card(over((i) => (i === 0 ? 2 : 1)), points, marks(0));
    // The same hole left blank: the same 94.
    card(over(() => 1).map((v, i) => (i === 0 ? null : v)), points);
    // Six 6s on par 4s with nothing said (an old card). Off an index of 0 each is a pick-up's own figure; at par + 5
    // each would add three strokes the player never took. As written: 90 + 6 = 96, 113 x 25 / 125 = 22.6.
    const fours = [0, 3, 4, 5, 7, 9];
    card(over((i) => (fours.includes(i) ? 2 : 1)), points);
    expect((await memberHandicapRecord("org", "m"))!.differentials).toEqual([20.8, 20.8, 22.6]);
  });

  it("control: a declared nought is a scratch golfer's index, and is still capped as one", async () => {
    // Course handicap 71.0 - 72 = -1, so par + 2 on seventeen holes and par + 1 on stroke index 18: 107, 32.5.
    fake.db.entries = [entry("p", { handicap: 0, handicapSource: "manual" })];
    card(over((i) => (i < 6 ? 3 : 2)));
    expect((await memberHandicapRecord("org", "m"))!.differentials).toEqual([32.5]);
  });

  it("with an index, four strokes on a hole hold it to par + 5 as well (Rule 3.1b)", () => {
    expect([0, 1, 2, 3].map((s) => maximumHoleScore(4, s))).toEqual([6, 7, 8, 9]);
    expect(maximumHoleScore(4, 4)).toBe(9); // net double bogey alone would be 10
    expect(maximumHoleScore(4, -1)).toBe(5);
    expect(maximumHoleScore(3, null)).toBe(8);
    // Course handicap 60: four strokes on stroke index 1 to 6, three on the rest, so par + 5 on every hole.
    const adj = adjustedGrossScore({ strokes: PARS.map(() => 20), pars: PARS, strokeIndex: SI, holes: 18, courseHandicap: 60, blankHole: "refuse-card", pickedUp: [] });
    expect(adj.adjusted).toBe(sum(PARS) + 90);
  });
});

describe("an accepted club handicap is an 18-hole index", () => {
  it("a member marked nine-hole accepts 15.2 and the next eighteen is played off 15.2", async () => {
    Object.assign(fake.db.member, { handicap: 9, handicapType: "9" });
    fake.db.entries = [entry("p", { handicap: 9, handicapType: "9" })];
    for (let k = 0; k < 3; k += 1) card(over(() => 1)); // 90: 113 x 19 / 125 = 17.176, so 17.2 each; less 2.0
    expect(await acceptClubHandicap("m")).toEqual({ ok: true, handicap: 15.2 });
    const m = fake.db.member as { handicap: number; handicapType: string };
    expect(indexForHoles(m.handicap, m.handicapType, 18)).toBe(15.2);
  });

  it("a nine-hole figure in a tournament never goes onto Members as an 18-hole one", () => {
    const ok = { guest: false, name: "zz Doe", admin: true, association: false, nineHole: false, entryNineHole: false };
    expect(memberPushRefusal(ok)).toBeNull();
    expect(memberPushRefusal({ ...ok, entryNineHole: true })).toMatch(/nine-hole figure in this tournament/);
  });
});

describe("an exact half goes up, worked in whole numbers (Rules 5.1a, 5.1c, 5.2a)", () => {
  /** `num / den` tenths to the nearest, a half up, by counting remainders: never a floating-point half. */
  const tenths = (num: number, den: number): number => {
    const r = ((num % den) + den) % den;
    return (num - r) / den + (2 * r >= den ? 1 : 0);
  };
  it("control: the Rule's own three minus figures", () => {
    expect([-154, -155, -156].map((h) => tenths(h, 10))).toEqual([-15, -15, -16]);
  });

  it("one differential: every gross 55 to 110 on every slope and fifty-one ratings, plus figures included", () => {
    const wrong: string[] = [];
    let halves = 0, minusHalves = 0;
    for (let s = 55; s <= 155; s += 1) for (let cr = 660; cr <= 760; cr += 2) for (let g = 55; g <= 110; g += 1) {
      const num = 113 * (g * 10 - cr); // tenths of a stroke, times the slope
      if ((((2 * num) % (2 * s)) + 2 * s) % (2 * s) === s) { halves += 1; if (num < 0) minusHalves += 1; }
      const app = scoreDifferential(g, { courseRating: cr / 10, slopeRating: s, par: 72 })!;
      if (!Object.is(app, tenths(num, s) / 10 || 0)) wrong.push(`${g} off ${cr / 10}/${s}: ${app}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(halves).toBeGreaterThan(500); // the sweep met real halves,
    expect(minusHalves).toBeGreaterThan(100); // on plus figures too
  });

  it("by hand: 76 off 70.9 / 102 is 5.65, so 5.7; 61 off 70.0 / 60 is -16.95, so -16.9", () => {
    expect(scoreDifferential(76, { courseRating: 70.9, slopeRating: 102, par: 72 })).toBe(5.7);
    expect(scoreDifferential(61, { courseRating: 70.0, slopeRating: 60, par: 72 })).toBe(-16.9);
  });

  it("the average, at every size the table uses, from plus 5.0 to 40.0", () => {
    // Rule 5.2a's table: how many scores, how many of the lowest count, and the adjustment.
    const rows = [[3, 1, -20], [4, 1, -10], [5, 1, 0], [6, 2, -10], [8, 2, 0], [11, 3, 0], [14, 4, 0], [16, 5, 0], [18, 6, 0], [19, 7, 0], [20, 8, 0]] as const;
    const wrong: string[] = [];
    let halves = 0, minusHalves = 0;
    for (const [scores, counted, adjust] of rows) for (let a = -50; a <= 400; a += 1) for (let up = 0; up <= counted; up += 1) {
      // `up` of the counted differentials are a tenth higher; the rest of the record is far above and never counts.
      const low = Array.from({ length: counted }, (_, i) => a + (i < up ? 1 : 0));
      const total = sum(low) + adjust * counted;
      const want = tenths(total, counted) / 10 || 0;
      if (2 * (((total % counted) + counted) % counted) === counted) { halves += 1; if (total < 0) minusHalves += 1; }
      const record = [...Array.from({ length: scores - counted }, () => 60), ...low.map((t) => t / 10)];
      const app = clubHandicapFrom(record)!.handicap;
      if (!Object.is(app, want)) wrong.push(`${low.map((t) => t / 10).join(", ")} of ${scores}: ${app}, want ${want}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(halves).toBeGreaterThan(1500);
    expect(minusHalves).toBeGreaterThan(100);
  });

  it("by hand: 0.3 and 2.4 average 1.35, so 1.4; plus 0.3 and plus 2.4 average -1.35, so plus 1.3", () => {
    const rest = [50, 50, 50, 50, 50];
    expect(clubHandicapFrom([0.3, 2.4, ...rest])!.handicap).toBe(1.4);
    expect(clubHandicapFrom([-0.3, -2.4, ...rest])!.handicap).toBe(-1.3);
    expect(Object.is(clubHandicapFrom([0, -0.1, ...rest])!.handicap, 0)).toBe(true); // -0.05 is 0, never "-0"
  });
});

describe("a round with no day is filed on the event's own first day (Rule 4.1a)", () => {
  const twentyInMay = () => { for (let k = 0; k < 20; k += 1) card(over(() => 1)); }; // 17.2 each

  it("the newest card counts: 20 of 17.2 in May, then a 72 in September, is 15.2", async () => {
    // The last twenty are 0.9 and nineteen of 17.2. (0.9 + 7 x 17.2) / 8 = 15.1625, so 15.2. Filed under its
    // printed "12 Sep 2026" it sorted before "2026-05-01", fell out of the twenty and the answer was 17.2.
    fake.db.events.push({ ...fake.db.events[0], id: "new", startOn: "2026-09-12", dates: "12 Sep 2026" });
    fake.db.entries.push(entry("q", { eventId: "new" }));
    card(over(() => 0), { eventId: "new", playedOn: "" }, { playerId: "q" }); // read first, so arrival order cannot help
    twentyInMay();
    const r = (await memberHandicapRecord("org", "m"))!;
    expect(r.differentials.at(-1)).toBe(0.9);
    expect(r.suggestion!.handicap).toBe(15.2);
  });

  it("an event with no start day is the oldest, whatever its printed text says", async () => {
    // "Spring 2026" sorts after every ISO day, so as a date it was the newest round there is.
    fake.db.events.push({ ...fake.db.events[0], id: "old", startOn: "", dates: "Spring 2026" });
    fake.db.entries.push(entry("q", { eventId: "old" }));
    twentyInMay();
    card(over(() => 0), { eventId: "old", playedOn: "" }, { playerId: "q" });
    const r = (await memberHandicapRecord("org", "m"))!;
    expect(r.differentials[0]).toBe(0.9);
    expect(r.suggestion!.handicap).toBe(17.2);
  });

  it("two undated rounds of one event stay in the order they were played, however the rows arrive", async () => {
    fake.db.events[0].startOn = "2026-06-01";
    card(over(() => 1), { playedOn: "", position: 1 }); // round 2: 17.2
    card(over(() => 0), { playedOn: "", position: 0 }); // round 1: 0.9
    expect((await memberHandicapRecord("org", "m"))!.differentials).toEqual([0.9, 17.2]);
  });
});
