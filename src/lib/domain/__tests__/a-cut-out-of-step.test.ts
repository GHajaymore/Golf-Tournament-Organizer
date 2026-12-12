import { describe, it, expect } from "vitest";
import { cutOutOfStep } from "../cut-ready";

/**
 * A CUT ALREADY MADE, HELD AGAINST THE SCORES AS THEY STAND (hunt H3, F7). By hand: cut to four after Round 1, nets a1 70,
 * a2 71, b1 71, a3 72 | b2 73. b2's card is corrected to 70 (Rule 20.2d): the four are now a1, b2, a2, b1, and a3 is out.
 */
const blank = JSON.stringify([null, null, null]);
const played = JSON.stringify([4, null, null]);
const card = (playerId: string, strokes = blank) => ({ playerId, strokes });
const now = (through: string[], undecided: string[][] = []) => ({ through: new Set(through), undecided: undecided.map((playerIds) => ({ playerIds })) });
const held = ["a1", "a2", "b1", "a3"].map((id) => card(id));

describe("a cut already made, against the scores as they stand", () => {
  it("says who comes in and who goes out", () => {
    expect(cutOutOfStep(now(["a1", "b2", "a2", "b1"]), held)).toEqual({ comeIn: ["b2"], goOut: ["a3"], stay: [], level: [] });
  });

  it("CONTROL: nothing where the same players go through, in any order", () => {
    expect(cutOutOfStep(now(["a3", "b1", "a2", "a1"]), held)).toBeNull();
  });

  it("a player who has played in the round keeps the card: told with the rest, and no reason by themselves", () => {
    const a3Played = [...held.slice(0, 3), card("a3", played)];
    expect(cutOutOfStep(now(["a1", "b2", "a2", "b1"]), a3Played)).toEqual({ comeIn: ["b2"], goOut: [], stay: ["a3"], level: [] });
    expect(cutOutOfStep(now(["a1", "a2", "b1"]), a3Played), "making it again would move nobody").toBeNull();
  });

  it("players newly level for the last place are neither in nor out", () => {
    expect(cutOutOfStep(now(["a1", "a2"], [["b1", "a3", "b2"]]), held)).toEqual({ comeIn: [], goOut: [], stay: [], level: ["b1", "a3", "b2"] });
  });
});
