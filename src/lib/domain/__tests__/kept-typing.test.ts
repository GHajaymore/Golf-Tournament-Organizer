import { describe, expect, it } from "vitest";
import { twoAnswers, type CardCell } from "../card-write";
import type { KeptHole } from "../phone-card";
import { matchCardQuestion } from "../match-card-base";
import { leaveChangedSince, notAtTheClub, notPutBackWords, notSavedWords, putBack, readInDoubt, readKeptTyping, typedKey } from "../kept-typing";
import { pendingKey } from "../pending-card";

const n = null;

/** Worked by hand: the player and marker answer for each hole's score (Rule 3.3b), so only a hole BOTH scored is in question. */
describe("twoAnswers: two people scored the same hole", () => {
  it("the two cards differ only there, and neither drops a hole nobody disputes", () => {
    // Read blank. Here: 5 on the 1st, 4 on the 4th. The club since: 6 on the 1st, 3 on the 2nd.
    expect(twoAnswers({ shown: [5, n, n, 4], base: [n, n, n, n], stored: [6, 3, n, n] })).toEqual({ mine: [5, 3, n, 4], theirs: [6, 3, n, 4] });
  });
  it("nothing to ask where both say the same, or only one changed it", () => {
    expect(twoAnswers({ shown: [5, n], base: [n, n], stored: [5, 3] })).toBeNull();
    expect(twoAnswers({ shown: [5, 4], base: [n, 4], stored: [n, 6] })).toBeNull();
  });
  it("a hole the club has blanked since is a change like any other", () => {
    expect(twoAnswers({ shown: [5], base: [4], stored: [n] })).toEqual({ mine: [5], theirs: [n] });
  });
});

/** A Stableford hole also says whether the ball was picked up (Rule 21.1): a 6 holed and a pick-up recorded at 6 are two answers. */
describe("on a card that says picked up beside its figure", () => {
  it("a 6 holed here and a pick-up at the club are asked about, though both are a 6", () => {
    expect(twoAnswers<KeptHole>({ shown: ["H6", "P6"], base: [n, n], stored: ["P6", "P6"] })).toEqual({ mine: ["H6", "P6"], theirs: ["P6", "P6"] });
    expect(notAtTheClub<KeptHole>(["H6"], ["P6"])).toEqual([0]);
  });
  it("a 6 nobody spoke of and a 6 holed are one answer: nothing is asked, waiting or put back", () => {
    expect(twoAnswers<KeptHole>({ shown: ["H6"], base: [n], stored: [6] })).toBeNull();
    expect(notAtTheClub<KeptHole>(["H6"], [6])).toEqual([]);
    expect(putBack<KeptHole>({ cells: ["H6"], read: [n] }, [6], 1)).toBeNull();
  });
  it("a pick-up kept here goes back as one, over the 6 the club holds", () => {
    expect(putBack<KeptHole>({ cells: ["P6", n], read: [n, n] }, ["H6", 4], 2)).toEqual({ cells: ["P6", 4], read: [n, 4], holes: [0] });
  });
  it("who won a hole is compared letter for letter", () => {
    expect(notAtTheClub<"A" | "B" | "H" | null>(["A", "H", "B", n], ["B", n, "B", n])).toEqual([0, 1]);
    expect(putBack<"A" | "B" | "H" | null>({ cells: ["A"], read: [n] }, ["B"], 1)).toEqual({ cells: ["A"], read: [n], holes: [0] });
  });
});

describe("matchCardQuestion: the same, on a match card", () => {
  it("a pick-up over a score typed here is asked; one elsewhere is drawn and kept, whichever is chosen", () => {
    const asked = matchCardQuestion({ shown: [5, n, 4], base: [n, n, n], theirs: ["P", "P", n] })!;
    expect([asked.mine, asked.theirs]).toEqual([[5, "P", 4], ["P", "P", 4]]);
    expect(asked.keep).toEqual({ strokes: [5, "P", 4], read: ["P", "P", n] });
    expect(asked.take).toEqual({ strokes: ["P", "P", 4], read: ["P", "P", n] });
  });
});

describe("what is typed and not at the club", () => {
  it("counts a hole typed, changed or cleared", () => {
    expect(notAtTheClub([5, 4, n, 3], [n, 4, 6, 4])).toEqual([0, 2, 3]);
  });

  it("goes back over the club's card as it is now, and the save names what this device had read only where both changed", () => {
    // Typed over a blank card: 5 on the 1st, 4 on the 2nd. The club since: 6 on the 1st, 3 on the 3rd.
    expect(putBack<CardCell>({ cells: [5, 4, n], read: [n, n, n] }, [6, n, 3], 3)).toEqual({ cells: [5, 4, 3], read: [n, n, 3], holes: [0, 1] });
  });
  it("or, on a match between two players, a hole both changed stays the club's and is the one to say", () => {
    const back = putBack<CardCell>({ cells: [5, 4, n], read: [n, n, n] }, [6, n, 3], 3)!;
    expect(leaveChangedSince(back, [6, n, 3])).toEqual({ cells: [6, 4, 3], read: [6, n, 3], holes: [1], left: [0] });
    // Blanked by the club since is changed too. Nothing changed since: all of it goes back.
    expect(leaveChangedSince({ cells: [6], read: [5], holes: [0] }, [n])).toEqual({ cells: [n], read: [n], holes: [], left: [0] });
    expect(leaveChangedSince({ cells: [6], read: [5], holes: [0] }, [5])).toEqual({ cells: [6], read: [5], holes: [0], left: [] });
  });
  it("is not put back where the club already has it (the save landed, its answer was lost)", () => {
    expect(putBack<CardCell>({ cells: [5, n], read: [n, n] }, [5, 3], 2)).toBeNull();
  });

  it("a hole put back to what the club last said is still waiting where a save with its answer lost carried something else", () => {
    // The club said blank. A 5 on the 2nd was sent, its answer lost, and taken off again: the club may hold the 5.
    expect(readInDoubt<CardCell>([4, n, n], [4, n, n], [[4, 5, n]])).toEqual([4, 5, n]);
    // Two lost, the later one first: 5, then 6. Nothing lost, or lost with this very card in it: the club's own word.
    expect(readInDoubt<CardCell>([n], [n], [[5], [6]])).toEqual([6]);
    expect(readInDoubt<CardCell>([n], [n], [[5], [n]])).toEqual([5]);
    expect(readInDoubt<CardCell>([4, 3], [4, 3], [[4, 3]])).toEqual([4, 3]);
    expect(readInDoubt<CardCell>([4, 3], [4, 3], [])).toEqual([4, 3]);
    // A hole already different from the club's word is waiting whatever was sent, read as the club said it.
    expect(readInDoubt<CardCell>([6], [4], [[5]])).toEqual([4]);
  });

  it("lives apart from the copy a phone sends by itself, and a damaged one is nothing kept", () => {
    expect(typedKey("r", "ann")).not.toBe(pendingKey("r", "ann"));
    expect(readKeptTyping(null)).toBeNull();
    expect(readKeptTyping("{oops")).toBeNull();
    expect(readKeptTyping("[4,4]")).toBeNull();
    expect(readKeptTyping('{"cells":[4],"read":[null]}')).toEqual({ cells: [4], read: [n] });
  });

  it("is said plainly: whose, how many, where, and what to press", () => {
    expect(notSavedWords([{ name: "Ann", holes: 1 }, { name: "Ben", holes: 2 }, { name: "Cy", holes: 0 }], true, "Press Save.")).toBe(
      "Not saved yet: Ann (1 hole), Ben (2 holes). Kept on this device only. Press Save.",
    );
    expect(notSavedWords([{ name: "Ann v Ben", holes: 3, what: "the final result" }], true, "Press Save."), "a result is not a number of holes").toBe(
      "Not saved yet: Ann v Ben (the final result). Kept on this device only. Press Save.",
    );
    expect(notSavedWords([{ name: "Ann", holes: 1 }], false, "")).toMatch(/cannot keep them, so do not close this page first/);
    expect(notSavedWords([{ name: "Ann", holes: 0 }], true, "Press Save.")).toBe("");
    // The 10th and the 12th on a back nine, by the course's own numbers.
    expect(notPutBackWords("Ann", [0, 2], [5, n, "P"], 10, "The card is final.")).toBe(
      "Ann: this device had scores not saved (hole 10: 5, hole 12: picked up). The card is final.",
    );
  });
});
