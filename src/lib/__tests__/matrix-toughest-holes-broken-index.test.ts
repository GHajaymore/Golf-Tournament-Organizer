import { describe, it, expect } from "vitest";
import { breakMatchTie } from "@/lib/domain/match-tiebreak";
import type { HoleResult } from "@/lib/domain/types";

/**
 * TOUGHEST-N ON A DUPLICATED, GAPPY OR OUT-OF-RANGE STROKE INDEX (Golf Pro, 9 Dec 2026, rows 12 and 13, condition 1).
 *
 * Ruling: a stroke-index table with a value used twice, a value missing, or a value outside 1 to 18 is as
 * unusable as no table. The toughest-N step CANNOT be applied; the chain moves to its next
 * step, the words say why, and no order is invented. Condition 3: the chain still ends in a result.
 * Sister file (all-zero table): matrix-toughest-holes-no-index.test.ts.
 *
 * Why it matters: `holesForStep` in match-tiebreak.ts keeps any FINITE index and sorts. A duplicate is broken by
 * hole order (the stable sort), a 19 simply sorts last, and the same happens on nine holes. A repeated or
 * out-of-range value is ranked as if it were fine. Each invents an order of "hardest holes" that no committee announced.
 *
 * Rules of Golf: how a tie is decided is the Committee's announced method (Rule 3.2a(3)); a method that ranks holes
 * by stroke index cannot be applied to a card whose index cannot rank them, and the Committee's next announced step
 * then governs. A stroke index ranks holes 1 (hardest) to N, each once, by definition.
 *
 * THE MATCH, worked by hand, 18 holes. A wins holes 1, 2, 5. B wins holes 3, 12, 18. The rest are halved.
 * Three holes each: all square. Chain: toughest-3, then last-1.
 *   Right answer on a broken card: toughest-3 skipped; last-1 = hole 18, B's. B wins 1-0 on last-1.
 *
 * CELL 1, DUPLICATE: index by hole 1..18 =
 *     1 1 3 11 2 17 9 13 5 8 16 4 12 7 18 10 14 6
 *   Hole 1 and hole 2 are both SI 1; 15 is missing. (Values: 1 twice, 2..14 once, 16, 17, 18 once.)
 *   Today: sorted, the first three are hole 1 (1), hole 2 (1), hole 5 (2). A won all three: A wins 3-0. WRONG, flips.
 * CELL 2, OUT OF RANGE AND A GAP: the real table (7 15 1 11 3 17 9 13 5 8 16 2 12 4 18 10 14 6) with hole 1's 7
 *   turned into 19. 7 is missing and 19 is outside 1 to 18.
 *   Today: 19 sorts last, so the hardest three are SI 1, 2, 3 = holes 3, 12, 5: B 2, A 1. B wins 2-1 on toughest-3.
 *   Same winner as the real table, but a step the rules say cannot be applied "decided" it (decidedBy is wrong).
 * NINE HOLES (Golf Pro ruling, 9 Dec): nine DISTINCT values, each within 1 to 18, are usable and rank by relative
 *   order (lowest = hardest of the nine). Only a repeated value or one outside 1 to 18 is unusable.
 *   Match (9 holes): B wins 1, 2, 3; A wins 4, 5, 9; rest halved. All square. Chain toughest-3, last-1.
 * CELL 3, USABLE (green controls). Index by hole 1..9 = 16 10 12 18 14 11 15 13 17: lowest three are 10, 11, 12 =
 *   holes 2, 6, 3: B, halved, B. B wins 2-0 on toughest-3. Odds only, 7 1 5 17 13 9 15 11 3: lowest three are 1, 3, 5
 *   = holes 2, 9, 3: B, A, B. B wins 2-1 on toughest-3. And 4 1 3 9 7 5 8 6 2: SI 1, 2, 3 = holes 2, 9, 3, B 2-1.
 * CELL 4, UNUSABLE. Duplicate, 16 10 12 18 14 10 15 13 17 (10 twice, holes 2 and 6): today holes 2, 6, 3 give B 2-0.
 *   Out of range, 16 10 19 18 14 11 15 13 17 (19 on hole 3): today holes 2, 6, 8 give B 1-0.
 *   Right answer for both: toughest-3 skipped; last-1 = hole 9, A's. A wins 1-0.
 */

const A: HoleResult = "A";
const B: HoleResult = "B";
const H: HoleResult = "H";

const REAL_INDEX = [7, 15, 1, 11, 3, 17, 9, 13, 5, 8, 16, 2, 12, 4, 18, 10, 14, 6];
const DUPLICATE_INDEX = [1, 1, 3, 11, 2, 17, 9, 13, 5, 8, 16, 4, 12, 7, 18, 10, 14, 6];
const OUT_OF_RANGE_INDEX = [19, 15, 1, 11, 3, 17, 9, 13, 5, 8, 16, 2, 12, 4, 18, 10, 14, 6];

// holes 1..18: A wins 1, 2, 5; B wins 3, 12, 18.
const HOLES: HoleResult[] = [A, A, B, H, A, H, H, H, H, H, H, B, H, H, H, H, H, B];

// nine holes: B wins 1, 2, 3; A wins 4, 5, 9.
const HOLES_9: HoleResult[] = [B, B, B, A, A, H, H, H, A];
const REAL_INDEX_9 = [4, 1, 3, 9, 7, 5, 8, 6, 2];
const TEN_TO_EIGHTEEN_9 = [16, 10, 12, 18, 14, 11, 15, 13, 17];
const ODDS_9 = [7, 1, 5, 17, 13, 9, 15, 11, 3];
const DUPLICATE_9 = [16, 10, 12, 18, 14, 10, 15, 13, 17];
const OUT_OF_RANGE_9 = [16, 10, 19, 18, 14, 11, 15, 13, 17];

const CHAIN = ["toughest-3", "last-1"] as const;
const WHY = /stroke index/i;
const UNUSABLE = /(not usable|unusable|cannot|can't|could not|invalid)/i;

describe("the fixtures, by hand", () => {
  it("are all-square matches", () => {
    for (const h of [HOLES, HOLES_9]) {
      expect(h.filter((x) => x === A)).toHaveLength(3);
      expect(h.filter((x) => x === B)).toHaveLength(3);
    }
  });

  it("the real tables are each of 1..N once; the broken ones are not", () => {
    const sorted = (xs: number[]) => [...xs].sort((x, y) => x - y);
    expect(sorted(REAL_INDEX)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(sorted(REAL_INDEX_9)).toEqual(Array.from({ length: 9 }, (_, i) => i + 1));
    expect(new Set(DUPLICATE_INDEX).size).toBe(17); // 1 twice
    expect(DUPLICATE_INDEX).not.toContain(15); // the gap
    expect(OUT_OF_RANGE_INDEX).toContain(19);
    expect(OUT_OF_RANGE_INDEX).not.toContain(7);
    expect(Math.min(...TEN_TO_EIGHTEEN_9)).toBe(10);
  });
});

describe("controls: a real index decides on toughest-N (green today)", () => {
  it("18 holes: toughest 3 are holes 3, 12, 5; B wins 2-1", () => {
    const out = breakMatchTie(HOLES, REAL_INDEX, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
    expect(out.detail).toMatch(/2.1/);
  });

  it("9 holes, index 1 to 9: toughest 3 are holes 2, 9, 3; B wins 2-1", () => {
    const out = breakMatchTie(HOLES_9, REAL_INDEX_9, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
    expect(out.detail).toMatch(/2.1/);
  });
});

describe("condition 3: the chain still ends in a result (green today)", () => {
  it("a broken table and a match that every step leaves level ends honestly halved", () => {
    const level: HoleResult[] = new Array(18).fill(H);
    for (const idx of [DUPLICATE_INDEX, OUT_OF_RANGE_INDEX]) {
      const out = breakMatchTie(level, idx, [...CHAIN]);
      expect(out.winner).toBeNull();
      expect(out.decidedBy).toBeNull();
      expect(out.needsManualResult).toBe(false);
      expect(out.detail).toMatch(/all square/i);
    }
  });

  it("sudden death after a skipped step is still reached (nothing separates a halved card)", () => {
    const level: HoleResult[] = new Array(18).fill(H);
    const out = breakMatchTie(level, DUPLICATE_INDEX, ["toughest-3", "sudden-death"]);
    expect(out.decidedBy).toBe("sudden-death");
    expect(out.needsManualResult).toBe(true);
  });
});

describe("cell 1: a duplicated index (two holes both stroke index 1)", () => {
  it("CHARACTERISATION of main today: ties broken by hole order, A wins 3-0 on toughest-3", () => {
    const out = breakMatchTie(HOLES, DUPLICATE_INDEX, [...CHAIN]);
    expect(out.winner).toBe("A");
    expect(out.decidedBy).toBe("toughest-3");
  });

  // DEFECT: holesForStep keeps every finite value and sorts; the duplicate is settled by hole order, an invented order.
  it.fails("RIGHT ANSWER: toughest-3 is skipped, last-1 decides, B wins 1-0", () => {
    const out = breakMatchTie(HOLES, DUPLICATE_INDEX, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("last-1");
  });

  it.fails("RIGHT ANSWER: the words say the stroke index could not be used", () => {
    const out = breakMatchTie(HOLES, DUPLICATE_INDEX, [...CHAIN]);
    expect(out.detail).toMatch(WHY);
    expect(out.detail).toMatch(UNUSABLE);
  });

  it.fails("RIGHT ANSWER: toughest-3 alone on it leaves the match halved", () => {
    const out = breakMatchTie(HOLES, DUPLICATE_INDEX, ["toughest-3"]);
    expect(out.winner).toBeNull();
    expect(out.decidedBy).toBeNull();
  });
});

describe("cell 2: an index of 19 with 7 missing (out of range, and a gap)", () => {
  it("CHARACTERISATION of main today: 19 sorts last and toughest-3 decides, B 2-1", () => {
    const out = breakMatchTie(HOLES, OUT_OF_RANGE_INDEX, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
  });

  // DEFECT: same cause; the step the rules say cannot be applied is the one that decided.
  it.fails("RIGHT ANSWER: toughest-3 is skipped, and last-1 is what decides (B, 1-0)", () => {
    const out = breakMatchTie(HOLES, OUT_OF_RANGE_INDEX, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("last-1");
  });

  it.fails("RIGHT ANSWER: the words say the stroke index could not be used", () => {
    const out = breakMatchTie(HOLES, OUT_OF_RANGE_INDEX, [...CHAIN]);
    expect(out.detail).toMatch(WHY);
    expect(out.detail).toMatch(UNUSABLE);
  });

  it.fails("RIGHT ANSWER: toughest-3 alone on it leaves the match halved", () => {
    const out = breakMatchTie(HOLES, OUT_OF_RANGE_INDEX, ["toughest-3"]);
    expect(out.winner).toBeNull();
    expect(out.decidedBy).toBeNull();
  });
});

describe("cell 3: a nine-hole card whose nine values are distinct and within 1 to 18 is USABLE (Golf Pro, 9 Dec)", () => {
  // Nine distinct values rank nine holes with no ambiguity: lowest value = hardest of the nine.
  it("CONTROL, green today: 10 to 18 on nine holes ranks by relative order; B wins 2-0 on toughest-3", () => {
    const out = breakMatchTie(HOLES_9, TEN_TO_EIGHTEEN_9, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
    expect(out.detail).toMatch(/2.0/);
  });

  it("CONTROL, green today: odds only (7 1 5 17 13 9 15 11 3), toughest 3 are 1, 3, 5 = holes 2, 9, 3; B wins 2-1", () => {
    const out = breakMatchTie(HOLES_9, ODDS_9, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
    expect(out.detail).toMatch(/2.1/);
  });
});

describe("cell 4: a nine-hole card with a repeated or out-of-range value is unusable", () => {
  it("CHARACTERISATION of main today (duplicate 10, holes 2 and 6): B wins 2-0 on toughest-3", () => {
    const out = breakMatchTie(HOLES_9, DUPLICATE_9, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
  });

  // DEFECT: the repeated value is split by hole order. Right: toughest-3 skipped, last-1 = hole 9, A wins 1-0.
  it.fails("RIGHT ANSWER (duplicate): last-1 decides, A wins 1-0", () => {
    const out = breakMatchTie(HOLES_9, DUPLICATE_9, [...CHAIN]);
    expect(out.winner).toBe("A");
    expect(out.decidedBy).toBe("last-1");
  });

  it("CHARACTERISATION of main today (19 on hole 3): the lowest three are holes 2, 6, 8, B wins 1-0 on toughest-3", () => {
    const out = breakMatchTie(HOLES_9, OUT_OF_RANGE_9, [...CHAIN]);
    expect(out.winner).toBe("B");
    expect(out.decidedBy).toBe("toughest-3");
  });

  // DEFECT: 19 is outside 1 to 18 and is ranked anyway. Right: last-1 decides, A wins 1-0.
  it.fails("RIGHT ANSWER (19): last-1 decides, A wins 1-0", () => {
    const out = breakMatchTie(HOLES_9, OUT_OF_RANGE_9, [...CHAIN]);
    expect(out.winner).toBe("A");
    expect(out.decidedBy).toBe("last-1");
  });
});
