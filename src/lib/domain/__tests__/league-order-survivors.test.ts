import { describe, it, expect } from "vitest";
import { orderClubs, type ClubRecord, type HeadToHead } from "../league-order";
import type { TiebreakerKey } from "../types";

/**
 * The survivors of `league-order.ts` under Stryker (row 3 of the 8 Dec 18:00Z list), worked by hand
 * from the committee's chain (Committee Procedures 5A(6): how a tie is decided is the Committee's to set;
 * head-to-head is the mini-league among only the clubs level).
 *
 * Named EQUIVALENT, not tested:
 *  - the `default:` clause of `stepOn` and its `() => 0` figure: `orderClubs` filters the chain to the
 *    five keys that mean something to a club before it asks `stepOn`, so no other key arrives.
 *  - `chain.filter(meansSomethingForAClub)` dropped: the `default` clause then gives every club the
 *    same figure (0) for a key that means nothing, and a step that separates nobody is passed over
 *    exactly as a filtered one is.
 *  - `[...rows].sort(byName)` dropped: nothing reads the order the level group arrives in. Order comes
 *    from the figures, and a place left shared is sorted by `byName` at the end.
 *  - `regroup: false` made true on a club's OWN-record steps: asked again of a part, a figure that does
 *    not depend on the group is the same for every member of the part, which passes on to the next step,
 *    the very place `false` goes.
 */

const club = (name: string, over: Partial<ClubRecord> = {}): ClubRecord => ({
  clubId: name.toLowerCase(),
  name,
  points: 10,
  played: 4,
  won: 2,
  holesWon: 20,
  holesLost: 20,
  ...over,
});

/** `beat(winner, loser)` pairs. */
const results = (pairs: Array<[string, string]>): HeadToHead => {
  const m: HeadToHead = new Map();
  const put = (a: string, b: string, v: number) => {
    if (!m.has(a)) m.set(a, new Map());
    m.get(a)!.set(b, v);
  };
  for (const [w, l] of pairs) {
    put(w, l, 1);
    put(l, w, -1);
  }
  return m;
};

const names = (rows: ClubRecord[]) => rows.map((r) => r.name);
const chain = (...keys: TiebreakerKey[]) => keys;

describe("a figure of the club's own record separates clubs level on points", () => {
  it("most wins: 3 wins above 2 above 1, whatever the alphabet says", () => {
    const rows = [club("Alpha", { won: 1 }), club("Bravo", { won: 3 }), club("Charlie", { won: 2 })];
    expect(names(orderClubs(rows, chain("most-wins"), new Map()))).toEqual(["Bravo", "Charlie", "Alpha"]);
  });

  it("most wins counts wins, not their share of games played: 3 of 10 beats 2 of 2", () => {
    // Win percentage would give the other order (30% against 100%). Played differs so the two keys do.
    const rows = [club("Alpha", { won: 2, played: 2 }), club("Bravo", { won: 3, played: 10 })];
    expect(names(orderClubs(rows, chain("most-wins"), new Map()))).toEqual(["Bravo", "Alpha"]);
    expect(names(orderClubs(rows, chain("win-percentage"), new Map()))).toEqual(["Alpha", "Bravo"]);
  });

  it("holes won minus holes lost: +6 above 0 above -4", () => {
    const rows = [
      club("Alpha", { holesWon: 16, holesLost: 20 }),
      club("Bravo", { holesWon: 26, holesLost: 20 }),
      club("Charlie", { holesWon: 20, holesLost: 20 }),
    ];
    expect(names(orderClubs(rows, chain("holes-won-ratio"), new Map()))).toEqual(["Bravo", "Charlie", "Alpha"]);
  });
});

describe("head-to-head is the mini-league among only the clubs level", () => {
  // Four clubs on 10 points. Meetings: Zeta beat Alpha, Dune beat Zeta, Alpha beat Echo.
  // Mini-league over all four: Dune +1 (beat Zeta), Zeta 0 (beat Alpha, lost to Dune),
  // Alpha 0 (beat Echo, lost to Zeta), Echo -1 (lost to Alpha).
  // Zeta and Alpha are level, and asked AGAIN over only the two of them Zeta beat Alpha: Zeta first.
  // Alphabetically Alpha comes before Zeta, so the alphabet gives the other answer.
  const rows = [club("Zeta"), club("Alpha"), club("Dune"), club("Echo")];
  const meetings = results([
    ["zeta", "alpha"],
    ["dune", "zeta"],
    ["alpha", "echo"],
  ]);

  it("a part the first pass leaves level is asked again among only itself", () => {
    expect(names(orderClubs(rows, chain("head-to-head"), meetings))).toEqual(["Dune", "Zeta", "Alpha", "Echo"]);
  });

  it("a club's meeting with itself, if the map holds one, counts for nothing", () => {
    const withSelf = results([
      ["zeta", "alpha"],
      ["dune", "zeta"],
      ["alpha", "echo"],
    ]);
    withSelf.set("echo", new Map([...(withSelf.get("echo") ?? []), ["echo", 5]]));
    expect(names(orderClubs(rows, chain("head-to-head"), withSelf))).toEqual(["Dune", "Zeta", "Alpha", "Echo"]);
  });
});

describe("a three-way cycle separates nobody, and the whole group goes on to the next step together", () => {
  // Bea beat Cat, Cat beat Dot, Dot beat Bea: each is +1 -1 = 0 in the mini-league.
  const cycle = results([
    ["bea", "cat"],
    ["cat", "dot"],
    ["dot", "bea"],
  ]);

  it("with nothing after head-to-head the three share the place and are listed by name", () => {
    const rows = [club("Dot"), club("Cat"), club("Bea")];
    expect(names(orderClubs(rows, chain("head-to-head"), cycle))).toEqual(["Bea", "Cat", "Dot"]);
  });

  it("the next step then separates them: most wins puts Dot (3) ahead of Cat (2) ahead of Bea (1)", () => {
    const rows = [club("Bea", { won: 1 }), club("Cat", { won: 2 }), club("Dot", { won: 3 })];
    expect(names(orderClubs(rows, chain("head-to-head", "most-wins"), cycle))).toEqual(["Dot", "Cat", "Bea"]);
  });

  it("a club that is not in the cycle is separated by it: the fourth club who beat all three is first", () => {
    const rows = [club("Bea"), club("Cat"), club("Dot"), club("Eve")];
    const withEve = results([
      ["bea", "cat"],
      ["cat", "dot"],
      ["dot", "bea"],
      ["eve", "bea"],
      ["eve", "cat"],
      ["eve", "dot"],
    ]);
    expect(names(orderClubs(rows, chain("head-to-head"), withEve))).toEqual(["Eve", "Bea", "Cat", "Dot"]);
  });
});

describe("points come before any step", () => {
  it("a club with more points is first however poor its record on the chain", () => {
    const rows = [club("Alpha", { points: 8, won: 4 }), club("Bravo", { points: 12, won: 0 })];
    expect(names(orderClubs(rows, chain("most-wins"), new Map()))).toEqual(["Bravo", "Alpha"]);
  });
});
