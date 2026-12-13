import { describe, it, expect } from "vitest";
import { pairTotals as totalsOf, type PairRoundRow, type PairTotalTerms } from "../pair-totals";
import { compareTeamRows, type WeekBasis } from "../week-basis";

/**
 * A 36-HOLE PAIRS EVENT IS WON ON THE TOTAL, AND A LIVE TEAM BOARD READS
 * RELATIVE TO PAR (2026-10-10).
 *
 * Two defects, one board. The team board offered one round at a time, so a
 * two-round better-ball's champion pair was on no screen. And it ranked raw
 * totals, so while a round was being played a side through 9 led a side
 * through 18 — the individual board has always ranked relative to par.
 */

const row = (over: Partial<PairRoundRow> & { memberIds: string[]; name: string }): PairRoundRow => ({
  teamId: over.name,
  members: over.memberIds,
  playingHandicap: 10,
  gross: 0,
  net: 0,
  points: 0,
  played: 18,
  toPar: 0,
  holes: [],
  ...over,
});

const TERMS = { modified: false, everyRoundCounts: false, rules: "corrected" as const };
/** Rounds of eighteen, the cards not in unless said. */
const pairTotals = (rounds: PairRoundRow[][], basis: WeekBasis, returned = false, terms: PairTotalTerms = TERMS) =>
  totalsOf(rounds.map((rows, i) => ({ rows, holes: 18, number: i + 1, returned })), basis, terms);

describe("a team board while the round is on", () => {
  // Par 36 out, 72 round. Ash & Bo are through 9 in 33 net (three under);
  // Cy & Di are round in 68 net (four under) — and lead.
  const out = { gross: 38, net: 33, points: 0, toPar: -3 };
  const round = { gross: 75, net: 68, points: 0, toPar: -4 };

  it("ranks the side four under ahead of the side three under, whatever holes they have played", () => {
    expect(compareTeamRows("net", round, out, "corrected")).toBeLessThan(0);
  });

  it("CONTROL: two sides both round still finish in net order", () => {
    const a = { gross: 75, net: 68, points: 0, toPar: -4 };
    const b = { gross: 70, net: 69, points: 0, toPar: -3 };
    expect(compareTeamRows("net", a, b, "corrected")).toBeLessThan(0);
  });

  it("places on the figure it ranks on: four under through 9 shares the place with four under round", () => {
    const outIn32 = { gross: 37, net: 32, points: 0, toPar: -4 };
    expect(compareTeamRows("net", round, outIn32, "corrected")).toBe(0);
  });
});

describe("a two-round pairs event", () => {
  // Round 1 leaders Ann & Ben (-6) fade to +2 in round 2; Cal & Dee go -2 then
  // -5 and win on the total, -7 against -4. Round 2's sides are drawn again, so
  // they carry new ids, new names and the members in another order.
  const r1 = [
    row({ name: "Ann & Ben", memberIds: ["ann", "ben"], net: 66, gross: 80, toPar: -6 }),
    row({ name: "Cal & Dee", memberIds: ["cal", "dee"], net: 70, gross: 74, toPar: -2 }),
  ];
  const r2 = [
    row({ teamId: "t9", name: "Dee & Cal", memberIds: ["dee", "cal"], net: 67, gross: 71, toPar: -5 }),
    row({ teamId: "t8", name: "Ben & Ann", memberIds: ["ben", "ann"], net: 74, gross: 88, toPar: 2 }),
  ];

  it("puts the pair with the lower total first, with both rounds and the sum", () => {
    const totals = pairTotals([r1, r2], "net");
    expect(totals.map((t) => [t.name, t.rounds, t.net, t.toPar])).toEqual([
      ["Dee & Cal", [70, 67], 137, -7],
      ["Ben & Ann", [66, 74], 140, -4],
    ]);
  });

  it("gives no total and no place to a side whose partners changed, and says why (ruling 4, 13 Dec 2026)", () => {
    const swapped = [
      row({ name: "Ann & Cal", memberIds: ["ann", "cal"] }),
      row({ name: "Ben & Dee", memberIds: ["ben", "dee"] }),
    ];
    const all = pairTotals([r1, swapped], "net");
    expect(all.map((t) => [t.ranked, t.place, t.noTotal !== null])).toEqual(all.map(() => [false, null, true]));
    expect(new Set(all.map((t) => t.name)).size, "the two old pairs and the two new").toBe(4);
    // An event completed before the line keeps what it published: no totals table at all.
    expect(pairTotals([r1, swapped], "net", false, { ...TERMS, rules: "as-published" })).toEqual([]);
  });

  it("totals Stableford points, most first", () => {
    const p1 = [row({ name: "A", memberIds: ["a"], points: 44 }), row({ name: "B", memberIds: ["b"], points: 40 })];
    const p2 = [row({ name: "A", memberIds: ["a"], points: 36 }), row({ name: "B", memberIds: ["b"], points: 43 })];
    expect(pairTotals([p1, p2], "stableford").map((t) => [t.name, t.points])).toEqual([["B", 83], ["A", 80]]);
  });

  /**
   * A PAIR WITH NO SCORE FOR A ROUND HAS NO TOTAL (12 Dec 2026, N-SHORTCARD). By hand, par 72 a round, two rounds:
   *   Gil & Hal  R1 seventeen holes in 65 and a pick-up, the round closed: no score (Rule 3.3c). R2 70.
   *              Added up it is 135, less than anybody: the total that used to win.
   *   Ida & Jon  71 + 72 = 143.     Kit & Lee  74 + 70 = 144.
   * The winner completes ALL the rounds (Rule 3.3a): Ida & Jon 1st, Kit & Lee 2nd, Gil & Hal no total and no place.
   */
  it("a short card in a closed round: no total and no place, and the 143 wins, not the 135", () => {
    const shortCard = { noScore: true, parKnown: false, netKnown: false, grossKnown: false };
    const one = [
      row({ name: "Gil & Hal", memberIds: ["gil", "hal"], net: 65, gross: 65, toPar: -3, played: 17, ...shortCard }),
      row({ name: "Ida & Jon", memberIds: ["ida", "jon"], net: 71, gross: 71, toPar: -1 }),
      row({ name: "Kit & Lee", memberIds: ["kit", "lee"], net: 74, gross: 74, toPar: 2 }),
    ];
    const two = [
      row({ name: "Gil & Hal", memberIds: ["gil", "hal"], net: 70, gross: 70, toPar: -2 }),
      row({ name: "Ida & Jon", memberIds: ["ida", "jon"], net: 72, gross: 72, toPar: 0 }),
      row({ name: "Kit & Lee", memberIds: ["kit", "lee"], net: 70, gross: 70, toPar: -2 }),
    ];
    for (const basis of ["net", "gross"] as const) {
      const totals = pairTotals([one, two], basis);
      expect(totals.map((t) => [t.name, t.rounds, t.ranked]), basis).toEqual([
        ["Ida & Jon", [71, 72], true],
        ["Kit & Lee", [74, 70], true],
        ["Gil & Hal", [null, 70], false],
      ]);
      expect(totals.map((t) => t.place)).toEqual([1, 2, null]);
      expect([totals[2].grossKnown, totals[2].netKnown]).toEqual([false, false]);
      expect([totals[0].grossKnown, totals[0].netKnown]).toEqual([true, true]);
    }
  });

  it("a pair that never went out in a closed round others played has no total either", () => {
    const one = [
      row({ name: "Gil & Hal", memberIds: ["gil", "hal"], played: 0, noScore: true, parKnown: false, netKnown: false, grossKnown: false }),
      row({ name: "Ida & Jon", memberIds: ["ida", "jon"], net: 71, gross: 71, toPar: -1 }),
    ];
    const two = [
      row({ name: "Gil & Hal", memberIds: ["gil", "hal"], net: 66, gross: 66, toPar: -6 }),
      row({ name: "Ida & Jon", memberIds: ["ida", "jon"], net: 72, gross: 72, toPar: 0 }),
    ];
    expect(pairTotals([one, two], "net").map((t) => t.place)).toEqual([1, null]);
  });

  it("CONTROL: a round not played yet costs nobody their total so far", () => {
    const toCome = r1.map((r) => row({ name: r.name, memberIds: r.memberIds, played: 0 }));
    expect(pairTotals([r1, toCome], "net").map((t) => t.place)).toEqual([1, 2]);
  });

  it("CONTROL: one round is not a total", () => {
    expect(pairTotals([r1], "net")).toEqual([]);
  });
});

/**
 * A LEVEL TOTAL IS COUNTED BACK ON THE LAST ROUND (11 Dec 2026), as a player's is: Committee Procedures 5A(6), "the best
 * score for the last round", then, level there, its last 9, 6, 3 and the last hole. Par 4 everywhere, gross.
 */
describe("pairs level on the total over two rounds", () => {
  type H = number | null;
  const card = (changed: Record<number, H> = {}): H[] => Array.from({ length: 18 }, (_, i) => (i + 1 in changed ? changed[i + 1] : 4));
  const total = (h: H[]) => h.reduce<number>((a, b) => a + (b ?? 0), 0);
  const points = (s: H) => (s == null ? 0 : Math.max(0, 6 - s));
  /** A side's round worked from its card: gross, to par over the holes it holds, Stableford at 2 a par. */
  const played = (name: string, ids: string[], h: H[]): PairRoundRow => {
    const n = h.filter((s) => s != null).length;
    return row({
      name, memberIds: ids, gross: total(h), net: total(h), played: n, toPar: total(h) - 4 * n, points: h.reduce<number>((a, s) => a + points(s), 0),
      holes: h.map((s) => ({ gross: s, net: s, points: points(s) })),
    });
  };
  const places = (rows: ReturnType<typeof pairTotals>) => rows.map((r) => [r.name, r.place]);
  const LEVEL = card();

  it("the better last round wins, though the other pair has the better last nine of it", () => {
    // Ants 74 + 70, the 70 with a five at the 10th: last nine 37. Bees 70 + 74, last nine 35. Both 144.
    const ants = [card({ 1: 5, 2: 5 }), card({ 1: 3, 2: 3, 3: 3, 10: 5 })];
    const bees = [card({ 1: 3, 2: 3 }), card({ 1: 5, 2: 5, 3: 5, 10: 3 })];
    expect([...ants, ...bees].map(total)).toEqual([74, 70, 70, 74]);
    const r = (i: number) => [played("Bees", ["b"], bees[i]), played("Ants", ["a"], ants[i])];
    expect(places(pairTotals([r(0), r(1)], "gross", true))).toEqual([["Ants", 1], ["Bees", 2]]);
  });

  it("level on the last round too: its last nine; level there as well: the place is shared", () => {
    // Round 2 is 72 each: Cubs 37 out and 35 home, Dogs and Elks 36 and 36.
    const r1 = [played("Dogs", ["d"], LEVEL), played("Elks", ["e"], LEVEL), played("Cubs", ["c"], LEVEL)];
    const r2 = [played("Dogs", ["d"], LEVEL), played("Elks", ["e"], LEVEL), played("Cubs", ["c"], card({ 1: 5, 10: 3 }))];
    expect(places(pairTotals([r1, r2], "gross", true))).toEqual([["Cubs", 1], ["Dogs", 2], ["Elks", 2]]);
  });

  it("a pair with no card, or a short one, for a round whose cards are in holds no place (Rules 3.3a, 3.3c)", () => {
    // Ants 66 in round 1 (-6) and nothing after; Bees 70 and 71 (-3); Cubs 66 then twelve 4s (-6 through 30).
    const r1 = [played("Ants", ["a"], card({ 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3 })), played("Bees", ["b"], card({ 1: 3, 2: 3 })), played("Cubs", ["c"], card({ 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3 }))];
    const blank: H[] = card(Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, null])));
    const short: H[] = card(Object.fromEntries([13, 14, 15, 16, 17, 18].map((h) => [h, null])));
    const r2 = [played("Ants", ["a"], blank), played("Bees", ["b"], card({ 1: 3 })), played("Cubs", ["c"], short)];
    expect(places(pairTotals([r1, r2], "gross", true))).toEqual([["Bees", 1], ["Ants", null], ["Cubs", null]]);
    // CONTROL: the round still on, they are ahead of Bees and share the lead for now.
    expect(places(pairTotals([r1, r2], "gross", false))).toEqual([["Ants", 1], ["Cubs", 1], ["Bees", 3]]);
  });

  it("a last round rained off is no round of the competition: the tie is counted back on the last round played (ruling 5)", () => {
    const blank: H[] = card(Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, null])));
    const r1 = [played("Ants", ["a"], LEVEL), played("Bees", ["b"], card({ 1: 5, 10: 3 }))];
    const r2 = [played("Ants", ["a"], blank), played("Bees", ["b"], blank)];
    // One round left, 72 each, so it starts inside it: Bees are home in 35 and Ants in 36.
    expect(places(pairTotals([r1, r2], "gross", true))).toEqual([["Bees", 1], ["Ants", 2]]);
    // CONTROL: the round still to play, nothing is settled on Saturday's card and the total is shared.
    expect(places(pairTotals([r1, r2], "gross", false))).toEqual([["Ants", 1], ["Bees", 1]]);
  });

  it("Stableford: most points in the last round; a missed round costs its points in a season and the total in one competition", () => {
    // Level on 72: Ants 35 + 37, Bees 37 + 35. Cubs 72 in round 1 and no card in round 2: 72 as well.
    const blank: H[] = card(Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, null])));
    const twos = card(Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i + 1, 2])));
    const r1 = [played("Ants", ["a"], card({ 1: 5 })), played("Bees", ["b"], card({ 1: 3 })), played("Cubs", ["c"], twos)];
    const r2 = [played("Ants", ["a"], card({ 1: 3 })), played("Bees", ["b"], card({ 1: 5 })), played("Cubs", ["c"], blank)];
    expect(pairTotals([r1, r2], "stableford").map((r) => r.points)).toEqual([72, 72, 72]);
    expect(places(pairTotals([r1, r2], "stableford", true))).toEqual([["Ants", 1], ["Bees", 2], ["Cubs", 3]]);
    expect(places(pairTotals([r1, r2], "stableford", true, { modified: false, everyRoundCounts: true, rules: "corrected" }))).toEqual([["Ants", 1], ["Bees", 2], ["Cubs", null]]);
  });
});
