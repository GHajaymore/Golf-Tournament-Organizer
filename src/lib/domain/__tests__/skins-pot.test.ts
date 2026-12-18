import { describe, it, expect } from "vitest";
import {
  splitExactly,
  skinsPot,
  settle,
  scopeRange,
  isSkinsScope,
  potsOnNewHoles,
  SCOPE_LABEL,
  type PotOnTheRound,
} from "../skins-pot";
import { playSkins } from "../skins";

/**
 * The money side of a skins game.
 *
 * These tests care about arithmetic rather than golf. A settlement sheet that
 * does not add up is worse than none at all: it is the one output a club will
 * check against cash in a hand, and being a penny out destroys trust in every
 * other number the app produces.
 */

describe("splitting a pot exactly", () => {
  it("always hands out the whole pot, never a penny more or less", () => {
    // The guarantee the rest of this file rests on. £60 across 7 skins is
    // 857.142857... pence a skin — every independent-rounding method loses or
    // invents pence here.
    for (const total of [6000, 5999, 1, 0, 12345]) {
      for (const weights of [[1, 1, 1], [7], [3, 2, 2], [1, 1, 1, 1, 1, 1, 1], [5, 0, 0]]) {
        const parts = splitExactly(total, weights);
        expect(parts.reduce((a, b) => a + b, 0), `${total} across ${weights}`).toBe(total);
      }
    }
  });

  it("splits evenly when weights are equal", () => {
    expect(splitExactly(900, [1, 1, 1])).toEqual([300, 300, 300]);
  });

  it("gives the odd pennies to whoever was rounded down hardest", () => {
    // 100 across three is 33.33 each with a penny spare; it goes to the first
    // by index once the fractions tie, so the result is deterministic.
    const parts = splitExactly(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts.filter((p) => p === 34)).toHaveLength(1);
  });

  it("pays nothing to a zero weight", () => {
    expect(splitExactly(1000, [1, 0])).toEqual([1000, 0]);
  });

  it("returns zeroes rather than dividing by nothing", () => {
    expect(splitExactly(1000, [0, 0])).toEqual([0, 0]);
    expect(splitExactly(0, [1, 1])).toEqual([0, 0]);
  });

  it("is deterministic — the same input always settles the same way", () => {
    const a = splitExactly(1000, [3, 3, 3]);
    const b = splitExactly(1000, [3, 3, 3]);
    expect(a).toEqual(b);
  });
});

describe("a week's skins pot", () => {
  /** Three players over three holes; p1 wins hole 1 outright, 2 and 3 tie. */
  const card = () =>
    playSkins(
      [
        { playerId: "p1", strokes: [3, 4, 4], courseHandicap: 0 },
        { playerId: "p2", strokes: [4, 4, 4], courseHandicap: 0 },
        { playerId: "p3", strokes: [5, 4, 4], courseHandicap: 0 },
      ],
      3,
      { net: false, strokeIndex: [1, 2, 3] },
    );

  it("builds the pot from the buy-in and who is in it", () => {
    const pot = skinsPot(card(), 500, ["p1", "p2", "p3"]);
    expect(pot.potCents).toBe(1500);
    expect(pot.playerCount).toBe(3);
    expect(pot.stakeCents).toBe(500);
  });

  it("pays out the whole pot, to the penny", () => {
    // The invariant that matters: a week goes out in full. Nothing is held
    // back and nothing rolls into next week.
    const pot = skinsPot(card(), 500, ["p1", "p2", "p3"]);
    const paid = pot.shares.reduce((a, s) => a + s.wonCents, 0);
    expect(paid).toBe(pot.potCents);
    expect(pot.carryCents).toBe(0);
  });

  it("shares the whole week among whoever won a hole", () => {
    // Two of three holes tied. Their value is not held back — it widens the
    // slice of the player who did win one, and the week settles in full.
    const pot = skinsPot(card(), 500, ["p1", "p2", "p3"]);
    expect(pot.unclaimedSkins).toBeGreaterThan(0);
    expect(pot.carryCents).toBe(0);
    expect(pot.shares.find((s) => s.playerId === "p1")!.wonCents).toBe(pot.potCents);
  });

  it("nets a player's stake off what they won", () => {
    const pot = skinsPot(card(), 500, ["p1", "p2", "p3"]);
    const p2 = pot.shares.find((s) => s.playerId === "p2")!;
    // p2 won nothing, so they are down exactly their stake.
    expect(p2.skins).toBe(0);
    expect(p2.netCents).toBe(-500);
  });

  it("gives everyone their stake back when nobody wins a hole at all", () => {
    // Every hole tied. There is nothing to divide by, and a week settles on
    // its own — so the money goes back to the people who put it in rather
    // than being held over or handed to somebody who won nothing.
    const allTied = playSkins(
      [
        { playerId: "p1", strokes: [4, 4], courseHandicap: 0 },
        { playerId: "p2", strokes: [4, 4], courseHandicap: 0 },
      ],
      2,
      { net: false, strokeIndex: [1, 2] },
    );
    const pot = skinsPot(allTied, 500, ["p1", "p2"]);
    expect(pot.claimedSkins).toBe(0);
    expect(pot.carryCents).toBe(0);
    // Everyone square: what they took out is what they put in.
    expect(pot.shares.every((s) => s.wonCents === s.stakeCents)).toBe(true);
    expect(pot.shares.every((s) => s.netCents === 0)).toBe(true);
  });

  it("says so when holes are still unplayed", () => {
    // A confident number on an unfinished week is the dishonest option.
    expect(skinsPot(card(), 500, ["p1"], 4).provisional).toBe(true);
    expect(skinsPot(card(), 500, ["p1"], 0).provisional).toBe(false);
  });

  it("charges a player once even if listed twice", () => {
    expect(skinsPot(card(), 500, ["p1", "p1", "p2"]).playerCount).toBe(2);
  });

  it("copes with a free game", () => {
    const pot = skinsPot(card(), 0, ["p1", "p2"]);
    expect(pot.potCents).toBe(0);
    expect(pot.shares.every((s) => s.netCents === 0)).toBe(true);
  });
});

describe("settling up", () => {
  it("moves money from the down to the up, and balances", () => {
    const nets = [
      { playerId: "a", netCents: -1000 },
      { playerId: "b", netCents: 600 },
      { playerId: "c", netCents: 400 },
    ];
    const transfers = settle(nets);
    expect(transfers.reduce((s, t) => s + t.cents, 0)).toBe(1000);
    for (const t of transfers) expect(t.cents).toBeGreaterThan(0);
  });

  it("leaves each player exactly square afterwards", () => {
    const nets = [
      { playerId: "a", netCents: -750 },
      { playerId: "b", netCents: -250 },
      { playerId: "c", netCents: 1000 },
    ];
    const after = new Map(nets.map((n) => [n.playerId, n.netCents]));
    for (const t of settle(nets)) {
      after.set(t.fromPlayerId, (after.get(t.fromPlayerId) ?? 0) + t.cents);
      after.set(t.toPlayerId, (after.get(t.toPlayerId) ?? 0) - t.cents);
    }
    for (const v of after.values()) expect(v).toBe(0);
  });

  it("nets rather than printing every pairwise debt", () => {
    // Four players, two down and two up: everybody-pays-everybody would be
    // four handshakes at best and six at worst. This should be near-minimal.
    const transfers = settle([
      { playerId: "a", netCents: -500 },
      { playerId: "b", netCents: -500 },
      { playerId: "c", netCents: 500 },
      { playerId: "d", netCents: 500 },
    ]);
    expect(transfers.length).toBeLessThanOrEqual(3);
  });

  it("asks nothing of anyone when everybody is square", () => {
    expect(settle([{ playerId: "a", netCents: 0 }, { playerId: "b", netCents: 0 }])).toEqual([]);
  });

  it("is deterministic", () => {
    const nets = [
      { playerId: "a", netCents: -300 },
      { playerId: "b", netCents: -300 },
      { playerId: "c", netCents: 600 },
    ];
    expect(settle(nets)).toEqual(settle(nets));
  });
});


describe("which holes a pot is played over", () => {
  it("slices the front and back of an eighteen-hole round", () => {
    expect(scopeRange("front", 18)).toEqual({ from: 0, to: 9 });
    expect(scopeRange("back", 18)).toEqual({ from: 9, to: 18 });
    expect(scopeRange("full", 18)).toEqual({ from: 0, to: 18 });
  });

  it("plays the whole card on a nine-hole round, whatever the scope says", () => {
    // A nine-hole card has no back nine to slice. Reading "back" as holes
    // 10-18 there would select nothing and score no skins at all — the pot
    // would silently pay nobody.
    for (const scope of ["full", "front", "back"] as const) {
      expect(scopeRange(scope, 9), scope).toEqual({ from: 0, to: 9 });
    }
  });

  it("recognises the three scopes and nothing else", () => {
    expect(isSkinsScope("full")).toBe(true);
    expect(isSkinsScope("front")).toBe(true);
    expect(isSkinsScope("back")).toBe(true);
    expect(isSkinsScope("middle")).toBe(false);
    expect(isSkinsScope("")).toBe(false);
  });

  it("covers every hole exactly once across front and back", () => {
    // Nine plus nine is eighteen, with nothing counted twice and nothing
    // missed — the property that makes two half-pots equal one whole one.
    const f = scopeRange("front", 18);
    const b = scopeRange("back", 18);
    expect(f.to - f.from).toBe(9);
    expect(b.to - b.from).toBe(9);
    expect(f.to).toBe(b.from);
    expect(b.to).toBe(scopeRange("full", 18).to);
  });
});

/**
 * THE POT FOLLOWS ITS ROUND (ruling 10, 14 Dec 2026), held to its whole answer.
 *
 * Written for the nightly's mutation ratchet (run 49453746791 on fb9713c, skins-pot.ts 255 of 267): each case kills a
 * survivor the answer's `.refused` alone could not see. Kept HERE, not only beside the rule's own file: the words that
 * are module constants are mutated once at load, Stryker then runs the whole suite, and this file is reached inside the
 * timeout where the smaller one is not (static mutants 649 and 654 were plain timeouts, counted as not caught).
 *
 * Which holes two games are played over is worked by `scopeRange`, a route `potsOnNewHoles` does not take (it compares
 * keys): two games on the same holes, of one money and one group, are one game counted twice.
 */
describe("what a change of the round's holes does to its pots: the whole answer", () => {
  const pot = (id: string, scope: string, more: Partial<PotOnTheRound> = {}): PotOnTheRound => ({ id, net: true, scope, groupKey: "", live: true, keepsItsNine: false, ...more });
  const NOTHING = { refused: null, overAll: [], keep: [], drop: [] };
  const holesOf = (scope: "full" | "front" | "back", roundHoles: number) => {
    const r = scopeRange(scope, roundHoles);
    return Array.from({ length: r.to - r.from }, (_, i) => r.from + i + 1);
  };

  it("names each game on the picker by the holes it is played over: All 18, Front 9, Back 9", () => {
    // The numeral is the count of holes the scope covers on an eighteen-hole card, not a copy of the label.
    expect(SCOPE_LABEL).toEqual({
      full: `All ${holesOf("full", 18).length}`,
      front: `Front ${holesOf("front", 18).length}`,
      back: `Back ${holesOf("back", 18).length}`,
    });
    expect(SCOPE_LABEL.full).toBe("All 18");
  });

  it("a refusal writes nothing: no pot moved to eighteen, none kept, none dropped (two games become one)", () => {
    // Nine made eighteen: a front-nine and a back-nine game are both played over holes 1 to 18 — the same holes.
    expect(holesOf("full", 18)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    // The first was already counted over all eighteen when the second is refused: the answer still carries nothing.
    expect(potsOnNewHoles([pot("a", "front"), pot("b", "back")], { holes: 18, nine: "back" })).toEqual({
      refused: "There are two Skins games on the same nine holes. Remove one of them first.",
      overAll: [],
      keep: [],
      drop: [],
    });
  });

  it("a refusal writes nothing: the nine already kept is not in the answer (a game with no holes)", () => {
    // Cut to the back nine: the back game keeps its nine, then the front game has none of holes 10 to 18.
    expect(holesOf("front", 18).filter((h) => holesOf("back", 18).includes(h))).toEqual([]);
    expect(potsOnNewHoles([pot("b", "back"), pot("f", "front")], { holes: 9, nine: "back" })).toEqual({
      refused: "Front 9 Skins has no holes on the back nine. Change or remove that game first.",
      overAll: [],
      keep: [],
      drop: [],
    });
  });

  it("cut to nine, a game over all of it and a game a club kept on that nine are two games on the same nine holes", () => {
    // On a nine-hole round the whole card IS the nine: the "all" game and the front game cover the same holes.
    expect(holesOf("full", 9)).toEqual(holesOf("front", 9));
    expect(potsOnNewHoles([pot("all", "full"), pot("f", "front", { keepsItsNine: true })], { holes: 9, nine: "front" })).toEqual({
      refused: "There are two Skins games on the same nine holes. Remove one of them first.",
      overAll: [],
      keep: [],
      drop: [],
    });
    // CONTROL: the kept nine on its own is kept, as ruling 10 says.
    expect(potsOnNewHoles([pot("f", "front", { keepsItsNine: true })], { holes: 9, nine: "front" })).toEqual({ ...NOTHING, keep: ["f"] });
  });

  it("an empty row is dropped only when it names no game on the new holes or the same game as another: alone, it stays", () => {
    // Nobody has agreed anything on it yet, but it names a game the new holes have: it follows the round like any other.
    expect(potsOnNewHoles([pot("e", "front", { live: false })], { holes: 18, nine: "front" })).toEqual({ ...NOTHING, overAll: ["e"] });
    expect(potsOnNewHoles([pot("e", "front", { live: false })], { holes: 9, nine: "front" })).toEqual({ ...NOTHING, keep: ["e"] });
    // CONTROL: the same row on the nine that is not played is taken away.
    expect(potsOnNewHoles([pot("e", "front", { live: false })], { holes: 9, nine: "back" })).toEqual({ ...NOTHING, drop: ["e"] });
  });

  it("a row whose stored scope is none of the three is read as all eighteen, so cutting the round to nine refuses nothing", () => {
    for (const stored of ["", "middle"]) {
      expect(isSkinsScope(stored), stored).toBe(false);
      expect(potsOnNewHoles([pot("x", stored)], { holes: 9, nine: "back" }), stored).toEqual(NOTHING);
      expect(potsOnNewHoles([pot("x", stored)], { holes: 18, nine: "back" }), stored).toEqual({ ...NOTHING, overAll: ["x"] });
    }
  });
});
