import { describe, it, expect } from "vitest";
import { NO_STAKED_NET_POTS } from "@/lib/domain/best-ball-side-rework";
import { bestBallAllowance, playingHandicapInRound, sideAllowancesFor, teamAllowanceShort, teamAllowanceWords } from "@/lib/round-allowance";
import {
  countChangeAsk,
  countChangeAuditLine,
  countChangeDone,
  countChangePlan,
  countFinishedRefusal,
  repriceWrites,
} from "@/lib/domain/best-ball-count-change";

/**
 * A CELL OF THE COMBINATION SWEEP: A BEST BALL ROUND'S COUNT CHANGED AFTER ITS FIRST CARD (Golf Product Lead
 * ruling, point 5, 9 Dec 2026, with the second read's point 6).
 *
 * Appendix C (Rules of Handicapping) prices a Best Ball side by its SHAPE: how many balls it has and how many
 * count. So changing the count changes the allowance, and once cards are in the ruling is: allowed after one
 * confirm, EVERY ball in the round re-priced at the new count's figure, refused on a finished round. Before,
 * the frozen rows kept the old count's figure: a four frozen at best 1 (75%) changed to best 2 still played 75%
 * on every ball while the rules sheet said 85%.
 *
 * The figures, from Appendix C (stroke play) and the club conventions the 9 Dec ruling sets where it has no row:
 *
 *     side   best 1   best 2   best 3
 *     4      75 R     85 R    100 R
 *     3      85 c     85 c    100 c
 *     2      85 R    100 c    100 c   (a pair cannot count three: the whole side)
 *
 * The expectations are worked BY HAND, by another route than the code's: the Course Handicap from Rule 6.1 on
 * paper from DECIMAL indexes, then the percentage of that EXACT figure (Rule 6.2a), then one rounding, .5 up.
 *
 * Tee: Course Rating 70.2, Slope 125, par 72. Exact CH = Index x 125/113 + (70.2 - 72) = Index x 125/113 - 1.8.
 *
 *     A1   8.4   1050.0/113 =  9.292035 - 1.8 =  7.492035
 *     A2  14.6   1825.0/113 = 16.150442 - 1.8 = 14.350442
 *     A3  21.3   2662.5/113 = 23.561947 - 1.8 = 21.761947
 *     A4  27.9   3487.5/113 = 30.862832 - 1.8 = 29.062832
 *     B1   6.1    762.5/113 =  6.747788 - 1.8 =  4.947788
 *     B2  17.8   2225.0/113 = 19.690265 - 1.8 = 17.890265
 *     B3  30.2   3775.0/113 = 33.407080 - 1.8 = 31.607080
 *     C1  10.7   1337.5/113 = 11.836283 - 1.8 = 10.036283
 *     C2  23.5   2937.5/113 = 25.995575 - 1.8 = 24.195575
 *
 *     A at 75%    5.619027 -> 6    10.762832 -> 11   16.321460 -> 16   21.797124 -> 22
 *     A at 85%    6.368230 -> 6    12.197876 -> 12   18.497655 -> 18   24.703407 -> 25
 *     A at 100%   7.492035 -> 7    14.350442 -> 14   21.761947 -> 22   29.062832 -> 29
 *     B at 85%    4.205619 -> 4    15.206726 -> 15   26.866018 -> 27
 *     B at 100%   4.947788 -> 5    17.890265 -> 18   31.607080 -> 32
 *     C at 85%    8.530841 -> 9    20.566239 -> 21
 *     C at 100%  10.036283 -> 10   24.195575 -> 24
 *
 * Rounded FIRST it would differ, which is why these indexes: A1 7 x 75% = 5.25 -> 5 (not 6), A3 22 x 75% = 16.5
 * -> 17 (not 16), A3 22 x 85% = 18.7 -> 19 (not 18), C2 24 x 85% = 20.4 -> 20 (not 21).
 * A second route for one: A4 at 85% = 27.9 x 106.25/113 - 1.53 = 26.233407 - 1.53 = 24.703407 -> 25. Agrees.
 */

const EXACT: Record<string, number> = {
  a1: 7.492035398, a2: 14.350442478, a3: 21.761946903, a4: 29.062831858,
  b1: 4.947787611, b2: 17.890265487, b3: 31.607079646,
  c1: 10.036283186, c2: 24.195575221,
};
const STROKE = "Stroke Play Round";
const MATCH = "Round Robin";
const A = ["a1", "a2", "a3", "a4"];
const B = ["b1", "b2", "b3"];
const C = ["c1", "c2"];
const drawn = (...sides: string[][]) => sides.map((s) => s.map((playerId) => ({ playerId, withdrawn: false })));

type Row = { frozen: number | null; frozenAllowance: number | null };

/** The round frozen at its first card, each side at the figure written BY HAND from the table above. */
function frozenAt(figures: Record<string, number | null>): Map<string, Row> {
  return new Map(Object.entries(figures).map(([id, pct]) => [id, { frozen: Math.round(EXACT[id]), frozenAllowance: pct }]));
}
const side = (ids: string[], pct: number | null) => Object.fromEntries(ids.map((id) => [id, pct]));

/** The re-price, as the server writes it: `repriceWrites` applied to the rows. */
function reprice(rows: Map<string, Row>, sides: string[][], type: string, toCount: number, pinned = false): Map<string, Row> {
  const frozen = [...rows].filter(([, r]) => typeof r.frozen === "number").map(([id]) => id);
  const out = new Map([...rows].map(([id, r]) => [id, { ...r }]));
  for (const w of repriceWrites({ format: "Best Ball", type, countBest: toCount }, sides.map((s) => s.map((playerId) => ({ playerId }))), frozen, pinned)) {
    for (const id of w.playerIds) out.get(id)!.frozenAllowance = w.figure;
  }
  return out;
}

/** Each ball's playing handicap, priced the way every reader prices it (the loader's rule, then the round's). */
function playsOff(rows: Map<string, Row>, sides: string[][], type: string, countBest: number, committee = 0, atChange = ""): Record<string, number> {
  const figures = sideAllowancesFor({ format: "Best Ball", type, countBest }, drawn(...sides), rows, atChange);
  const out: Record<string, number> = {};
  for (const id of sides.flat()) {
    const r = rows.get(id);
    out[id] = playingHandicapInRound(
      { format: "Best Ball", type, scoringBasis: "net", handicapAllowance: committee },
      { frozen: r?.frozen ?? null, frozenExact: r ? EXACT[id] : null, sideAllowance: figures.get(id) ?? null },
      { whole: Math.round(EXACT[id]), exact: EXACT[id], parStrokes: 0 },
    );
  }
  return out;
}

const AT_BEST_1 = { ...side(A, 75), ...side(B, 85), ...side(C, 85) };

describe("CONTROL: frozen at best 1, before any change", () => {
  it("A plays 75% (6, 11, 16, 22), B 85% (4, 15, 27), C 85% (9, 21)", () => {
    expect(playsOff(frozenAt(AT_BEST_1), [A, B, C], STROKE, 1)).toEqual({ a1: 6, a2: 11, a3: 16, a4: 22, b1: 4, b2: 15, b3: 27, c1: 9, c2: 21 });
  });

  it("the defect: the count moved to 2 with nothing re-priced leaves A at 75% and C at 85%", () => {
    // What production did: the rows' figure wins over the live count. The re-price below is what changes this.
    expect(playsOff(frozenAt(AT_BEST_1), [A, B, C], STROKE, 2)).toEqual({ a1: 6, a2: 11, a3: 16, a4: 22, b1: 4, b2: 15, b3: 27, c1: 9, c2: 21 });
  });
});

describe("the count changed after the first card: every ball in the round is re-priced (point 5)", () => {
  it("best 1 -> best 2: A 85% (6, 12, 18, 25), B stays 85% (4, 15, 27), C 100% (10, 24)", () => {
    const rows = reprice(frozenAt(AT_BEST_1), [A, B, C], STROKE, 2);
    expect(playsOff(rows, [A, B, C], STROKE, 2)).toEqual({ a1: 6, a2: 12, a3: 18, a4: 25, b1: 4, b2: 15, b3: 27, c1: 10, c2: 24 });
  });

  it("best 1 -> best 3: A 100% (7, 14, 22, 29), B 100% (5, 18, 32), C the whole pair, 100% (10, 24)", () => {
    const rows = reprice(frozenAt(AT_BEST_1), [A, B, C], STROKE, 3);
    expect(playsOff(rows, [A, B, C], STROKE, 3)).toEqual({ a1: 7, a2: 14, a3: 22, a4: 29, b1: 5, b2: 18, b3: 32, c1: 10, c2: 24 });
  });

  it("and back to best 1: every ball plays its first figure again", () => {
    const there = reprice(frozenAt(AT_BEST_1), [A, B, C], STROKE, 2);
    const back = reprice(there, [A, B, C], STROKE, 1);
    expect(playsOff(back, [A, B, C], STROKE, 1)).toEqual({ a1: 6, a2: 11, a3: 16, a4: 22, b1: 4, b2: 15, b3: 27, c1: 9, c2: 21 });
    expect([...back].map(([id, r]) => [id, r.frozenAllowance])).toEqual(Object.entries(AT_BEST_1));
  });

  it("only the percentage moves: each frozen course handicap stays as frozen", () => {
    const before = frozenAt(AT_BEST_1);
    const after = reprice(before, [A, B, C], STROKE, 2);
    expect([...after].map(([id, r]) => [id, r.frozen])).toEqual([...before].map(([id, r]) => [id, r.frozen]));
  });

  it("a committee's 80% wins before and after; the rows are re-priced underneath it", () => {
    const before = frozenAt(AT_BEST_1);
    const after = reprice(before, [A, B, C], STROKE, 2);
    // A at 80%, by hand: 5.993628 -> 6, 11.480354 -> 11, 17.409558 -> 17, 23.250266 -> 23.
    const at80 = { a1: 6, a2: 11, a3: 17, a4: 23 };
    expect(playsOff(before, [A], STROKE, 1, 80)).toEqual(at80);
    expect(playsOff(after, [A], STROKE, 2, 80)).toEqual(at80);
  });

  it("a four that has lost a partner is re-priced as the three it now is: best 2, 85% (6, 12, 18), the three's convention", () => {
    // A frozen as four at 75; A4 taken off the side (a removal). Without a change it keeps 75 (golfpro-f1515-1).
    const rows = frozenAt({ ...side(["a1", "a2", "a3"], 75) });
    const three = ["a1", "a2", "a3"];
    expect(playsOff(rows, [three], STROKE, 1)).toEqual({ a1: 6, a2: 11, a3: 16 });
    // Best 2 of a three is 85, convention; by hand: 6, 12, 18.
    expect(playsOff(reprice(rows, [three], STROKE, 2), [three], STROKE, 2)).toEqual({ a1: 6, a2: 12, a3: 18 });
  });

  it("a round kept at the figure it began at is not re-priced: its rows keep the pin, 85% (6, 12, 18, 25)", () => {
    const pinned = frozenAt(side(A, null));
    const after = reprice(pinned, [A], STROKE, 2, true);
    expect([...after.values()].map((r) => r.frozenAllowance)).toEqual([null, null, null, null]);
    expect(playsOff(after, [A], STROKE, 1)).toEqual({ a1: 6, a2: 12, a3: 18, a4: 25 });
  });

  it("in a match, best 1 -> best 2: a four stays at 90%, convention (7, 13, 20, 26); a pair goes to 100% (10, 24)", () => {
    // A at 90%, by hand: 6.742832 -> 7, 12.915398 -> 13, 19.585752 -> 20, 26.156549 -> 26.
    const rows = reprice(frozenAt({ ...side(A, 90), ...side(C, 90) }), [A, C], MATCH, 2);
    expect(playsOff(rows, [A, C], MATCH, 2)).toEqual({ a1: 7, a2: 13, a3: 20, a4: 26, c1: 10, c2: 24 });
  });
});

describe("INVARIANTS over every size, count and kind of round", () => {
  const sizes = [2, 3, 4];
  const ids = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${i + 1}`);
  for (const type of [STROKE, MATCH]) {
    for (const from of [1, 2, 3, 4]) {
      for (const to of [1, 2, 3, 4]) {
        it(`${type}, best ${from} -> best ${to}: every frozen row of every side carries the new count's figure, the unfrozen none`, () => {
          const sides = sizes.map((n) => ids(n, `s${n}-`));
          const rows = new Map<string, Row>();
          for (const s of sides) {
            for (const id of s) rows.set(id, { frozen: 10, frozenAllowance: bestBallAllowance(s.length, from, type === MATCH).pct });
          }
          // One player on each side not frozen yet: the re-price leaves him for his first card.
          for (const s of sides) rows.set(s[0], { frozen: null, frozenAllowance: null });
          const after = reprice(rows, sides, type, to);
          for (const s of sides) {
            for (const id of s.slice(1)) expect(after.get(id)!.frozenAllowance, `${id}`).toBe(bestBallAllowance(s.length, to, type === MATCH).pct);
            expect(after.get(s[0])!.frozenAllowance, `${s[0]} was not frozen`).toBeNull();
          }
        });
      }
    }
  }

  it("a frozen player on no side takes the round's recommendation, as the freeze gives him", () => {
    const rows = new Map<string, Row>([["x", { frozen: 12, frozenAllowance: 75 }]]);
    expect(reprice(rows, [], STROKE, 2).get("x")!.frozenAllowance).toBe(85);
  });
});

describe("the confirm says what will change, in plain words, before the press", () => {
  const plan = (sides: { size: number; from: number }[], to: number, extra: Partial<{ type: string; handicapAllowance: number; pinned: boolean; scoringBasis: string }> = {}) =>
    countChangePlan({ format: "Best Ball", type: STROKE, scoringBasis: "net", handicapAllowance: 0, pinned: false, ...extra }, sides, to);

  it("the ruling's own words for a round of fours, best 1 to best 2", () => {
    const p = plan([{ size: 4, from: 75 }, { size: 4, from: 75 }], 2);
    expect(countChangeAsk("Round 1", 6, 1, 2, p, NO_STAKED_NET_POTS)).toEqual({
      headline: "Count best 2 instead of best 1?",
      says: "6 cards are in. Every card in Round 1 will be re-scored with 2 balls counting, and handicaps move from 75% to 85%, the Rules' figure for sides of 4. The board will change.",
      confirmLabel: "Change and re-score",
      keepLabel: "best 1",
    });
  });

  it("a committee's figure: handicaps stay at it, said so", () => {
    const p = plan([{ size: 4, from: 75 }], 2, { handicapAllowance: 80 });
    expect(countChangeAsk("Round 1", 1, 1, 2, p, NO_STAKED_NET_POTS).says).toBe(
      "1 card is in. Every card in Round 1 will be re-scored with 2 balls counting. Handicaps stay at 80%, the figure you set. The board will change.",
    );
  });

  it("a round kept at the figure it began at: stays at 85%, said so", () => {
    const p = plan([{ size: 4, from: 85 }], 2, { pinned: true });
    expect(countChangeAsk("Round 2", 3, 1, 2, p, NO_STAKED_NET_POTS).says).toBe(
      "3 cards are in. Every card in Round 2 will be re-scored with 2 balls counting. Handicaps stay at 85%, the figure this round began at. The board will change.",
    );
  });

  it("sides of 4, 3 and 2 together: each size, both figures, and whose", () => {
    const p = plan([{ size: 4, from: 75 }, { size: 3, from: 85 }, { size: 2, from: 85 }], 2);
    expect(countChangeAsk("Round 1", 9, 1, 2, p, NO_STAKED_NET_POTS).says).toBe(
      "9 cards are in. Every card in Round 1 will be re-scored with 2 balls counting, and handicaps move from 75% to 85% for sides of 4 (the Rules' figure), stay at 85% for sides of 3 (club convention) and move from 85% to 100% for sides of 2 (club convention). The board will change.",
    );
  });

  it("after: what was done; and the committee's record holds the old and new count and figure", () => {
    const p = plan([{ size: 4, from: 75 }], 2);
    expect(countChangeDone("Round 1", 2, 6, p)).toBe("Round 1 now counts best 2. 6 cards re-scored at 85%.");
    expect(countChangeAuditLine("Round 1", 1, 2, p)).toBe("Round 1: count best 1 → best 2; handicaps 75% → 85% for sides of 4");
    const mixed = plan([{ size: 4, from: 75 }, { size: 2, from: 85 }], 2);
    expect(countChangeDone("Round 1", 2, 9, mixed)).toBe("Round 1 now counts best 2. 9 cards re-scored at 85% for sides of 4 and 100% for sides of 2.");
  });

  it("a finished round is refused in words", () => {
    expect(countFinishedRefusal("Round 1")).toBe("Round 1 is finished, so its count cannot change. Untick “This round is finished” on Round 1 first.");
  });
});

describe("point 6: the sheet and the print state the figure the rows carry, not the live shape", () => {
  const round = { format: "Best Ball", type: STROKE, handicapAllowance: 0, allowanceWeights: [] as number[], scoringBasis: "net" };

  it("a four frozen at 75% that has lost a partner: 'Sides of 3: 75%, the figure this side keeps', not the three's 85%", () => {
    const facts = { sizes: [3, 4], countBest: 1, pinned: false, sides: [{ size: 3, pct: 75 }, { size: 4, pct: 75 }] };
    expect(teamAllowanceWords(round, facts)).toBe("Of each player's handicap. Sides of 3: 75%, the figure this side keeps. Sides of 4: 75%, the Rules' figure.");
    expect(teamAllowanceShort(round, facts)).toBe("75%");
  });

  it("CONTROL: where the rows carry the shape's figure, the words are the shape's", () => {
    const facts = { sizes: [3, 4], countBest: 1, pinned: false, sides: [{ size: 3, pct: 85 }, { size: 4, pct: 75 }] };
    expect(teamAllowanceWords(round, facts)).toBe("Of each player's handicap. Sides of 3: 85%, club convention. Sides of 4: 75%, the Rules' figure.");
    expect(teamAllowanceShort(round, facts)).toBe("75% for sides of 4, 85% for sides of 3");
  });
});
