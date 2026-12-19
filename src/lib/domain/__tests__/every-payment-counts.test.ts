import { describe, expect, it } from "vitest";
import { combinedBalances, paymentNets } from "../expenses";
import { settle } from "../money";

/** What is left to hand over, from what is owed and the cash already handed over: worked by hand in every case. */
type Owed = Record<string, number>;
const left = (owed: Owed, paid: Array<[string, string, number]>) => {
  const nets = paymentNets(paid.map(([fromPlayerId, toPlayerId, cents]) => ({ fromPlayerId, toPlayerId, cents })));
  expect(nets.reduce((s, n) => s + n.netCents, 0)).toBe(0);
  const standing = combinedBalances(Object.entries(owed).map(([playerId, netCents]) => ({ playerId, netCents })), nets);
  return settle(standing).map((t) => `${t.fromPlayerId}>${t.toPlayerId} ${t.cents}`).sort();
};

describe("every payment recorded counts in full", () => {
  const FRIDAY: Array<[string, string, number]> = [["bea", "ann", 3000], ["cat", "ann", 3000], ["dot", "ann", 3000]];

  it("Friday's dinner, paid, leaves Saturday's dinner to be paid by all three", () => {
    expect(left({ ann: 9000, bea: -3000, cat: -3000, dot: -3000 }, FRIDAY)).toEqual([]);
    // Saturday Bea buys: both dinners together put Ann and Bea 60 up each, Cat and Dot 60 down.
    expect(left({ ann: 6000, bea: 6000, cat: -6000, dot: -6000 }, FRIDAY)).toEqual(["ann>bea 3000", "cat>bea 3000", "dot>bea 3000"]);
  });

  it("a corrected hole asks only for what it changed", () => {
    const tens: Array<[string, string, number]> = [["bea", "ann", 1000], ["cat", "ann", 1000], ["dot", "ann", 1000]];
    expect(left({ ann: 3000, bea: -1000, cat: -1000, dot: -1000 }, tens)).toEqual([]);
    // The hole gave Bea the lot: she is due 30 and paid 10, so 40 to her, 30 of it from Ann's hands and her own ten.
    expect(left({ bea: 3000, ann: -1000, cat: -1000, dot: -1000 }, tens)).toEqual(["ann>bea 4000"]);
  });
});
