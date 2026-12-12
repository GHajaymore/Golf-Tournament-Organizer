import { describe, it, expect } from "vitest";
import {
  countbackBetween,
  countbackCardOn,
  countbackCompare,
  countbackStep,
  countbackStepWords,
  type CountbackCard,
} from "../domain/stroke-countback";
import { compareNight, type NightRow } from "../domain/week-basis";

/**
 * A MULTI-ROUND TIE IS COUNTED BACK ON THE LAST ROUND'S SCORE FIRST (row 12, 8 Dec 2026).
 *
 * The board hands the countback the LAST stroke round's card (`cbCard` in services/tournament.ts reads
 * `lastStrokeRound`). It went straight to that card's last 9, 6, 3 and 1, so a player three worse in the
 * final round won a 36-hole championship on its back nine.
 *
 * The order, from the R&A / USGA Committee Procedures, section 5A, "How Ties Will Be Decided", item
 * "Matching Scorecards" (read on randa.org, 8 Dec 2026): the best score for the LAST ROUND; if that is level,
 * or the competition was one round, the last 9, 6, 3 and the last hole of it. A handicap competition takes
 * off the handicap in proportion to the holes compared: all of it for the round, then 1/2, 1/3, 1/6, 1/18
 * (on nine holes: all of it, then 2/3, 1/3, 1/9). Stableford counts back on points, most wins.
 *
 * EVERY EXPECTATION IS WORKED BY HAND, below each card, by adding the holes on paper. Holes are par 4 unless
 * a figure says otherwise; a card is "fours with these holes changed", holes numbered from 1 as a scorecard
 * prints them. In a net card the stroke index runs with the hole number, so a playing handicap of 9 receives
 * one stroke on each of holes 1 to 9 (the hole-by-hole route); the fraction route never reads that.
 *
 * Only the LAST round's card reaches the countback; the first round is named in each comment so the 36-hole
 * totals can be checked level, never handed in.
 *
 * THE ROUND STEP BELONGS TO SEVERAL ROUNDS ONLY (9 Dec 2026, the QA gate on #1653). A one-round comparison (a
 * one-round board, a league night, a round's winners, the Modified Stableford table, a team side) is level on the
 * round's score by definition and starts at the last 9. Taking the step there anyway read the WHOLE card and called
 * a finished Stableford card with a pick-up "incomplete" (cells l and m).
 *
 * A STABLEFORD BLANK IS READ AS THE CALLER SAYS (`CountbackOn`, 9 Dec 2026, the second reads of #1653). With the
 * cards RETURNED it is a hole of ZERO points (Rule 21.1b: no score returned scores nothing) on every step, the round
 * and the steps inside it (cells m, n, p). With the cards OPEN it may be a hole not yet played, so a step holding one
 * is not read and the tie is shared for now (cells o, p). Cells g, m and n are finished cards: "points, cards returned".
 */

/** A card of `n` holes of `base`, with these holes (numbered from 1) changed. */
const holes = (n: number, over: Record<number, number | null> = {}, base = 4): (number | null)[] => {
  const h: (number | null)[] = Array.from({ length: n }, () => base);
  for (const [k, v] of Object.entries(over)) h[Number(k) - 1] = v;
  return h;
};

/** A gross/net/points card with one stroke on each of holes 1..playing (stroke index = hole number). */
const strokesCard = (gross: (number | null)[], playing: number) => ({
  gross,
  net: gross.map((g, i) => (g == null ? null : g - (i < playing ? 1 : 0))),
  points: [] as (number | null)[],
});

const grossCard = (id: string, g: (number | null)[]): CountbackCard => countbackCardOn(id, strokesCard(g, 0), "gross", "fractions");
const netCard = (id: string, g: (number | null)[], playing: number, how: "fractions" | "hole-by-hole" = "fractions"): CountbackCard =>
  countbackCardOn(id, strokesCard(g, playing), "net", how);
const pointsCard = (id: string, pts: (number | null)[]): CountbackCard =>
  countbackCardOn(id, { gross: [], net: [], points: pts }, "stableford", "fractions");

describe("(b) case 9: Ann 74 + 70 and Bea 71 + 73, level on 144 — the better last round wins", () => {
  // Round 2. Ann: 3s at 1-4 (front 32), 5s at 10 and 11 (back 38) = 70.
  //          Bea: 5s at 1-3 (front 39), 3s at 10 and 11 (back 34) = 73.
  // Round step: 70 v 73, Ann. Her last nine (38) is four worse than Bea's (34): the old ladder gave Bea.
  const ann = grossCard("ann", holes(18, { 1: 3, 2: 3, 3: 3, 4: 3, 10: 5, 11: 5 }));
  const bea = grossCard("bea", holes(18, { 1: 5, 2: 5, 3: 5, 10: 3, 11: 3 }));

  it("places Ann ahead on the last round, 70 to 73, before any nine is read", () => {
    const d = countbackBetween(ann, bea, 18, "several rounds", "strokes");
    expect(d.order).toBeLessThan(0);
    expect(d.decidedBy).toEqual({ holes: 18, a: 70, b: 73 });
    expect(d.incomplete).toBe(false);
  });

  it("reads the same from Bea's side, and through countbackStep", () => {
    expect(countbackBetween(bea, ann, 18, "several rounds", "strokes").order).toBeGreaterThan(0);
    expect(countbackStep(ann, bea, 18, "several rounds", "strokes")).toEqual({ holes: 18, compare: -3 });
  });

  it("the same two cards as ONE round's (countbackCompare, or 'one round') go to the last nine: Bea, 34 to 38", () => {
    // Were these the whole competition, 70 and 73 would not be level and no countback would be asked; the cell
    // pins only that a one-round comparison never takes the round step.
    expect(countbackCompare(ann, bea, 18, "strokes")).toBeGreaterThan(0);
    expect(countbackBetween(ann, bea, 18, "one round", "strokes").decidedBy).toEqual({ holes: 9, a: 38, b: 34 });
    expect(countbackStep(ann, bea, 18, "one round", "strokes")).toEqual({ holes: 9, compare: 4 });
  });

  it("words the step as the last round, never as 18 holes", () => {
    expect(countbackStepWords(18, 18)).toBe("last round");
    expect(countbackStepWords(9, 9)).toBe("last round");
    // The steps inside the round keep their words.
    expect(countbackStepWords(9, 18)).toBe("back 9");
    expect(countbackStepWords(6, 18)).toBe("last 6");
    expect(countbackStepWords(6, 9)).toBe("last 6");
    expect(countbackStepWords(1, 18)).toBe("last hole");
  });
});

describe("(c) level on the last round too: the last 9, 6, 3, 1 decide, as before", () => {
  it("72 + 72 v 72 + 72, Ann better over the last nine (35 to 36)", () => {
    // Ann: a 5 at the 1st, a 3 at the 18th = 72; back nine 35. Bea: all fours, 72; back nine 36.
    const d = countbackBetween(grossCard("ann", holes(18, { 1: 5, 18: 3 })), grossCard("bea", holes(18)), 18, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 9, a: 35, b: 36 });
    expect(d.order).toBeLessThan(0);
  });

  it("level over the last nine as well, Ann better over the last six (23 to 24)", () => {
    // Ann: a 5 at the 10th, a 3 at the 18th = 72; back nine 36; last six (13-18) 23. Bea 24.
    const d = countbackBetween(grossCard("ann", holes(18, { 10: 5, 18: 3 })), grossCard("bea", holes(18)), 18, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 6, a: 23, b: 24 });
    expect(d.levelOn).toEqual([9]);
  });
});

describe("(d) level at every step: the place is shared", () => {
  it("two identical last rounds give order 0, nothing decided, nothing incomplete", () => {
    const d = countbackBetween(grossCard("ann", holes(18, { 2: 5, 5: 3 })), grossCard("bea", holes(18, { 2: 5, 5: 3 })), 18, "several rounds", "strokes");
    expect(d).toEqual({ order: 0, decidedBy: null, levelOn: [9, 6, 3, 1], incomplete: false });
  });
});

describe("(e) net by fractions: the round takes off the WHOLE playing handicap", () => {
  // Round 2. Ann, playing 14: 5s at 1-13 = 85 gross, net 85 - 14 = 71; back nine 5s at 10-13 = 40.
  //          Bea, playing 9:  5s at 1-9  = 81 gross, net 81 - 9  = 72; back nine 36.
  // (Round 1, not handed in: Ann net 73, Bea net 72, so both are on 144 net.)
  // Round step, net: 71 v 72, Ann.
  // Old ladder, last nine: Ann 40 - 14/2 = 33; Bea 36 - 9/2 = 31.5. Bea — the wrong winner.
  const annG = holes(18, Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i + 1, 5])));
  const beaG = holes(18, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 1, 5])));

  it("places Ann ahead on her last-round net, 71 to 72", () => {
    const d = countbackBetween(netCard("ann", annG, 14), netCard("bea", beaG, 9), 18, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 18, a: 71, b: 72 });
    expect(d.order).toBeLessThan(0);
  });

  it("the same two cards counted back on GROSS give Bea, 81 to 85: the basis decides who had the better round", () => {
    const d = countbackBetween(grossCard("ann", annG), grossCard("bea", beaG), 18, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 18, a: 85, b: 81 });
    expect(d.order).toBeGreaterThan(0);
  });

  it("level on last-round net, the last nine takes off HALF, unrounded: 41 - 4.5 = 36.5 against 43 - 7 = 36", () => {
    // Ann, playing 9: 5s at 1-4 and 10-14 = 81, net 72; back nine 41.
    // Bea, playing 14: 5s at 1-7 and 10-16 = 86, net 72; back nine 43.
    const ann = holes(18, { 1: 5, 2: 5, 3: 5, 4: 5, 10: 5, 11: 5, 12: 5, 13: 5, 14: 5 });
    const bea = holes(18, { 1: 5, 2: 5, 3: 5, 4: 5, 5: 5, 6: 5, 7: 5, 10: 5, 11: 5, 12: 5, 13: 5, 14: 5, 15: 5, 16: 5 });
    const d = countbackBetween(netCard("ann", ann, 9), netCard("bea", bea, 14), 18, "several rounds", "strokes");
    expect(d.levelOn).toEqual([]);
    expect(d.decidedBy).toEqual({ holes: 9, a: 36.5, b: 36 });
    expect(d.order).toBeGreaterThan(0);
  });
});

describe("(f) net hole by hole (an event created before 9 Nov): the round step is the sum of the net holes", () => {
  it("Ann's net holes add to 71 and Bea's to 72", () => {
    // The (e) cards. Ann receives one on 1-14: 85 - 14 = 71. Bea one on 1-9: 81 - 9 = 72.
    const annG = holes(18, Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i + 1, 5])));
    const beaG = holes(18, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 1, 5])));
    const d = countbackBetween(netCard("ann", annG, 14, "hole-by-hole"), netCard("bea", beaG, 9, "hole-by-hole"), 18, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 18, a: 71, b: 72 });
  });
});

describe("(g) Stableford: the MORE last-round points win, then the last 9, 6, 3, 1", () => {
  it("Stableford: Ann 38 points to Bea's 36, though Bea's back nine (18) beats Ann's (16)", () => {
    // Ann: 3 points at 1-4 (front 22), 1 point at 10 and 11 (back 16) = 38. Bea: 2 a hole, 36.
    const d = countbackBetween(pointsCard("ann", holes(18, { 1: 3, 2: 3, 3: 3, 4: 3, 10: 1, 11: 1 }, 2)), pointsCard("bea", holes(18, {}, 2)), 18, "several rounds", "points, cards returned");
    expect(d.decidedBy).toEqual({ holes: 18, a: 38, b: 36 });
    expect(d.order).toBeLessThan(0);
  });

  it("Modified Stableford, negative holes counted as they stand: Ann +2 to Bea -1", () => {
    // Modified: birdie 2, par 0, bogey -1, double -3.
    // Ann: birdies at 1 and 2 (+4), bogeys at 10 and 11 (-2) = +2; back nine -2.
    // Bea: a double at the 3rd (-3), a birdie at the 12th (+2) = -1; back nine +2.
    const d = countbackBetween(pointsCard("ann", holes(18, { 1: 2, 2: 2, 10: -1, 11: -1 }, 0)), pointsCard("bea", holes(18, { 3: -3, 12: 2 }, 0)), 18, "several rounds", "points, cards returned");
    expect(d.decidedBy).toEqual({ holes: 18, a: 2, b: -1 });
    expect(d.order).toBeLessThan(0);
  });

  it("Stableford level on the round: the back nine decides, most wins", () => {
    // Ann: 1 point at the 1st, 3 at the 18th = 36; back nine 19. Bea: 36; back nine 18.
    const d = countbackBetween(pointsCard("ann", holes(18, { 1: 1, 18: 3 }, 2)), pointsCard("bea", holes(18, {}, 2)), 18, "several rounds", "points, cards returned");
    expect(d.decidedBy).toEqual({ holes: 9, a: 19, b: 18 });
    expect(d.order).toBeLessThan(0);
  });
});

describe("(h) nine-hole rounds: the round is the nine, then the last 6, 3, 1", () => {
  it("Ann 35 to Bea 36 over the nine, though Bea's last six (24) beats Ann's (25)", () => {
    // Ann: 3s at 1 and 2, a 5 at the 9th = 35; last six (4-9) 25. Bea: all fours, 36; last six 24.
    const d = countbackBetween(grossCard("ann", holes(9, { 1: 3, 2: 3, 9: 5 })), grossCard("bea", holes(9)), 9, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 9, a: 35, b: 36 });
    expect(countbackStepWords(d.decidedBy!.holes, 9)).toBe("last round");
  });

  it("net, level on the nine: the last six takes off two thirds, 27 - 4 = 23 against 24 - 2 = 22", () => {
    // Ann, playing 6: 5s at 1-6 = 42, net 36; last six (4-9) 27. Bea, playing 3: 5s at 1-3 = 39, net 36; last six 24.
    const d = countbackBetween(netCard("ann", holes(9, { 1: 5, 2: 5, 3: 5, 4: 5, 5: 5, 6: 5 }), 6), netCard("bea", holes(9, { 1: 5, 2: 5, 3: 5 }), 3), 9, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 6, a: 23, b: 22 });
    expect(d.order).toBeGreaterThan(0);
  });
});

describe("(i) a last-round card not complete: not counted back, never placed behind", () => {
  it("a blank on the 18th: order 0, incomplete", () => {
    expect(countbackBetween(grossCard("ann", holes(18, { 18: null })), grossCard("bea", holes(18, { 1: 3 })), 18, "several rounds", "strokes")).toEqual({
      order: 0,
      decidedBy: null,
      levelOn: [],
      incomplete: true,
    });
  });

  it("a blank on the 3rd of a STROKE card, several rounds: the round cannot be added, so its back nine is not read either", () => {
    // Bea's back nine (35) is better, but Ann's round is not a whole round (Rule 3.3c: every hole is holed out),
    // so the last round's score, the first step, cannot be compared.
    const d = countbackBetween(grossCard("ann", holes(18, { 3: null })), grossCard("bea", holes(18, { 18: 3 })), 18, "several rounds", "strokes");
    expect(d).toEqual({ order: 0, decidedBy: null, levelOn: [], incomplete: true });
  });

  it("the same cards in ONE round (a live shotgun tie): the back nine is whole and decides, Bea 35 to 36", () => {
    // Ann's back nine: nine 4s = 36. Bea's: eight 4s and a 3 at the 18th = 35. The blank on the 3rd is not in it.
    const d = countbackBetween(grossCard("ann", holes(18, { 3: null })), grossCard("bea", holes(18, { 18: 3 })), 18, "one round", "strokes");
    expect(d).toEqual({ order: 1, decidedBy: { holes: 9, a: 36, b: 35 }, levelOn: [], incomplete: false });
  });
});

/**
 * THE GOLF PRO'S CASE 8 (#1647's ELIGIBLE_POINTS), ONE ROUND OF STABLEFORD, worked from the cards:
 *   Cy  picked up at 1-4 (blank), 3 points at 5-12, 2 points at 13-18: 0 + 8 x 3 + 6 x 2 = 24 + 12 = 36.
 *   Dee 2 points at every hole: 18 x 2 = 36. Level.
 *   Back nine (10-18): Cy 3 + 3 + 3 + 6 x 2 = 21; Dee 9 x 2 = 18. Cy wins on the back nine, most points.
 * A blank on the front nine is not in the back nine, so nothing is incomplete.
 */
const CY: (number | null)[] = [null, null, null, null, 3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2];
const DEE: (number | null)[] = Array.from({ length: 18 }, () => 2);

describe("(l) one round of Stableford with a pick-up on the front nine: decided on the back nine, 21 to 18", () => {
  it("countbackBetween, one round: Cy ahead on the back nine, nothing incomplete", () => {
    const d = countbackBetween(pointsCard("cy", CY), pointsCard("dee", DEE), 18, "one round", "points, cards open");
    expect(d).toEqual({ order: -3, decidedBy: { holes: 9, a: 21, b: 18 }, levelOn: [], incomplete: false });
  });

  it("countbackCompare (round winners, a team side) and countbackStep say the same", () => {
    expect(countbackCompare(pointsCard("cy", CY), pointsCard("dee", DEE), 18, "points, cards open")).toBeLessThan(0);
    expect(countbackStep(pointsCard("cy", CY), pointsCard("dee", DEE), 18, "one round", "points, cards open")).toEqual({ holes: 9, compare: -3 });
  });

  it("a league night (compareNight, stableford): Cy first", () => {
    const row = (pts: (number | null)[], id: string): NightRow => ({
      gross: 0,
      net: 0,
      points: pts.reduce<number>((s, p) => s + (p ?? 0), 0),
      countback: pointsCard(id, pts),
    });
    expect(compareNight("stableford", 18, row(CY, "cy"), row(DEE, "dee"), { modified: false, returned: false, rules: "corrected" })).toBeLessThan(0);
    expect(compareNight("stableford", 18, row(DEE, "dee"), row(CY, "cy"), { modified: false, returned: false, rules: "corrected" })).toBeGreaterThan(0);
  });

  it("the Modified Stableford table's comparison (its card's own points, a pick-up null): Cy on the back nine, +4 to 0", () => {
    // Modified: birdie +2, par 0, bogey -1. Cy picked up at 1-4 (the table adds nothing for them), bogeys at 5-8
    // (-4), birdies at 10 and 11 (+4): total 0; back nine +4. Dee pars everywhere: 0; back nine 0. Level on 0.
    const cy = [null, null, null, null, -1, -1, -1, -1, 0, 2, 2, 0, 0, 0, 0, 0, 0, 0];
    const dee = Array.from({ length: 18 }, () => 0);
    expect(cy.reduce<number>((s, p) => s + (p ?? 0), 0)).toBe(0);
    // As points-standings.ts asks it: the card's points, the round's holes, most wins.
    expect(countbackCompare({ playerId: "cy", total: 0, holes: cy }, { playerId: "dee", total: 0, holes: dee }, 18, "points, cards open")).toBeLessThan(0);
  });

  it("a team Stableford side with a hole nobody holed out (teams.ts: null): decided on the back nine", () => {
    // Side A: nobody scored at the 2nd (null), 3 points at the 1st and 3rd, 2 elsewhere, 3 at the 18th:
    // 3 + 0 + 3 + 14 x 2 + 3 = 37; back nine 8 x 2 + 3 = 19. Side B: 2 a hole and a 3 at the 4th = 37; back nine 18.
    const a = holes(18, { 1: 3, 2: null, 3: 3, 18: 3 }, 2);
    const b = holes(18, { 4: 3 }, 2);
    expect([a, b].map((h) => h.reduce<number>((s, p) => s + (p ?? 0), 0))).toEqual([37, 37]);
    expect(countbackCompare({ playerId: "A", total: 0, holes: a }, { playerId: "B", total: 0, holes: b }, 18, "points, cards open")).toBeLessThan(0);
  });
});

describe("(m) several rounds of Stableford, a pick-up in the last round: the blank is 0 points (Rule 21.1b)", () => {
  it("last round Cy 36 (four blanks) against Dee 34: Cy on the last round", () => {
    // Dee: 1 point at the 1st and 2nd, 2 elsewhere: 2 + 16 x 2 = 34. (Round 1, not handed in: Cy 34, Dee 36.)
    const dee34 = holes(18, { 1: 1, 2: 1 }, 2);
    const d = countbackBetween(pointsCard("cy", CY), pointsCard("dee", dee34), 18, "several rounds", "points, cards returned");
    expect(d).toEqual({ order: -2, decidedBy: { holes: 18, a: 36, b: 34 }, levelOn: [], incomplete: false });
  });

  it("last round Cy 36 (four blanks) against Eve 38: Eve on the last round, the blanks counted, not refused", () => {
    // Eve: 3 points at the 1st and 2nd, 2 elsewhere: 6 + 16 x 2 = 38. Her back nine (18) is worse than Cy's (21).
    const eve = holes(18, { 1: 3, 2: 3 }, 2);
    const d = countbackBetween(pointsCard("cy", CY), pointsCard("eve", eve), 18, "several rounds", "points, cards returned");
    expect(d).toEqual({ order: 2, decidedBy: { holes: 18, a: 36, b: 38 }, levelOn: [], incomplete: false });
  });

  it("level on the last round too (36 to 36): the back nine decides, Cy 21 to 18", () => {
    const d = countbackBetween(pointsCard("cy", CY), pointsCard("dee", DEE), 18, "several rounds", "points, cards returned");
    expect(d).toEqual({ order: -3, decidedBy: { holes: 9, a: 21, b: 18 }, levelOn: [], incomplete: false });
  });
});

describe("(n) the blank rule is the basis's: zero points on points, no round on strokes", () => {
  it("a STROKE card with a front-nine blank, several rounds: incomplete, as a short stroke card always was", () => {
    // Ann: no score at the 1st-4th, 4s after (56 over 14 holes); Bea: all 4s, 72. Not a round's score.
    const d = countbackBetween(grossCard("ann", holes(18, { 1: null, 2: null, 3: null, 4: null })), grossCard("bea", holes(18)), 18, "several rounds", "strokes");
    expect(d.incomplete).toBe(true);
    expect(d.order).toBe(0);
  });

  it("a points card SHORTER than the round (or the empty card kept for two cards in one round): still incomplete", () => {
    expect(countbackBetween(pointsCard("cy", []), pointsCard("dee", DEE), 18, "several rounds", "points, cards returned").incomplete).toBe(true);
    expect(countbackBetween(pointsCard("cy", CY.slice(4)), pointsCard("dee", DEE), 18, "several rounds", "points, cards returned").incomplete).toBe(true);
  });
});

describe("(j) one-round events keep their answer: the round step is level by definition", () => {
  it("a side's card (teams.ts hands countbackCompare its holes): level on 70, split on the back nine", () => {
    // Side A: 3s at 1 and 2 = 70; back nine 36. Side B: 3s at 1 and 18 = 70; back nine 35. B.
    expect(countbackCompare({ playerId: "A", total: 0, holes: holes(18, { 1: 3, 2: 3 }) }, { playerId: "B", total: 0, holes: holes(18, { 1: 3, 18: 3 }) }, 18, "strokes")).toBeGreaterThan(0);
  });

  it("a league night (compareNight): level on net 72, split on the back nine by fractions", () => {
    // Ann, playing 10: 5s at 1-10 = 82, net 72; back nine 37 - 5 = 32. Bea, playing 0: 72; back nine 36. Ann.
    const annG = holes(18, Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, 5])));
    const row = (g: (number | null)[], playing: number, id: string): NightRow => ({
      gross: (g as number[]).reduce((a, b) => a + b, 0),
      net: (g as number[]).reduce((a, b) => a + b, 0) - playing,
      points: 0,
      countback: netCard(id, g, playing),
    });
    expect(compareNight("net", 18, row(annG, 10, "ann"), row(holes(18), 0, "bea"), { modified: false, returned: false, rules: "corrected" })).toBeLessThan(0);
  });
});

describe("a round of no holes compares nothing", () => {
  it("two net cards with different handicaps over 0 holes are level, not split on the handicap alone", () => {
    expect(countbackBetween(netCard("ann", [], 9), { ...netCard("bea", [], 0), fractionOf: 14 }, 0, "several rounds", "strokes")).toEqual({
      order: 0,
      decidedBy: null,
      levelOn: [],
      incomplete: false,
    });
  });
});

describe("(k) a cut after 36 holes of 54: the card counted back is round 2's, the last played", () => {
  it("level at the line on 148, the better round 2 goes through", () => {
    // Round 1, not handed in: Cat 76, Dan 72. Round 2: Cat 72 (all fours), Dan 76 (5s at 1-4). Both 148.
    // Round 3 has no card yet, so round 2 is the last round: Cat 72 to Dan 76. Dan's back nine (36) is the same as Cat's.
    const d = countbackBetween(grossCard("cat", holes(18)), grossCard("dan", holes(18, { 1: 5, 2: 5, 3: 5, 4: 5 })), 18, "several rounds", "strokes");
    expect(d.decidedBy).toEqual({ holes: 18, a: 72, b: 76 });
  });
});

/**
 * (o) A LIVE MULTI-ROUND STABLEFORD TIE IS NOT DECIDED WHILE A PLAYER IS STILL OUT (9 Dec 2026, QA's re-gate of #1653).
 *
 * The board ranks a round in flight on points less what a level round scores over the holes played, so a player
 * through 9 on 18 points and a finished player on 36 can be level. Pat's holes 10-18 are blank because nobody has
 * played them, and `stroke-agg.ts` stores that blank exactly as it stores a pick-up. Nothing on the card can tell
 * the two apart; the round's state can. While the cards are open a step holding a blank is not read: the place is
 * shared for now. Only once they are returned is a blank a pick-up worth 0 (Rule 21.1b).
 */
describe("(o) a live several-round Stableford tie: a player still out shares the place; the blanks count only when returned", () => {
  const QUINN = holes(18, {}, 2); // finished: 18 x 2 = 36, back nine 18.

  it("Pat through 9 (2 a hole, 10-18 not played) against Quinn's finished 36, cards open: shared, incomplete", () => {
    const pat = holes(18, { 10: null, 11: null, 12: null, 13: null, 14: null, 15: null, 16: null, 17: null, 18: null }, 2);
    const d = countbackBetween(pointsCard("pat", pat), pointsCard("quinn", QUINN), 18, "several rounds", "points, cards open");
    expect(d).toEqual({ order: 0, decidedBy: null, levelOn: [], incomplete: true });
    // From Quinn's side as well: nobody is placed on a round half played.
    expect(countbackBetween(pointsCard("quinn", QUINN), pointsCard("pat", pat), 18, "several rounds", "points, cards open").order).toBe(0);
  });

  it("a shotgun player out on the 10th, holes 1-9 still to play, cards open: shared, incomplete", () => {
    const pat = holes(18, { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null, 8: null, 9: null }, 2);
    const d = countbackBetween(pointsCard("pat", pat), pointsCard("quinn", QUINN), 18, "several rounds", "points, cards open");
    expect(d).toEqual({ order: 0, decidedBy: null, levelOn: [], incomplete: true });
  });

  it("(o') the same blanks on a RETURNED card are zero points and decide: Quinn on the last round, 36 to 18", () => {
    // Pat: 9 holes of 2 and nine blanks returned as no score = 18 + 0 = 18. Quinn 36.
    const pat = holes(18, { 10: null, 11: null, 12: null, 13: null, 14: null, 15: null, 16: null, 17: null, 18: null }, 2);
    const d = countbackBetween(pointsCard("pat", pat), pointsCard("quinn", QUINN), 18, "several rounds", "points, cards returned");
    expect(d).toEqual({ order: 18, decidedBy: { holes: 18, a: 18, b: 36 }, levelOn: [], incomplete: false });
  });
});

/**
 * (p) THE GOLF PRO'S CASE 2: A PICK-UP ON THE 17TH OF A RETURNED CARD COUNTS 0 INSIDE THE ROUND TOO (9 Dec 2026).
 *
 * Worked hole by hole, Stableford, 2 points a hole unless stated:
 *   Pat   3 at the 1st, 3 at the 10th, NO SCORE at the 17th (picked up), 2 at the other fifteen:
 *         3 + 3 + 0 + 15 x 2 = 36.  Back nine (10-18): 3 + 6 x 2 (11-16) + 0 + 2 (18th) = 17.
 *   Quinn 2 at every hole: 36.      Back nine: 9 x 2 = 18.
 * Level on the round (36 to 36). Rule 21.1b(1): a hole not holed out scores 0 points, and 21.1b(2) lets the card
 * show no score for it, so the 17th is a 0 in the back nine as much as in the round. Quinn 18 to 17: Quinn 1st,
 * Pat 2nd. It was shared, because the steps inside the round refused a blank the round step had just added as 0.
 * Until the cards are returned the blank cannot be told from a hole still to play, so it is shared for now.
 */
describe("(p) case 2: a returned pick-up on the 17th, level on the round: Quinn on the back nine, 18 to 17", () => {
  const PAT = holes(18, { 1: 3, 10: 3, 17: null }, 2);
  const QUINN = holes(18, {}, 2);

  it("the cards add up as worked: 36 each, back nines 17 and 18", () => {
    const add = (h: (number | null)[]) => h.reduce<number>((s, p) => s + (p ?? 0), 0);
    expect([add(PAT), add(QUINN)]).toEqual([36, 36]);
    expect([add(PAT.slice(9)), add(QUINN.slice(9))]).toEqual([17, 18]);
  });

  it("several rounds, cards returned: level on the round, Quinn on the back nine", () => {
    const d = countbackBetween(pointsCard("pat", PAT), pointsCard("quinn", QUINN), 18, "several rounds", "points, cards returned");
    expect(d).toEqual({ order: 1, decidedBy: { holes: 9, a: 17, b: 18 }, levelOn: [], incomplete: false });
    expect(countbackStepWords(d.decidedBy!.holes, 18)).toBe("back 9");
  });

  it("one round, cards returned: the same back nine decides it", () => {
    const d = countbackBetween(pointsCard("pat", PAT), pointsCard("quinn", QUINN), 18, "one round", "points, cards returned");
    expect(d).toEqual({ order: 1, decidedBy: { holes: 9, a: 17, b: 18 }, levelOn: [], incomplete: false });
  });

  it("the one-round readers beside the board say the same: countbackCompare and a league night (compareNight)", () => {
    expect(countbackCompare(pointsCard("pat", PAT), pointsCard("quinn", QUINN), 18, "points, cards returned")).toBeGreaterThan(0);
    const row = (pts: (number | null)[], id: string): NightRow => ({
      gross: 0,
      net: 0,
      points: pts.reduce<number>((s, p) => s + (p ?? 0), 0),
      countback: pointsCard(id, pts),
    });
    // Closed: Quinn first. Open: level, shared. Modified, closed: still open, so level (a blank is not 0 there).
    expect(compareNight("stableford", 18, row(PAT, "pat"), row(QUINN, "quinn"), { modified: false, returned: true, rules: "corrected" })).toBeGreaterThan(0);
    expect(compareNight("stableford", 18, row(PAT, "pat"), row(QUINN, "quinn"), { modified: false, returned: false, rules: "corrected" })).toBe(0);
    expect(compareNight("stableford", 18, row(PAT, "pat"), row(QUINN, "quinn"), { modified: true, returned: true, rules: "corrected" })).toBe(0);
  });

  it("cards still open (the round not closed): shared for now, both kinds of comparison", () => {
    for (const rounds of ["several rounds", "one round"] as const) {
      const d = countbackBetween(pointsCard("pat", PAT), pointsCard("quinn", QUINN), 18, rounds, "points, cards open");
      expect(d, rounds).toEqual({ order: 0, decidedBy: null, levelOn: [], incomplete: true });
    }
  });
});
