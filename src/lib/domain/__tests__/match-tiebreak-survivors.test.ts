import { describe, it, expect } from "vitest";
import { breakMatchTie, cleanMatchTiebreakers, defaultCountback } from "../match-tiebreak";
import type { HoleResult } from "../types";

/**
 * The survivors of `match-tiebreak.ts` under Stryker (row 3 of the 8 Dec 18:00Z list), each worked by
 * hand from the countback the Rules recommend (last nine, last six, last three, last hole; or the
 * hardest holes by stroke index): who won MORE of the holes in the step, and the first step that
 * separates them ends it.
 *
 * Named EQUIVALENT, not tested:
 *  - `case "sudden-death":` / `case "halved":` / `default:` in `holesForStep` (a label emptied, or the
 *    default clause removed): `breakMatchTie` handles both keys before `holesForStep` is asked, and
 *    the default already answers null, exactly as those two did. No call reaches the three.
 *  - `typeof v !== "string"` made false in `cleanMatchTiebreakers`: the next line asks whether the
 *    list of keys INCLUDES the value, and no key is a number or an object, so every non-string is
 *    refused there instead.
 *  - `indexes.length === 0` made false in `breakMatchTie`: an empty list of holes (only a card with no
 *    holes at all) counts 0-0, which the `a === b` line below passes over exactly as the skip does.
 *    (A null list, the toughest-N step on a card with no index, IS skipped by the half before it, and
 *    is tested below.)
 *  - `a > b ? "A" : "B"` -> `a >= b`: the branch is only reached when a !== b (`a === b` continued
 *    on the line above), so `>` and `>=` choose the same side.
 */

const card = (holes: number, aWins: number[], bWins: number[]): HoleResult[] =>
  Array.from({ length: holes }, (_, i) => (aWins.includes(i + 1) ? "A" : bWins.includes(i + 1) ? "B" : "H"));

const SI18 = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];

describe("each step counts its own holes and writes the score the way a committee reads it out", () => {
  it("last 3 of 18: A wins the 16th and 17th, B the 18th, so A takes it 2-1", () => {
    // Holes 16, 17, 18 are the last three. Level before that on the other fifteen (A 1, B 1: 1st and 2nd).
    const holes = card(18, [1, 16, 17], [2, 18]);
    expect(breakMatchTie(holes, SI18, ["last-3"])).toEqual({
      winner: "A",
      decidedBy: "last-3",
      needsManualResult: false,
      detail: "Last 3 holes: 2–1.",
    });
  });

  it("a win for B is written winner's figure first: B takes the last 6 by 3-1", () => {
    // Last six are holes 13..18: B wins 13, 15, 17; A wins 14. The same card is level on the last 9.
    const holes = card(18, [14, 1, 2], [13, 15, 17, 3]);
    // Last nine (holes 10..18): A 1 (14), B 3 (13, 15, 17) -> B already. So start from the last-6 step alone.
    expect(breakMatchTie(holes, SI18, ["last-6"])).toEqual({
      winner: "B",
      decidedBy: "last-6",
      needsManualResult: false,
      detail: "Last 6 holes: 3–1.",
    });
  });

  it("a step that is level falls to the next: the last 6 are level (2-2), the last 3 decide it 1-0", () => {
    // Holes 13..18: A wins 13 and 18, B wins 14 and 15 -> 2-2. Holes 16..18: A wins 18 only -> 1-0.
    const holes = card(18, [13, 18], [14, 15]);
    expect(breakMatchTie(holes, SI18, ["last-6", "last-3"])).toEqual({
      winner: "A",
      decidedBy: "last-3",
      needsManualResult: false,
      detail: "Last 3 holes: 1–0.",
    });
  });

  it("the last hole alone is written 'Last hole'", () => {
    expect(breakMatchTie(card(18, [18], []), SI18, ["last-1"])).toMatchObject({ winner: "A", decidedBy: "last-1", detail: "Last hole: 1–0." });
  });
});

describe("sudden death needs a person, and says so", () => {
  it("returns the whole answer: no winner, decided by sudden death, a person must enter it", () => {
    expect(breakMatchTie(card(18, [1], [2]), SI18, ["sudden-death"])).toEqual({
      winner: null,
      decidedBy: "sudden-death",
      needsManualResult: true,
      detail: "All square — play off on the course, then record the winner here.",
    });
  });
});

describe("when nothing separates them the match stays halved, and nobody has to enter anything", () => {
  it("every step level: no winner, no step, no manual result", () => {
    expect(breakMatchTie(card(18, [], []), SI18, ["last-9", "last-6", "last-3", "last-1"])).toEqual({
      winner: null,
      decidedBy: null,
      needsManualResult: false,
      detail: "All square — nothing in the countback separated them.",
    });
  });

  it("'halved' ends the walk: a step after it is never asked", () => {
    const holes = card(18, [18], []);
    expect(breakMatchTie(holes, SI18, ["halved", "last-1"]).winner).toBeNull();
  });
});

describe("a toughest-N step on a card with no stroke index is skipped, not guessed", () => {
  it("an empty stroke index skips to the next step (the last hole decides)", () => {
    const holes = card(18, [18], []);
    const out = breakMatchTie(holes, [], ["toughest-3", "last-1"]);
    expect(out).toMatchObject({ winner: "A", decidedBy: "last-1" });
  });
});

describe("toughest holes are chosen by the card's own stroke index, 1 hardest", () => {
  it("on a nine-hole card whose index runs 1..9, toughest-3 are the holes marked 1, 2, 3", () => {
    // Index by hole: 1:5 2:1 3:9 4:2 5:7 6:3 7:8 8:4 9:6. Hardest three: holes 2, 4, 6.
    const si9 = [5, 1, 9, 2, 7, 3, 8, 4, 6];
    // A wins holes 2 and 4 (hardest two), B wins hole 6 and the three easiest others 3, 5, 7.
    const holes = card(9, [2, 4], [6, 3, 5, 7]);
    expect(breakMatchTie(holes, si9, ["toughest-3"])).toMatchObject({ winner: "A", decidedBy: "toughest-3", detail: "Toughest 3 holes (by stroke index): 2–1." });
  });

  it("on the back nine of an eighteen (index 2, 4 .. 18) the hardest hole is the one marked 2", () => {
    const backNine = [2, 4, 6, 8, 10, 12, 14, 16, 18];
    // Hole 1 of the nine carries index 2, the lowest. B wins only that one; A wins the other eight.
    const holes = card(9, [2, 3, 4, 5, 6, 7, 8, 9], [1]);
    expect(breakMatchTie(holes, backNine, ["toughest-1"])).toMatchObject({ winner: "B", decidedBy: "toughest-1" });
  });

  it("toughest-6 on a nine-hole card takes six of the nine, leaving the three easiest out", () => {
    const si9 = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    // A wins the three easiest (7, 8, 9); B wins the four hardest (1..4). Within the six hardest A 0, B 4.
    const holes = card(9, [7, 8, 9], [1, 2, 3, 4]);
    expect(breakMatchTie(holes, si9, ["toughest-6"])).toMatchObject({ winner: "B", detail: "Toughest 6 holes (by stroke index): 4–0." });
  });
});

describe("the default countback for the length of the round", () => {
  it("nine holes: the last six, three, then the last hole (the last nine is the whole round)", () => {
    expect(defaultCountback(9)).toEqual(["last-6", "last-3", "last-1"]);
  });

  it("eighteen holes: the last nine, six, three, then the last hole", () => {
    expect(defaultCountback(18)).toEqual(["last-9", "last-6", "last-3", "last-1"]);
  });

  it("each call hands back its own list", () => {
    const a = defaultCountback(9);
    a.push("halved");
    expect(defaultCountback(9)).toEqual(["last-6", "last-3", "last-1"]);
  });
});

describe("cleanMatchTiebreakers keeps only known keys, once each, in order", () => {
  it("drops numbers, objects, unknown words and repeats", () => {
    expect(cleanMatchTiebreakers(["last-3", 5, { a: 1 }, null, "nonsense", "last-3", "last-1"])).toEqual(["last-3", "last-1"]);
    expect(cleanMatchTiebreakers("last-3")).toEqual([]);
  });
});
