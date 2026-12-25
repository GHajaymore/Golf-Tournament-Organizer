import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";
import { completeAnyway } from "./complete-anyway";
import { GROSS_MEDAL, MONEY_INDEX, NET_MEDAL, noIndexClub, PARS, type Day, type Holds, type RoundData, type Session } from "./no-index-fixture";

/**
 * "BEST NET" ON A GROSS MEDAL AT A COURSE WITH PARS AND NO STROKE INDEX, on real rows (Test Engineer, 24 Dec 2026). Tests only,
 * written before the cure from the golf ruling of 24 Dec 2026 (fifteenth sheet, item 3), by somebody who is not building it.
 *
 * THE RULING FOR THIS CHANGE: the prize places nobody and says so; staff may still name a winner; the gross board and Best gross do
 * not move. (Working it on the total comes later, by 29 Jan, and turns the first rows here into the net order.)
 *
 * BY HAND, a net total being the gross less the playing handicap (Rule 3.3), and a plus handicap being added:
 *   zz-Dee +2   71 + 2  = 73      zz-Ann 0    72 - 0  = 72      zz-Bea 3   74 - 3  = 71
 *   zz-Cal 12   83 - 12 = 71      zz-Eve 20   85 after 17 holes: no total, gross or net (Rule 3.3c)
 * Gross order: Dee 71, Ann 72, Bea 74, Cal 83. Net, with the index in: Bea and Cal before Ann, and Dee last. Today, with no index, the
 * prize opens on the gross order, so it offers Dee, who is last.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/best-net-without-an-index.audit.test.ts
 */
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setEventStatus, setPrizeWinner } = await import("@/app/actions/tournament");
const { BOARDS_NEED_AN_INDEX_ON } = await import("@/lib/domain/rule-dates");
const { prizeAwardWhenNow, prizeFieldFor } = await import("@/lib/services/prize-field");
const { loadEventState, standingRows } = await import("@/lib/services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-best-net";
const club = noIndexClub(prisma, TAG);

/** A card of `total`, par and over: the shots over go on the first holes, one each. 71 is a birdie on the 1st. */
const card = (total: number) => PARS.map((p, h) => (total < 72 ? (h === 0 ? p - 1 : p) : p + (h < total - 72 ? 1 : 0)));
/** 67 is par for the first seventeen: one over on each, and one more on the 1st. The 18th is blank. */
const EVE = PARS.map((p, h) => (h === 17 ? null : p + (h === 0 ? 2 : 1)));

/** One over on each of these holes and par on the rest. */
const overOn = (...holes: number[]) => PARS.map((p, h) => (holes.includes(h + 1) ? p + 1 : p));

interface Staged {
  strokes?: Partial<Record<"Bea" | "Cal", (number | null)[]>>;
  event?: Partial<Prisma.EventUncheckedCreateInput>;
}
async function medal(holds: Holds, rounds: RoundData[] = [GROSS_MEDAL], { strokes = {}, event }: Staged = {}) {
  const made = await club.day(holds, rounds, { index: MONEY_INDEX, event });
  session.current = made.session;
  const { eventId } = made.day;
  const field = [
    { name: "Ann", off: 0, strokes: card(72) },
    { name: "Bea", off: 3, strokes: strokes.Bea ?? card(74) },
    { name: "Cal", off: 12, strokes: strokes.Cal ?? card(83) },
    { name: "Dee", off: -2, strokes: card(71) },
    { name: "Eve", off: 20, strokes: EVE },
  ];
  const id: Record<string, string> = {};
  for (const p of field) id[p.name] = await club.golfer(eventId, p.name, p.off);
  for (const stageId of made.day.rounds) {
    for (const p of field) await club.card(eventId, stageId, id[p.name], p.strokes);
    await club.close(stageId);
  }
  return { day: made.day, id };
}
const stateOf = async (day: Day) => (await loadEventState(day.eventId))!;
const prizes = async (day: Day) => prizeFieldFor(await stateOf(day), await prizeAwardWhenNow(day.eventId));
/** A picker's list as "who, and which place", those with a place first. */
const places = (list: { name: string; place: number | null }[] | null | undefined) =>
  (list ?? []).filter((p) => p.place !== null).map((p) => [p.name.replace(`${TAG} `, ""), p.place]);
const GROSS_ORDER = [["Dee", 1], ["Ann", 2], ["Bea", 3], ["Cal", 4]];

beforeAll(club.open, 60_000);
beforeEach(() => {
  session.current = null;
});
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("Best net on a gross medal, the course with no index", () => {
  it("the worked example is what the header says", () => {
    const sum = (s: (number | null)[]) => s.reduce<number>((a, b) => a + (b ?? 0), 0);
    expect([72, 74, 83, 71].map((n) => sum(card(n)))).toEqual([72, 74, 83, 71]);
    expect([sum(EVE), EVE.filter((s) => s !== null).length]).toEqual([85, 17]);
  });

  /** RED until cured: today it opens on Dee, the last of the four by the Rules. */
  it("places nobody, while the round is only closed and once the tournament is completed", async () => {
    const { day } = await medal("pars");
    expect(places((await prizes(day)).byScore.net), "play is over").toEqual([]);
    expect(await completeAnyway((yes) => setEventStatus(day.eventId, "completed", false, yes))).toMatchObject({ ok: true });
    expect(places((await prizes(day)).byScore.net), "completed").toEqual([]);
  });

  /** RED. */
  it("and says why, and how to work it out", async () => {
    const { day } = await medal("pars");
    expect(JSON.stringify(await prizes(day))).toContain(
      `No net order yet: ${day.courseName} has no stroke index on its card. Work it out by hand (gross less the playing handicap) and choose the winner.`,
    );
  });

  /** The same prize named for a round, "Round 1 — Best net", reads that round's own list. "none" is RED until B2 is built. */
  it.each(["pars", "none"] as const)("a round's own Best net places nobody either (its course holds: %s), and its Best gross stands", async (holds) => {
    const { day } = await medal(holds, [GROSS_MEDAL, GROSS_MEDAL]);
    const [first] = (await prizes(day)).rounds;
    expect(places(first.byScore.net)).toEqual([]);
    expect(places(first.byScore.gross)).toEqual(GROSS_ORDER);
  });

  /** GREEN today, and to stay so. */
  it("everybody is still listed, Best gross and the board are in gross order, and staff may name the winner they worked out", async () => {
    const { day, id } = await medal("pars");
    const field = await prizes(day);
    expect((field.byScore.net ?? []).map((p) => p.id).sort()).toEqual(Object.values(id).sort());
    expect(places(field.byScore.gross)).toEqual(GROSS_ORDER);
    expect(places(field.players)).toEqual(GROSS_ORDER);
    expect(standingRows(await stateOf(day)).slice(0, 4).map((r) => r.id)).toEqual([id.Dee, id.Ann, id.Bea, id.Cal]);
    const prize = await prisma.prize.create({ data: { eventId: day.eventId, category: "Best net" }, select: { id: true } });
    expect(await setPrizeWinner(prize.id, id.Bea)).toMatchObject({ ok: true });
  });

  /** Row of the builder's (the ruling's addendum, A5): money and prizes already given out are not asked for again. */
  it("completed before the day: Best net stays as it was published, and nothing is said under it", async () => {
    const { day } = await medal("pars");
    await club.completedOn(day.eventId, new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 86_400_000));
    const field = await prizes(day);
    expect(places(field.byScore.net)[0]).toEqual(["Dee", 1]);
    expect(field.waits).toEqual({ nobody: null, net: null });
  });

  /** GREEN today: a gross total needs no index, whatever the round is ranked on. */
  it("a net medal there: Best gross is still placed, and Best net is not", async () => {
    const { day } = await medal("pars", [NET_MEDAL]);
    const { byScore } = await prizes(day);
    expect(places(byScore.gross)).toEqual(GROSS_ORDER);
    expect(places(byScore.net)).toEqual([]);
  });

  /** GREEN today. */
  it("CONTROL. the index in: Best net is Bea and Cal, then Ann, then Dee, and nobody who came in short", async () => {
    const { day } = await medal("whole");
    const net = places((await prizes(day)).byScore.net);
    expect(net.slice(0, 2).map(([name]) => name).sort()).toEqual(["Bea", "Cal"]);
    expect(net.slice(2)).toEqual([["Ann", 3], ["Dee", 4]]);
  });
});

/**
 * THE ROUND HAS NO CARD AT ALL (the ruling's second addendum, 24 Dec 2026, B2). Read with no index every hole is an 18, so nobody is given a
 * stroke and the prize opens on an order the Rules do not give, as it did on pars alone. The same answer, with the reason that is true there.
 *
 * BY HAND, on the ruling's own cards N1 to N4 (Rule 3.3, and Committee Procedures 5A(6) for the tie):
 *   Bea 3    one over on the 1st and the 10th            74 - 3  = 71   last nine 36 + 1 = 37, less 1.5 = 35.5
 *   Cal 12   one over on the 1st to 5th, 10th to 15th    83 - 12 = 71   last nine 36 + 6 = 42, less 6   = 36
 *   Ann 0    par                                         72 - 0  = 72
 *   Dee +2   a birdie on the 1st                         71 + 2  = 73
 * Hole by hole says the same of the tie: all three of Bea's strokes are on 16, 17 and 18, 37 - 3 = 34; six of Cal's twelve are on the
 * last nine (its indexes are 5, 11, 7, 13, 15, 17, 1, 2, 3), 42 - 6 = 36.
 */
describe("Best net, by what the round's course holds", () => {
  const RULED = { strokes: { Bea: overOn(1, 10), Cal: overOn(1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15) } };
  const BY_HAND = "Work it out by hand (gross less the playing handicap) and choose the winner.";
  const NO_CARD = "has no course card with par and stroke index";

  interface Row {
    row: string;
    holds: Holds;
    net: (string | number | null)[][];
    says: (course: string) => string | null;
  }
  /** P1 is RED until B2 is built. P2 and P3 are GREEN, and to stay so. */
  const ROWS: Row[] = [
    { row: "P1. no card at all", holds: "none", net: [], says: (course) => `No net order yet: ${course} ${NO_CARD}. ${BY_HAND}` },
    { row: "P2. pars and no index", holds: "pars", net: [], says: (course) => `No net order yet: ${course} has no stroke index on its card. ${BY_HAND}` },
    { row: "P3 CONTROL. a whole card", holds: "whole", net: [["Bea", 1], ["Cal", 2], ["Ann", 3], ["Dee", 4]], says: () => null },
  ];

  it("the worked example is what the header says", () => {
    const sum = (s: number[]) => s.reduce((a, b) => a + b, 0);
    const { Bea, Cal } = RULED.strokes;
    expect([sum(Bea), sum(Cal), sum(Bea.slice(9)), sum(Cal.slice(9))]).toEqual([74, 83, 37, 42]);
  });

  it.each(ROWS)("$row", async ({ holds, net, says }) => {
    const { day, id } = await medal(holds, [GROSS_MEDAL], RULED);
    const field = await prizes(day);
    expect(places(field.byScore.net)).toEqual(net);
    expect((field.byScore.net ?? []).map((p) => p.id).sort(), "everybody is still listed").toEqual(Object.values(id).sort());
    expect(field.waits).toEqual({ nobody: null, net: says(day.courseName) });
    expect(places(field.byScore.gross), "Best gross").toEqual(GROSS_ORDER);
    expect(places(field.players), "the board").toEqual(GROSS_ORDER);
  });

  /** RED. */
  it("P1. the tournament names no course: it is the tournament's own course, and staff may name the winner they worked out", async () => {
    const { day, id } = await medal("none", [GROSS_MEDAL], { ...RULED, event: { course: "", courseId: null } });
    await prisma.eventCourse.deleteMany({ where: { eventId: day.eventId } });
    const field = await prizes(day);
    expect(places(field.byScore.net)).toEqual([]);
    expect(field.waits.net).toBe(`No net order yet: the tournament's own course ${NO_CARD}. ${BY_HAND}`);
    const prize = await prisma.prize.create({ data: { eventId: day.eventId, category: "Best net" }, select: { id: true } });
    expect(await setPrizeWinner(prize.id, id.Bea)).toMatchObject({ ok: true });
  });

  /** RED: it is the same place, whichever words are said. */
  it("P1. completed since the day: still nobody, and the same reason", async () => {
    const { day } = await medal("none", [GROSS_MEDAL], RULED);
    expect(await setEventStatus(day.eventId, "completed")).toMatchObject({ ok: true });
    const field = await prizes(day);
    expect(places(field.byScore.net)).toEqual([]);
    expect(field.waits.net).toBe(`No net order yet: ${day.courseName} ${NO_CARD}. ${BY_HAND}`);
  });

  /** GREEN today, and to stay so (A5): the four who were placed are placed, and nothing is said. */
  it("P1. completed before the day: as it was published", async () => {
    const { day } = await medal("none", [GROSS_MEDAL], RULED);
    await club.completedOn(day.eventId, new Date(Date.parse(BOARDS_NEED_AN_INDEX_ON) - 86_400_000));
    const field = await prizes(day);
    expect(places(field.byScore.net)).toHaveLength(4);
    expect(field.waits).toEqual({ nobody: null, net: null });
  });
});
