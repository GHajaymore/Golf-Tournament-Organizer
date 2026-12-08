import { describe, it, expect } from "vitest";
import { shareOf, paymentsOf, balances, type Expense } from "../expenses";
import { settle } from "../money";
import { contestNets } from "../contests";
import { derivedNets } from "../derived-games";

/**
 * F5b (QA, 2026-12-08): WHO CARRIES THE ODD CENT MUST NOT DEPEND ON THE ORDER
 * THE ROWS CAME BACK IN.
 *
 * `moneyFor` read a bill's shares with `include: { shares: true }` and no
 * ORDER BY. Postgres promises no order without one, and the largest-remainder
 * rule (`splitExactly`) breaks a dead heat by POSITION — so a $10.00 dinner for
 * three charged 334 to whichever share row happened to come first, and the
 * settle-up beneath it ("who pays whom") could name a different person on the
 * next load of the same screen. A tied contest and a birdie pot had the same
 * fault through their entry rows and the field list.
 *
 * Each case below feeds the pure function EVERY ordering of the same rows and
 * requires one answer — and says which answer: the dead heat goes in player-id
 * order, the order the Nassau ledger already used for its sides.
 */

/** Every ordering of a short list. */
function orderings<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => orderings([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]));
}

const asObject = (m: Map<string, number>) => Object.fromEntries([...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

// Invented ids, deliberately NOT in alphabetical order as written.
const C = "zz-pid-c";
const A = "zz-pid-a";
const B = "zz-pid-b";
const D = "zz-pid-d";

describe("a split reads the same whatever order its rows arrive in", () => {
  it("an even three-way split of $10.00 gives the odd cent to the same player every time", () => {
    const shares = [
      { playerId: C, weight: 1 },
      { playerId: A, weight: 1 },
      { playerId: B, weight: 1 },
    ];
    const answers = orderings(shares).map((s) =>
      asObject(shareOf({ id: "e", description: "dinner", amountCents: 1000, paidBy: D, shares: s })),
    );
    for (const a of answers) expect(a).toEqual({ [A]: 334, [B]: 333, [C]: 333 });
  });

  it("a refund split three ways is negated the same way every time", () => {
    const shares = [
      { playerId: B, weight: 1 },
      { playerId: C, weight: 1 },
      { playerId: A, weight: 1 },
    ];
    for (const s of orderings(shares)) {
      expect(asObject(shareOf({ id: "e", description: "refund", amountCents: -1001, paidBy: D, shares: s }))).toEqual({
        [A]: -334,
        [B]: -334,
        [C]: -333,
      });
    }
  });

  it("exact amounts that miss the bill put the gap on the same largest share every time", () => {
    // Two equal largest shares and a cent missing: the gap lands on one of them.
    const shares = [
      { playerId: C, weight: 1, amountCents: 400 },
      { playerId: B, weight: 1, amountCents: 400 },
      { playerId: A, weight: 1, amountCents: 199 },
    ];
    for (const s of orderings(shares)) {
      expect(asObject(shareOf({ id: "e", description: "rooms", amountCents: 1000, paidBy: D, shares: s }))).toEqual({
        [A]: 199,
        [B]: 401,
        [C]: 400,
      });
    }
  });

  it("payments that miss the bill with no named payer settle the gap on the same player every time", () => {
    const payments = [
      { playerId: C, amountCents: 500 },
      { playerId: B, amountCents: 499 },
    ];
    for (const p of orderings(payments)) {
      expect(
        asObject(paymentsOf({ id: "e", description: "cart", amountCents: 1000, paidBy: "", payments: p, shares: [] })),
      ).toEqual({ [B]: 500, [C]: 500 });
    }
  });

  it("who pays whom is the same list whatever order the shares were read in", () => {
    const base: Expense = {
      id: "e1",
      description: "dinner",
      amountCents: 1000,
      paidBy: D,
      shares: [
        { playerId: C, weight: 1 },
        { playerId: A, weight: 1 },
        { playerId: B, weight: 1 },
      ],
    };
    const lists = orderings(base.shares).map((s) => settle(balances([{ ...base, shares: s }], [A, B, C, D])));
    for (const l of lists) {
      expect(l).toEqual([
        { fromPlayerId: A, toPlayerId: D, cents: 334 },
        { fromPlayerId: B, toPlayerId: D, cents: 333 },
        { fromPlayerId: C, toPlayerId: D, cents: 333 },
      ]);
    }
  });
});

describe("a pot pays the same whatever order its entry rows arrive in", () => {
  it("a contest tied three ways pays its odd cent to the same winner every time", () => {
    const winners = [C, A, B];
    for (const w of orderings(winners)) {
      const nets = contestNets({
        id: "k",
        kind: "closest-pin",
        name: "",
        buyInCents: 100,
        entrantIds: [D, C, B, A],
        winnerIds: w,
      });
      expect(Object.fromEntries(nets.map((n) => [n.playerId, n.netCents]))).toEqual({
        [A]: 34,
        [B]: 33,
        [C]: 33,
        [D]: -100,
      });
    }
  });

  it("a birdie pot shared by three birdies pays its odd cent to the same player every time", () => {
    const pars = [4, 4, 4];
    const birdie = (playerId: string) => ({ playerId, strokes: [3, 4, 4], strokesReceived: 0 });
    const cards = [birdie(A), birdie(B), birdie(C), { playerId: D, strokes: [4, 4, 4], strokesReceived: 0 }];
    for (const entrants of orderings([C, D, A, B])) {
      const nets = derivedNets({ kind: "birdies", buyInCents: 100, entrantIds: entrants, cards, pars });
      expect(Object.fromEntries(nets.map((n) => [n.playerId, n.netCents]))).toEqual({
        [A]: 34,
        [B]: 33,
        [C]: 33,
        [D]: -100,
      });
    }
  });
});
