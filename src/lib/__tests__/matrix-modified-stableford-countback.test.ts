import { describe, it, expect } from "vitest";
import { aggregateStroke } from "../domain/stroke-agg";
import { allocationHoles, holeStrokesReceived, modifiedStablefordForHole, stablefordPointsForHole } from "../domain/stroke";
import {
  NET_COUNTBACK_FRACTIONS_FROM,
  countbackBetween,
  countbackCardOn,
  netCountbackMethodFor,
  type NetCountbackMethod,
} from "../domain/stroke-countback";
import { stablefordTableFor } from "../formats";

/**
 * MODIFIED STABLEFORD x COUNTBACK, GROSS AND NET (foundation row FU9).
 *
 * Modified Stableford is the one board where a hole's value goes NEGATIVE and the higher total wins, so a countback
 * read the strokes way round (lower wins) or on strokes instead of points reorders a board without any figure on it
 * looking wrong. Every expectation below is worked by hand, never read off the engine:
 *
 *   The scale  the format's published table, the one the app prints (`modifiedStablefordForHole`'s docstring):
 *              albatross 8, eagle 5, birdie 2, par 0, bogey -1, double bogey OR WORSE -3, against par net of the
 *              strokes received there. So a triple bogey is -3 exactly like a double.
 *   Countback  Committee Procedures 5A(6), "matching the cards": the last 9, then 6, then 3, then the last hole
 *              (a nine-hole round starts at the last 6). Where the stroke table is used (Stableford, par/bogey,
 *              four-ball) the handicap strokes are taken "as they were applied", so a points competition counts back
 *              its per-hole POINTS and the fraction method (1/2, 1/3, 1/6, 1/18 of the handicap) never applies to it.
 *              That is why both net countback methods, either side of NET_COUNTBACK_FRACTIONS_FROM, must give the
 *              same answer here.
 *   Direction  points: more is better (Rule 21.1: the most points wins).
 *
 * The cards are written as the score against par (net of strokes for the net cells) on the holes that are not par,
 * 1-based; the gross is built from a HAND-LISTED stroke table, not from `holeStrokesReceived`, so a wrong allocation
 * puts the points on the wrong holes and the hand-worked figures fail.
 */

// An eighteen-hole card: par 36 out, 36 in; every stroke index once.
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 5, 4, 4, 4, 3, 5, 4];
const SI = [7, 15, 17, 1, 11, 3, 13, 9, 5, 8, 18, 2, 16, 4, 10, 14, 6, 12];
const STAGE = "zz-fu9-round";

/**
 * The strokes each net player receives, listed by hand from the stroke index (Rules of Handicapping 6.2).
 *
 * Playing handicap 9, worked from a decimal index: Handicap Index 7.6, Slope 131, Course Rating 72.4, par 72 gives a
 * course handicap of 7.6 x 131/113 + 0.4 = 9.2106; the 95% individual allowance makes 8.750, rounded once to 9.
 * Strokes on SI 1-9: holes 1 (7), 4 (1), 6 (3), 8 (9), 9 (5), 10 (8), 12 (2), 14 (4), 17 (6) - five out, four in.
 *
 * Playing handicap 21: Handicap Index 18.6 on the same tees is 18.6 x 131/113 + 0.4 = 21.9628, x 0.95 = 20.865,
 * rounded once to 21. One stroke on every hole and a second on SI 1, 2, 3: holes 4, 12 and 6.
 */
const STROKES: Record<number, number[]> = {
  0: Array.from({ length: 18 }, () => 0),
  9: [1, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 0, 1, 0],
  21: [1, 1, 1, 2, 1, 2, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1],
};

/** A card from its scores against par (net of the hand-listed strokes); `null` marks a hole with no score. */
function card(handicap: number, diffs: Record<number, number | null>, holes = 18): (number | null)[] {
  return Array.from({ length: holes }, (_, i) => {
    const d = diffs[i + 1];
    if (d === null) return null;
    return PARS[i] + (d ?? 0) + STROKES[handicap][i];
  });
}

/** Per-hole points worked by hand: the listed holes, every other hole a (net) par, 0. */
function points(worked: Record<number, number>, holes = 18): number[] {
  return Array.from({ length: holes }, (_, i) => worked[i + 1] ?? 0);
}

type Player = { id: string; handicap: number; strokes: (number | null)[] };

// The front nine played as a nine-hole round: its own index, 1-9 in the order of the eighteen's odd indexes.
const NINE_SI = [4, 8, 9, 1, 6, 2, 7, 5, 3];

/** The board's own path: `aggregateStroke` on the Modified Stableford table, exactly as `loadEventState` wires it. */
function board(players: Player[], holes = 18) {
  const handicaps = new Map(players.map((p) => [p.id, p.handicap]));
  return aggregateStroke(
    players.map((p) => ({ playerId: p.id, stageId: STAGE, strokes: p.strokes })),
    {
      courseFor: () => ({ pars: PARS.slice(0, holes), holeDifficulty: holes === 9 ? NINE_SI : SI }),
      handicapFor: (id) => handicaps.get(id) ?? 0,
      holeStrokesReceived,
      stablefordPointsForHole: stablefordTableFor(() => "Modified Stableford", stablefordPointsForHole, modifiedStablefordForHole),
      allocationHoles,
    },
  );
}

/** Count back two players exactly as the leaderboard does: the round's card on the "stableford" basis, most wins. */
function countback(a: Player, b: Player, method: NetCountbackMethod, holes = 18) {
  const agg = board([a, b], holes);
  const cardOf = (p: Player) => countbackCardOn(p.id, agg.get(p.id)!.holesByStage.get(STAGE), "stableford", method);
  return {
    agg,
    cardA: cardOf(a),
    cardB: cardOf(b),
    decision: countbackBetween(cardOf(a), cardOf(b), holes, true),
  };
}

const METHODS: NetCountbackMethod[] = [
  // The day before the fraction method came in, and the moment it did.
  netCountbackMethodFor(new Date(NET_COUNTBACK_FRACTIONS_FROM.getTime() - 1000)),
  netCountbackMethodFor(NET_COUNTBACK_FRACTIONS_FROM),
];

/**
 * THE LADDER, one split per step. Each pair is LEVEL on total points and parts at exactly one step.
 * `a` and `b` are scores against par; `pa` / `pb` the points worked by hand from the scale; `decided` the step that
 * parts them with each card's points over it, and who is ahead.
 */
type Rung = {
  step: string;
  a: Record<number, number>;
  b: Record<number, number>;
  pa: Record<number, number>;
  pb: Record<number, number>;
  total: number;
  decided: { holes: number; a: number; b: number };
  ahead: "a" | "b";
};
const LADDER: Rung[] = [
  {
    step: "the last nine",
    // A: birdie 1st (+2), bogey 18th (-1) = 1; last nine -1.  B: bogey 2nd (-1), birdie 10th (+2) = 1; last nine 2.
    a: { 1: -1, 18: 1 },
    b: { 2: 1, 10: -1 },
    pa: { 1: 2, 18: -1 },
    pb: { 2: -1, 10: 2 },
    total: 1,
    decided: { holes: 9, a: -1, b: 2 },
    ahead: "b",
  },
  {
    step: "the last six",
    // A: birdie 10th (+2), double bogey 13th (-3) = -1.  B: bogey 11th (-1) = -1. Last nine -1 each.
    // Last six (13-18): A -3, B 0. B is ahead; the strokes way round would hand it to A.
    a: { 10: -1, 13: 2 },
    b: { 11: 1 },
    pa: { 10: 2, 13: -3 },
    pb: { 11: -1 },
    total: -1,
    decided: { holes: 6, a: -3, b: 0 },
    ahead: "b",
  },
  {
    step: "the last three",
    // A: bogey 13th (-1), birdie 16th (+2) = 1.  B: birdie 14th (+2), bogey 17th (-1) = 1.
    // Last nine 1 each, last six 1 each; last three (16-18): A 2, B -1.
    a: { 13: 1, 16: -1 },
    b: { 14: -1, 17: 1 },
    pa: { 13: -1, 16: 2 },
    pb: { 14: 2, 17: -1 },
    total: 1,
    decided: { holes: 3, a: 2, b: -1 },
    ahead: "a",
  },
  {
    step: "the last hole",
    // A: birdie 16th (+2), double bogey 18th (-3) = -1.  B: bogey 17th (-1) = -1.
    // Last nine, six and three -1 each; the 18th: A -3, B 0.
    a: { 16: -1, 18: 2 },
    b: { 17: 1 },
    pa: { 16: 2, 18: -3 },
    pb: { 17: -1 },
    total: -1,
    decided: { holes: 1, a: -3, b: 0 },
    ahead: "b",
  },
];

describe("matrix: Modified Stableford countback, gross", () => {
  for (const c of LADDER) {
    it(`two cards level on points are parted on ${c.step}, most points ahead`, () => {
      const a: Player = { id: "zz-fu9-gross-a", handicap: 0, strokes: card(0, c.a) };
      const b: Player = { id: "zz-fu9-gross-b", handicap: 0, strokes: card(0, c.b) };
      for (const method of METHODS) {
        const { agg, cardA, cardB, decision } = countback(a, b, method);
        // The scale, hole by hole, worked by hand: a wrong sign or a floor at zero fails here first.
        expect(cardA.holes).toEqual(points(c.pa));
        expect(cardB.holes).toEqual(points(c.pb));
        // Level on the score the competition is decided by, so the countback is owed.
        expect(agg.get(a.id)!.points).toBe(c.total);
        expect(agg.get(b.id)!.points).toBe(c.total);
        expect(decision.decidedBy).toEqual(c.decided);
        expect(Math.sign(decision.order)).toBe(c.ahead === "a" ? -1 : 1);
      }
    });
  }

  it("a dead level pair stays tied: nothing separates them at any step", () => {
    // A birdies the 1st, B the 2nd: 2 points each, identical from the 10th on.
    const a: Player = { id: "zz-fu9-level-a", handicap: 0, strokes: card(0, { 1: -1 }) };
    const b: Player = { id: "zz-fu9-level-b", handicap: 0, strokes: card(0, { 2: -1 }) };
    const { agg, decision } = countback(a, b, "fractions");
    expect(agg.get(a.id)!.points).toBe(2);
    expect(agg.get(b.id)!.points).toBe(2);
    expect(decision).toEqual({ order: 0, decidedBy: null, levelOn: [9, 6, 3, 1], incomplete: false });
  });

  it("a double bogey and a triple bogey are both -3: the countback cannot see the extra stroke", () => {
    // 18th, par 4: A takes 6 (double, -3), B takes 7 (triple, still -3). Level on points and on every step;
    // a countback on strokes would wrongly put A ahead on the last hole, 6 against 7.
    const a: Player = { id: "zz-fu9-double", handicap: 0, strokes: card(0, { 18: 2 }) };
    const b: Player = { id: "zz-fu9-triple", handicap: 0, strokes: card(0, { 18: 3 }) };
    expect(a.strokes[17]).toBe(6);
    expect(b.strokes[17]).toBe(7);
    for (const method of METHODS) {
      const { agg, cardA, cardB, decision } = countback(a, b, method);
      expect(cardA.holes[17]).toBe(-3);
      expect(cardB.holes[17]).toBe(-3);
      expect(agg.get(a.id)!.points).toBe(-3);
      expect(agg.get(b.id)!.points).toBe(-3);
      expect(decision).toEqual({ order: 0, decidedBy: null, levelOn: [9, 6, 3, 1], incomplete: false });
    }
  });

  it("a nine-hole round starts its ladder at the last six", () => {
    // Front nine as a round. A: birdie 1st (+2), bogey 9th (-1) = 1; last six (4-9) -1.
    // B: bogey 2nd (-1), birdie 4th (+2) = 1; last six 2. B ahead on the last six; there is no "last nine".
    const a: Player = { id: "zz-fu9-nine-a", handicap: 0, strokes: card(0, { 1: -1, 9: 1 }, 9) };
    const b: Player = { id: "zz-fu9-nine-b", handicap: 0, strokes: card(0, { 2: 1, 4: -1 }, 9) };
    const { agg, decision } = countback(a, b, "fractions", 9);
    expect(agg.get(a.id)!.points).toBe(1);
    expect(agg.get(b.id)!.points).toBe(1);
    expect(decision.decidedBy).toEqual({ holes: 6, a: -1, b: 2 });
    expect(decision.order).toBeGreaterThan(0);
  });

  it("a double bogey (-3) against a pick-up: the blank never puts the double bogey ahead", () => {
    // Modified Stableford has no pick-up figure (`stablefordPickUp` is the standard table's only), so a pick-up is
    // a hole with no score. A: double bogey on the 18th, -3. B: double bogey on the 1st (-3) and no score on the
    // 18th. The board adds nothing for the blank, so both are -3.
    //
    // NO PUBLISHED CONVENTION decides what the blank is worth on the Modified scale: Rule 21.1b gives "no score
    // returned" 0 points on the STANDARD table, where 0 is also a double bogey; the Modified scale pays -3 for
    // "double bogey or worse" and names no figure for no score. Read as 0, B leads the last nine (0 against -3);
    // read as "worse", -3, they are level; the countback today reads it as an unfinished card and does not separate.
    // Under every one of those readings the double bogey is NEVER ahead of the pick-up, and that is all this cell
    // asserts (the case is reported to the Golf Product Lead rather than a convention invented here).
    const a: Player = { id: "zz-fu9-double-bogey", handicap: 0, strokes: card(0, { 18: 2 }) };
    const b: Player = { id: "zz-fu9-pick-up", handicap: 0, strokes: card(0, { 1: 2, 18: null }) };
    for (const method of METHODS) {
      const { agg, decision } = countback(a, b, method);
      expect(agg.get(a.id)!.points).toBe(-3);
      expect(agg.get(b.id)!.points).toBe(-3);
      expect(decision.order).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("matrix: Modified Stableford countback, net (strokes as applied)", () => {
  for (const c of LADDER) {
    it(`a 9 and a 21 level on net points are parted on ${c.step}, either side of the fraction date`, () => {
      const a: Player = { id: "zz-fu9-net-9", handicap: 9, strokes: card(9, c.a) };
      const b: Player = { id: "zz-fu9-net-21", handicap: 21, strokes: card(21, c.b) };
      const seen = METHODS.map((method) => {
        const { agg, cardA, cardB, decision } = countback(a, b, method);
        // The same points as the gross pair: the strokes landed on the holes the hand-listed table put them on.
        expect(cardA.holes).toEqual(points(c.pa));
        expect(cardB.holes).toEqual(points(c.pb));
        // A points card is never handed a fraction of the handicap, whichever method the event was created under.
        expect(cardA.fractionOf).toBeUndefined();
        expect(cardB.fractionOf).toBeUndefined();
        expect(agg.get(a.id)!.points).toBe(c.total);
        expect(agg.get(b.id)!.points).toBe(c.total);
        expect(decision.decidedBy).toEqual(c.decided);
        expect(Math.sign(decision.order)).toBe(c.ahead === "a" ? -1 : 1);
        return decision;
      });
      expect(METHODS).toEqual(["hole-by-hole", "fractions"]);
      expect(seen[0]).toEqual(seen[1]);
    });
  }

  it("points and strokes name different winners here, and the countback follows the points", () => {
    // The 9 (net): bogey 2nd (-1), quadruple bogey 11th (-3, capped), birdies 12th and 14th (+2, +2) = 0 points.
    // Scratch: eighteen pars, 0 points. Level. Last nine on POINTS: the 9 has -3 + 2 + 2 = 1, scratch 0: the 9 ahead.
    const nine: Player = { id: "zz-fu9-capped", handicap: 9, strokes: card(9, { 2: 1, 11: 4, 12: -1, 14: -1 }) };
    const scratch: Player = { id: "zz-fu9-scratch", handicap: 0, strokes: card(0, {}) };
    for (const method of METHODS) {
      const { agg, decision } = countback(nine, scratch, method);
      expect(agg.get(nine.id)!.points).toBe(0);
      expect(agg.get(scratch.id)!.points).toBe(0);
      expect(decision.decidedBy).toEqual({ holes: 9, a: 1, b: 0 });
      expect(decision.order).toBeLessThan(0);
    }
    // CONTROL - the fixture can express the wrong answer. Counted back on NET STROKES the scratch player wins,
    // on the round's own net before any nine (the last round's score comes first, 8 Dec 2026): the 9's card is
    // par 72 + 9 strokes received + 1 + 4 - 1 - 1 = 84 gross, so 84 - 9 = 75 net both ways (by fractions the
    // whole handicap comes off the round; hole by hole the nine strokes add to 9), the scratch player's 72.
    // (Below the round, the 9's last nine would be 38 net hole by hole and 42 - 9/2 = 37.5 by fractions, to 36.)
    // So a points card handed to the strokes path would flip the place.
    const agg = board([nine, scratch]);
    const by = (method: NetCountbackMethod) =>
      countbackBetween(
        countbackCardOn(nine.id, agg.get(nine.id)!.holesByStage.get(STAGE), "net", method),
        countbackCardOn(scratch.id, agg.get(scratch.id)!.holesByStage.get(STAGE), "net", method),
        18,
        false,
      );
    expect(by("hole-by-hole").decidedBy).toEqual({ holes: 18, a: 75, b: 72 });
    expect(by("fractions").decidedBy).toEqual({ holes: 18, a: 75, b: 72 });
    expect(by("fractions").order).toBeGreaterThan(0);
  });
});
