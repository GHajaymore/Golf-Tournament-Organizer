import { describe, expect, it } from "vitest";
import { potsOnNewHoles, type PotOnTheRound } from "../skins-pot";

/** RULING 10 (14 Dec 2026), the rule on its own: what a change of a round's holes does to the skins pots on it. */
const pot = (id: string, scope: string, more: Partial<PotOnTheRound> = {}): PotOnTheRound => ({ id, net: true, scope, groupKey: "", live: true, keepsItsNine: false, ...more });
const NONE = { refused: null, overAll: [], keep: [], drop: [] };

describe("nine holes made eighteen", () => {
  const to = { holes: 18, nine: "back" };
  it.each(["front", "back", "full"])("a pot stored under %s is played over all eighteen", (scope) => {
    expect(potsOnNewHoles([pot("a", scope)], to)).toEqual({ ...NONE, overAll: ["a"] });
  });

  it("net, gross and each group's own game all follow", () => {
    const all = [pot("net", "back"), pot("gross", "back", { net: false }), pot("g3", "back", { groupKey: "Group 3" })];
    expect(potsOnNewHoles(all, to)).toEqual({ ...NONE, overAll: ["net", "gross", "g3"] });
  });

  it("a nine a club set on eighteen holes, cut to that nine and put back, is still that nine", () => {
    expect(potsOnNewHoles([pot("a", "back", { keepsItsNine: true })], to)).toEqual(NONE);
  });

  it("two games of one kind cannot become one: refused; an empty row beside the game gives way", () => {
    expect(potsOnNewHoles([pot("a", "front"), pot("b", "back")], to).refused).toBe("There are two Skins games on the same nine holes. Remove one of them first.");
    expect(potsOnNewHoles([pot("empty", "front", { live: false }), pot("b", "back")], to)).toEqual({ ...NONE, overAll: ["b"], drop: ["empty"] });
  });
});

describe("eighteen holes cut to nine", () => {
  it("a game over all eighteen goes with the round, on either nine", () => {
    for (const nine of ["front", "back", "full"]) expect(potsOnNewHoles([pot("a", "full")], { holes: 9, nine }), nine).toEqual(NONE);
  });

  it("the nine the game is on is kept, and the other one is refused in the ruling's words", () => {
    expect(potsOnNewHoles([pot("a", "front")], { holes: 9, nine: "front" })).toEqual({ ...NONE, keep: ["a"] });
    // A round whose nine nobody named is played on the front.
    expect(potsOnNewHoles([pot("a", "front")], { holes: 9, nine: "full" })).toEqual({ ...NONE, keep: ["a"] });
    expect(potsOnNewHoles([pot("a", "front")], { holes: 9, nine: "back" }).refused).toBe("Front 9 Skins has no holes on the back nine. Change or remove that game first.");
    expect(potsOnNewHoles([pot("a", "back")], { holes: 9, nine: "front" }).refused).toBe("Back 9 Skins has no holes on the front nine. Change or remove that game first.");
    expect(potsOnNewHoles([pot("a", "front", { groupKey: "Group 3" })], { holes: 9, nine: "back" }).refused).toMatch(/^Group 3 — Front 9 Skins has no holes/);
  });

  it("a game over all eighteen and one on that nine would be two on one nine: refused", () => {
    expect(potsOnNewHoles([pot("a", "full"), pot("b", "front")], { holes: 9, nine: "front" }).refused).toMatch(/^There are two Skins games/);
    // CONTROL: the net game and the gross one are two games there, as they were.
    expect(potsOnNewHoles([pot("a", "full"), pot("b", "front", { net: false })], { holes: 9, nine: "front" })).toEqual({ ...NONE, keep: ["b"] });
  });

  it("nobody's game refuses nothing: an empty row on the other nine is taken away", () => {
    expect(potsOnNewHoles([pot("a", "full"), pot("empty", "front", { live: false })], { holes: 9, nine: "back" })).toEqual({ ...NONE, drop: ["empty"] });
  });
});
