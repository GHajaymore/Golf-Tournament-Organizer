import { describe, expect, it } from "vitest";
import { flightsAsOf, flightsPlayedIn } from "../flights-then";

/** THE FLIGHTS A ROUND WAS PLAYED IN (hunt H7, F3 and F10, 13 Dec 2026). By hand. */
const m = (stageId: string, groupId: string | null, a: string | null, b: string | null) => ({ stageId, groupId, playerAId: a, playerBId: b });
const flights = new Set(["GA", "GB"]);
const played = [m("r1", "GA", "a1", "a2"), m("r1", "GB", "b1", "b2"), m("r2", "GA", "a1", "b1")];
const rr = (id: string, position: number, cutEnabled = false) => ({ id, position, cutEnabled });
const asOf = (position: number, rounds = [rr("r1", 1), rr("r2", 2, true)], matches = played) => Object.fromEntries(flightsAsOf(rounds, matches, flights, position));
const R1 = { a1: "GA", a2: "GA", b1: "GB", b2: "GB" };

describe("the flights of a round", () => {
  it("are the ones its matches are filed under, and a row that only carries a match is none", () => {
    expect(Object.fromEntries(flightsPlayedIn(played, "r1", flights))).toEqual(R1);
    expect(Object.fromEntries(flightsPlayedIn([m("r1", "carrier", "x", "y"), m("r1", null, "x", "y"), m("r1", "GA", null, "z")], "r1", flights))).toEqual({ z: "GA" });
  });
  it("are asked of the matches only where a round after it was drawn from a cut", () => {
    expect(asOf(1)).toEqual(R1);
    expect(asOf(2), "the last one drawn: today's").toEqual({});
    expect(asOf(1, [rr("r1", 1), rr("r2", 2)]), "no cut, so nothing rewrote them").toEqual({});
    expect(asOf(1, undefined, played.slice(0, 2)), "a cut not drawn yet").toEqual({});
  });
  it("a medal before the first round robin reads the flights the field was entered in", () => {
    expect(asOf(0)).toEqual(R1);
  });
});
