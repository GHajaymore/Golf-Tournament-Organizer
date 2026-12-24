/**
 * FLIGHTS AND DIVISIONS, WORKED BY HAND (gpl-next row 6).
 *
 * A medal's divisions are PRIZE BANDS: the band a player lands in decides which
 * prize they can win. A round robin's flights decide who plays whom. Every
 * expectation below is worked on paper from the stated handicaps, never by
 * calling the code and copying what it said.
 *
 * Paper rules used (no code route):
 *  - Divisions: sort the field lowest handicap first, level handicaps in seed
 *    order (seed 1 first), then cut into consecutive bands. The field of n in
 *    c bands gives n div c in every band and the n mod c left over one each to
 *    the FIRST bands (n = 31, c = 2: 16 + 15).
 *  - Divisions a club runs: one under 16 players, two from 16 to 31, three from 32.
 *  - Snake draft over c flights, taking players best-first: flight 1, 2, ..., c,
 *    then c, ..., 2, 1, and so on.
 *  - World Handicap System Course Handicap = Index x Slope / 113 + (Course
 *    Rating - Par) (the Rules of Handicapping, Course Handicap; no rule number
 *    is cited because none was verified: it is not Rule 6.2a of the Rules of Golf).
 *  - Handicaps are DECIMAL indexes; a plus handicap is stored negative.
 *
 * It is a probe where it says so: a disagreement with the app is `it.fails`
 * with the worked answer, and is not fixed here.
 */
import { describe, it, expect } from "vitest";
import { formGroups, flightCountFor, flightPlanFor, divisionCountFor, flightSizes, type FlightConfig } from "../domain/grouping";
import type { Player } from "../domain/types";

const pid = (k: number) => `p${String(k).padStart(2, "0")}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => pid(from + i));
const idsOf = (g: { playerIds: string[] }[]) => g.map((f) => f.playerIds);

/** Player k (1-based, in handicap order) holds handicap k + 0.4: 1.4, 2.4, ... */
function field(n: number): Player[] {
  return Array.from({ length: n }, (_, i) => ({
    id: pid(i + 1),
    name: `zz-player-${i + 1}`,
    handicap: i + 1 + 0.4,
    seed: n - i, // seed runs AGAINST handicap, so a draw that quietly used seed shows
  }));
}
/** The same field handed in a scrambled order: odd places first, then even places from the back. */
function scrambled(players: Player[]): Player[] {
  const odd = players.filter((_, i) => i % 2 === 1);
  const even = players.filter((_, i) => i % 2 === 0).reverse();
  return [...odd, ...even];
}

describe("(a) divisions are prize bands: 15, 16, 31, 32 and 47 give 1, 2, 2, 3, 3", () => {
  const cases: Array<[number, number, number[][]]> = [
    // n, bands, members of each band by id range (worked on paper)
    [15, 1, [[1, 15]]],
    [16, 2, [[1, 8], [9, 16]]],
    [31, 2, [[1, 16], [17, 31]]], // 31 = 16 + 15, the odd player goes to the first band
    [32, 3, [[1, 11], [12, 22], [23, 32]]], // 32 = 11 + 11 + 10
    [47, 3, [[1, 16], [17, 32], [33, 47]]], // 47 = 16 + 16 + 15
  ];
  for (const [n, bands, ranges] of cases) {
    it(`a field of ${n} is ${bands} band(s) of ${ranges.map(([a, b]) => b - a + 1).join(" + ")}, lowest handicaps in Division A`, () => {
      const g = formGroups(scrambled(field(n)), "divisions");
      expect(g).toHaveLength(bands);
      expect(g.map((f) => f.name)).toEqual(["A", "B", "C"].slice(0, bands));
      expect(idsOf(g)).toEqual(ranges.map(([a, b]) => range(a, b)));
      // Division A holds the lowest: its highest handicap is below B's lowest.
      const hcp = new Map(field(n).map((p) => [p.id, p.handicap]));
      for (let i = 0; i + 1 < g.length; i += 1) {
        const hi = Math.max(...g[i].playerIds.map((x) => hcp.get(x)!));
        const lo = Math.min(...g[i + 1].playerIds.map((x) => hcp.get(x)!));
        expect(hi).toBeLessThan(lo);
      }
    });
  }
  it("one absolute row: in 31 players the 16th (16.4) is the last in A and the 17th (17.4) the first in B", () => {
    const g = formGroups(scrambled(field(31)), "divisions");
    expect(g[0].playerIds.at(-1)).toBe("p16");
    expect(g[1].playerIds[0]).toBe("p17");
  });
  it("the band count a club runs is 1 under 16, 2 under 32, 3 from 32 (15/16/31/32 are the edges)", () => {
    expect([1, 15, 16, 31, 32, 47, 90].map(divisionCountFor)).toEqual([1, 1, 2, 2, 3, 3, 3]);
  });
});

describe("(b) level handicaps at a band edge follow seed order, on a redraw and in every entry order", () => {
  // Sixteen players, two bands of 8. Slots 1-6: handicaps 1.0 to 6.0. Slots 7-10:
  // four players level on 9.0 (seeds 3, 1, 4, 2). Slots 11-16: 15.0 to 20.0.
  // The edge falls between slots 8 and 9, in the middle of the four.
  // Seed order of the four: tB(1), tD(2), tA(3), tC(4). Slots 7, 8 -> tB, tD (A);
  // slots 9, 10 -> tA, tC (B).
  const lows = [1, 2, 3, 4, 5, 6].map((h, i) => ({ id: `lo${i + 1}`, name: "zz-lo", handicap: h, seed: 5 + i }));
  const ties = [
    { id: "tA", name: "zz-tA", handicap: 9.0, seed: 3 },
    { id: "tB", name: "zz-tB", handicap: 9.0, seed: 1 },
    { id: "tC", name: "zz-tC", handicap: 9.0, seed: 4 },
    { id: "tD", name: "zz-tD", handicap: 9.0, seed: 2 },
  ];
  const highs = [15, 16, 17, 18, 19, 20].map((h, i) => ({ id: `hi${i + 1}`, name: "zz-hi", handicap: h, seed: 11 + i }));
  const expectedA = ["lo1", "lo2", "lo3", "lo4", "lo5", "lo6", "tB", "tD"];
  const expectedB = ["tA", "tC", "hi1", "hi2", "hi3", "hi4", "hi5", "hi6"];

  const permutations = <T,>(xs: T[]): T[][] =>
    xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]));

  it("all 24 orders of the four level players, and the whole field reversed, land the same eight and eight", () => {
    for (const order of permutations(ties)) {
      for (const reverse of [false, true]) {
        const entered = [...lows, ...order, ...highs];
        const g = formGroups(reverse ? entered.reverse() : entered, "divisions");
        expect(idsOf(g)).toEqual([expectedA, expectedB]);
      }
    }
  });
  it("a redraw of the same field gives the same bands", () => {
    const entered = [...ties, ...highs, ...lows];
    expect(idsOf(formGroups(entered, "divisions"))).toEqual(idsOf(formGroups(entered, "divisions")));
    expect(idsOf(formGroups(entered, "divisions"))).toEqual([expectedA, expectedB]);
  });
});

describe("(c) a plus handicap sorts above scratch", () => {
  const four: Player[] = [
    { id: "scratch", name: "zz-scratch", handicap: 0, seed: 1 },
    { id: "high", name: "zz-high", handicap: 5.0, seed: 2 },
    { id: "plus", name: "zz-plus", handicap: -2.4, seed: 4 },
    { id: "mid", name: "zz-mid", handicap: 3.1, seed: 3 },
  ];
  it("divisions of two: -2.4 is first in A even though its seed is the last", () => {
    // order on paper: -2.4, 0, 3.1, 5.0 -> A = plus, scratch; B = mid, high
    const g = formGroups(four, "divisions", { mode: "count", value: 2 });
    expect(idsOf(g)).toEqual([["plus", "scratch"], ["mid", "high"]]);
  });
  it("spread by handicap (snake) of two: -2.4, 0, 3.1, 5.0 deal to flights 1, 2, 2, 1", () => {
    const g = formGroups(four, "handicap", { mode: "count", value: 2 });
    expect(idsOf(g)).toEqual([["plus", "high"], ["scratch", "mid"]]);
  });
});

describe("(d) flight count and per-flight settings across fields of 1 to 9", () => {
  const ns = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  // Each row worked on paper: requested flights, then capped at one per pair
  // of players (n div 2, never below 1).
  //   room for n = 1..9:   1 1 1 2 2 3 3 4 4  (floor(n/2), at least 1)
  const table: Array<[string, { mode: "auto" | "count" | "perFlight"; value?: number }, number[]]> = [
    // auto asks about four a flight, at least two flights: 2 2 2 2 2 2 2 2 2, capped by room
    ["auto", { mode: "auto" }, [1, 1, 1, 2, 2, 2, 2, 2, 2]],
    ["1 flight asked", { mode: "count", value: 1 }, [1, 1, 1, 1, 1, 1, 1, 1, 1]],
    ["2 flights asked", { mode: "count", value: 2 }, [1, 1, 1, 2, 2, 2, 2, 2, 2]],
    ["3 flights asked", { mode: "count", value: 3 }, [1, 1, 1, 2, 2, 3, 3, 3, 3]],
    ["4 flights asked", { mode: "count", value: 4 }, [1, 1, 1, 2, 2, 3, 3, 4, 4]],
    // per flight p: ceil(n / p), capped by room.  p = 2: 1 1 2 2 3 3 4 4 5 -> capped
    ["2 a flight", { mode: "perFlight", value: 2 }, [1, 1, 1, 2, 2, 3, 3, 4, 4]],
    ["3 a flight", { mode: "perFlight", value: 3 }, [1, 1, 1, 2, 2, 2, 3, 3, 3]],
    ["4 a flight", { mode: "perFlight", value: 4 }, [1, 1, 1, 1, 2, 2, 2, 2, 3]],
    ["5 a flight", { mode: "perFlight", value: 5 }, [1, 1, 1, 1, 1, 2, 2, 2, 2]],
  ];
  for (const [label, config, expected] of table) {
    it(`${label}: fields of 1 to 9 give ${expected.join(" ")} flights`, () => {
      expect(ns.map((n) => flightCountFor(n, config, "balanced"))).toEqual(expected);
    });
  }

  it("never a flight of one unless the field is one, for every rule and every setting", () => {
    const rules = ["balanced", "handicap", "divisions", "seeding", "random", "manual"] as const;
    for (const rule of rules) {
      for (const [, config] of table) {
        for (const n of ns) {
          const g = formGroups(field(n), rule, config, undefined, () => 0.37);
          const sizes = g.map((f) => f.playerIds.length);
          expect(sizes.reduce((a, b) => a + b, 0), `${rule} n=${n}`).toBe(n);
          if (n > 1) expect(Math.min(...sizes), `${rule} ${JSON.stringify(config)} n=${n}`).toBeGreaterThanOrEqual(2);
        }
      }
    }
  });

  it("three players asked for two flights get ONE flight of three (a flight of 1 + 2 would strand a player)", () => {
    const g = formGroups(field(3), "balanced", { mode: "count", value: 2 });
    expect(g).toHaveLength(1);
    expect(g[0].playerIds.slice().sort()).toEqual(["p01", "p02", "p03"]);
  });

  // Golf Pro ruling 4 (8 Dec 2026): the flight setting is a request; whenever the flights drawn are not
  // the flights asked for, the reason is carried beside the count. One flight of three, never 2 + 1,
  // never a refusal (the draw above); the reason is `flightPlanFor(...).reason`. The table is the
  // ruling's, worked by hand: a flight of one has nobody to play.
  describe("the reason a flight count was not honoured (ruling 4)", () => {
    const count = (value: number): FlightConfig => ({ mode: "count", value });
    it("3 players asked for 2 flights: 1 flight of 3, and the sentence", () => {
      expect(flightPlanFor(3, count(2), "balanced")).toEqual({
        drawn: 1,
        asked: 2,
        sizes: [3],
        reason: "You asked for 2 flights. With 3 players one would be left alone, so this is 1 flight of 3.",
      });
    });
    it("2 players asked for 2 flights: 1 flight of 2, with a reason", () => {
      const plan = flightPlanFor(2, count(2), "balanced");
      expect([plan.drawn, plan.asked, plan.sizes]).toEqual([1, 2, [2]]);
      expect(plan.reason).toBe("You asked for 2 flights. With 2 players 2 would be left alone, so this is 1 flight of 2.");
    });
    it("CONTROL: 4 players asked for 2 flights: 2 + 2, nothing to say", () => {
      expect(flightPlanFor(4, count(2), "balanced")).toEqual({ drawn: 2, asked: 2, sizes: [2, 2], reason: null });
    });
    it("5 players asked for 3 flights: 3 + 2, and the reason names the 2 flights", () => {
      const plan = flightPlanFor(5, count(3), "balanced");
      expect([plan.drawn, plan.asked, plan.sizes]).toEqual([2, 3, [3, 2]]);
      expect(plan.reason).toBe("You asked for 3 flights. With 5 players one would be left alone, so this is 2 flights: 3 and 2.");
    });
    it("6 players asked for 10 flights: 2 + 2 + 2, with a reason", () => {
      const plan = flightPlanFor(6, count(10), "balanced");
      expect([plan.drawn, plan.asked, plan.sizes]).toEqual([3, 10, [2, 2, 2]]);
      expect(plan.reason).toBe("You asked for 10 flights. With 6 players a flight needs at least two, so this is 3 flights of 2.");
    });
    it("5 players at 2 per flight: 3 + 2, and the reason says what was asked", () => {
      const plan = flightPlanFor(5, { mode: "perFlight", value: 2 }, "balanced");
      expect([plan.drawn, plan.asked, plan.sizes]).toEqual([2, 3, [3, 2]]);
      expect(plan.reason).toBe("You asked for 2 players a flight. With 5 players one would be left alone, so this is 2 flights: 3 and 2.");
    });
    it("1 player, whatever was asked: one flight of 1, said", () => {
      for (const config of [count(1), count(3), { mode: "perFlight", value: 4 } as FlightConfig]) {
        const plan = flightPlanFor(1, config, "balanced");
        expect([plan.drawn, plan.sizes]).toEqual([1, [1]]);
        expect(plan.reason).toMatch(/With 1 player there is one flight of 1\.$/);
      }
    });
    it("auto: nothing was asked, nothing is said, the count is as today", () => {
      for (const n of [1, 2, 3, 5, 8, 17, 40]) {
        const plan = flightPlanFor(n, { mode: "auto" }, "balanced");
        expect(plan.reason).toBeNull();
        expect(plan.drawn).toBe(flightCountFor(n, { mode: "auto" }, "balanced"));
        expect(plan.sizes.reduce((x, y) => x + y, 0)).toBe(n);
      }
      expect(flightPlanFor(3, { mode: "auto" }, "divisions").reason).toBeNull();
    });
    it("drawn always equals flightCountFor, and a reason appears exactly when drawn differs from asked", () => {
      for (let n = 1; n <= 12; n++) {
        for (let v = 1; v <= 14; v++) {
          for (const config of [count(v), { mode: "perFlight", value: v } as FlightConfig]) {
            const plan = flightPlanFor(n, config, "balanced");
            expect(plan.drawn).toBe(flightCountFor(n, config, "balanced"));
            if (n > 1) expect(plan.reason === null).toBe(plan.drawn === plan.asked);
          }
        }
      }
    });
  });
});

describe("(e) seeding and handicap snake: 16 into 4 gives 1, 8, 9, 16 in the first flight", () => {
  // Deal 1-4 to flights 1-4, 5-8 back 4-1, 9-12 forward, 13-16 back (paper):
  const expected = [
    [1, 8, 9, 16],
    [2, 7, 10, 15],
    [3, 6, 11, 14],
    [4, 5, 12, 13],
  ];
  it("by seeding, with the seeds entered in a scrambled order", () => {
    const players = Array.from({ length: 16 }, (_, i) => ({ id: pid(i + 1), name: "zz", handicap: 30 - i, seed: i + 1 }));
    const g = formGroups(scrambled(players), "seeding", { mode: "count", value: 4 });
    expect(idsOf(g)).toEqual(expected.map((row) => row.map(pid)));
    for (const f of g) expect(f.playerIds.map((x) => Number(x.slice(1))).reduce((a, b) => a + b, 0)).toBe(34); // 17 x 2
  });
  it("by handicap, 1.4 to 16.4 in a scrambled order, the same deal", () => {
    const g = formGroups(scrambled(field(16)), "handicap", { mode: "count", value: 4 });
    expect(idsOf(g)).toEqual(expected.map((row) => row.map(pid)));
  });
});

describe("(f) balanced: everybody once, sizes within one, equal strengths do not throw", () => {
  it("every player is in exactly one flight and sizes differ by at most one, fields of 2 to 40", () => {
    for (let n = 2; n <= 40; n += 1) {
      const g = formGroups(scrambled(field(n)), "balanced");
      const all = g.flatMap((f) => f.playerIds);
      expect(all.slice().sort(), `n=${n}`).toEqual(range(1, n));
      const sizes = g.map((f) => f.playerIds.length);
      expect(Math.max(...sizes) - Math.min(...sizes), `n=${n}`).toBeLessThanOrEqual(1);
    }
  });
  it("worked by hand: handicaps 0, 10, 20, 30 with seeds 1-4 make equal-strength flights {1, 4} and {2, 3}", () => {
    // strength = 0.6 x (30-h)/30 + 0.4 x (4-seed)/3 = 1, 2/3, 1/3, 0 for the four.
    // best first: 1 -> flight 1; 2/3 -> flight 2 (0 < 1); 1/3 -> flight 2 (2/3 < 1), now full;
    // 0 -> flight 1. Totals: 1 + 0 = 1 and 2/3 + 1/3 = 1.
    const players: Player[] = [0, 10, 20, 30].map((h, i) => ({ id: pid(i + 1), name: "zz", handicap: h, seed: i + 1 }));
    expect(idsOf(formGroups(players, "balanced"))).toEqual([["p01", "p04"], ["p02", "p03"]]);
  });
  it("all-equal handicaps and seeds do not throw and still place everyone", () => {
    const flat: Player[] = Array.from({ length: 9 }, (_, i) => ({ id: pid(i + 1), name: "zz", handicap: 12.3, seed: 1 }));
    const g = formGroups(flat, "balanced");
    expect(g.flatMap((f) => f.playerIds).sort()).toEqual(range(1, 9));
  });
});

describe("(g) random with a fixed rng is a permutation: nobody lost or doubled", () => {
  it("rng always 0 on four players: Fisher-Yates gives b, c, d, a, dealt to two flights as {b, d} and {c, a}", () => {
    // [a b c d]: i=3 swap(3,0) -> d b c a; i=2 swap(2,0) -> c b d a; i=1 swap(1,0) -> b c d a.
    // Dealt in turn to flights 1, 2, 1, 2: flight 1 = b, d; flight 2 = c, a.
    const four: Player[] = ["a", "b", "c", "d"].map((id, i) => ({ id, name: "zz", handicap: i, seed: i + 1 }));
    expect(idsOf(formGroups(four, "random", { mode: "auto" }, undefined, () => 0))).toEqual([["b", "d"], ["c", "a"]]);
  });
  it("fields of 2 to 40, three different rngs: every id appears exactly once", () => {
    const rngs = [() => 0, () => 0.999999, (() => { let s = 0.123; return () => (s = (s * 9301 + 0.49297) % 1); })()];
    for (const rng of rngs) {
      for (let n = 2; n <= 40; n += 1) {
        const g = formGroups(field(n), "random", { mode: "auto" }, undefined, rng);
        expect(g.flatMap((f) => f.playerIds).sort(), `n=${n}`).toEqual(range(1, n));
      }
    }
  });
});

describe("(h) PROBE: divisions are cut on whatever figure Player.handicap holds", () => {
  // The pure rule sorts the number it is handed. What the draw hands it:
  //  - services/regroup.ts (the draw the organizer presses) hands the player's
  //    EXACT COURSE HANDICAP off the FIRST PLAYING ROUND's tees (`divisionFigure`
  //    of `divisionHandicaps`, ruling 3, since 22 Dec 2026), which is the stored
  //    INDEX where a player has no rated tee;
  //  - the cut and the round-robin cut pass the stored index (`p.handicap`);
  //  - the foursome maker passes whatever its `players` carry.
  // So one field can be cut one way on the draw and another on the cut, and on
  // mixed tees the two orders differ. Worked on paper (WHS: CH = Index x Slope / 113 + (CR - Par)):
  //   hard tees  slope 145, rating 74.5, par 72, index 10.4 : 10.4 x 145 / 113 = 13.345 + 2.5 = 15.845 -> 16
  //   easy tees  slope 105, rating 69.5, par 72, index 12.0 : 12.0 x 105 / 113 = 11.150 - 2.5 =  8.650 -> 9
  //   neutral    slope 113, rating = par, index 2.0 -> 2 ; index 20.0 -> 20
  const idx = (id: string, handicap: number, seed: number): Player => ({ id, name: `zz-${id}`, handicap, seed });
  it("by INDEX: bands are {D 2.0, A 10.4} and {B 12.0, C 20.0}", () => {
    const g = formGroups([idx("A", 10.4, 1), idx("B", 12.0, 2), idx("C", 20.0, 3), idx("D", 2.0, 4)], "divisions", { mode: "count", value: 2 });
    expect(idsOf(g)).toEqual([["D", "A"], ["B", "C"]]);
  });
  it("by COURSE HANDICAP (whole strokes): the SAME four are {D 2, B 9} and {A 16, C 20}", () => {
    const g = formGroups([idx("A", 16, 1), idx("B", 9, 2), idx("C", 20, 3), idx("D", 2, 4)], "divisions", { mode: "count", value: 2 });
    expect(idsOf(g)).toEqual([["D", "B"], ["A", "C"]]);
  });
  it("rounding to whole strokes makes level players of 8.65 and 9.4 (both 9): the band edge is then settled by seed", () => {
    // 8.65 -> 9 and 9.4 -> 9: level. Seed 2 (the 8.65 player) goes before seed 5.
    const g = formGroups([idx("x", 9, 5), idx("y", 9, 2), idx("lo", 1, 3), idx("hi", 30, 4)], "divisions", { mode: "count", value: 2 });
    expect(idsOf(g)).toEqual([["lo", "y"], ["x", "hi"]]);
  });
  // Golf Pro rules which a club's divisions use (index or Course Handicap). Until
  // then this pins ONLY that the rule is agnostic of what the figure is.
});

describe("(j) CONTROL: an empty field gives no flights", () => {
  it("every rule, every setting", () => {
    for (const rule of ["balanced", "handicap", "divisions", "seeding", "random", "manual"] as const) {
      expect(formGroups([], rule)).toEqual([]);
      expect(formGroups([], rule, { mode: "count", value: 3 })).toEqual([]);
    }
    expect(flightCountFor(0)).toBe(0);
    expect(flightSizes(0, 1)).toEqual([0]); // the arithmetic alone stays harmless
  });
});
