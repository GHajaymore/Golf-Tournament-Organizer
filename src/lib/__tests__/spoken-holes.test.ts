import { describe, expect, it } from "vitest";
import type { KeptHole } from "@/lib/domain/phone-card";
import { micPressed, spokenLeftWords, spokenOver } from "@/lib/domain/spoken-holes";
import { readSource } from "./source";

/**
 * WHERE EACH SPOKEN SCORE GOES (26 Dec 2026): to the hole it was said for, fixed as the microphone was pressed, or nowhere.
 *
 * "H4" is holed in 4, "P7" is picked up with 7 recorded, and a bare 4 is a 4 with nothing said of how it was made. Holes are given
 * from nought, as a card holds them, and are said by the course's own numbers. The screens are `a-spoken-score-goes-to-its-own-hole`.
 */
type Card = KeptHole[];
const n = null;
const heardOver = (pressed: Card, said: number[], then: Card) => spokenOver<Exclude<KeptHole, null>>(micPressed<Exclude<KeptHole, null>>(pressed), said, then);
const put = (...holes: [hole: number, figure: number][]) => holes.map(([hole, figure]) => ({ hole, figure }));
const left = (...holes: [hole: number, figure: number, now: KeptHole][]) => holes.map(([hole, figure, now]) => ({ hole, figure, now }));

describe("the hole she starts from", () => {
  it.each<[string, Card, number]>([
    ["a blank card", [n, n, n, n], 0],
    ["the first hole with nothing on it", ["H5", n, "H4", n], 1],
    ["a hole picked up has something on it", ["H5", "P7", n, n], 2],
    ["a full card, from the top", ["H5", "H4", "H4", "H3"], 0],
  ])("%s", (_, card, start) => {
    expect(micPressed<Exclude<KeptHole, null>>(card).start).toBe(start);
  });

  it("the card it remembers is the card then, whatever is written into that card afterwards", () => {
    const card: Card = ["H5", n, n, n];
    const from = micPressed<Exclude<KeptHole, null>>(card);
    card[1] = "H4";
    expect(spokenOver<Exclude<KeptHole, null>>(from, [5, 6], card)).toEqual({ put: put([2, 6]), left: left([1, 5, "H4"]) });
  });
});

describe("what goes in, and what is left out", () => {
  it.each<[string, Card, number[], Card, ReturnType<typeof put>, ReturnType<typeof left>]>([
    ["nothing came in", ["H5", n, n, n], [5, 6], ["H5", n, n, n], put([1, 5], [2, 6]), []],
    ["the 2nd came in", ["H5", n, n, n], [5, 6], ["H5", "H4", n, n], put([2, 6]), left([1, 5, "H4"])],
    ["both came in", ["H5", n, n, n], [5, 6], ["H5", "H4", "H3", n], [], left([1, 5, "H4"], [2, 6, "H3"])],
    ["a hole she did not speak for came in", ["H5", n, n, n], [5, 6], ["H5", n, n, "H3"], put([1, 5], [2, 6]), []],
    ["a hole before them was cleared", ["H5", "H4", n, n], [5, 6], [n, "H4", n, n], put([2, 5], [3, 6]), []],
    ["a full card, gone over from the top", ["H5", "H4", "H4", "H3"], [3, 3], ["H5", "H4", "H4", "H3"], put([0, 3], [1, 3]), []],
    ["a full card, and the 2nd corrected meanwhile", ["H5", "H4", "H4", "H3"], [3, 3], ["H5", "H6", "H4", "H3"], put([0, 3]), left([1, 3, "H6"])],
    ["a score there at the press was cleared meanwhile", ["H5", n, "H4", n], [5, 6], ["H5", n, n, n], put([1, 5]), left([2, 6, n])],
    ["the last empty hole came in: not the top of the card", ["H3", "H4", "H4", n], [6], ["H3", "H4", "H4", "H4"], [], left([3, 6, "H4"])],
  ])("%s", (_, pressed, said, then, goesIn, stays) => {
    expect(heardOver(pressed, said, then)).toEqual({ put: goesIn, left: stays });
  });
});

describe("the same answer, and one that only looks the same", () => {
  it("what came in is what she said: it is there already, so nothing goes in and nothing is said", () => {
    expect(heardOver(["H5", n, n, n], [4], ["H5", "H4", n, n])).toEqual({ put: [], left: [] });
    expect(heardOver(["H5", n, n, n], [7], ["H5", 7, n, n]), "a 7 with nothing said of it").toEqual({ put: [], left: [] });
  });
  it("picked up with 7 recorded is not holed in 7", () => {
    expect(heardOver(["H5", n, n, n], [7], ["H5", "P7", n, n])).toEqual({ put: [], left: left([1, 7, "P7"]) });
  });
  it("holed in 7 at the press and picked up with 7 now: it changed", () => {
    expect(heardOver([n, "H7", n, n], [5, 6], [n, "P7", n, n])).toEqual({ put: put([0, 5]), left: left([1, 6, "P7"]) });
  });
  it("CONTROL a bare 7 that the club has since said was holed is the same score, and is gone over", () => {
    expect(heardOver([n, 7, n, n], [5, 6], [n, "H7", n, n])).toEqual({ put: put([0, 5], [1, 6]), left: [] });
  });
});

describe("what she is told", () => {
  it.each<[string, ReturnType<typeof left>, string]>([
    ["one hole", left([1, 5, "H4"]), "Hole 2 is now 4. The 5 you said was not put in. If 5 is right, put it in by hand."],
    ["one picked up", left([1, 7, "P7"]), "Hole 2 is now picked up. The 7 you said was not put in. If 7 is right, put it in by hand."],
    ["one cleared", left([1, 5, n]), "Hole 2 was cleared while you spoke. The 5 you said was not put in. If 5 is right, put it in by hand."],
    [
      "two",
      left([1, 5, "H4"], [2, 6, "H3"]),
      "Holes 2 and 3 changed while you spoke, so these were not put in: 5 on hole 2 (now 4), 6 on hole 3 (now 3). If yours are right, put them in by hand.",
    ],
    [
      "three",
      left([1, 5, "H4"], [2, 6, "H3"], [3, 7, "P7"]),
      "Holes 2 to 4 changed while you spoke, so these were not put in: 5 on hole 2 (now 4), 6 on hole 3 (now 3), 7 on hole 4 (now picked up). If yours are right, put them in by hand.",
    ],
    [
      "five",
      left([1, 5, "H4"], [2, 6, "H3"], [3, 7, "H4"], [4, 5, "H4"], [5, 5, "H4"]),
      "Holes 2 to 6 changed while you spoke, so what you said for them was not put in. Check each one.",
    ],
    ["none", [], ""],
  ])("%s", (_, holes, words) => {
    expect(spokenLeftWords(holes, 1)).toBe(words);
  });

  it("at a desk it says whose", () => {
    expect(spokenLeftWords(left([1, 5, "H4"]), 1, "Bea")).toBe("Bea is now 4 on hole 2. The 5 you said was not put in. If 5 is right, put it in by hand.");
    expect(spokenLeftWords(left([1, 5, n]), 1, "Bea")).toBe("Bea’s hole 2 was cleared while you spoke. The 5 you said was not put in. If 5 is right, put it in by hand.");
    expect(spokenLeftWords(left([1, 5, "H4"], [2, 6, "H3"]), 1, "Bea")).toBe(
      "Bea: Holes 2 and 3 changed while you spoke, so these were not put in: 5 on hole 2 (now 4), 6 on hole 3 (now 3). If yours are right, put them in by hand.",
    );
    expect(spokenLeftWords(left([1, 5, "H4"], [2, 6, "H3"], [3, 7, "H4"], [4, 5, "H4"], [5, 5, "H4"]), 1, "Bea")).toBe(
      "Bea: Holes 2 to 6 changed while you spoke, so what you said for them was not put in. Check each one.",
    );
  });

  it("a hole cleared meanwhile is said so in a list", () => {
    expect(spokenLeftWords(left([1, 5, n], [2, 6, "H3"]), 1)).toContain("5 on hole 2 (now cleared), 6 on hole 3 (now 3).");
  });

  it("a back nine is said by its own numbers, in one and in several", () => {
    expect(spokenLeftWords(left([1, 5, "H4"]), 10)).toBe("Hole 11 is now 4. The 5 you said was not put in. If 5 is right, put it in by hand.");
    expect(spokenLeftWords(left([1, 5, "H4"], [2, 6, "H3"]), 10)).toContain("Holes 11 and 12 changed while you spoke, so these were not put in: 5 on hole 11 (now 4), 6 on hole 12 (now 3).");
  });
});

describe("every card that is filled by voice fixes its holes as the microphone is pressed", () => {
  it.each(["PlayerCard", "StrokePlayEntry", "ScoreEntryClient"])("%s", (file) => {
    const source = readSource(`src/components/${file}.tsx`);
    expect(source, "it asks the one rule at the press").toMatch(/\bmicPressed\b/);
    expect(source, "and again when the words come").toMatch(/\bspokenOver\b/);
    const reads = source.split("parseStrokesTranscript(").slice(1);
    expect(reads.length, "CONTROL: it reads a spoken card").toBeGreaterThan(0);
    // The first empty hole as the words arrive is a later hole than the one she spoke for.
    for (const before of source.split("parseStrokesTranscript(").slice(0, -1)) expect(before.slice(-700), "the first empty hole, looked for as the words arrive").not.toMatch(/findIndex\(/);
  });
});
