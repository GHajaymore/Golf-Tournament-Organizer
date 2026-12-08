import { describe, it, expect } from "vitest";
import { groupGameToKeep, potAudience, potDoorAudience } from "../pot-audience";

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
    expect(potAudience("", TWO_GROUPS, FIELD, [])).toEqual(FIELD);
  });

  it("offers a group's game to that group and nobody else", () => {
    // THE BUG THIS PREVENTS: resolved against the field, rob and sam are
    // entered into Group 1's bet and charged a stake they never agreed to.
    expect(potAudience("Group 1", TWO_GROUPS, FIELD, [])).toEqual(["dave", "ann"]);
    expect(potAudience("Group 2", TWO_GROUPS, FIELD, [])).toEqual(["rob", "sam"]);
  });

  it("drops somebody who has left the field since the sheet was published", () => {
    // A player who withdrew is still named on the sheet. Staking them would
    // put a debt on somebody who is not playing.
    const withDeparted = sheet([{ name: "Group 1", playerIds: ["dave", "ann", "gone"] }]);
    expect(potAudience("Group 1", withDeparted, FIELD, [])).toEqual(["dave", "ann"]);
  });

  it("falls back to the field when a redraw has renamed the group", () => {
    // Stranding the pot is the worse failure: it still has to settle to
    // somebody or the ledger does not balance, and money nobody can reach
    // simply disappears. Too many people is visible and arguable.
    expect(potAudience("Group 9", TWO_GROUPS, FIELD, [])).toEqual(FIELD);
  });

  it("falls back to the field when every member of the group has gone", () => {
    const allGone = sheet([{ name: "Group 1", playerIds: ["ghost-a", "ghost-b"] }]);
    expect(potAudience("Group 1", allGone, FIELD, [])).toEqual(FIELD);
  });

  it("falls back when there is no tee sheet at all", () => {
    // A casual round with no draw published. The bet is still real.
    expect(potAudience("Saturday sweep", "", FIELD, [])).toEqual(FIELD);
    expect(potAudience("Saturday sweep", "not json", FIELD, [])).toEqual(FIELD);
  });

  it("handles a two-player bet, which is the commonest side bet there is", () => {
    const pair = sheet([{ name: "The 10:20", playerIds: ["dave", "rob"] }]);
    expect(potAudience("The 10:20", pair, FIELD, [])).toEqual(["dave", "rob"]);
  });

  it("treats whitespace as no group rather than as a group named nothing", () => {
    expect(potAudience("   ", TWO_GROUPS, FIELD, [])).toEqual(FIELD);
  });
});

/**
 * What a change to the sheet must keep (A2.5). Worked from the game, not from the code: a group's
 * side game binds the people who agreed to it, so after ANY change to who that name means, the game
 * keeps the people it had; and when the change leaves the same people under the name, nothing is
 * written.
 */
describe("what a redraw keeps of a group's game", () => {
  const SIX = ["ann", "bea", "cat", "dot", "eve", "fay"];
  const THREE_TWOS = sheet([
    { name: "Group 1", playerIds: ["ann", "bea"] },
    { name: "Group 2", playerIds: ["cat", "dot"] },
    { name: "Group 3", playerIds: ["eve", "fay"] },
  ]);

  it("keeps Eve and Fay when the redraw takes Group 3 off the sheet", () => {
    const twoThrees = sheet([
      { name: "Group 1", playerIds: ["ann", "cat", "eve"] },
      { name: "Group 2", playerIds: ["bea", "dot", "fay"] },
    ]);
    expect(groupGameToKeep("Group 3", THREE_TWOS, twoThrees, SIX)).toEqual(["eve", "fay"]);
  });

  it("keeps Eve and Fay when 'Group 3' now means two other people", () => {
    const shuffled = sheet([
      { name: "Group 1", playerIds: ["eve", "fay"] },
      { name: "Group 2", playerIds: ["cat", "dot"] },
      { name: "Group 3", playerIds: ["ann", "bea"] },
    ]);
    expect(groupGameToKeep("Group 3", THREE_TWOS, shuffled, SIX)).toEqual(["eve", "fay"]);
  });

  it("keeps Eve and Fay when a third player joins their group", () => {
    const joined = sheet([
      { name: "Group 1", playerIds: ["ann", "bea"] },
      { name: "Group 2", playerIds: ["cat"] },
      { name: "Group 3", playerIds: ["eve", "fay", "dot"] },
    ]);
    expect(groupGameToKeep("Group 3", THREE_TWOS, joined, SIX)).toEqual(["eve", "fay"]);
  });

  it("keeps nothing when the change leaves Group 3 the same two people, in any order", () => {
    const sameGroup3 = sheet([
      { name: "Group 1", playerIds: ["ann", "cat"] },
      { name: "Group 2", playerIds: ["bea", "dot"] },
      { name: "Group 3", playerIds: ["fay", "eve"] },
    ]);
    expect(groupGameToKeep("Group 3", THREE_TWOS, sameGroup3, SIX)).toBeNull();
  });

  it("keeps nothing for the field's game or an ad-hoc name the old sheet never drew", () => {
    expect(groupGameToKeep("", THREE_TWOS, TWO_GROUPS, SIX)).toBeNull();
    expect(groupGameToKeep("Saturday sweep", THREE_TWOS, TWO_GROUPS, SIX)).toBeNull();
  });

  it("keeps nothing when the old group had nobody left in the field (it was already the field's)", () => {
    const ghosts = sheet([{ name: "Group 3", playerIds: ["ghost-a", "ghost-b"] }]);
    expect(groupGameToKeep("Group 3", ghosts, TWO_GROUPS, SIX)).toBeNull();
  });

  it("keeps only the people still in the field: a player withdrawn before the redraw is not entered", () => {
    expect(groupGameToKeep("Group 3", THREE_TWOS, TWO_GROUPS, ["ann", "bea", "cat", "dot", "eve"])).toEqual(["eve"]);
  });
});

/**
 * Once kept, the game is offered to its kept people (`offeredTo`) and nobody else, whatever the sheet
 * says; a player the sheet later puts in the group may be ticked In but is never in by silence
 * (Golf Pro rulings 1 and 2, 8 Dec 2026).
 */
describe("a group's game whose people were kept", () => {
  const SIX = ["ann", "bea", "cat", "dot", "eve", "fay"];
  const KEPT = ["eve", "fay"];
  const NO_GROUP_3 = sheet([
    { name: "Group 1", playerIds: ["ann", "cat", "eve"] },
    { name: "Group 2", playerIds: ["bea", "dot", "fay"] },
  ]);
  const DOT_JOINED = sheet([
    { name: "Group 1", playerIds: ["ann", "bea"] },
    { name: "Group 2", playerIds: ["cat"] },
    { name: "Group 3", playerIds: ["eve", "fay", "dot"] },
  ]);

  it("is offered to Eve and Fay alone when Group 3 is gone (never the field)", () => {
    expect(potAudience("Group 3", NO_GROUP_3, SIX, KEPT)).toEqual(KEPT);
  });

  it("is offered to Eve and Fay alone, not Dot, when Dot is added to Group 3: the money's audience", () => {
    expect(potAudience("Group 3", DOT_JOINED, SIX, KEPT)).toEqual(KEPT);
  });

  it("drops a kept player who has left the field, and does not fall back to the field when nobody is left", () => {
    expect(potAudience("Group 3", NO_GROUP_3, ["ann", "eve"], KEPT)).toEqual(["eve"]);
    expect(potAudience("Group 3", NO_GROUP_3, ["ann"], KEPT)).toEqual([]);
  });

  it("lets Dot be ticked In at the doors, and nobody outside the group", () => {
    expect(potDoorAudience("Group 3", DOT_JOINED, SIX, KEPT)).toEqual(["eve", "fay", "dot"]);
    expect(potDoorAudience("Group 3", NO_GROUP_3, SIX, KEPT)).toEqual(KEPT);
  });

  it("at the doors, a game nobody kept is the same answer as the money's", () => {
    expect(potDoorAudience("Group 3", DOT_JOINED, SIX, [])).toEqual(potAudience("Group 3", DOT_JOINED, SIX, []));
    expect(potDoorAudience("", DOT_JOINED, SIX, [])).toEqual(SIX);
  });
});
