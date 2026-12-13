import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED, ONE, SCRATCH, c, roundsFixture, type Card } from "./rounds-fixture";

/**
 * A 36-HOLE PAIRS TITLE, DECIDED PAIR BY PAIR (ruling 4, 13 Dec 2026; H5 F3). One partner replaced on Sunday took the total
 * away from the whole field, and Sunday's best pair was named champion. The real services over a database in memory.
 *
 * Gross four-ball off par 71, both partners with the same card, so the better ball is the card. By hand:
 *   Pair X  66 then 67     Pair Y  68 + 71 = 139     Pair Z  70 + 70 = 140
 * A side is its two named players (Rules 22.1, 23.1), so X with a substitute is a new pair and the title is Y's. One partner
 * absent with nobody in his place is the same side still (Rule 23.4).
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
const { clear, base, stage, field, side } = roundsFixture(fake);

const { loadEventState } = await import("@/lib/services/tournament");
const { liveBoard } = await import("@/lib/services/live-board");
const { eventReport } = await import("@/lib/services/event-report");
const { eventPairTotals } = await import("@/lib/services/pair-totals");
const { replaceWorldFor } = await import("@/lib/services/tee-sheet-replace");
const { rowsForBoardKind } = await import("@/lib/domain/results-card");
beforeEach(clear);

type Sunday = Record<string, { who: string[]; card: Card | null }>;
const X = ["x1", "x2"];
const Y = ["y1", "y2"];
const Z = ["z1", "z2"];
const UNTOUCHED: Sunday = { Y: { who: Y, card: c(ONE, 0) }, Z: { who: Z, card: c(ONE, -1) } };
function weekend(sunday: Sunday, more: { event?: object; format?: string; basis?: string; sundayOpen?: boolean } = {}) {
  base({ status: "completed", ...more.event });
  const g = { format: more.format ?? "Four-Ball", scoringBasis: more.basis ?? "gross", closedAt: CLOSED };
  stage("r1", 1, g);
  stage("r2", 2, { ...g, closedAt: more.sundayOpen ? null : CLOSED });
  field(SCRATCH, ...X, ...Y, ...Z, "sub");
  side("r1", "X", X, c(ONE, -5));
  side("r1", "Y", Y, c(ONE, -3));
  side("r1", "Z", Z, c(ONE, -1));
  for (const [name, s] of Object.entries(sunday)) side("r2", name, s.who, s.card);
}
const totals = async () => (await eventPairTotals((await loadEventState("e"))!))!;
const table = async () =>
  (await totals()).rows.map((r) => `${r.name} ${r.memberIds.slice().sort().join("+")} ${r.place ?? "-"} ${r.rounds.map((v) => v ?? "_").join("/")} ${r.ranked ? r.gross : (r.noTotal ?? "no total")}`);
const report = async () => (await eventReport("e", { kind: "staff" } as never))!;
const WON = "Pair Y won on gross 139. Pair Z was second, on gross 140.";
const CHANGED = "No total: the pair changed after Round 1.";

describe("the pairs that played both rounds together keep their total", () => {
  it("4-a: a substitute on Sunday: X is two pairs with a score each and no total, and Y has won", async () => {
    weekend({ ...UNTOUCHED, X: { who: ["x1", "sub"], card: c(ONE, -4) } });
    expect(await table()).toEqual(["Pair Y y1+y2 1 68/71 139", "Pair Z z1+z2 2 70/70 140", `Pair X sub+x1 - _/67 ${CHANGED}`, `Pair X x1+x2 - 66/_ ${CHANGED}`]);
    const r = await report();
    expect(r.story).toEqual([WON]);
    expect(r.rows.map((x) => [x.place, x.note])).toEqual([["1", ""], ["2", ""], ["", CHANGED.slice(0, -1)], ["", CHANGED.slice(0, -1)]]);
    // Sunday's own board is Sunday's: X 67, Z 70, Y 71.
    expect((await liveBoard("e", "r2"))!.teamRows.map((t) => [t.name, t.place, t.gross])).toEqual([["Pair X", 1, 67], ["Pair Z", 2, 70], ["Pair Y", 3, 71]]);
  });

  it("4-b: X has no side on Sunday: the same totals, and X did not play Round 2", async () => {
    weekend(UNTOUCHED);
    expect(await table()).toEqual(["Pair Y y1+y2 1 68/71 139", "Pair Z z1+z2 2 70/70 140", "Pair X x1+x2 - 66/_ No total: did not play Round 2."]);
    expect((await report()).story).toEqual([WON]);
  });

  it("4-c: every pair changed a partner: no total, no champion, and each round's result", async () => {
    weekend({ X: { who: ["x1", "y2"], card: c(ONE, -4) }, Y: { who: ["y1", "z2"], card: c(ONE, 0) }, Z: { who: ["z1", "x2"], card: c(ONE, -1) } });
    const none = "No 36-hole total: no pair played both rounds together.";
    expect((await totals()).none).toBe(none);
    const r = await report();
    expect([r.first, r.totalNote, r.rankedBy]).toEqual([null, none, ""]);
    expect(r.story.join()).not.toMatch(/won|led|leads/);
    expect(r.rounds.map((x) => x.result)).toEqual(["Pair X · 66 gross", "Pair X · 67 gross"]);
    expect(rowsForBoardKind((await liveBoard("e"))! as never, false)).toEqual({ rows: [], note: none });
  });

  it("the same two names written in the other order are the same pair", async () => {
    weekend({ ...UNTOUCHED, X: { who: ["x2", "x1"], card: c(ONE, 4) } });
    // X 66 + 75 = 141.
    expect(await table()).toEqual(["Pair Y y1+y2 1 68/71 139", "Pair Z z1+z2 2 70/70 140", "Pair X x1+x2 3 66/75 141"]);
  });

  it("CONTROL: a pair drawn on Sunday that returned no card is not a changed pair, and still has no place", async () => {
    weekend({ ...UNTOUCHED, X: { who: X, card: null } });
    expect(await table()).toEqual(["Pair Y y1+y2 1 68/71 139", "Pair Z z1+z2 2 70/70 140", "Pair X x1+x2 - 66/_ no total"]);
  });

  it("Sunday not drawn yet: no total to show, and nobody is said to have missed it", async () => {
    weekend({}, { event: { status: "live" }, sundayOpen: true });
    expect(await eventPairTotals((await loadEventState("e"))!)).toBeNull();
  });

  it("Sunday drawn and not begun: the pair left out of it has missed nothing yet", async () => {
    weekend({ Y: { who: Y, card: null }, Z: { who: Z, card: null } }, { event: { status: "live" }, sundayOpen: true });
    expect((await totals()).rows.map((r) => [r.name, r.noTotal])).toEqual([["Pair X", null], ["Pair Y", null], ["Pair Z", null]]);
  });

  it("CONTROL: an event completed before the line keeps the board it published: no total", async () => {
    weekend(UNTOUCHED, { event: { completedAt: new Date("2026-11-20T20:00:00Z") } });
    expect(await eventPairTotals((await loadEventState("e"))!)).toBeNull();
  });
});

describe("what a new partner costs is said on the press", () => {
  const world = async (stageId = "r2") => (await replaceWorldFor("e", stageId, { groups: [] } as never, true)).world.newPair;

  it("for each of a pair that has played a round together", async () => {
    weekend({ ...UNTOUCHED, X: { who: X, card: null } }, { event: { status: "live" }, sundayOpen: true });
    expect((await world()).x2).toBe(
      "Pair X played Round 1 with zz x2. With a new partner it is a new pair: it will have a Round 2 score and no 36-hole total. The other pairs keep theirs.",
    );
    expect((await world()).x1).toContain("with zz x1.");
  });

  it("CONTROL: not for a pair that has not played the other round, nor for rounds that are not added together", async () => {
    weekend({ ...UNTOUCHED, X: { who: X, card: null } }, { event: { status: "live" }, sundayOpen: true });
    expect(await world("r1")).toEqual({ y1: expect.any(String), y2: expect.any(String), z1: expect.any(String), z2: expect.any(String) });
    fake.db.Stage[1].scoringBasis = "stableford";
    expect(await world()).toEqual({});
  });
});
