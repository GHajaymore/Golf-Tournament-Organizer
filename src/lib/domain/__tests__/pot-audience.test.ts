import { describe, it, expect } from "vitest";
import { groupOfGame, peopleToKeepTheGameWith, potAudience } from "../pot-audience";
import type { TeeSheet } from "../tee-sheet";

/**
 * Who a pot may charge.
 *
 * In OPT-OUT mode the audience IS the membership — nobody ticks anything, so
 * everyone offered the pot is in it and pays the stake. That makes this rule
 * the difference between a fourball's £5 birdie pot costing four people £5 and
 * costing every player in the tournament £5, for a bet they never heard of.
 *
 * Group side games were refused outright until this function existed, because
 * the reader could not answer the question.
 */

const FIELD = ["dave", "ann", "rob", "sam"];
/** A game as the readers are handed it: its key and who it was agreed between (none until a redraw). */
const g = (groupKey: string, agreedWith: readonly string[] = []) => ({ groupKey, agreedWith });

const sheet = (groups: Array<{ name: string; playerIds: string[] }>) =>
  JSON.stringify({
    savedAt: "",
    startType: "tee",
    groups: groups.map((g) => ({ ...g, startHole: 1, time: "8:00 AM" })),
  });

const TWO_GROUPS = sheet([
  { name: "Group 1", playerIds: ["dave", "ann"] },
  { name: "Group 2", playerIds: ["rob", "sam"] },
]);

describe("who a pot is offered to", () => {
  it("offers the club's own game to the whole field", () => {
    // An empty key is the club's pot, and opt-out on it means everybody —
    // which is the entire point of opt-out for a weekly league.
    expect(potAudience(g(""), TWO_GROUPS, FIELD)).toEqual(FIELD);
  });

  it("offers a group's game to that group and nobody else", () => {
    // THE BUG THIS PREVENTS: resolved against the field, rob and sam are
    // entered into Group 1's bet and charged a stake they never agreed to.
    expect(potAudience(g("Group 1"), TWO_GROUPS, FIELD)).toEqual(["dave", "ann"]);
    expect(potAudience(g("Group 2"), TWO_GROUPS, FIELD)).toEqual(["rob", "sam"]);
  });

  it("drops somebody who has left the field since the sheet was published", () => {
    // A player who withdrew is still named on the sheet. Staking them would
    // put a debt on somebody who is not playing.
    const withDeparted = sheet([{ name: "Group 1", playerIds: ["dave", "ann", "gone"] }]);
    expect(potAudience(g("Group 1"), withDeparted, FIELD)).toEqual(["dave", "ann"]);
  });

  it("falls back to the field when a redraw has renamed the group", () => {
    // Stranding the pot is the worse failure: it still has to settle to
    // somebody or the ledger does not balance, and money nobody can reach
    // simply disappears. Too many people is visible and arguable.
    expect(potAudience(g("Group 9"), TWO_GROUPS, FIELD)).toEqual(FIELD);
  });

  it("holds nobody when every member of the group has gone, and never the field", () => {
    const allGone = sheet([{ name: "Group 1", playerIds: ["ghost-a", "ghost-b"] }]);
    expect(potAudience(g("Group 1"), allGone, FIELD)).toEqual([]);
  });

  it("falls back when there is no tee sheet at all", () => {
    // A casual round with no draw published. The bet is still real.
    expect(potAudience(g("Saturday sweep"), "", FIELD)).toEqual(FIELD);
    expect(potAudience(g("Saturday sweep"), "not json", FIELD)).toEqual(FIELD);
  });

  it("handles a two-player bet, which is the commonest side bet there is", () => {
    const pair = sheet([{ name: "The 10:20", playerIds: ["dave", "rob"] }]);
    expect(potAudience(g("The 10:20"), pair, FIELD)).toEqual(["dave", "rob"]);
  });

  it("treats whitespace as no group rather than as a group named nothing", () => {
    expect(potAudience(g("   "), TWO_GROUPS, FIELD)).toEqual(FIELD);
  });
});

/**
 * A REDRAW MOVES TEE TIMES, NEVER A GAME (D19-REDRAW-GAME; Golf Pro, 8 Dec 2026). Worked by hand: dave and ann agreed Group 1's
 * game; the desk redraws and the name Group 1 now holds rob and sam. The game is still dave and ann's.
 */
describe("a group's game stays with the people it was agreed between", () => {
  const plain = (groups: Array<{ name: string; playerIds: string[] }>): TeeSheet => JSON.parse(sheet(groups));
  const AGREED = plain([{ name: "Group 1", playerIds: ["dave", "ann"] }, { name: "Group 2", playerIds: ["rob", "sam"] }]);
  const SWAPPED = plain([{ name: "Group 1", playerIds: ["rob", "sam"] }, { name: "Group 2", playerIds: ["dave", "ann"] }]);

  it("an agreed game is read from its people, not from whoever has the group's name now", () => {
    expect(potAudience(g("Group 1", ["dave", "ann"]), JSON.stringify(SWAPPED), FIELD)).toEqual(["dave", "ann"]);
    expect(groupOfGame(g("Group 1", ["dave", "ann"]), "")).toEqual(["dave", "ann"]);
    // CONTROL: unagreed, it is the sheet's group, which before any redraw is the same people.
    expect(groupOfGame(g("Group 1"), JSON.stringify(AGREED))).toEqual(["dave", "ann"]);
    expect(groupOfGame(g(""), JSON.stringify(AGREED))).toBeNull();
  });

  it("the people are written down from the sheet BEFORE the change, once, and only when the group changed", () => {
    expect(peopleToKeepTheGameWith(g("Group 1"), { previous: AGREED, next: SWAPPED })).toEqual(["dave", "ann"]);
    const gone = plain([{ name: "Group 2", playerIds: ["rob", "sam", "dave", "ann"] }]);
    expect(peopleToKeepTheGameWith(g("Group 1"), { previous: AGREED, next: gone })).toEqual(["dave", "ann"]);
    // Somebody drawn in is a change too: he is out until ticked in, so the game is kept with the two who agreed it.
    const joined = plain([{ name: "Group 1", playerIds: ["dave", "ann", "rob"] }, { name: "Group 2", playerIds: ["sam"] }]);
    expect(peopleToKeepTheGameWith(g("Group 1"), { previous: AGREED, next: joined })).toEqual(["dave", "ann"]);
    // CONTROLS: the same people in another order, an agreed game, the field's game, a sheet taken down, no sheet before.
    const reordered = plain([{ name: "Group 1", playerIds: ["ann", "dave"] }, { name: "Group 2", playerIds: ["rob", "sam"] }]);
    expect(peopleToKeepTheGameWith(g("Group 1"), { previous: AGREED, next: reordered })).toBeNull();
    expect(peopleToKeepTheGameWith(g("Group 1", ["dave", "ann"]), { previous: SWAPPED, next: AGREED })).toBeNull();
    expect(peopleToKeepTheGameWith(g(""), { previous: AGREED, next: SWAPPED })).toBeNull();
    expect(peopleToKeepTheGameWith(g("Group 1"), { previous: AGREED, next: null })).toBeNull();
    expect(peopleToKeepTheGameWith(g("Group 1"), { previous: null, next: SWAPPED })).toBeNull();
  });
});
