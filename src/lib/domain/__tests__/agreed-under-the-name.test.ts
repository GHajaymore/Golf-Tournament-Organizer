import { describe, it, expect } from "vitest";
import { agreedUnderTheName, seesPot } from "../pot-audience";

/**
 * THE PEOPLE A NAME'S GAMES WERE AGREED BETWEEN (Golf Product Lead, 28 Dec 2026).
 *
 * One name is one set of people: a skins game under a group's name is shown to, and run by, the people who agreed a side game
 * under that name, wherever a redraw has put them since. Worked here by hand, on one round ("r1") of seven people.
 *
 *   Under "Group 1": game A agreed between ann, bea, cat, dot; game B between cat, dot, eve, fay.
 *   Everybody who agreed either: ann, bea, cat, dot, eve, fay. Six people, two sets. gus agreed neither.
 */

const FIELD = ["ann", "bea", "cat", "dot", "eve", "fay", "gus"];
const A = { stageId: "r1", groupKey: "Group 1", agreedWith: ["ann", "bea", "cat", "dot"] };
const B = { stageId: "r1", groupKey: "Group 1", agreedWith: ["cat", "dot", "eve", "fay"] };
const NAME = { stageId: "r1", groupKey: "Group 1" };
const sorted = (ids: readonly string[]) => [...ids].sort();

describe("who agreed a game under the name", () => {
  it("two games agreed between different people: everybody who agreed either, counted once, and two sets", () => {
    const said = agreedUnderTheName([A, B], NAME, FIELD);
    expect(sorted(said.people)).toEqual(["ann", "bea", "cat", "dot", "eve", "fay"]);
    expect(said.sets).toBe(2);
  });

  it("one game, or two agreed between the same people in another order: one set", () => {
    expect(agreedUnderTheName([A], NAME, FIELD)).toEqual({ people: A.agreedWith, sets: 1 });
    const again = { ...A, agreedWith: ["dot", "cat", "bea", "ann"] };
    expect(agreedUnderTheName([A, again], NAME, FIELD).sets).toBe(1);
  });

  it("somebody who has left the field is not among them, and two sets that still differ are still two", () => {
    const withoutFay = FIELD.filter((id) => id !== "fay");
    const said = agreedUnderTheName([A, B], NAME, withoutFay);
    expect(sorted(said.people)).toEqual(["ann", "bea", "cat", "dot", "eve"]);
    expect(said.sets).toBe(2);
  });

  it("two games that differ only by somebody who has left are one set, and an agreement everybody has left is not a second one", () => {
    const withGus = { ...A, agreedWith: [...A.agreedWith, "gus"] };
    expect(agreedUnderTheName([withGus, A], NAME, FIELD).sets).toBe(2);
    expect(agreedUnderTheName([withGus, A], NAME, FIELD.filter((id) => id !== "gus"))).toEqual({ people: A.agreedWith, sets: 1 });
    expect(agreedUnderTheName([A, B], NAME, ["eve", "gus"])).toEqual({ people: ["eve"], sets: 1 });
    expect(agreedUnderTheName([A, B], NAME, ["gus"])).toEqual({ people: [], sets: 1 });
  });

  it("a game on another round, under another name, or never agreed between people adds nobody", () => {
    const otherRound = { ...B, stageId: "r2" };
    const otherName = { ...B, groupKey: "Group 2" };
    const neverAgreed = { stageId: "r1", groupKey: "Group 1", agreedWith: [] };
    expect(agreedUnderTheName([A, otherRound, otherName, neverAgreed], NAME, FIELD)).toEqual({ people: A.agreedWith, sets: 1 });
  });

  it("nothing agreed under the name, or the field's own game: nobody and no set, so the reader asks the sheet as before", () => {
    expect(agreedUnderTheName([{ ...A, agreedWith: [] }], NAME, FIELD)).toEqual({ people: [], sets: 0 });
    expect(agreedUnderTheName([A, B], { stageId: "r1", groupKey: "Group 9" }, FIELD)).toEqual({ people: [], sets: 0 });
    expect(agreedUnderTheName([{ ...A, groupKey: "" }], { stageId: "r1", groupKey: "" }, FIELD)).toEqual({ people: [], sets: 0 });
  });
});

describe("a skins game under the name, as a player is shown it", () => {
  // The sheet as it is now puts gus and ann in Group 1. Cat and Dot have a stake in the skins game.
  const SHEET = JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["gus", "ann"] }] });
  const shown = (who: string, field = FIELD) =>
    seesPot({
      groupKey: "Group 1",
      teeSheetJson: SHEET,
      fieldIds: field,
      entryMode: "opt-in",
      mine: [who],
      entrantIds: ["cat", "dot"],
      agreedWith: agreedUnderTheName([A, B], NAME, field).people,
    });

  it("eve agreed game B only and has no stake in it: shown", () => {
    expect(shown("eve")).toBe(true);
  });

  it("gus stands in the sheet's group now and agreed neither game: not shown", () => {
    expect(shown("gus")).toBe(false);
  });

  it("CONTROL: cat, whose stake is in it, and ann, who agreed game A: shown", () => {
    expect(shown("cat")).toBe(true);
    expect(shown("ann")).toBe(true);
  });

  it("CONTROL: with nothing agreed under the name, the sheet's group is asked: gus is shown and eve is not", () => {
    const bySheet = (who: string) =>
      seesPot({ groupKey: "Group 1", teeSheetJson: SHEET, fieldIds: FIELD, entryMode: "opt-in", mine: [who], entrantIds: ["cat", "dot"], agreedWith: agreedUnderTheName([], NAME, FIELD).people });
    expect(bySheet("gus")).toBe(true);
    expect(bySheet("eve")).toBe(false);
  });
});
