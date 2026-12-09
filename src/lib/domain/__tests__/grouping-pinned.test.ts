/**
 * `grouping.ts` pinned for the mutation run (2026-12-08, slice 3). Tests only.
 *
 * How a field is cut into flights, worked by hand from what each rule is FOR:
 * divisions are bands of the handicap list (lowest handicaps in A), handicap and
 * seeding are a serpentine deal (0,1,..c-1,c-1,..1,0), manual is roster order,
 * random is a Fisher-Yates deal, balanced hands each player, strongest first, to
 * the flight whose total strength is lowest (strength = 60% handicap, 40% seed,
 * each scaled across the field). Players are invented.
 *
 * SURVIVORS NAMED EQUIVALENT (Stryker, 2026-12-08; 282 mutants, 3 survive and 9 end in a timeout, none a behaviour change):
 *  - L33 and L178, the default `config = { mode: "auto" }` becoming `{}` or `{ mode: "" }`: a config with no
 *    recognised mode falls to the final `else`, which IS the auto rule.
 *  - L184 `if (count === 0) return []` becoming `false`: `count` is 0 only for an empty field, and every rule
 *    below it turns an empty field into `[]` anyway (empty `Array.from`, empty loops).
 *  - L96, L115-118, L149, L208 reported "Timeout": endless loops (a `do ... while` or a `for` that never ends)
 *    stopped by Stryker's hit limit, and `groupCountFor` / `FORMATION_RULES` mutants whose first caller hangs;
 *    each is pinned above (`AA`..`BA` names, the exact rule list, `groupCountFor(40) === 10`).
 *  - L208 `i <= 0` / `i += 1`: the shuffle loop made endless for a field of one; the test with a roll that
 *    throws pins that a field of one rolls nothing.
 * `domain-is-reachable.test.ts` goes red when `grouping.ts` is instrumented (see the PR): that is the
 * sandbox, not this file.
 */
import { describe, it, expect } from "vitest";
import {
  FORMATION_RULES,
  defaultFormationRule,
  divisionCountFor,
  flightCountFor,
  flightSizes,
  formGroups,
  formationReadsHandicap,
  groupAvgHandicap,
  groupCountFor,
} from "../grouping";
import type { Player } from "../types";

const P = (id: string, handicap: number, seed: number): Player => ({ id, name: `zz-${id}`, handicap, seed });
const ids = (gs: { playerIds: string[] }[]) => gs.map((g) => g.playerIds);

describe("how many flights", () => {
  it("none for an empty field", () => {
    expect(flightCountFor(0)).toBe(0);
    expect(flightCountFor(-3)).toBe(0);
  });

  it("auto is about four a flight, never fewer than two flights, never a flight of one", () => {
    const table: [number, number][] = [
      [1, 1], [2, 1], [3, 1], [4, 2], [5, 2], [6, 2], [8, 2], [9, 2], [10, 3], [12, 3], [13, 3], [14, 4], [40, 10],
    ];
    for (const [n, want] of table) expect(flightCountFor(n), `n=${n}`).toBe(want);
  });

  it("a fixed count is rounded, held between one and the field, and never leaves a flight of one", () => {
    expect(flightCountFor(12, { mode: "count", value: 3 })).toBe(3);
    expect(flightCountFor(12, { mode: "count", value: 2.4 })).toBe(2);
    expect(flightCountFor(12, { mode: "count", value: 2.5 })).toBe(3);
    expect(flightCountFor(12, { mode: "count", value: 20 })).toBe(6); // 12 players: at most 6 pairs
    expect(flightCountFor(12, { mode: "count", value: 0.4 })).toBe(1);
    expect(flightCountFor(12, { mode: "count", value: -5 })).toBe(1);
    expect(flightCountFor(3, { mode: "count", value: 3 })).toBe(1);
  });

  it("a value on the auto setting is not read: only 'count' and 'perFlight' use one", () => {
    expect(flightCountFor(40, { mode: "auto", value: 8 })).toBe(10);
    expect(flightCountFor(40, { mode: "auto", value: 2 })).toBe(10);
  });

  it("a count of nothing falls back to auto", () => {
    expect(flightCountFor(12, { mode: "count" })).toBe(3);
    expect(flightCountFor(12, { mode: "count", value: 0 })).toBe(3);
    expect(flightCountFor(12, { mode: "perFlight" })).toBe(3);
    expect(flightCountFor(12, { mode: "perFlight", value: 0 })).toBe(3);
  });

  it("a target size is rounded, at least two, and the field divided by it rounded UP", () => {
    expect(flightCountFor(10, { mode: "perFlight", value: 4 })).toBe(3);
    expect(flightCountFor(10, { mode: "perFlight", value: 3.4 })).toBe(4); // per 3 -> ceil(3.33)
    expect(flightCountFor(10, { mode: "perFlight", value: 3.5 })).toBe(3); // per 4 -> ceil(2.5)
    expect(flightCountFor(10, { mode: "perFlight", value: 1 })).toBe(5); // per 2
    expect(flightCountFor(10, { mode: "perFlight", value: 2 })).toBe(5);
    expect(flightCountFor(7, { mode: "perFlight", value: 3 })).toBe(3);
    expect(flightCountFor(8, { mode: "perFlight", value: 4 })).toBe(2);
    expect(flightCountFor(2, { mode: "perFlight", value: 8 })).toBe(1);
  });

  it("divisions on auto are prize bands: one under sixteen, two under thirty-two, three above", () => {
    expect(flightCountFor(2, { mode: "auto" }, "divisions")).toBe(1);
    expect(flightCountFor(15, { mode: "auto" }, "divisions")).toBe(1);
    expect(flightCountFor(16, { mode: "auto" }, "divisions")).toBe(2);
    expect(flightCountFor(31, { mode: "auto" }, "divisions")).toBe(2);
    expect(flightCountFor(32, { mode: "auto" }, "divisions")).toBe(3);
    expect(flightCountFor(40, { mode: "auto" }, "divisions")).toBe(3);
  });

  it("divisions obey an organizer's own count or size; other rules ignore their name", () => {
    expect(flightCountFor(12, { mode: "count", value: 3 }, "divisions")).toBe(3);
    expect(flightCountFor(10, { mode: "perFlight", value: 4 }, "divisions")).toBe(3);
    expect(flightCountFor(20, { mode: "auto" }, "handicap")).toBe(5);
    expect(flightCountFor(20, { mode: "auto" }, "balanced")).toBe(5);
    expect(flightCountFor(20)).toBe(5);
  });

  it("the legacy alias is the auto rule", () => {
    expect(groupCountFor(40)).toBe(10);
    expect(groupCountFor(3)).toBe(1);
  });

  it("the division count has its two edges at sixteen and thirty-two", () => {
    expect([0, 1, 15, 16, 31, 32, 100].map(divisionCountFor)).toEqual([1, 1, 1, 2, 2, 3, 3]);
  });
});

describe("the rule a new tournament is drawn under", () => {
  const stroke = { headToHead: false, engine: "stroke" };
  it("balanced for no rounds", () => {
    expect(defaultFormationRule([])).toBe("balanced");
  });
  it("divisions when every round is an individual card", () => {
    expect(defaultFormationRule([stroke])).toBe("divisions");
    expect(defaultFormationRule([{ headToHead: false, engine: "stableford" }])).toBe("divisions");
    expect(defaultFormationRule([{ headToHead: false, engine: "modified-stableford" }])).toBe("divisions");
    expect(defaultFormationRule([stroke, { headToHead: false, engine: "stableford" }])).toBe("divisions");
  });
  it("balanced as soon as one round has an opponent or is not an individual card", () => {
    expect(defaultFormationRule([{ headToHead: true, engine: "stroke" }])).toBe("balanced");
    expect(defaultFormationRule([stroke, { headToHead: true, engine: "stroke" }])).toBe("balanced");
    expect(defaultFormationRule([stroke, { headToHead: false, engine: "match" }])).toBe("balanced");
    expect(defaultFormationRule([{ headToHead: false, engine: "scramble" }])).toBe("balanced");
    expect(defaultFormationRule([{ headToHead: false, engine: undefined }])).toBe("balanced");
  });
});

describe("even flight sizes", () => {
  it("earlier flights take the remainder", () => {
    expect(flightSizes(10, 3)).toEqual([4, 3, 3]);
    expect(flightSizes(11, 3)).toEqual([4, 4, 3]);
    expect(flightSizes(12, 3)).toEqual([4, 4, 4]);
    expect(flightSizes(5, 1)).toEqual([5]);
    expect(flightSizes(2, 2)).toEqual([1, 1]);
  });
});

describe("the rules a field can be divided by", () => {
  it("are exactly these six, in this order", () => {
    expect(FORMATION_RULES).toEqual(["balanced", "handicap", "divisions", "seeding", "random", "manual"]);
  });
  it("three of them read handicaps", () => {
    for (const r of ["handicap", "divisions", "balanced"]) expect(formationReadsHandicap(r)).toBe(true);
    for (const r of ["seeding", "random", "manual", "", "Handicap"]) expect(formationReadsHandicap(r)).toBe(false);
  });
});

describe("forming flights", () => {
  it("none from nobody", () => {
    expect(formGroups([], "divisions")).toEqual([]);
  });

  it("names flights A, B, C and ids them group-0, group-1 unless told", () => {
    const ps = [P("a", 1, 1), P("b", 2, 2), P("c", 3, 3), P("d", 4, 4)];
    const gs = formGroups(ps, "manual");
    expect(gs.map((g) => g.id)).toEqual(["group-0", "group-1"]);
    expect(gs.map((g) => g.name)).toEqual(["A", "B"]);
    expect(formGroups(ps, "manual", { mode: "auto" }, (i) => `zz-g${i}`).map((g) => g.id)).toEqual(["zz-g0", "zz-g1"]);
  });

  it("names run on past Z: AA, AB ... AZ, BA", () => {
    const ps = Array.from({ length: 110 }, (_, i) => P(`p${i}`, i, i + 1));
    const names = formGroups(ps, "manual", { mode: "count", value: 53 }).map((g) => g.name);
    expect(names).toHaveLength(53);
    expect(names[0]).toBe("A");
    expect(names[25]).toBe("Z");
    expect(names[26]).toBe("AA");
    expect(names[27]).toBe("AB");
    expect(names[51]).toBe("AZ");
    expect(names[52]).toBe("BA");
  });

  describe("divisions: bands of the handicap list, lowest in A", () => {
    const ps = [P("h9", 9, 1), P("h2", 2, 2), P("h30", 30, 3), P("h15", 15, 4), P("h5", 5, 5), P("h20", 20, 6), P("h12", 12, 7), P("h1", 1, 8), P("h25", 25, 9), P("h7", 7, 10)];
    it("sorts by handicap and cuts into sizes 4, 3, 3", () => {
      const gs = formGroups(ps, "divisions", { mode: "count", value: 3 });
      expect(ids(gs)).toEqual([["h1", "h2", "h5", "h7"], ["h9", "h12", "h15"], ["h20", "h25", "h30"]]);
    });
    it("level handicaps keep seed order, so a redraw is stable", () => {
      const level = [P("s3", 10, 3), P("s1", 10, 1), P("s2", 10, 2), P("low", 4, 9)];
      expect(ids(formGroups(level, "divisions", { mode: "count", value: 2 }))).toEqual([["low", "s1"], ["s2", "s3"]]);
    });
    it("a field under sixteen on auto is one division holding everybody sorted", () => {
      expect(ids(formGroups(ps, "divisions"))).toEqual([["h1", "h2", "h5", "h7", "h9", "h12", "h15", "h20", "h25", "h30"]]);
    });
    it("does not reorder the caller's list", () => {
      const copy = ps.map((p) => p.id);
      formGroups(ps, "divisions", { mode: "count", value: 3 });
      expect(ps.map((p) => p.id)).toEqual(copy);
    });
  });

  describe("handicap and seeding: a serpentine deal", () => {
    const ps = [P("p6", 16, 5), P("p1", 1, 2), P("p4", 10, 8), P("p2", 4, 1), P("p8", 28, 3), P("p3", 7, 7), P("p7", 22, 6), P("p5", 13, 4)];
    it("handicap, three flights over eight: 0,1,2,2,1,0,0,1", () => {
      expect(ids(formGroups(ps, "handicap", { mode: "count", value: 3 }))).toEqual([
        ["p1", "p6", "p7"],
        ["p2", "p5", "p8"],
        ["p3", "p4"],
      ]);
    });
    it("handicap, two flights over six: 0,1,1,0,0,1", () => {
      expect(ids(formGroups(ps.slice(0, 6), "handicap", { mode: "count", value: 2 }))).toEqual([
        ["p1", "p4", "p6"],
        ["p2", "p3", "p8"],
      ]);
    });
    it("seeding sorts by seed, not handicap", () => {
      // seeds: p2=1, p1=2, p8=3, p5=4, p6=5, p7=6, p3=7, p4=8 ; two flights: 0,1,1,0,0,1,1,0
      expect(ids(formGroups(ps, "seeding", { mode: "count", value: 2 }))).toEqual([
        ["p2", "p5", "p6", "p4"],
        ["p1", "p8", "p7", "p3"],
      ]);
    });
    it("one flight holds everyone, in order", () => {
      expect(ids(formGroups([P("b", 5, 2), P("a", 1, 1)], "handicap"))).toEqual([["a", "b"]]);
    });
  });

  describe("manual: roster order, chunked", () => {
    it("keeps the order given and cuts 4,3,3", () => {
      const ps = ["j", "c", "h", "a", "i", "e", "b", "g", "d", "f"].map((id, i) => P(id, 30 - i, 10 - i));
      expect(ids(formGroups(ps, "manual", { mode: "count", value: 3 }))).toEqual([
        ["j", "c", "h", "a"],
        ["i", "e", "b"],
        ["g", "d", "f"],
      ]);
    });
  });

  describe("random: a Fisher-Yates shuffle, then dealt round the flights", () => {
    const ps = [P("a", 1, 1), P("b", 2, 2), P("c", 3, 3), P("d", 4, 4)];
    it("a roll that always lands on the top of the pack changes nothing: dealt a,c / b,d", () => {
      expect(ids(formGroups(ps, "random", { mode: "auto" }, undefined, () => 0.999999))).toEqual([["a", "c"], ["b", "d"]]);
    });
    it("a roll that always lands on 0 swaps the last into the first each pass: b,c,d,a dealt b,d / c,a", () => {
      // [a,b,c,d] -> i=3 swap(3,0) [d,b,c,a] -> i=2 swap(2,0) [c,b,d,a] -> i=1 swap(1,0) [b,c,d,a]
      expect(ids(formGroups(ps, "random", { mode: "auto" }, undefined, () => 0))).toEqual([["b", "d"], ["c", "a"]]);
    });
    it("each roll is scaled to the pass: j = floor(roll * (i + 1))", () => {
      // 0.5: i=3 j=2 swap(3,2) [a,b,d,c]; i=2 j=1 swap(2,1) [a,d,b,c]; i=1 j=1 no swap -> a,d,b,c dealt a,b / d,c
      expect(ids(formGroups(ps, "random", { mode: "auto" }, undefined, () => 0.5))).toEqual([["a", "b"], ["d", "c"]]);
    });
    it("uses every player exactly once and leaves the caller's list alone", () => {
      const gs = formGroups(ps, "random");
      expect(gs.flatMap((g) => g.playerIds).sort()).toEqual(["a", "b", "c", "d"]);
      expect(ps.map((p) => p.id)).toEqual(["a", "b", "c", "d"]);
    });
    it("a single player is one flight of one, with no roll asked", () => {
      expect(ids(formGroups([P("a", 1, 1)], "random", { mode: "auto" }, undefined, () => { throw new Error("no roll"); }))).toEqual([["a"]]);
    });
  });

  describe("balanced: near-equal total strength, 60% handicap and 40% seed", () => {
    it("handicap and seed in step: the deal comes out a,d / b,c", () => {
      // strengths 1, 2/3, 1/3, 0 -> a to A, b to B, c to B (lower sum), d to A (B is full)
      const ps = [P("a", 0, 1), P("b", 10, 2), P("c", 20, 3), P("d", 30, 4)];
      expect(ids(formGroups(ps, "balanced"))).toEqual([["a", "d"], ["b", "c"]]);
    });
    it("handicap counts for 60% and seed for 40%, not the other way round", () => {
      // hs: a1 b0 c.5 d.5 ; ss: a0 b1 c1/3 d2/3 -> strength a.6 d.5667 c.4333 b.4
      const ps = [P("a", 0, 4), P("b", 10, 1), P("c", 5, 3), P("d", 5, 2)];
      expect(ids(formGroups(ps, "balanced"))).toEqual([["a", "b"], ["d", "c"]]);
    });
    it("each is scaled across ITS OWN range from the lowest figure, so ranges that do not start at zero rank the same", () => {
      // handicaps 10..20 (hs 1, 0, .5, .5), seeds 1..4 (ss 0, 1, 1/3, 2/3): a .6, d .5667, c .4333, b .4
      expect(
        ids(formGroups([P("a", 10, 4), P("b", 20, 1), P("c", 15, 3), P("d", 15, 2)], "balanced")),
      ).toEqual([["a", "b"], ["d", "c"]]);
      // seeds 11..14 (ss: a 0, b 1/3, c 1, d 0), handicaps 0..10 (hs: a 1, b .5, c 0, d .4):
      // a(h0,s14) .6 ; b(h5,s13) .4333 ; c(h10,s11) .4 ; d(h6,s14) .24
      expect(
        ids(formGroups([P("a", 0, 14), P("b", 5, 13), P("c", 10, 11), P("d", 6, 14)], "balanced")),
      ).toEqual([["a", "d"], ["b", "c"]]);
    });
    it("level handicaps leave the seed to decide; level seeds leave the handicap", () => {
      expect(ids(formGroups([P("a", 10, 1), P("b", 10, 2), P("c", 10, 3), P("d", 10, 4)], "balanced"))).toEqual([["a", "d"], ["b", "c"]]);
      expect(ids(formGroups([P("a", 0, 5), P("b", 10, 5), P("c", 20, 5), P("d", 30, 5)], "balanced"))).toEqual([["a", "d"], ["b", "c"]]);
    });
    it("everybody level is dealt in roster order into the least-full flight", () => {
      expect(ids(formGroups([P("a", 9, 1), P("b", 9, 1), P("c", 9, 1), P("d", 9, 1)], "balanced"))).toEqual([["a", "c"], ["b", "d"]]);
    });
    it("respects the flight sizes: 5 over 2 flights is 3 and 2, the bigger first", () => {
      const ps = [P("a", 0, 1), P("b", 5, 2), P("c", 10, 3), P("d", 15, 4), P("e", 20, 5)];
      const gs = formGroups(ps, "balanced", { mode: "count", value: 2 });
      expect(gs.map((g) => g.playerIds.length)).toEqual([3, 2]);
      expect(gs.flatMap((g) => g.playerIds).sort()).toEqual(["a", "b", "c", "d", "e"]);
    });
  });
});

describe("a flight's average handicap", () => {
  const byId = new Map([P("a", 10, 1), P("b", 11, 2), P("c", 12.5, 3)].map((p) => [p.id, p]));
  it("is nothing for an empty flight", () => {
    expect(groupAvgHandicap({ id: "g", name: "A", playerIds: [] }, byId)).toBe(0);
  });
  it("is the mean, to one decimal", () => {
    expect(groupAvgHandicap({ id: "g", name: "A", playerIds: ["a", "b", "c"] }, byId)).toBe(11.2); // 33.5 / 3 = 11.1667
    expect(groupAvgHandicap({ id: "g", name: "A", playerIds: ["a", "b"] }, byId)).toBe(10.5);
    expect(groupAvgHandicap({ id: "g", name: "A", playerIds: ["c"] }, byId)).toBe(12.5);
  });
  it("counts a player nobody knows as 0 rather than skipping them", () => {
    expect(groupAvgHandicap({ id: "g", name: "A", playerIds: ["a", "zz-missing"] }, byId)).toBe(5);
  });
});
