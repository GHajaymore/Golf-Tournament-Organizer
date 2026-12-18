import { describe, it, expect } from "vitest";
import { breakMatchTie } from "@/lib/domain/match-tiebreak";
import { toughestStepNote } from "@/lib/domain/tie-words";
import { toughestHolesUnknownIn } from "@/lib/services/course-resolution";
import type { HoleResult } from "@/lib/domain/types";

/**
 * TOUGHEST-N ON A CARD WITH NO STROKE INDEX (found by the mutation builder, 8 Dec 2026; Golf Pro AGREE, 9 Dec).
 *
 * Ruling: when the card has no usable stroke index the toughest-N step CANNOT be applied. The chain moves to its
 * next step, the words say why, and no order is invented. The organizer is warned at SET-UP, not at the tie.
 *
 * A card with no index is stored as 0 on every hole (see a-side-with-no-index-is-never-ranked-on-a-partial-figure).
 * Until 12 Dec 2026 only an index that was not finite was dropped, and 0 is finite, so an all-zero card "ranked" every
 * hole level and the stable sort handed back holes 1 to N as the hardest on the course: an invented order.
 *
 * THE FIXTURE, worked by hand (not through the code). Stroke index of hole 1 to 18:
 *     7 15 1 11 3 17 9 13 5 | 8 16 2 12 4 18 10 14 6      (each of 1..18 once)
 * so the three hardest holes are SI 1 = hole 3, SI 2 = hole 12, SI 3 = hole 5.
 * The match: A wins holes 1, 2 and 5; B wins holes 3, 12 and 18; the rest are halved. Three holes each, so it is
 * all square and the countback has to decide it.
 *
 *   Chain: toughest-3, then last-1.
 *   REAL INDEX   : toughest 3 = holes 3, 12, 5. B won 3 and 12 (2), A won 5 (1). B wins, 2-1, on toughest-3.
 *   NO INDEX     : the step cannot be applied. Next step, last-1: hole 18 is B's. B wins, 1-0, on last-1,
 *                  and the words say the toughest holes could not be found for want of an index.
 *   UNTIL 12 DEC : holes 1, 2, 3 are called the toughest: A won 1 and 2, B won 3. A "wins" 2-1. WRONG: the winner flips.
 *
 * Rules of Golf: how a tie is decided is the Committee's announced method (Rule 3.2a(3)); a method that ranks holes
 * by stroke index cannot be applied to a card that has none, and the Committee's next announced step then governs.
 */

const A: HoleResult = "A";
const B: HoleResult = "B";
const H: HoleResult = "H";

const REAL_INDEX = [7, 15, 1, 11, 3, 17, 9, 13, 5, 8, 16, 2, 12, 4, 18, 10, 14, 6];
const ZERO_INDEX = new Array(18).fill(0);

// holes 1..18: A wins 1, 2, 5; B wins 3, 12, 18.
const HOLES: HoleResult[] = [A, A, B, H, A, H, H, H, H, H, H, B, H, H, H, H, H, B];
const CHAIN = ["toughest-3", "last-1"] as const;

describe("the fixture, by hand", () => {
  it("is a genuinely all-square match, and the real index puts SI 1, 2, 3 on holes 3, 12, 5", () => {
    expect(HOLES.filter((h) => h === A)).toHaveLength(3);
    expect(HOLES.filter((h) => h === B)).toHaveLength(3);
    expect([...REAL_INDEX].sort((x, y) => x - y)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect([REAL_INDEX.indexOf(1) + 1, REAL_INDEX.indexOf(2) + 1, REAL_INDEX.indexOf(3) + 1]).toEqual([3, 12, 5]);
  });
});

describe("toughest-N on a card with a real index (control)", () => {
  it("decides on the three hardest holes: B, 2-1", () => {
    const out = breakMatchTie(HOLES, REAL_INDEX, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
    expect(out.detail).toMatch(/2.1/);
  });
});

describe("toughest-N on a card with no index at all (control: an empty card is already skipped)", () => {
  it("moves on to the last hole: B, 1-0", () => {
    const out = breakMatchTie(HOLES, [], [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("last-1");
  });
});

describe("toughest-N on an all-zero index (how a card with no index is stored)", () => {
  it("the step cannot be applied, the chain moves to last-1, and B wins 1-0", () => {
    const out = breakMatchTie(HOLES, ZERO_INDEX, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("last-1");
  });

  it("the words say the toughest holes could not be found because the card has no stroke index", () => {
    const out = breakMatchTie(HOLES, ZERO_INDEX, [...CHAIN]);
    expect(out.detail).toMatch(/no stroke index/i);
  });

  it("toughest-1 alone, on no index, leaves the match halved (nothing separates it)", () => {
    const out = breakMatchTie(HOLES, ZERO_INDEX, ["toughest-1"]);
    expect(out.winner).toBeNull();
    expect(out.decidedBy).toBeNull();
  });
});

describe("the organizer is warned at SET-UP, not at the tie (Rounds & formats, beside the tie-break)", () => {
  const event = (index: number[]) => ({ course: "zz-links", city: "", customPars: JSON.stringify(new Array(18).fill(4)), customYards: "", customStrokeIndex: JSON.stringify(index) });
  it("names the step and the card's trouble where the chain asks for the toughest holes, and only there", () => {
    const why = toughestHolesUnknownIn({ holes: 18 }, event(ZERO_INDEX), null);
    expect(toughestStepNote(["toughest-3", "last-1"], why)).toMatch(/toughest holes will not be counted.*no stroke index/i);
    expect(toughestStepNote(["last-9", "last-1"], why)).toBe("");
  });
  it("CONTROLS: a real index warns of nothing, and neither does a round with no card yet", () => {
    expect(toughestHolesUnknownIn({ holes: 18 }, event(REAL_INDEX), null)).toBe("");
    expect(toughestHolesUnknownIn({ holes: 18 }, { course: "", city: "", customPars: "", customYards: "", customStrokeIndex: "" }, null)).toBe("");
  });
});
