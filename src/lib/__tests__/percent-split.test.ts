import { describe, it, expect } from "vitest";
import {
  basisPointsFrom,
  isPercentLine,
  percentSplitRefusal,
  percentText,
  PERCENT_BOX_WORDS,
  WHOLE_BILL_BASIS_POINTS,
} from "@/lib/domain/percent-split";
import { balances, shareOf, type Expense } from "@/lib/domain/expenses";

/**
 * A BILL SPLIT BY PERCENTAGES IS RECORDED AS TYPED (QA finding F5, 2026-12-07).
 *
 * The form rounded every typed percentage to a whole one and accepted the split
 * when the ROUNDED figures came to 100, so 50.4 / 49.6 of $100.00 was recorded as
 * $50.00 / $50.00. These tests work the right answer out BY A ROUTE THE CODE DOES
 * NOT TAKE: the typed text is read as an exact fraction in BigInt (digits over a
 * power of ten, not basis points), and the cents are found by searching every
 * allocation of floors and ceilings for the one closest to the exact shares — not
 * by largest remainder, which is what `splitExactly` does.
 */

/** The text as an exact fraction of the bill: "50.4" is 504 / 1000. A different reading from `basisPointsFrom`. */
function fractionOf(typed: string): { num: bigint; den: bigint } {
  const text = typed.replace(",", ".");
  const [whole, places = ""] = text.split(".");
  return { num: BigInt(`${whole}${places}` || "0"), den: 100n * 10n ** BigInt(places.length) };
}

/** Whether one list of positions comes before another, position by position. */
function lexLess(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] < b[i];
  return a.length < b.length;
}

/**
 * The right cents, by search. Each person is owed `total x fraction` exactly;
 * a share can only be that figure rounded down or up, and the shares must make
 * the total. Of every such allocation the right one is the one whose shares lie
 * closest to what is owed, in sum; between two equally close, the one giving the
 * odd cents to people earlier on the line. Worked over every subset (2^n), in
 * exact integers over a common denominator. Positive totals; a refund is the
 * same split of its size, negated.
 */
function bySearch(totalCents: number, typed: string[]): number[] {
  const sign = totalCents < 0 ? -1 : 1;
  const total = BigInt(Math.abs(totalCents));
  const fr = typed.map(fractionOf);
  const den = fr.reduce((a, f) => (a > f.den ? a : f.den), 1n);
  const owed = fr.map((f) => total * f.num * (den / f.den)); // over `den`
  const floors = owed.map((o) => o / den);
  const left = Number(total - floors.reduce((a, f) => a + f, 0n));
  const n = typed.length;
  let best: { cost: bigint; ups: number[] } | null = null;
  for (let mask = 0; mask < 1 << n; mask += 1) {
    const ups = [...Array(n).keys()].filter((i) => mask & (1 << i));
    if (ups.length !== left) continue;
    // Distance from what is owed, over `den`: rounded down costs the remainder, up costs the rest.
    const cost = owed.reduce((a, o, i) => {
      const rem = o - floors[i] * den;
      return a + (ups.includes(i) ? (rem === 0n ? den : den - rem) : rem);
    }, 0n);
    const earlier = best !== null && cost === best.cost && lexLess(ups, best.ups);
    if (best === null || cost < best.cost || earlier) best = { cost, ups };
  }
  return floors.map((f, i) => sign * Number(f + (best!.ups.includes(i) ? 1n : 0n)));
}

/** The app's path: each box read by `basisPointsFrom`, stored as weights, divided by `shareOf`. */
function byTheApp(totalCents: number, typed: string[]): number[] {
  const ids = typed.map((_, i) => `p${i}`);
  const expense: Expense = {
    id: "e",
    description: "zz-percent",
    amountCents: totalCents,
    paidBy: "p0",
    shares: typed.map((t, i) => {
      const read = basisPointsFrom(t);
      if (read.kind !== "percent") throw new Error(`${t} was not read: ${JSON.stringify(read)}`);
      return { playerId: ids[i], weight: read.basisPoints };
    }),
  };
  const out = shareOf(expense);
  return ids.map((id) => out.get(id) ?? 0);
}

describe("a percentage is read exactly as typed", () => {
  it.each([
    ["50.4", 5040],
    ["49.6", 4960],
    ["33.3", 3330],
    ["33.33", 3333],
    ["12.5", 1250],
    ["12,5", 1250], // a decimal comma is the same figure
    ["12.50", 1250], // a trailing nought is not a third place
    ["0.01", 1],
    [".5", 50],
    ["5.", 500],
    ["007", 700],
    ["60%", 6000],
    ["100", 10_000],
    ["0", 0],
    ["１２．５", 1250], // full-width digits, as a Japanese keyboard types them
  ])("%s is %i basis points", (typed, bp) => {
    expect(basisPointsFrom(typed)).toEqual({ kind: "percent", basisPoints: bp });
  });

  it("is blank when nothing was typed", () => {
    expect(basisPointsFrom("")).toEqual({ kind: "blank" });
    expect(basisPointsFrom("   ")).toEqual({ kind: "blank" });
    expect(basisPointsFrom(undefined)).toEqual({ kind: "blank" });
  });

  it.each([
    ["33.333", PERCENT_BOX_WORDS.places],
    ["50.125", PERCENT_BOX_WORDS.places],
    ["100.01", PERCENT_BOX_WORDS.above],
    ["1000", PERCENT_BOX_WORDS.above],
    ["99999999999999999999", PERCENT_BOX_WORDS.above],
    ["-5", PERCENT_BOX_WORDS.below],
    ["abc", PERCENT_BOX_WORDS.unreadable],
    ["1e2", PERCENT_BOX_WORDS.unreadable],
    ["1,2,3", PERCENT_BOX_WORDS.unreadable],
    [".", PERCENT_BOX_WORDS.unreadable],
  ])("refuses %s in words, never rounding it", (typed, words) => {
    expect(basisPointsFrom(typed)).toEqual({ kind: "refused", words });
  });

  it("writes basis points back as the percentage a person types", () => {
    expect(percentText(5040)).toBe("50.4");
    expect(percentText(10_000)).toBe("100");
    expect(percentText(1)).toBe("0.01");
    expect(percentText(3333)).toBe("33.33");
    expect(percentText(1250)).toBe("12.5");
    expect(percentText(0)).toBe("0");
    expect(percentText(-40)).toBe("-0.4");
  });

  it("reads back every percentage it writes, 0.00 to 100.00", () => {
    for (let bp = 0; bp <= WHOLE_BILL_BASIS_POINTS; bp += 1) {
      expect(basisPointsFrom(percentText(bp))).toEqual({ kind: "percent", basisPoints: bp });
    }
  });
});

describe("a percent line comes to exactly 100%", () => {
  it("is accepted at exactly 100%", () => {
    expect(percentSplitRefusal([5040, 4960])).toBeNull();
    expect(percentSplitRefusal([3330, 3330, 3340])).toBeNull();
    expect(percentSplitRefusal(Array(8).fill(1250))).toBeNull();
    expect(percentSplitRefusal([10_000, 0])).toBeNull();
  });

  it("THE DEFECT: 50 / 49.6 is not 100%, and nothing rounds it there", () => {
    // The old form rounded 49.6 to 50 and accepted 50 + 50. As typed it is 99.6.
    expect(percentSplitRefusal([5000, 4960])).toBe("0.4% still to allocate — the percentages come to 99.6%.");
    expect(percentSplitRefusal([6000, 4100])).toBe("1% over 100 — the percentages come to 101%.");
    expect(percentSplitRefusal([3333, 3333, 3333])).toBe("0.01% still to allocate — the percentages come to 99.99%.");
  });

  it("refuses a figure no box could have produced", () => {
    const words = "Each percentage is from 0 to 100, with at most 2 decimal places.";
    expect(percentSplitRefusal([5040.5, 4959.5])).toBe(words);
    expect(percentSplitRefusal([-100, 10_100])).toBe(words);
    expect(percentSplitRefusal([Number.NaN, 10_000])).toBe(words);
    expect(percentSplitRefusal([20_000, -10_000])).toBe(words);
    expect(percentSplitRefusal([])).toBe("Nobody to split this with.");
  });
});

describe("the cents, worked by hand", () => {
  // Each row: total in cents, the typed percentages, and the cents worked out by
  // hand in the comment — exact share, whole cents, who takes what is left.
  it.each([
    // 100.00 x .504 = 50.40, x .496 = 49.60. Exact; nothing left over. (The old form: 50.00 / 50.00.)
    [10_000, ["50.4", "49.6"], [5040, 4960]],
    // 100.01 x .504 = 50.40504, x .496 = 49.60496: 50.40 + 49.60 = 100.00, one cent left,
    // to the larger remainder (.504 of a cent beats .496).
    [10_001, ["50.4", "49.6"], [5041, 4960]],
    // 100.00 x .333 = 33.30 twice, x .334 = 33.40.
    [10_000, ["33.3", "33.3", "33.4"], [3330, 3330, 3340]],
    // 10.01 x .333 = 3.33333 twice, x .334 = 3.34334: 3.33 + 3.33 + 3.34 = 10.00, one cent
    // left, to the largest remainder (.334 beats .333).
    [1_001, ["33.3", "33.3", "33.4"], [333, 333, 335]],
    // 100.01 / 8 = 12.50125 each: eight 12.50 is 100.00, one cent left, a dead heat — to the first.
    [10_001, Array(8).fill("12.5"), [1251, 1250, 1250, 1250, 1250, 1250, 1250, 1250]],
    // 0.07 / 8 = 0.875 cents each: nobody has a whole cent, seven to hand out, the first seven.
    [7, Array(8).fill("12.5"), [1, 1, 1, 1, 1, 1, 1, 0]],
    // 0.99 x .0001 = .0099 of a cent, x .9999 = 98.9901: 0 + 98, one left, to the second.
    [99, ["0.01", "99.99"], [0, 99]],
    // 3.33 x .6 = 1.998, x .4 = 1.332: 1.99 + 1.33 = 3.32, one left, to the first (.8 of a cent).
    [333, ["60", "40"], [200, 133]],
    // A refund is the same split of its size, the other way: -100.01 is -50.41 / -49.60.
    [-10_001, ["50.4", "49.6"], [-5041, -4960]],
    // Somebody on the line at nothing pays nothing.
    [10_001, ["0", "50.4", "49.6"], [0, 5041, 4960]],
  ])("%i cents at %j is %j", (total, typed, cents) => {
    expect(byTheApp(total, typed)).toEqual(cents);
    // And the search agrees with the hand.
    expect(bySearch(total, typed)).toEqual(cents);
    expect(cents.reduce((a, c) => a + c, 0)).toBe(total);
  });

  it("agrees with the search on every odd total and every awkward split", () => {
    const splits = [
      ["50.4", "49.6"],
      ["33.3", "33.3", "33.4"],
      ["33.33", "33.33", "33.34"],
      Array(8).fill("12.5"),
      ["0.01", "0.01", "99.98"],
      ["12.34", "56.78", "30.88"],
      ["17.5", "17.5", "17.5", "17.5", "30"],
      ["10", "10", "10", "10", "10", "10", "10", "10", "10", "10"],
    ];
    const totals = [1, 2, 3, 7, 13, 99, 101, 999, 1_001, 3_333, 10_001, 99_999, 123_457, -1, -10_001, 100_000_000];
    for (const typed of splits) {
      const bp = typed.map((t) => (basisPointsFrom(t) as { basisPoints: number }).basisPoints);
      expect(percentSplitRefusal(bp), typed.join("/")).toBeNull();
      for (const total of totals) {
        const label = `${total} at ${typed.join("/")}`;
        const app = byTheApp(total, typed);
        expect(app, label).toEqual(bySearch(total, typed));
        expect(app.reduce((a, c) => a + c, 0), `${label}: sums to the bill`).toBe(total);
      }
    }
  });

  it("leaves the ledger summing to nought with a percent line on it", () => {
    const nets = balances([
      {
        id: "e1",
        description: "zz-dinner",
        amountCents: 10_001,
        paidBy: "p0",
        shares: [
          { playerId: "p0", weight: 5040 },
          { playerId: "p1", weight: 4960 },
        ],
      },
    ]);
    expect(nets.reduce((a, n) => a + n.netCents, 0)).toBe(0);
    // p0 paid 100.01 and owes 50.41 of it; p1 owes 49.60.
    expect(nets.find((n) => n.playerId === "p0")?.netCents).toBe(4960);
    expect(nets.find((n) => n.playerId === "p1")?.netCents).toBe(-4960);
  });
});

describe("a line is reopened in the percentages it was typed in", () => {
  it("knows a percent line by its basis points", () => {
    expect(isPercentLine([5040, 4960])).toBe(true);
    expect(isPercentLine([3330, 3330, 3340])).toBe(true);
    expect(isPercentLine([10_000, 0, 0])).toBe(true);
    expect(isPercentLine(Array(8).fill(1250))).toBe(true);
  });

  it("never mistakes a shares line for one", () => {
    // Shares are whole numbers up to 99 (the server refuses more), so none sums to 10,000 with one above 99.
    expect(isPercentLine([1, 1, 1])).toBe(false);
    expect(isPercentLine([2, 2, 2, 1])).toBe(false);
    expect(isPercentLine([60, 40])).toBe(false); // a line from before this change: weights out of 100, reopened as shares
    expect(isPercentLine([99, 99])).toBe(false);
    expect(isPercentLine([])).toBe(false);
  });
});
