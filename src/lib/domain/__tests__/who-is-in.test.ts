import { describe, expect, it } from "vitest";
import { namesTouched, shownLists, stakeKeptName, stakesKept } from "../who-is-in";

/**
 * Who a press puts into a pot and who it takes out, worked by hand from the Golf Product Lead's ruling of 24 Dec 2026 (third sheet 1a,
 * fourth sheet 1b): a name is touched when it differs between what was sent and ANY list the page showed. The names are invented.
 */
const P = "zz-perpetua";
const A = "zz-ambrose";
const L = "zz-lettice";
const nobody = { added: [], takenOut: [] };

describe("shownLists: what a press says its page showed as in", () => {
  it("reads one list, and several with the newest first", () => {
    expect(shownLists({ saw: { playerIds: [P, A] } })).toEqual([[P, A]]);
    expect(shownLists({ saw: [{ playerIds: [P, L] }, { playerIds: [P] }] })).toEqual([[P, L], [P]]);
  });

  it("a page that showed nobody is a list with nobody on it, which is not a press that says nothing", () => {
    expect(shownLists({ saw: { playerIds: [] } })).toEqual([[]]);
    expect(shownLists(undefined)).toBeNull();
  });

  it("a field is longer than a scorecard: a list of forty is read whole", () => {
    const forty = Array.from({ length: 40 }, (_, n) => `zz-member-${n + 1}`);
    expect(shownLists({ saw: { playerIds: forty } })).toEqual([forty]);
  });

  it.each([null, "zz", 7, [], {}, { saw: null }, { saw: "zz" }, { saw: {} }, { saw: { playerIds: P } }, { saw: [] }, { saw: [null, {}, 3] }])(
    "what cannot be read is null and never an error: %j",
    (press) => expect(shownLists(press)).toBeNull(),
  );

  it("what is not a name is left out of a list that can be read", () => {
    expect(shownLists({ saw: [{ playerIds: [P, "", null, 4, { id: A }] }, "zz"] })).toEqual([[P]]);
  });
});

describe("namesTouched: only the names this person ticked or unticked", () => {
  it("one ticked, one unticked, nothing changed", () => {
    expect(namesTouched([P, L], [[P]])).toEqual({ added: [L], takenOut: [] });
    expect(namesTouched([], [[P]])).toEqual({ added: [], takenOut: [P] });
    expect(namesTouched([P, A], [[A, P]])).toEqual(nobody);
  });

  it("a page that showed nobody only adds", () => {
    expect(namesTouched([P, A], [[]])).toEqual({ added: [A, P], takenOut: [] });
    expect(namesTouched([], [[]])).toEqual(nobody);
  });

  it("after a lost answer every list counts, whichever of them the club holds", () => {
    // Lettice was ticked and the answer lost. Sent again as it stands she goes in; unticked she goes out. Either may be a change.
    expect(namesTouched([P, L], [[P, L], [P]])).toEqual({ added: [L], takenOut: [] });
    expect(namesTouched([P], [[P, L], [P]])).toEqual({ added: [], takenOut: [L] });
  });

  it("a name sent twice, or no name at all, is not counted; and the names come out in one order", () => {
    expect(namesTouched([P, L, L, "", A], [[P, P]])).toEqual({ added: [A, L], takenOut: [] });
    expect(namesTouched([], [[P, L, A]]).takenOut).toEqual([A, L, P]);
  });
});

describe("stakesKept: whose stake is in and who has no box in the list", () => {
  const players = [
    { id: P, name: "zz Perpetua", status: "withdrawn" },
    { id: A, name: "zz Ambrose", status: "confirmed" },
    { id: L, name: "zz Lettice", status: "disqualified" },
  ];

  it("a leaver whose stake is in, and nobody whose stake is not", () => {
    expect(stakesKept([P, A], [A], players)).toEqual([{ id: P, name: "zz Perpetua", left: true }]);
  });

  it("a payer still in the tournament and drawn in another group has not left", () => {
    expect(stakesKept([A], [], players)).toEqual([{ id: A, name: "zz Ambrose", left: false }]);
  });

  it("everybody has a box already: none", () => {
    expect(stakesKept([P, A, L], [P, A, L], players)).toEqual([]);
  });

  it("the words on the box, for each of the two", () => {
    expect(stakeKeptName({ id: P, name: "zz Perpetua", left: true })).toBe("zz Perpetua — left, stake kept");
    expect(stakeKeptName({ id: A, name: "zz Ambrose", left: false })).toBe("zz Ambrose — not in this group now, stake kept");
  });
});
