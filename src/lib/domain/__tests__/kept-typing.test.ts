import { describe, expect, it } from "vitest";
import { twoAnswers, type CardCell } from "../card-write";
import { matchCardQuestion } from "../match-card-base";
import { notAtTheClub, notPutBackWords, notSavedWords, putBack, readKeptTyping, typedKey } from "../kept-typing";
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

describe("matchCardQuestion: the same, on a card that shows no pick-ups", () => {
  it("a pick-up over a score typed here is asked; one elsewhere is read as the blank this card draws", () => {
    const asked = matchCardQuestion({ shown: [5, n, 4], base: [n, n, n], theirs: ["P", "P", n] })!;
    expect([asked.mine, asked.theirs]).toEqual([[5, "P", 4], ["P", "P", 4]]);
    expect(asked.keep).toEqual({ strokes: [5, n, 4], read: ["P", n, n] });
    expect(asked.take).toEqual({ strokes: [n, n, 4], read: [n, n, n] });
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
  it("is not put back where the club already has it (the save landed, its answer was lost)", () => {
    expect(putBack<CardCell>({ cells: [5, n], read: [n, n] }, [5, 3], 2)).toBeNull();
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
    expect(notSavedWords([{ name: "Ann", holes: 1 }], false, "")).toMatch(/cannot keep them, so do not close this page first/);
    expect(notSavedWords([{ name: "Ann", holes: 0 }], true, "Press Save.")).toBe("");
    // The 10th and the 12th on a back nine, by the course's own numbers.
    expect(notPutBackWords("Ann", [0, 2], [5, n, "P"], 10, "The card is final.")).toBe(
      "Ann: this device had scores not saved (hole 10: 5, hole 12: picked up). The card is final.",
    );
  });
});
