import { describe, it, expect } from "vitest";
import {
  countbackBetween,
  countbackCardOn,
  countbackStepWords,
  fromTheOtherSide,
  type CountbackCard,
  type CountbackDecision,
} from "@/lib/domain/stroke-countback";

/**
 * J49 — MUTANTS THE COUNTBACK TESTS LET LIVE (7 Dec 2026).
 *
 * Worked from the Committee Procedures' countback (5A(6): the last 9, 6, 3 and the last hole, a net card
 * less one-half, one-third, one-sixth and one-eighteenth of the playing handicap) and from what a results
 * sheet prints, with invented cards. Equivalent mutants are named at the foot of the file.
 */

const card = (playerId: string, holes: (number | null)[], fractionOf?: number): CountbackCard => ({
  playerId,
  total: 0,
  holes,
  ...(fractionOf === undefined ? {} : { fractionOf }),
});
const eighteen = (...last: number[]) => [...Array.from({ length: 18 - last.length }, () => 4), ...last];

describe("reading the same decision from the other player's side (J49)", () => {
  const decided: CountbackDecision = { order: 2, decidedBy: { holes: 6, a: 30, b: 28 }, levelOn: [9], incomplete: false };

  it("turns the order round and swaps the two totals, and keeps everything else", () => {
    expect(fromTheOtherSide(decided)).toEqual({ order: -2, decidedBy: { holes: 6, a: 28, b: 30 }, levelOn: [9], incomplete: false });
    expect(fromTheOtherSide({ ...decided, order: -1.5 }).order).toBe(1.5);
  });

  it("leaves a level result level — plain zero, not minus zero — and a result nothing decided without a step", () => {
    const level = fromTheOtherSide({ order: 0, decidedBy: null, levelOn: [9, 6, 3, 1], incomplete: false });
    expect(Object.is(level.order, 0)).toBe(true);
    expect(level).toEqual({ order: 0, decidedBy: null, levelOn: [9, 6, 3, 1], incomplete: false });
    const gap = fromTheOtherSide({ order: 0, decidedBy: null, levelOn: [9], incomplete: true });
    expect(gap.incomplete).toBe(true);
  });

  it("is its own inverse", () => {
    expect(fromTheOtherSide(fromTheOtherSide(decided))).toEqual(decided);
  });
});

describe("the playing handicap a net round gave (J49)", () => {
  it("is the strokes taken off over the holes that have both a gross and a net, and no others", () => {
    // hole by hole (gross, net): 5-4 gives 1, 4-3 gives 1, 5-5 gives 0; then a hole with no gross, a hole with
    // no net, an unreadable gross, an unreadable net, and an infinite one, each of which gives nothing.
    const c = countbackCardOn(
      "zz-a",
      {
        gross: [5, 4, 5, null, 6, Number.NaN, 7, Number.POSITIVE_INFINITY],
        net: [4, 3, 5, 3, null, 4, Number.NaN, 4],
        points: [],
      },
      "net",
      "fractions",
    );
    expect(c.fractionOf).toBe(2);
    expect(c.holes).toEqual([5, 4, 5, null, 6, Number.NaN, 7, Number.POSITIVE_INFINITY]);
  });

  it("takes the card as it is for gross and for points, and the net holes for a hole-by-hole net", () => {
    const card3 = { gross: [5, 4, 6], net: [4, 4, 5], points: [2, 2, 1] };
    expect(countbackCardOn("zz-a", card3, "gross", "fractions")).toEqual({ playerId: "zz-a", total: 0, holes: [5, 4, 6] });
    expect(countbackCardOn("zz-a", card3, "stableford", "fractions")).toEqual({ playerId: "zz-a", total: 0, holes: [2, 2, 1] });
    expect(countbackCardOn("zz-a", card3, "net", "hole-by-hole")).toEqual({ playerId: "zz-a", total: 0, holes: [4, 4, 5] });
    expect(countbackCardOn("zz-a", undefined, "net", "fractions")).toEqual({ playerId: "zz-a", total: 0, holes: [] });
  });
});

describe("a countback needs every hole it reads (J49)", () => {
  it("cannot read a card whose last nine holds a hole not returned, an unreadable one or an infinite one", () => {
    const whole = card("zz-w", eighteen());
    for (const bad of [null, Number.NaN, Number.POSITIVE_INFINITY]) {
      const holes: (number | null)[] = eighteen();
      holes[17] = bad;
      const r = countbackBetween(card("zz-b", holes), whole, 18);
      expect(r, `a ${String(bad)} on the last hole`).toEqual({ order: 0, decidedBy: null, levelOn: [], incomplete: true });
    }
  });

  it("reads a card of exactly the holes a step needs: nine holes returned is enough for a nine-hole round", () => {
    // a nine-hole competition counts back the round (all nine), then the last six, three and the last hole;
    // both cards are exactly nine holes long and level on 36, so the last six decides it (24 to 25)
    const ahead = card("zz-a", [4, 4, 4, 4, 4, 4, 4, 4, 4]);
    const behind = card("zz-b", [3, 4, 4, 4, 4, 4, 4, 4, 5]);
    const r = countbackBetween(ahead, behind, 9);
    expect(r.incomplete).toBe(false);
    expect(r.decidedBy).toEqual({ holes: 6, a: 24, b: 25 });
    expect(r.order).toBeLessThan(0);
  });

  it("does not read a card with fewer holes than the step needs", () => {
    const r = countbackBetween(card("zz-a", [4, 4, 4, 4, 4]), card("zz-b", [4, 4, 4, 4, 5]), 9);
    expect(r.incomplete).toBe(true);
    expect(r.order).toBe(0);
  });

  it("separates two cards on the last hole alone when that is all a short round has", () => {
    const r = countbackBetween(card("zz-a", [4, 3]), card("zz-b", [3, 4]), 2);
    expect(r.decidedBy).toEqual({ holes: 1, a: 3, b: 4 });
    expect(r.order).toBeLessThan(0);
  });
});

describe("a results sheet's words for the step that decided it (J49)", () => {
  it("says back 9 only for the last nine of an eighteen-hole round", () => {
    expect(countbackStepWords(9, 18)).toBe("back 9");
    expect(countbackStepWords(9, 27)).toBe("last 9");
    expect(countbackStepWords(6, 18)).toBe("last 6");
    expect(countbackStepWords(3, 9)).toBe("last 3");
    expect(countbackStepWords(1, 18)).toBe("last hole");
  });
});

/**
 * MUTANTS NAMED EQUIVALENT (J49).
 *
 *  - L126 `i < card.gross.length` -> `<=`: the extra pass reads `gross[length]`, which is undefined, and
 *    `Number.isFinite(undefined)` is false, so nothing is added.
 *  - L126 `i += 1` -> `i -= 1`: an endless loop (a Stryker timeout), which no assertion can fail.
 *  - L129 `g != null` / `n != null` (to true, and `&&` to `||`): the two `Number.isFinite` checks beside them
 *    already refuse a null or an undefined, so the null checks are a second guard for the same fact.
 *  - L154 `v == null` -> false: `Number.isFinite(null)` and `Number.isFinite(undefined)` are false, so the
 *    second half of the condition returns null for a hole not returned all the same.
 *  - L150 `holes.length < n` -> false: a card shorter than the step makes `holes[i]` undefined on the first
 *    pass, and the loop returns null on it. (The `<=` form, which is not equivalent, is killed above.)
 */
