import { describe, expect, it } from "vitest";
import { combinedBalances, paymentsThatCount } from "../expenses";
import { settle } from "../money";

/** Worked by hand, from the cash: Bea, Cat and Dot each handed Ann $10 for the skins, and then a hole was cleared. */
const PAID = ["bea", "cat", "dot"].map((fromPlayerId) => ({ fromPlayerId, toPlayerId: "ann", cents: 1000 }));
const WON = [["ann", 3000], ["bea", -1000], ["cat", -1000], ["dot", -1000]].map(([playerId, netCents]) => ({ playerId: playerId as string, netCents: netCents as number }));
const left = (owed: typeof WON, waits: boolean, paid = PAID) => {
  const { nets, heldCents } = paymentsThatCount(owed, paid, waits);
  expect(nets.reduce((s, n) => s + n.netCents, 0)).toBe(0);
  return { pays: settle(combinedBalances(owed, nets)).map((t) => `${t.fromPlayerId}>${t.toPlayerId} ${t.cents}`), heldCents };
};

describe("a payment waits with the game it was made for", () => {
  it("while the pot is open again nobody is asked to hand anything back", () => {
    expect(left([], true)).toEqual({ pays: [], heldCents: 3000 });
  });

  it("when the pot is final the payments count in full, and what it changed is all that is asked for", () => {
    expect(left(WON, false)).toEqual({ pays: [], heldCents: 0 });
    // The corrected hole gave Bea the lot: she is due 30 and paid 10, so 40 to her, 30 of it from Ann's hands.
    const bea = [["bea", 3000], ["ann", -1000], ["cat", -1000], ["dot", -1000]].map(([playerId, netCents]) => ({ playerId: playerId as string, netCents: netCents as number }));
    expect(left(bea, false)).toEqual({ pays: ["ann>bea 4000"], heldCents: 0 });
  });

  it("a bill paid while a pot is open still counts, and only the rest waits", () => {
    // Bea owes Ann 4 for lunch and nothing else is owed; she had handed over 10.
    const lunch = [{ playerId: "ann", netCents: 400 }, { playerId: "bea", netCents: -400 }];
    expect(left(lunch, true, [PAID[0]])).toEqual({ pays: [], heldCents: 600 });
  });
});
