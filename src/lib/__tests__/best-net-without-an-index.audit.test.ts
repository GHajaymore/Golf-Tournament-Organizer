import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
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
const { RULES_CORRECTED_ON } = await import("@/lib/domain/rule-dates");
const { prizeAwardWhenNow, prizeFieldFor } = await import("@/lib/services/prize-field");
const { loadEventState, standingRows } = await import("@/lib/services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-best-net";
const club = noIndexClub(prisma, TAG);

/** A card of `total`, par and over: the shots over go on the first holes, one each. 71 is a birdie on the 1st. */
const card = (total: number) => PARS.map((p, h) => (total < 72 ? (h === 0 ? p - 1 : p) : p + (h < total - 72 ? 1 : 0)));
/** 67 is par for the first seventeen: one over on each, and one more on the 1st. The 18th is blank. */
const EVE = PARS.map((p, h) => (h === 17 ? null : p + (h === 0 ? 2 : 1)));

async function medal(holds: Holds, rounds: RoundData[] = [GROSS_MEDAL]) {
  const made = await club.day(holds, rounds, { index: MONEY_INDEX });
  session.current = made.session;
  const { eventId } = made.day;
  const field = [
    { name: "Ann", off: 0, strokes: card(72) },
    { name: "Bea", off: 3, strokes: card(74) },
    { name: "Cal", off: 12, strokes: card(83) },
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
    expect(await setEventStatus(day.eventId, "completed", false, true)).toMatchObject({ ok: true });
    expect(places((await prizes(day)).byScore.net), "completed").toEqual([]);
  });

  /** RED. */
  it("and says why, and how to work it out", async () => {
    const { day } = await medal("pars");
    expect(JSON.stringify(await prizes(day))).toContain(
      `No net order yet: ${day.courseName} has no stroke index on its card. Work it out by hand (gross less the playing handicap) and choose the winner.`,
    );
  });

  /** RED: the same prize named for a round, "Round 1 — Best net", reads that round's own list. */
  it("a round's own Best net places nobody either, and its Best gross stands", async () => {
    const { day } = await medal("pars", [GROSS_MEDAL, GROSS_MEDAL]);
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
    await club.completedOn(day.eventId, new Date(Date.parse(RULES_CORRECTED_ON) - 86_400_000));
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
