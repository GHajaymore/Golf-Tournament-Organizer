import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE STROKES A ROUND WAS SCORED ON STAND, WHATEVER BECOMES OF THE TEES (the tees list of 20 Dec 2026, T1 to T10).
 *
 * The change to come stores which tees each player's handicap was worked from. Every row here is the half that can be asked
 * before those columns exist: the STROKES, which must be the same before and after it. So every row is STAY. The halves that
 * read a stored set (own, flight, used) wait for the migration, and are added to these same rows then.
 *
 * Where a row says nothing moved, the WHOLE stored row is compared, so the new columns are in the question the day they come.
 *
 * zz Ardmore, par 71. Rules of Handicapping 6.1: index x slope / 113 + (rating - par), worked below in whole 1130ths of a
 * stroke, which is not the app's way, and by hand:
 *   Cal  15.2 off White   15.2 x 125/113 = 16.814 - 0.9 = 15.914  16
 *   Eve  18.4 off Yellow  18.4 x 118/113 = 19.214 - 2.8 = 16.414  16
 *   Ann  20.6 off White   20.6 x 125/113 = 22.788 - 0.9 = 21.888  22     off Yellow 18.712  19
 *   Cal  15.2 off Red     15.2            - 3.4 = 11.8             12
 *   Dee  12.7 off Red     12.7            - 3.4 =  9.3              9
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-strokes-a-round-was-scored-on-stand.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TEESTAND";

let signedIn: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => signedIn, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const desk = await import("@/app/actions/tournament");
const { clearAsShown } = await import("./clear-as-shown");
const { loadEventState } = await import("@/lib/services/tournament");
const { FROZEN_HANDICAP_REFUSAL } = await import("@/lib/domain/round-handicap");

type Score = number | null;
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const PAR = 71;
const SETS = {
  white: { name: "White", courseRating: 70.1, slopeRating: 125, par: PAR },
  yellow: { name: "Yellow", courseRating: 68.2, slopeRating: 118, par: PAR },
  red: { name: "Red", courseRating: 67.6, slopeRating: 113, par: PAR },
};
type SetKey = keyof typeof SETS;
const INDEX = { cal: 15.2, eve: 18.4, ann: 20.6, bea: 10, dee: 12.7 };
type Who = keyof typeof INDEX;
/** The Rules' own figure, counted in 1130ths of a stroke and rounded once, a half upwards. */
const strokesOff = (who: Who, set: SetKey) => {
  const t = SETS[set];
  const exact = Math.round(INDEX[who] * 10) * t.slopeRating + 113 * (Math.round(t.courseRating * 10) - PAR * 10);
  return Math.floor((2 * exact + 1130) / 2260);
};
const NO_CARD: Score[] = new Array<Score>(18).fill(null);
const ONE_HOLE: Score[] = NO_CARD.map((_, i) => (i === 0 ? 5 : null));

const email = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
let organizationId = "";
let courseId = "";
const setIds: Record<SetKey, string> = { white: "", yellow: "", red: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  const courses = await prisma.course.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  courseId = (
    await prisma.course.create({
      data: { organizationId, name: `${TAG} zz Ardmore`, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(new Array(18).fill(380)), strokeIndex: JSON.stringify(SI) },
    })
  ).id;
  for (const [position, key] of (["white", "yellow", "red"] as const).entries()) {
    setIds[key] = (await prisma.tee.create({ data: { courseId, position, ...SETS[key] } })).id;
  }
}, 60_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/* ── the round ───────────────────────────────────────────────────────── */

let eventId = "";
let stageId = "";
let flights = { a: "", c: "" };
let ids: Partial<Record<Who, string>> = {};
let made = 0;
const idOf = (who: Who) => ids[who]!;
const entered = async (who: Who, groupId: string, own: SetKey | null) => {
  ids[who] = (
    await prisma.player.create({
      data: { eventId, groupId, name: `${TAG} ${who}`, email: email(who), handicap: INDEX[who], seed: Object.keys(ids).length + 1, status: "confirmed", teeId: own ? setIds[own] : null },
    })
  ).id;
};
/**
 * Cal (and Bea, for T10) in flight A on White; Eve in flight C with no tees; Ann in flight C with her own set, White.
 * The round is off Yellow, or names no course at all.
 */
async function theRound(over: { policy?: "own" | "flight"; course?: "Ardmore, Yellow" | "none named"; casual?: boolean } = {}) {
  const named = over.course !== "none named";
  ids = {};
  made += 1;
  const event = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${made}`, shape: over.casual ? "match" : "single", status: "live", launchedAt: new Date(), format: "stroke", dates: "", course: named ? "zz Ardmore" : "", city: "",
      address: "", regDeadline: "", shareToken: `${TAG}-${made}-${process.pid}`, teePolicy: over.policy ?? "own",
      ...(named
        ? { courseId, defaultTeeId: setIds.yellow }
        : { customPars: JSON.stringify(PARS), customYards: JSON.stringify(new Array(18).fill(380)), customStrokeIndex: JSON.stringify(SI) }),
    },
  });
  eventId = event.id;
  if (named) await prisma.eventCourse.create({ data: { eventId, courseId } });
  await prisma.account.create({ data: { eventId, email: email("desk"), name: `${TAG} desk`, role: "admin" } });
  stageId = (
    await prisma.stage.create({
      data: {
        eventId, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100, courseId: named ? courseId : null,
      },
    })
  ).id;
  flights = {
    a: (await prisma.group.create({ data: { eventId, name: "A", position: 0, teeId: setIds.white } })).id,
    c: (await prisma.group.create({ data: { eventId, name: "C", position: 1, teeId: null } })).id,
  };
  await entered("cal", flights.a, null);
  await entered("bea", flights.a, null);
  await entered("eve", flights.c, null);
  await entered("ann", flights.c, "white");
  signedIn = { eventId, email: email("desk"), viewRole: "admin", name: `${TAG} desk`, role: "admin", userId: "zz", accountId: "" };
}
beforeEach(() => {
  signedIn = null;
});

/** A card reaches the club with one hole on it. The first of them is what the round is scored on from then on. */
const cardIn = async (who: Who) => {
  const res = await desk.saveScorecard(stageId, idOf(who), ONE_HOLE, undefined, NO_CARD);
  expect(res.ok, `CONTROL: ${who}'s card went in`).toBe(true);
};
const strokes = async (...who: Who[]) => {
  const state = await loadEventState(eventId);
  return Object.fromEntries(who.map((w) => [w, state!.strokeHandicapFor(idOf(w), stageId)]));
};
/** Everything stored of each player's handicap for this round: every column there is. */
const stored = async () => prisma.roundHandicap.findMany({ where: { stageId }, orderBy: { playerId: "asc" } });
const storedOf = async (who: Who) => prisma.roundHandicap.findUnique({ where: { stageId_playerId: { stageId, playerId: idOf(who) } } });

/* ── the list ────────────────────────────────────────────────────────── */

describe("the figures themselves, by hand and by a second way", () => {
  it.each([
    { who: "cal" as const, set: "white" as const, is: 16 },
    { who: "eve" as const, set: "yellow" as const, is: 16 },
    { who: "ann" as const, set: "white" as const, is: 22 },
    { who: "ann" as const, set: "yellow" as const, is: 19 },
    { who: "cal" as const, set: "red" as const, is: 12 },
    { who: "dee" as const, set: "red" as const, is: 9 },
    { who: "bea" as const, set: "white" as const, is: 10 },
    { who: "bea" as const, set: "red" as const, is: 7 },
  ])("$who off $set: $is", ({ who, set, is }) => {
    expect(strokesOff(who, set)).toBe(is);
  });
});

describe("the strokes a round was scored on", () => {
  it("case T1 STAY: the first card is stored: Cal 16, Eve 16, Ann 22, before it and after it", async () => {
    await theRound();
    const right = { cal: 16, eve: 16, ann: 22 };
    expect(await strokes("cal", "eve", "ann")).toEqual(right);
    expect((await stored()).length, "CONTROL: nothing is stored before the first card").toBe(0);
    await cardIn("cal");
    expect(await strokes("cal", "eve", "ann")).toEqual(right);
    expect([(await storedOf("cal"))?.frozen, (await storedOf("eve"))?.frozen, (await storedOf("ann"))?.frozen]).toEqual([16, 16, 22]);
  });

  it("case T1, its twin STAY: no course is named: 15, 18 and 21, each the index itself", async () => {
    await theRound({ course: "none named" });
    await cardIn("cal");
    expect(await strokes("cal", "eve", "ann")).toEqual({ cal: 15, eve: 18, ann: 21 });
  });

  it("case T3 STAY: the tees go by flight only: Ann's own set does not count, and she has 19 off Yellow", async () => {
    await theRound({ policy: "flight" });
    await cardIn("cal");
    expect(await strokes("cal", "eve", "ann")).toEqual({ cal: 16, eve: 16, ann: 19 });
  });

  it("case T4 STAY: the flights are made again after it, all on Red: nothing stored changes, and nobody's strokes", async () => {
    await theRound();
    await cardIn("cal");
    const before = await stored();
    const again = await prisma.group.create({ data: { eventId, name: "A again", position: 2, teeId: setIds.red } });
    await prisma.player.updateMany({ where: { eventId }, data: { groupId: again.id } });
    await prisma.group.deleteMany({ where: { eventId, id: { in: [flights.a, flights.c] } } });
    await cardIn("eve");
    expect(await stored()).toEqual(before);
    expect(await strokes("cal", "eve", "ann")).toEqual({ cal: 16, eve: 16, ann: 22 });
  });

  it("case T5 STAY: Dee is entered after it, in a flight on Red, and the next card is stored: Dee has 9, and the others are as they were", async () => {
    await theRound();
    await cardIn("cal");
    const before = await stored();
    const red = await prisma.group.create({ data: { eventId, name: "D", position: 2, teeId: setIds.red } });
    await entered("dee", red.id, null);
    expect(await storedOf("dee"), "CONTROL: nothing is stored for Dee yet").toBeNull();
    await cardIn("eve");
    expect((await storedOf("dee"))?.frozen).toBe(9);
    expect((await stored()).filter((r) => r.playerId !== idOf("dee"))).toEqual(before);
    expect(await strokes("cal", "eve", "ann", "dee")).toEqual({ cal: 16, eve: 16, ann: 22, dee: 9 });
  });

  it("case T6a STAY: the committee gives Cal 12 before any score, and then the first card is stored: he has 12, the others theirs", async () => {
    await theRound();
    expect(await desk.setRoundHandicapOverride(stageId, idOf("cal"), 12)).toMatchObject({ ok: true });
    await cardIn("eve");
    expect(await strokes("cal", "eve", "ann")).toEqual({ cal: 12, eve: 16, ann: 22 });
    expect((await storedOf("cal"))?.frozen).toBe(12);
  });

  it("case T6b STAY: the same after the first card: refused in words, and nothing stored changes", async () => {
    await theRound();
    await cardIn("cal");
    const before = await stored();
    expect(await desk.setRoundHandicapOverride(stageId, idOf("cal"), 12)).toEqual({ ok: false, error: FROZEN_HANDICAP_REFUSAL });
    expect(await stored()).toEqual(before);
    expect(await strokes("cal", "eve", "ann")).toEqual({ cal: 16, eve: 16, ann: 22 });
  });

  it.each([{ how: "the last score is taken off", whole: false }, { how: "the whole round is cleared", whole: true }])(
    "case T7 STAY: $how: nothing is kept; then Cal's flight goes to Red and a first card is stored: Cal has 12",
    async ({ whole }) => {
      await theRound();
      await cardIn("cal");
      if (whole) {
        // Clearing a round is set-up, which a started tournament locks: put back to draft for the press, then started again.
        await prisma.event.update({ where: { id: eventId }, data: { status: "draft", launchedAt: null } });
        expect(await clearAsShown(stageId), "CONTROL: the round was cleared").toMatchObject({ ok: true });
        await prisma.event.update({ where: { id: eventId }, data: { status: "live", launchedAt: new Date() } });
      } else {
        expect((await desk.saveScorecard(stageId, idOf("cal"), NO_CARD, undefined, ONE_HOLE)).ok, "CONTROL: the score was taken off").toBe(true);
      }
      expect((await stored()).map((r) => [r.frozen, r.frozenExact, r.frozenPar, r.frozenIndex, r.frozenAllowance, r.frozenAt]).filter((r) => r.some((v) => v !== null))).toEqual([]);
      await prisma.group.update({ where: { id: flights.a }, data: { teeId: setIds.red } });
      await cardIn("eve");
      expect(await strokes("cal", "eve", "ann")).toEqual({ cal: 12, eve: 16, ann: 22 });
      expect((await storedOf("cal"))?.frozen).toBe(12);
    },
  );

  it("case T8 STAY: a casual round: Cal's index is put right to 18.0: he has 19 at once and after the next card, and the allowance and the others are as they were", async () => {
    await theRound({ casual: true });
    await cardIn("cal");
    const before = await stored();
    const allowance = (await storedOf("cal"))?.frozenAllowance;
    expect(await desk.updateSignup(idOf("cal"), { handicap: 18 })).toMatchObject({ ok: true });
    expect([(await storedOf("cal"))?.frozen, (await storedOf("cal"))?.frozenAllowance], "let go, but for the allowance").toEqual([null, allowance]);
    // 18 x 125 / 113 = 19.912, less 0.9 = 19.012.
    expect(await strokes("cal", "eve", "ann")).toEqual({ cal: 19, eve: 16, ann: 22 });
    await cardIn("eve");
    expect([(await storedOf("cal"))?.frozen, (await storedOf("cal"))?.frozenAllowance]).toEqual([19, allowance]);
    expect((await stored()).filter((r) => r.playerId !== idOf("cal"))).toEqual(before.filter((r) => r.playerId !== idOf("cal")));
  });

  it("case T10 STAY: two first cards at one instant, and flight A's tees changed between: Cal and Bea are both off White or both off Red, never one of each", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      await theRound();
      await Promise.all([cardIn("cal"), prisma.group.update({ where: { id: flights.a }, data: { teeId: setIds.red } }), cardIn("eve")]);
      const rows = await stored();
      expect(rows.length, "one row each").toBe(4);
      expect(new Set(rows.map((r) => r.frozenAt?.getTime())).size, "one card's set of values").toBe(1);
      const pair = `${(await storedOf("cal"))?.frozen}, ${(await storedOf("bea"))?.frozen}`;
      expect(["16, 10", "12, 7"]).toContain(pair);
      expect([(await storedOf("eve"))?.frozen, (await storedOf("ann"))?.frozen]).toEqual([16, 22]);
      seen.add(pair);
    }
    expect(seen.size).toBeGreaterThan(0);
  }, 60_000);
});
