import { describe, expect, it } from "vitest";
import { sideCutRows, sidesInNextRound, type CutSide } from "../side-cut";

/** A cut of sides (H7 F1), worked by hand: four pairs, two in each flight. */
const side = (id: string, players: string[], flights: (string | null)[] = players.map(() => null)): CutSide => ({ id, name: `zz ${id}`, playerIds: players, flights });
const table = [
  { teamId: "s1", rank: 1, points: 3 },
  { teamId: "s2", rank: 2, points: 1.5 },
  { teamId: "s3", rank: 2, points: 1.5 },
  { teamId: "s4", rank: 4, points: 0 },
];

describe("the pairs' table as a cut reads it", () => {
  it("keeps the table's order, its shared places and its points, and leaves out a side with nobody left", () => {
    const sides = [side("s4", ["g", "h"]), side("s1", ["a", "b"]), side("s2", ["c"]), side("s3", [])];
    expect(sideCutRows(table, sides, "overall")).toEqual({
      rows: [
        { id: "s1", groupId: null, rank: 1, score: 3 },
        { id: "s2", groupId: null, rank: 2, score: 1.5 },
        { id: "s4", groupId: null, rank: 4, score: 0 },
      ],
    });
  });

  it("flight by flight, a side is in its players' flight; one split between two is refused by name, and overall it is not asked", () => {
    const sides = [side("s1", ["a", "b"], ["A", "A"]), side("s2", ["c", "d"], ["B", "B"])];
    expect(sideCutRows(table, sides, "perFlight")).toEqual({ rows: [{ id: "s1", groupId: "A", rank: 1, score: 3 }, { id: "s2", groupId: "B", rank: 2, score: 1.5 }] });
    const split = [side("s1", ["a", "b"], ["A", "B"])];
    expect(sideCutRows(table, split, "perFlight")).toEqual({ refused: expect.stringMatching(/^zz s1 has players in different flights/) });
    expect(sideCutRows(table, split, "overall")).toEqual({ rows: [{ id: "s1", groupId: null, rank: 1, score: 3 }] });
  });
});

describe("which sides of the next round they are", () => {
  const next = [
    { id: "n1", playerIds: ["c", "d"] },
    { id: "n2", playerIds: ["b", "a"] },
    { id: "n3", playerIds: ["e", "x"] },
  ];
  it("by id, else by the same players, else the one side holding any of them; in the next round's order", () => {
    expect(sidesInNextRound([side("s1", ["a", "b"]), side("n1", ["c", "d"])], next)).toEqual({ ids: ["n1", "n2"] });
    expect(sidesInNextRound([side("s5", ["e", "f"])], next), "f was replaced by x").toEqual({ ids: ["n3"] });
  });
  it("named, never dropped or swapped: no side with its players, its players in two sides, or two sides gone into one", () => {
    const gone = side("s9", ["y", "z"]);
    const parted = side("s8", ["a", "c"]);
    expect(sidesInNextRound([side("s1", ["a", "b"]), gone], next)).toEqual({ missing: gone });
    expect(sidesInNextRound([parted], next)).toEqual({ missing: parted });
    const second = side("s7", ["d", "q"]);
    expect(sidesInNextRound([side("s6", ["c", "p"]), second], next)).toEqual({ missing: second });
  });
});
