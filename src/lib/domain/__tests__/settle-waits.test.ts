import { describe, expect, it } from "vitest";
import { settle } from "@/lib/domain/money";
import { THE_POT } from "@/lib/domain/pot-in-hand";
import { LINE_WAITS, askedNow, moreWaits, paidYouAndWaits, waitingPart, waitingRefusal, waitsForAGame, youPaidAndWaits, type Payment } from "@/lib/domain/settle-waits";

/**
 * A RECORDED PAYMENT THAT TURNS ROUND WHILE A GAME WAITS (row M12; Golf Product Lead, 24 Dec 2026, ruling 1, and the
 * treasurer's five cases of 27 Dec 2026, ruling 6).
 *
 * Every figure is worked BY HAND, in cents, before the code is asked. A four-ball: zz-Ann, zz-Bea, zz-Cat, zz-Dot, $10
 * each on birdies. A balance is "is owed" when positive. The list is `settle`'s, untouched, and is checked against the hand
 * list first; then how much of each line waits.
 *
 *   P1  Bea has paid Ann $10, and the games go back to nought.   Ann -1000, Bea +1000.        Ann > Bea 1000: all of it waits.
 *   P2  and Ann owes Bea $30 for dinner.                          Ann -4000, Bea +4000.        Ann > Bea 4000: 1000 waits, 3000 asked.
 *   P3  Dot paid $80 green fees, $20 a head; Bea has paid Ann $10. Dot +6000, Ann -3000 (-2000 fees, -1000 received),
 *       Bea -1000 (-2000 fees, +1000 paid), Cat -2000.           Ann > Dot 3000, Cat > Dot 2000, Bea > Dot 1000: none waits.
 *   P5  Bea paid Ann $10 and Ann paid Bea $10.                    Nought each, no line; the limit is 1000 - 1000 = 0.
 *   P8  the game is final and Ann wins $30 (the three stakes).    Ann +3000 -1000 = +2000, Bea -1000 +1000 = 0, Cat -1000,
 *       Dot -1000.                                               Cat > Ann 1000, Dot > Ann 1000: nothing left from the wait.
 *   P11 Bea paid Ann $10, and the list asks Ann > Bea $25.        1000 waits, 1500 asked.
 */
const FOUR = ["ann", "bea", "cat", "dot"];
const pay = (fromPlayerId: string, toPlayerId: string, cents: number): Payment => ({ fromPlayerId, toPlayerId, cents });
const nets = (by: Record<string, number>) => Object.entries(by).map(([playerId, netCents]) => ({ playerId, netCents }));
const BEA_PAID_ANN = [pay("bea", "ann", 1000)];
const BIRDIES_WAITS = [FOUR];

describe("how much of a line waits", () => {
  it("P1: the whole $10 waits", () => {
    const list = settle(nets({ ann: -1000, bea: 1000, cat: 0, dot: 0 }));
    expect(list).toEqual([pay("ann", "bea", 1000)]);
    expect(waitingPart(list[0], { gamesWaiting: BIRDIES_WAITS, paid: BEA_PAID_ANN })).toBe(1000);
  });

  it("P2: with $30 owed for dinner on the same line, $10 waits and $30 is asked", () => {
    const list = settle(nets({ ann: -4000, bea: 4000, cat: 0, dot: 0 }));
    expect(list).toEqual([pay("ann", "bea", 4000)]);
    const waits = waitingPart(list[0], { gamesWaiting: BIRDIES_WAITS, paid: BEA_PAID_ANN });
    expect([waits, list[0].cents - waits]).toEqual([1000, 3000]);
  });

  it("P3: a line to a third person never waits, so Ann is asked for Dot's $30 today", () => {
    const list = settle(nets({ dot: 6000, ann: -3000, bea: -1000, cat: -2000 }));
    expect(list).toEqual([pay("ann", "dot", 3000), pay("cat", "dot", 2000), pay("bea", "dot", 1000)]);
    expect(list.map((line) => waitingPart(line, { gamesWaiting: BIRDIES_WAITS, paid: BEA_PAID_ANN }))).toEqual([0, 0, 0]);
  });

  it("P4: no payment recorded, so nothing waits", () => {
    expect(settle(nets({ ann: 0, bea: 0, cat: 0, dot: 0 }))).toEqual([]);
    expect(waitingPart(pay("ann", "bea", 1000), { gamesWaiting: BIRDIES_WAITS, paid: [] })).toBe(0);
  });

  it("P5: each has paid the other $10, so the limit is nought", () => {
    expect(settle(nets({ ann: 0, bea: 0 }))).toEqual([]);
    expect(waitingPart(pay("ann", "bea", 1000), { gamesWaiting: BIRDIES_WAITS, paid: [...BEA_PAID_ANN, pay("ann", "bea", 1000)] })).toBe(0);
  });

  it("P6: no game waits, so an overpayment is asked today", () => {
    expect(waitingPart(pay("ann", "bea", 1000), { gamesWaiting: [], paid: BEA_PAID_ANN })).toBe(0);
  });

  it("P7: Bea's stake is out of the game that waits, so it is asked today; and two games that each hold one of them hold nothing", () => {
    expect(waitingPart(pay("ann", "bea", 1000), { gamesWaiting: [["ann", "cat", "dot"]], paid: BEA_PAID_ANN })).toBe(0);
    expect(waitingPart(pay("ann", "bea", 1000), { gamesWaiting: [["ann", "cat"], ["bea", "dot"]], paid: BEA_PAID_ANN })).toBe(0);
    expect(waitingPart(pay("ann", "bea", 1000), { gamesWaiting: [["ann", "cat"], ["bea", "ann"]], paid: BEA_PAID_ANN }), "CONTROL: one game holds both").toBe(1000);
  });

  it("P8: the game is final and Ann won $30: Bea is square, and no line is left over from the wait", () => {
    const list = settle(nets({ ann: 2000, bea: 0, cat: -1000, dot: -1000 }));
    expect(list).toEqual([pay("cat", "ann", 1000), pay("dot", "ann", 1000)]);
    expect(list.map((line) => waitingPart(line, { gamesWaiting: [], paid: BEA_PAID_ANN }))).toEqual([0, 0]);
  });

  it("P9: a line to or from the pot never waits, whatever was paid into it", () => {
    const withThePot = { gamesWaiting: [[...FOUR, THE_POT]], paid: [pay(THE_POT, "ann", 1000), pay("ann", THE_POT, 4000)] };
    expect(waitingPart(pay("ann", THE_POT, 1000), withThePot)).toBe(0);
    expect(waitingPart(pay(THE_POT, "ann", 1000), withThePot)).toBe(0);
  });

  it("P11: over the limit, $10 waits and $15 is asked", () => {
    const waits = waitingPart(pay("ann", "bea", 2500), { gamesWaiting: BIRDIES_WAITS, paid: BEA_PAID_ANN });
    expect([waits, 2500 - waits]).toEqual([1000, 1500]);
  });

  it("a line that does not run back along a payment is asked: Bea, who paid, still owing Ann more", () => {
    expect(waitingPart(pay("bea", "ann", 1000), { gamesWaiting: BIRDIES_WAITS, paid: BEA_PAID_ANN })).toBe(0);
  });

  it("two payments the same way add up, and one the other way comes off: 1000 + 500 - 300 = 1200", () => {
    const paid = [...BEA_PAID_ANN, pay("bea", "ann", 500), pay("ann", "bea", 300), pay("cat", "ann", 9000)];
    expect(waitingPart(pay("ann", "bea", 5000), { gamesWaiting: BIRDIES_WAITS, paid })).toBe(1200);
  });
});

describe("a person's figure as it is asked now", () => {
  it("is what stands less what waits, on its own side of nought and never past it", () => {
    expect([askedNow(-4000, 1000), askedNow(4000, 1000), askedNow(-1000, 1000), askedNow(1000, 1000), askedNow(-1000, 0), askedNow(500, 900)]).toEqual([-3000, 3000, 0, 0, -1000, 0]);
    expect(Object.is(askedNow(-1000, 1000), 0), "never minus nought").toBe(true);
  });
});

describe("the words, exactly as ruled", () => {
  it("says each of them, and never held, refund or bet", () => {
    const said = [
      paidYouAndWaits("zz-Bea", "$10.00"),
      youPaidAndWaits("zz-Ann", "$10.00"),
      moreWaits("$10.00"),
      LINE_WAITS,
      waitsForAGame("$10.00"),
      waitingRefusal("zz-Ann", "zz-Bea", "$10.00", ""),
      waitingRefusal("zz-Ann", "zz-Bea", "$10.00", "$30.00"),
    ];
    expect(said).toEqual([
      "zz-Bea has paid you $10.00, and a game you are both in is not final yet. Nothing to hand back now. It is worked out when the game is final.",
      "You have paid zz-Ann $10.00, and a game you are both in is not final yet. It is counted when the game is final.",
      "$10.00 more waits for a game that is not final yet.",
      "Waits for a game that is not final yet.",
      "$10.00 waits for a game",
      "Not recorded. $10.00 from zz-Ann to zz-Bea waits for a game that is not final yet. It is worked out when the game is final.",
      "Not recorded. $10.00 from zz-Ann to zz-Bea waits for a game that is not final yet. It is worked out when the game is final. $30.00 can be recorded now.",
    ]);
    for (const words of said) expect(words).not.toMatch(/\b(held|refund|bet)\b/i);
  });
});
