import { describe, expect, it } from "vitest";
import { answersOf, figuresOf, holedIn, holeWords, keptCard, marksOf, pickedUpAt, sameAnswer, saysMore, type KeptHole } from "../phone-card";
import { adoptStored, takeInStored, takenInWords } from "../card-write";
import { cardRevision, keptHolesOver } from "../pending-card";
import { cardCells } from "../pick-up-mark";

/**
 * ONE VALUE A HOLE, FROM THE PRESS TO THE SERVER (A063, N-PK2). Holes 1 to 4 below: picked up with 7 recorded, holed out
 * in 7, a 7 nobody spoke of (a card from before the mark), and no score.
 */
const card: KeptHole[] = [pickedUpAt(7), holedIn(7), 7, null];

describe("a hole as a phone holds it", () => {
  it("carries the figure and what was said of it, and gives each back", () => {
    expect(figuresOf(card)).toEqual([7, 7, 7, null]);
    expect(marksOf(card)).toEqual([true, false, null, null]);
    expect(keptCard(figuresOf(card), marksOf(card), 4)).toEqual(card);
  });

  it("is kept on the device and read back unchanged, and a copy of plain figures from an older page is a card with nothing said", () => {
    expect(JSON.parse(JSON.stringify(card))).toEqual(card);
    const older = JSON.parse("[4,6,null]") as KeptHole[];
    expect(figuresOf(older)).toEqual([4, 6, null]);
    expect(marksOf(older), "the figure was taken for a statement").toEqual([null, null, null]);
  });

  it("hashes as the server's card does, so neither side sees a change the other did not make", () => {
    expect(answersOf(card)).toEqual(["P", 7, 7, null]);
    expect(cardRevision(answersOf(card))).toBe(cardRevision(cardCells(figuresOf(card), marksOf(card))));
  });

  it("a pick-up and a score holed in the same figure are two answers; a 7 holed and a 7 nobody spoke of are one", () => {
    expect(sameAnswer("P7", "H7")).toBe(false);
    expect(sameAnswer("P7", "P8")).toBe(true);
    expect(sameAnswer("H7", 7)).toBe(true);
    expect(saysMore(["H7"], [7])).toBe(true);
    expect(saysMore([7], ["H7"])).toBe(false);
    expect(card.map(holeWords)).toEqual(["picked up", "7", "7", "blank"]);
  });

  it("no figure is no pick-up, and a copy that is not a card reads as no score", () => {
    expect(pickedUpAt(null)).toBeNull();
    expect(holedIn(null)).toBeNull();
    const bad = ["P", "Px", "X7", {}, true, "7"] as unknown as KeptHole[];
    expect(figuresOf(bad)).toEqual([null, null, null, null, null, null]);
  });
});

describe("a phone takes in the club's card with what was said on it", () => {
  it("the committee's pick-up over this phone's untouched 7 arrives, and is said as one", () => {
    const taken = takeInStored({ shown: ["H7", "H4"], base: ["H7", "H4"], stored: ["P7", "H4"] });
    expect(taken.card).toEqual(["P7", "H4"]);
    expect(takenInWords("Your", taken.changed)).toContain("Hole 1 is now picked up");
  });

  it("both changed one hole, to a 7 and to a pick-up at 7: that is a disagreement, though the figures agree", () => {
    const taken = takeInStored({ shown: ["H7"], base: [null], stored: ["P7"] });
    expect(taken.both).toEqual([0]);
    expect(taken.card).toEqual(["P7"]);
  });

  it("a server that repeats the figure with nothing said does not unsay what this phone said", () => {
    expect(adoptStored<KeptHole>(["H7", "P6"], ["H7", "P6"], [7, "P6"])).toEqual(["H7", "P6"]);
  });

  it("holes left on the phone go back over the club's card with their marks", () => {
    expect(keptHolesOver(["P7", "H6", null], [null, null, "H4"], 3, [], () => false)).toEqual({ card: ["P7", "H6", "H4"], differs: [] });
    expect(keptHolesOver(["P7"], ["H7"], 1, [], () => false).differs).toEqual([0]);
  });
});
