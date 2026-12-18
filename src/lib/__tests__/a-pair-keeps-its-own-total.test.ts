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
const cardRows = (rows: readonly { name: string; rank: number }[]) => rows.map((r) => `${r.name} ${r.rank}`);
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
    // The card sent to a chat holds the sides of the round on the board, as the page does (it was empty).
    expect(cardRows(rowsForBoardKind((await liveBoard("e"))! as never, false).rows!)).toEqual(["Pair X 1", "Pair Z 2", "Pair Y 3"]);
  });

  it("a Sunday rained off costs nobody a total, whoever was named for it", async () => {
    weekend({ Y: { who: Y, card: null }, Z: { who: Z, card: null }, X: { who: ["x1", "sub"], card: null } });
    expect(await table()).toEqual(["Pair X x1+x2 1 66/_ 66", "Pair Y y1+y2 2 68/_ 68", "Pair Z z1+z2 3 70/_ 70"]);
    expect((await report()).first).toEqual({ names: ["Pair X"], figure: "gross 66" });
  });

  it("a partner taken off with nobody in his place: the side is still the pair, for the round already played", async () => {
    weekend({ ...UNTOUCHED, X: { who: ["x1"], card: c(ONE, -3) } });
    // X 66 + 68 = 134, against 139 and 140.
    expect(await table()).toEqual(["Pair X x1+x2 1 66/68 134", "Pair Y y1+y2 2 68/71 139", "Pair Z z1+z2 3 70/70 140"]);
    expect((await report()).first?.names).toEqual(["Pair X"]);
  });

  it("B2: alone on Saturday, his partner there on Sunday: the same pair, and it has won", async () => {
    weekend({ ...UNTOUCHED, X: { who: X, card: c(ONE, -3) } });
    fake.db.TeamMember = fake.db.TeamMember.filter((m) => !(m.teamId === fake.db.Team.find((t) => t.stageId === "r1" && t.name === "Pair X")!.id && m.playerId === "x2"));
    // X 66 + 68 = 134, against 139 and 140.
    expect(await table()).toEqual(["Pair X x1+x2 1 66/68 134", "Pair Y y1+y2 2 68/71 139", "Pair Z z1+z2 3 70/70 140"]);
    const r = await report();
    expect([r.first, JSON.stringify(r).includes("pair changed")]).toEqual([{ names: ["Pair X"], figure: "gross 134" }, false]);
  });

  it("B1: one of three pairs unchanged: the pairs were drawn again, and nobody is named", async () => {
    // X is together both days: 66 + 77 = 143. Y and Z have swapped partners.
    weekend({ X: { who: X, card: c(ONE, 6) }, Y: { who: ["y1", "z2"], card: c(ONE, 0) }, Z: { who: ["z1", "y2"], card: c(ONE, -1) } });
    const none = "No 36-hole total: the pairs changed from round to round. Each round has its own result.";
    const t = await totals();
    expect([t.none, t.rows.filter((r) => r.place !== null || r.ranked || r.noTotal === null)]).toEqual([none, []]);
    const r = await report();
    expect([r.first, r.totalNote]).toEqual([null, none]);
    expect(JSON.stringify(r)).not.toContain("143");
  });

  it("B1: exactly half unchanged is not more than half; and a pair that stayed at home has changed nobody's partner", async () => {
    weekend({ Y: UNTOUCHED.Y, X: { who: ["x1", "sub"], card: c(ONE, -4) } });
    expect((await totals()).rows.filter((r) => r.noTotal === null)).toEqual([]);
    weekend({ Y: UNTOUCHED.Y });
    expect((await table())[0]).toBe("Pair Y y1+y2 1 68/71 139");
  });

  it("CONTROL: two partners who part do not both take the total on, whoever comes with them", async () => {
    weekend({ ...UNTOUCHED, X: { who: ["x1"], card: c(ONE, -3) }, W: { who: ["x2"], card: c(ONE, -6) } });
    // Two of Sunday's four pairs are new, so nobody has a total (B1); these three for the reason that is their own.
    const parted = async () => (await totals()).rows.filter((r) => r.noTotal === CHANGED).map((r) => r.memberIds.join("+"));
    expect((await totals()).rows.filter((r) => r.place !== null)).toEqual([]);
    expect((await parted()).sort()).toEqual(["x1", "x1+x2", "x2"]);
    weekend({ ...UNTOUCHED, X: { who: ["x1"], card: c(ONE, -3) }, W: { who: ["x2", "sub"], card: c(ONE, -6) } });
    expect((await parted()).sort()).toEqual(["x1", "x1+x2", "x2+sub"]);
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

/**
 * A SEASON OF PAIRS (ruling A3). Four weeks of Stableford four-balls, six players, one point a hole off two over par: each
 * week's score is 36 less the strokes over par, both partners on the same card.
 */
describe("a season whose pairs change has week winners and no total", () => {
  const FIELD = ["ann", "bea", "cat", "dan", "eve", "fay"];
  const season = (weeks: [string, string, number][][]) => {
    base({ status: "completed", standingsOver: "season" });
    field(SCRATCH, ...FIELD);
    weeks.forEach((pairs, i) => {
      const id = `w${i + 1}`;
      stage(id, i + 1, { format: "Four-Ball", scoringBasis: "stableford", closedAt: CLOSED });
      for (const [a, b, points] of pairs) side(id, `${a}+${b}`, [a, b], c(ONE, 36 - points));
    });
  };
  const NONE = "No season total: the pairs changed from week to week. Each week has its own result.";
  // Ann and Bea are together twice, last both times: 30 and 31.
  const REDRAWN: [string, string, number][][] = [
    [["ann", "bea", 30], ["cat", "dan", 38], ["eve", "fay", 34]],
    [["ann", "cat", 35], ["bea", "eve", 33], ["dan", "fay", 37]],
    [["ann", "bea", 31], ["cat", "eve", 36], ["dan", "fay", 33]],
    [["ann", "dan", 39], ["bea", "cat", 32], ["eve", "fay", 35]],
  ];

  it("A3-a: redrawn every week: nobody has a total, two weeks together included, and each week has its winner", async () => {
    season(REDRAWN);
    const t = await totals();
    expect(t.none).toBe(NONE);
    expect(t.rows.filter((r) => r.noTotal === null || r.place !== null)).toEqual([]);
    const r = await report();
    expect([r.first, r.totalNote, r.lead]).toEqual([null, NONE, []]);
    expect(JSON.stringify(r)).not.toContain("61");
    expect(r.story.join(" ")).not.toMatch(/won|led|leads/);
    expect(r.rounds.map((x) => x.result)).toEqual(["Pair cat+dan · 38 pts", "Pair dan+fay · 37 pts", "Pair cat+eve · 36 pts", "Pair ann+dan · 39 pts"]);
    // The card a club sends is the last week's own sides.
    expect(cardRows(rowsForBoardKind((await liveBoard("e"))! as never, false).rows!)).toEqual(["Pair ann+dan 1", "Pair eve+fay 2", "Pair bea+cat 3"]);
  });

  it("B1 over two weeks: the one pair drawn together twice, last both times, is named nowhere", async () => {
    season([REDRAWN[0], [["ann", "bea", 31], ["cat", "eve", 36], ["dan", "fay", 33]]]);
    const t = await totals();
    expect([t.none, t.rows.filter((r) => r.noTotal === null || r.place !== null)]).toEqual([NONE, []]);
    const r = await report();
    expect([r.first, r.totalNote, JSON.stringify(r).includes("61")]).toEqual([null, NONE, false]);
  });

  it("A3-b CONTROL: the same pairs every week have a total of four weeks, and the best is champion", async () => {
    const same = (points: [number, number, number][]) => season(points.map(([x, y, z]) => [["ann", "bea", x], ["cat", "dan", y], ["eve", "fay", z]]));
    same([[30, 38, 34], [35, 33, 37], [31, 36, 33], [39, 32, 35]]);
    // 30 + 35 + 31 + 39 = 135, 38 + 33 + 36 + 32 = 139, 34 + 37 + 33 + 35 = 139: Eve and Fay had the better last week.
    const t = await totals();
    expect([t.none, t.rows.map((r) => [r.name, r.place, r.points])]).toEqual([null, [["Pair eve+fay", 1, 139], ["Pair cat+dan", 2, 139], ["Pair ann+bea", 3, 135]]]);
    expect((await report()).first?.names).toEqual(["Pair eve+fay"]);
  });

  it("a pair that missed a week others played has no total, and the rest keep theirs", async () => {
    season([[["ann", "bea", 30], ["cat", "dan", 38]], [["cat", "dan", 33]], [["ann", "bea", 40], ["cat", "dan", 36]]]);
    expect((await totals()).rows.map((r) => [r.name, r.place, r.noTotal])).toEqual([["Pair cat+dan", 1, null], ["Pair ann+bea", null, "No total: did not play Round 2."]]);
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
    // Y changed already: with X changed too it is two of three, and nobody would have a total.
    fake.db.TeamMember = fake.db.TeamMember.map((m) => (m.playerId === "y2" && m.teamId === fake.db.Team.find((t) => t.stageId === "r2" && t.name === "Pair Y")!.id ? { ...m, playerId: "sub" } : m));
    expect((await world()).x2).toContain("no 36-hole total. Half the pairs or more will have changed, so no pair will have one.");
  });

  it("CONTROL: not for a pair that has not played the other round, nor for rounds that are not added together", async () => {
    weekend({ ...UNTOUCHED, X: { who: X, card: null } }, { event: { status: "live" }, sundayOpen: true });
    expect(await world("r1")).toEqual({ y1: expect.any(String), y2: expect.any(String), z1: expect.any(String), z2: expect.any(String) });
    fake.db.Stage[1].scoringBasis = "stableford";
    expect(await world()).toEqual({});
  });
});
