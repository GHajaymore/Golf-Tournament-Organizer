import { beforeEach, describe, expect, it, vi } from "vitest";
import { cardRevision, NO_CARD_REVISION } from "@/lib/domain/pending-card";
import { DEFAULT_SETTINGS } from "@/lib/tournament-settings";

/**
 * TWO SIGNED-IN PHONES, ONE CARD, THE SAME INSTANT (H9 F8, 13 Dec 2026).
 *
 * My card, and a partner's card kept by account, say which card they were built on by its revision. The writer compared it
 * and then wrote whatever was there by that time, so of two saves between one read and one write the first was lost, and
 * both phones were told "Sent". On a stand-in database of one row: `between` is the other phone, landing in that gap.
 */
type Card = (number | null)[];
const fake = vi.hoisted(() => {
  const state = { row: null as Record<string, unknown> | null, between: null as null | (() => void) };
  const matches = (where: Record<string, unknown>) => !!state.row && Object.entries(where).every(([k, v]) => state.row![k] === v);
  const enter = () => {
    const f = state.between;
    state.between = null;
    f?.();
  };
  const fresh = (data: Record<string, unknown>) => ({ id: "zz-card", status: "entered", pickUpMarks: null, certifiedBy: "", ...data });
  return {
    state,
    fresh,
    prisma: {
      stage: { findUnique: async () => ({ holes: 9, nine: "front", format: "Stroke Play", scoringBasis: "net" }) },
      // Asked of a certified card: whether anybody signs cards here.
      event: { findUnique: async () => ({ shape: "tournament" }) },
      scorecard: {
        findFirst: async (a: { where: Record<string, unknown> }) => (matches(a.where) ? { ...state.row } : null),
        upsert: async (a: { update: Record<string, unknown>; create: Record<string, unknown> }) => {
          enter();
          state.row = state.row ? { ...state.row, ...a.update } : fresh(a.create);
          return { ...state.row };
        },
        updateMany: async (a: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          enter();
          if (!matches(a.where)) return { count: 0 };
          state.row = { ...state.row!, ...a.data };
          return { count: 1 };
        },
        createMany: async (a: { data: Record<string, unknown>[] }) => {
          enter();
          if (state.row) return { count: 0 };
          state.row = fresh(a.data[0]);
          return { count: 1 };
        },
      },
    },
  };
});
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("@/lib/services/tournament-status", () => ({ refuseScoreWriteIfCompleted: async () => null }));
vi.mock("@/lib/services/round-handicap", () => ({ freezeRoundHandicaps: async () => {}, handicapsFollowAgain: async () => false }));
const { writeScorecard } = await import("@/lib/services/scorecard-write");

const card = (holes: Record<number, number>): Card => Array.from({ length: 9 }, (_, i) => holes[i + 1] ?? null);
const stored = () => JSON.parse((fake.state.row as { strokes: string }).strokes) as Card;
const put = (strokes: Card, status = "entered") =>
  (fake.state.row = fake.fresh({ eventId: "e", stageId: "s", playerId: "p", strokes: JSON.stringify(strokes), status }));
const save = (strokes: Card, expectedRevision: string) =>
  writeScorecard({ eventId: "e", stageId: "s", playerId: "p", strokes, settings: DEFAULT_SETTINGS, role: "admin", by: "zz-ann", expectedRevision });

beforeEach(() => {
  fake.state.row = null;
  fake.state.between = null;
});

describe("two saves of one card, built on the same card", () => {
  it("the one that lands second is told, and the first one's hole stands", async () => {
    const before = card({ 1: 4 });
    put(before);
    fake.state.between = () => put(card({ 1: 4, 2: 5 }));
    const res = await save(card({ 1: 4, 3: 6 }), cardRevision(before));
    expect(stored()).toEqual(card({ 1: 4, 2: 5 }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect([res.conflict.strokes, res.conflict.revision]).toEqual([card({ 1: 4, 2: 5 }), cardRevision(card({ 1: 4, 2: 5 }))]);
  });
  it("the same where neither had a card to build on: the first hole of the round, tapped on both", async () => {
    fake.state.between = () => put(card({ 1: 4 }));
    const res = await save(card({ 2: 5 }), NO_CARD_REVISION);
    expect([res.ok, stored()]).toEqual([false, card({ 1: 4 })]);
  });
  it("a signature landing in the gap is not taken off by a save that changes nothing", async () => {
    const whole = card({ 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4 });
    put(whole);
    fake.state.between = () => put(whole, "certified");
    const res = await save(whole, cardRevision(whole));
    expect([res.ok, res.ok && res.status, (fake.state.row as { status: string }).status]).toEqual([true, "certified", "certified"]);
  });
  it("the very same card from both is no disagreement: both are told it is in", async () => {
    const before = card({ 1: 4 });
    put(before);
    fake.state.between = () => put(card({ 1: 4, 2: 5 }));
    const res = await save(card({ 1: 4, 2: 5 }), cardRevision(before));
    expect([res.ok, stored()]).toEqual([true, card({ 1: 4, 2: 5 })]);
  });
  it("CONTROL: alone, it is saved", async () => {
    const before = card({ 1: 4 });
    put(before);
    expect((await save(card({ 1: 4, 3: 6 }), cardRevision(before))).ok).toBe(true);
    expect(stored()).toEqual(card({ 1: 4, 3: 6 }));
  });
});
