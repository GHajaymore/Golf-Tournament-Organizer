import { describe, expect, it } from "vitest";
import { stakesInHand, THE_POT } from "../pot-in-hand";
import { combinedBalances } from "../expenses";
import { settle } from "../money";

/**
 * Worked by hand, from the cash and not from the code: four players hand the organizer $10 each, so the tin holds $40. Ann
 * wins every skin. She is $30 up on the day and has already put $10 in, so the tin owes her $40; the other three are $10
 * down and have already paid it, so nobody owes anybody else anything.
 */
const POT = { groupKey: "", entryMode: "opt-in" as const, casual: false, corrected: true, stakeCents: 1000 };
const WON = [["ann", 3000], ["bea", -1000], ["cat", -1000], ["dot", -1000]].map(([playerId, netCents]) => ({ playerId: playerId as string, netCents: netCents as number }));
const pays = (inHand: ReturnType<typeof stakesInHand>) => settle(combinedBalances(WON, inHand)).map((t) => `${t.fromPlayerId}>${t.toPlayerId} ${t.cents}`);

describe("a ticked stake is cash the organizer holds", () => {
  it("the pot pays the winner all of it, and nobody is charged twice", () => {
    expect(pays(stakesInHand({ ...POT, ticked: ["ann", "bea", "cat", "dot"] }))).toEqual([`${THE_POT}>ann 4000`]);
  });

  it("with nobody's cash in hand the losers still owe, and every figure sums to nought either way", () => {
    expect(pays(stakesInHand({ ...POT, ticked: [] }))).toEqual(["bea>ann 1000", "cat>ann 1000", "dot>ann 1000"]);
    const two = stakesInHand({ ...POT, ticked: ["ann", "bea"] });
    expect(two.reduce((s, n) => s + n.netCents, 0)).toBe(0);
    // $20 in the tin: Ann is due 40 in all, 20 of it from the tin and 10 each from the two who have not paid.
    expect(pays(two).sort()).toEqual(["cat>ann 1000", "dot>ann 1000", `${THE_POT}>ann 2000`].sort());
  });

  it("reads a tick only where somebody makes one, and leaves a completed settle-up as published", () => {
    const ticked = ["ann", "bea", "cat", "dot"];
    for (const not of [{ casual: true }, { groupKey: "Group 1" }, { entryMode: "opt-out" as const }, { corrected: false }, { stakeCents: 0 }]) {
      expect(stakesInHand({ ...POT, ticked, ...not })).toEqual([]);
    }
  });
});
