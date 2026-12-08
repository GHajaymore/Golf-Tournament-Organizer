import { describe, it, expect } from "vitest";
import { placeByPointsThenSteps, placesOfLevelGroup, type LevelStep } from "../level-places";
import { endsWithin } from "../../__tests__/ends-within";

/**
 * The survivors of `level-places.ts` under Stryker (row 3 of the 8 Dec 18:00Z list), worked by hand from
 * the rule in the module's header (Committee Procedures 5A(6); head-to-head as a mini-league): take the
 * level group as one, ask the first step of all of it, split by it, ask head-to-head AGAIN of a part it
 * leaves level, pass anything else to the next step, and whoever is still level when the chain runs out
 * shares the place.
 *
 * Named `.ends.`: a broken step of the recursion (`at` that never advances) does not end, and an
 * assertion cannot fail a loop that does not end (`ends-within.ts`); Stryker counted eight of these
 * as timeouts, which the ratchet does not count as caught.
 *
 * Named EQUIVALENT, not tested (`members.length <= 1` -> `< 1`; `part.length > 1` -> `>= 1` or dropped):
 * a group of ONE member comes out as `[[member]]` whether it is answered at once or carried through
 * every remaining step (each step gives its one member one figure, one value, and passes it on), and a
 * part of one asked again at the same step is answered at once by that same guard. Run under Stryker
 * they read as timeouts only because every ranking test in the suite covers these two lines, and a
 * mutant that no test fails must run all of them.
 */

type M = { name: string; a: number; b: number };
const m = (name: string, a: number, b: number): M => ({ name, a, b });
const byName = (x: M, y: M) => x.name.localeCompare(y.name);
const ownA: LevelStep<M> = { score: (x) => x.a, regroup: false };
const ownB: LevelStep<M> = { score: (x) => x.b, regroup: false };
const names = (places: M[][]) => places.map((p) => p.map((x) => x.name));

describe("placesOfLevelGroup", () => {
  it("nobody gives nobody; one gives one place", () => {
    expect(endsWithin(() => placesOfLevelGroup<M>([], [ownA], byName))).toEqual([]);
    // With no steps at all an empty group is still no places, not one empty place.
    expect(endsWithin(() => placesOfLevelGroup<M>([], [], byName))).toEqual([]);
    const only = m("Solo", 1, 1);
    expect(endsWithin(() => placesOfLevelGroup([only], [ownA, ownB], byName))).toEqual([[only]]);
  });

  it("a step that separates nobody is passed over; the next one decides", () => {
    // Everyone has a = 5, so ownA splits nothing; ownB puts Cy (9) ahead of Al (4).
    const al = m("Al", 5, 4);
    const cy = m("Cy", 5, 9);
    expect(names(endsWithin(() => placesOfLevelGroup([al, cy], [ownA, ownB], byName)))).toEqual([["Cy"], ["Al"]]);
  });

  it("a part an own-record step leaves level goes on to the NEXT step, not back to the same one", () => {
    // ownA: Xi 2, Yu 2, Zo 1. [Xi, Yu] level on ownA -> ownB: Yu 3 over Xi 1. Zo last.
    const group = [m("Xi", 2, 1), m("Zo", 1, 9), m("Yu", 2, 3)];
    expect(names(endsWithin(() => placesOfLevelGroup(group, [ownA, ownB], byName)))).toEqual([["Yu"], ["Xi"], ["Zo"]]);
  });

  it("whoever is level when the chain runs out shares one place, listed by `within`", () => {
    // Yu and Wi are level on both steps; they were given in the order Yu, Wi, and `within` is the name.
    const group = [m("Yu", 2, 3), m("Wi", 2, 3), m("Xi", 2, 1)];
    expect(names(endsWithin(() => placesOfLevelGroup(group, [ownA, ownB], byName)))).toEqual([["Wi", "Yu"], ["Xi"]]);
  });

  describe("a head-to-head step, asked again of the part it leaves level", () => {
    // The meetings: Zeta beat Alpha, Dune beat Zeta, Alpha beat Echo.
    // Over all four: Dune +1, Zeta 0, Alpha 0, Echo -1. Zeta and Alpha are level; over only the two of them
    // Zeta beat Alpha.
    const beat: Array<[string, string]> = [
      ["Zeta", "Alpha"],
      ["Dune", "Zeta"],
      ["Alpha", "Echo"],
    ];
    const mini = (x: M, group: readonly M[]) =>
      group.reduce((sum, o) => sum + (beat.some(([w, l]) => w === x.name && l === o.name) ? 1 : beat.some(([w, l]) => w === o.name && l === x.name) ? -1 : 0), 0);
    const group = [m("Zeta", 0, 0), m("Alpha", 0, 0), m("Dune", 0, 0), m("Echo", 0, 0)];

    it("regroup true: the level part is separated among only itself", () => {
      const step: LevelStep<M> = { score: mini, regroup: true };
      expect(names(endsWithin(() => placesOfLevelGroup(group, [step], byName)))).toEqual([["Dune"], ["Zeta"], ["Alpha"], ["Echo"]]);
    });

    it("the same figures without regroup leave Zeta and Alpha sharing a place (control: the flag is what separates them)", () => {
      const step: LevelStep<M> = { score: mini, regroup: false };
      expect(names(endsWithin(() => placesOfLevelGroup(group, [step], byName)))).toEqual([["Dune"], ["Alpha", "Zeta"], ["Echo"]]);
    });

    it("a pure cycle separates nobody and the whole group goes to the next step together", () => {
      const cycle: Array<[string, string]> = [
        ["Bea", "Cat"],
        ["Cat", "Dot"],
        ["Dot", "Bea"],
      ];
      const score = (x: M, g: readonly M[]) =>
        g.reduce((s, o) => s + (cycle.some(([w, l]) => w === x.name && l === o.name) ? 1 : cycle.some(([w, l]) => w === o.name && l === x.name) ? -1 : 0), 0);
      const h2h: LevelStep<M> = { score, regroup: true };
      const trio = [m("Dot", 1, 0), m("Cat", 3, 0), m("Bea", 2, 0)];
      expect(names(endsWithin(() => placesOfLevelGroup(trio, [h2h, ownA], byName)))).toEqual([["Cat"], ["Bea"], ["Dot"]]);
      expect(names(endsWithin(() => placesOfLevelGroup(trio, [h2h], byName)))).toEqual([["Bea", "Cat", "Dot"]]);
    });
  });
});

describe("placeByPointsThenSteps numbers shared places 1, 2, 2, 4", () => {
  it("higher points first however the rows arrive; level rows share the place the next row skips", () => {
    const rows = [
      { name: "Dee", pts: 5 },
      { name: "Bo", pts: 8 },
      { name: "Al", pts: 10 },
      { name: "Cy", pts: 8 },
    ];
    const out = endsWithin(() => placeByPointsThenSteps(rows, (r) => r.pts, [], (x, y) => x.name.localeCompare(y.name)));
    expect(out.map((o) => [o.row.name, o.place])).toEqual([
      ["Al", 1],
      ["Bo", 2],
      ["Cy", 2],
      ["Dee", 4],
    ]);
  });

  it("a step splits a level group, and the next place skips by how many were placed before", () => {
    const rows = [
      { name: "Al", pts: 8, w: 1 },
      { name: "Bo", pts: 8, w: 3 },
      { name: "Cy", pts: 8, w: 1 },
      { name: "Dee", pts: 4, w: 9 },
    ];
    const step: LevelStep<(typeof rows)[number]> = { score: (r) => r.w, regroup: false };
    const out = endsWithin(() => placeByPointsThenSteps(rows, (r) => r.pts, [step], (x, y) => x.name.localeCompare(y.name)));
    expect(out.map((o) => [o.row.name, o.place])).toEqual([
      ["Bo", 1],
      ["Al", 2],
      ["Cy", 2],
      ["Dee", 4],
    ]);
  });
});
