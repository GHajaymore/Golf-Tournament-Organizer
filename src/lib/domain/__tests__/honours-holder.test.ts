import { describe, it, expect } from "vitest";
import { honoursHolder } from "../honours";

describe("honoursHolder: a player, a team, or nobody", () => {
  const known = new Set(["p1"]);
  it("an existing Player id is a player", () => expect(honoursHolder("p1", known)).toEqual({ kind: "player", playerId: "p1" }));
  it("an empty id is nobody", () => expect(honoursHolder("", known)).toEqual({ kind: "none" }));
  it("an id that is no Player (a legacy Group id) is a team, never joined", () =>
    expect(honoursHolder("g9", known)).toEqual({ kind: "team" }));
});
