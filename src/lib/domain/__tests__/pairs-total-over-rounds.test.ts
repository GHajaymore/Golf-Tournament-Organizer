import { describe, it, expect } from "vitest";
import { pairTotalPlaces, pairTotals, type PairRoundRow } from "../pair-totals";
import { compareTeamRows, teamPlaceValue } from "../week-basis";
import { placesByValue } from "../flight-places";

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
  ...over,
});

describe("a team board while the round is on", () => {
  // Par 36 out, 72 round. Ash & Bo are through 9 in 33 net (three under);
  // Cy & Di are round in 68 net (four under) — and lead.
  const out = { gross: 38, net: 33, points: 0, toPar: -3 };
  const round = { gross: 75, net: 68, points: 0, toPar: -4 };

  it("ranks the side four under ahead of the side three under, whatever holes they have played", () => {
    expect(compareTeamRows("net", round, out)).toBeLessThan(0);
  });

  it("CONTROL: two sides both round still finish in net order", () => {
    const a = { gross: 75, net: 68, points: 0, toPar: -4 };
    const b = { gross: 70, net: 69, points: 0, toPar: -3 };
    expect(compareTeamRows("net", a, b)).toBeLessThan(0);
  });

  it("places on the figure it ranks on: four under through 9 shares the place with four under round", () => {
    const outIn32 = { gross: 37, net: 32, points: 0, toPar: -4 };
    expect(placesByValue([round, outIn32], (r) => teamPlaceValue("net", r), () => true)).toEqual([1, 1]);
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

  it("offers no total when the partners changed between rounds", () => {
    const swapped = [
      row({ name: "Ann & Cal", memberIds: ["ann", "cal"] }),
      row({ name: "Ben & Dee", memberIds: ["ben", "dee"] }),
    ];
    expect(pairTotals([r1, swapped], "net")).toEqual([]);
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
      expect(pairTotalPlaces(totals, basis)).toEqual([1, 2, null]);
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
    expect(pairTotalPlaces(pairTotals([one, two], "net"), "net")).toEqual([1, null]);
  });

  it("CONTROL: a round not played yet costs nobody their total so far", () => {
    const toCome = r1.map((r) => row({ name: r.name, memberIds: r.memberIds, played: 0 }));
    expect(pairTotalPlaces(pairTotals([r1, toCome], "net"), "net")).toEqual([1, 2]);
  });

  it("CONTROL: one round is not a total", () => {
    expect(pairTotals([r1], "net")).toEqual([]);
  });
});
