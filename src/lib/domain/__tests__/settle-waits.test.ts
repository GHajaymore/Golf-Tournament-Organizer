import { describe, expect, it } from "vitest";
import { settle } from "@/lib/domain/money";
import { THE_POT } from "@/lib/domain/pot-in-hand";
import { LINE_WAITS, askedNow, moreWaits, paidYouAndWaits, waitingPart, waitingRefusal, waitsForAGame, youPaidAndWaits, type Payment, type Recorded } from "@/lib/domain/settle-waits";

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
 *
 * WHAT IS STILL HELD (Treasurer and Golf Product Lead, 2 Jan 2027; rows U1 to U13, written before the build). Money waits
 * only while it is still held. The two people's payments are read in the order they were recorded. One from the payee to
 * the payer adds to what is held. One the other way does not come off it, but after it no more is held than was still owed
 * on the line (what was owed when it was recorded, less the payment, never under nought). A payment that does not say what
 * was owed comes off whole. What waits is the lesser of the line and what is held, never under nought.
 *
 * Each of those rows is worked by hand BACKWARDS, with no running figure: for every payment Ann made that says what was
 * owed, take what was still owed after it (never under nought) and add everything Bea paid AFTER it; what is held is the
 * least of those and of everything Bea ever paid. A row with a payment that does not say what was owed is worked in words.
 */
const FOUR = ["ann", "bea", "cat", "dot"];
const pay = (fromPlayerId: string, toPlayerId: string, cents: number): Payment => ({ fromPlayerId, toPlayerId, cents });
const nets = (by: Record<string, number>) => Object.entries(by).map(([playerId, netCents]) => ({ playerId, netCents }));
/** A payment on record. Each is stamped one second after the one written before it, so a list reads in the order written. */
let written = 0;
const rec = (fromPlayerId: string, toPlayerId: string, cents: number, owedCents: number | null = null): Recorded => {
  written += 1;
  return { id: `r${String(written).padStart(4, "0")}`, fromPlayerId, toPlayerId, cents, settledAt: new Date(Date.UTC(2027, 0, 2, 9, 0, written)), owedCents };
};
const BEA_PAID_ANN = [rec("bea", "ann", 1000)];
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
    expect(waitingPart(pay("ann", "bea", 1000), { gamesWaiting: BIRDIES_WAITS, paid: [...BEA_PAID_ANN, rec("ann", "bea", 1000)] })).toBe(0);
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
    const withThePot = { gamesWaiting: [[...FOUR, THE_POT]], paid: [rec(THE_POT, "ann", 1000), rec("ann", THE_POT, 4000)] };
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
    const paid = [...BEA_PAID_ANN, rec("bea", "ann", 500), rec("ann", "bea", 300), rec("cat", "ann", 9000)];
    expect(waitingPart(pay("ann", "bea", 5000), { gamesWaiting: BIRDIES_WAITS, paid })).toBe(1200);
  });
});

/**
 * The line is always Ann to Bea, and one game all four are in is not final. `B(10)`: Bea recorded paying Ann $10. `A(30, 40)`:
 * Ann recorded paying Bea $30 when the line between them stood at $40; `A(4)` does not say what was owed.
 */
describe("what waits is what is still held, read in the order recorded", () => {
  const B = (dollars: number) => rec("bea", "ann", dollars * 100);
  const A = (dollars: number, owedDollars: number | null = null) => rec("ann", "bea", dollars * 100, owedDollars === null ? null : owedDollars * 100);
  /** Of a line of so many dollars: the cents that wait, and the cents asked today. */
  const waitsAndAsked = (lineDollars: number, paid: readonly Recorded[]) => {
    const waits = waitingPart(pay("ann", "bea", lineDollars * 100), { gamesWaiting: BIRDIES_WAITS, paid });
    return [waits, lineDollars * 100 - waits];
  };

  it("U1: Bea paid $10, then Ann paid $30 of the $40 owed: the $10 left is the ten still held, so it waits", () => {
    // Ever paid by Bea: 10. After Ann's payment 40 - 30 = 10 was still owed, and Bea paid nothing later: 10. The least is 10.
    expect(waitsAndAsked(10, [B(10), A(30, 40)])).toEqual([1000, 0]);
  });

  it("U2: Bea paid $10 and Ann handed the whole $10 owed back: nothing is held, so a later $10 is asked today", () => {
    // After Ann's payment 10 - 10 = 0 was still owed, and Bea paid nothing later: 0.
    expect(waitsAndAsked(10, [B(10), A(10, 10)])).toEqual([0, 1000]);
  });

  it("U3: Ann paid the $30 she owed before Bea paid $10: the ten was handed over afterwards, so it waits", () => {
    // After Ann's payment 30 - 30 = 0 was still owed, and Bea paid 10 later: 10. Ever paid by Bea: 10. The least is 10.
    expect(waitsAndAsked(10, [A(30, 30), B(10)])).toEqual([1000, 0]);
  });

  it("U4: Bea paid $10, Ann handed the $10 owed back, then paid $20 of $30 owed: nothing is held and the $10 left is asked", () => {
    // After the first 10 - 10 = 0, nothing later: 0. After the second 30 - 20 = 10, nothing later: 10. The least is 0.
    expect(waitsAndAsked(10, [B(10), A(10, 10), A(20, 30)])).toEqual([0, 1000]);
  });

  it("U5: Bea paid $10, Ann handed it back, and Bea paid $10 again: the second ten is held, so it waits", () => {
    // After Ann's payment 10 - 10 = 0 was still owed, and Bea paid 10 later: 10. Ever paid by Bea: 20. The least is 10.
    expect(waitsAndAsked(10, [B(10), A(10, 10), B(10)])).toEqual([1000, 0]);
  });

  it("U6: paid in two parts, the ten held stays held: $10 of a $20 line waits, and then all of the $10 line", () => {
    // After 20 of 40: 20 still owed, nothing later: 20, against 10 ever paid by Bea: 10 is held. Of a line of 20, 10 is asked.
    const first = [B(10), A(20, 40)];
    expect(waitsAndAsked(20, first)).toEqual([1000, 1000]);
    // After a further 10 of 20: 10 still owed, nothing later: 10. The least of 20, 10 and 10 is 10. Of a line of 10, none is asked.
    expect(waitsAndAsked(10, [...first, A(10, 20)])).toEqual([1000, 0]);
  });

  it("U7: a payment that does not say what was owed comes off whole: $10 less $4 is $6 waiting, $4 asked", () => {
    expect(waitsAndAsked(10, [B(10), A(4)])).toEqual([600, 400]);
  });

  it("U8: such a payment recorded before anything was held still comes off whole: $30 under, plus $10, holds nothing, so $10 is asked", () => {
    // Where the book does not know what a payment paid, it asks and never holds (Treasurer, 2 Jan 2027).
    expect(waitsAndAsked(10, [A(30), B(10)])).toEqual([0, 1000]);
  });

  it("U9: mixed: $12 is held, so $12 of a $50 line waits and $38 is asked; all of an $8 line waits", () => {
    // Bea 10 and 5: 15. Ann's 3 does not say what was owed: 12. After Ann's 20 of 25: 5 still owed, and Bea paid 7 later: 12.
    // Ever paid by Bea, 22, less the 3: 19. The least is 12.
    const paid = [B(10), B(5), A(3), A(20, 25), B(7)];
    expect(waitsAndAsked(50, paid)).toEqual([1200, 3800]);
    expect(waitsAndAsked(8, paid)).toEqual([800, 0]);
  });

  it("U10: Ann paid $15 where $10 was owed, and Bea then paid $5: what was still owed is never under nought, so $5 waits and $5 is asked", () => {
    // After Ann's payment 10 - 15 is under nought: 0, and Bea paid 5 later: 5. Ever paid by Bea: 15. The least is 5.
    expect(waitsAndAsked(10, [B(10), A(15, 10), B(5)])).toEqual([500, 500]);
  });

  it("U11: two payments recorded at the same instant are read by their ids, whichever way round they are handed over", () => {
    // Bea's is "a" and is read first: 10 is held, then Ann's 10 of the 10 owed leaves nothing held. The $10 line is asked.
    const at = Date.UTC(2027, 0, 2, 12);
    const beas: Recorded = { id: "a", fromPlayerId: "bea", toPlayerId: "ann", cents: 1000, settledAt: new Date(at), owedCents: null };
    const anns: Recorded = { id: "b", fromPlayerId: "ann", toPlayerId: "bea", cents: 1000, settledAt: new Date(at), owedCents: 1000 };
    expect([waitsAndAsked(10, [beas, anns]), waitsAndAsked(10, [anns, beas])]).toEqual([[0, 1000], [0, 1000]]);
  });

  it("U12: the payments may be handed over in any order, newest first included, and the list handed over is left as it was", () => {
    // U3 and U2 again, written oldest first and handed over newest first. A frozen list cannot be put in order in place.
    const sumOne = Object.freeze([A(30, 30), B(10)].reverse());
    const theExtra = Object.freeze([B(10), A(10, 10)].reverse());
    expect([waitsAndAsked(10, sumOne), waitsAndAsked(10, theExtra)]).toEqual([[1000, 0], [0, 1000]]);
    expect([sumOne.map((p) => p.fromPlayerId), theExtra.map((p) => p.fromPlayerId)]).toEqual([["bea", "ann"], ["ann", "bea"]]);
  });

  it("U13: only the two people's own payments are read: what Cat and Ann paid one another changes nothing between Ann and Bea", () => {
    // U1, with Cat paying Ann $90 and Ann paying Cat $90 where $10 was owed.
    expect(waitsAndAsked(10, [B(10), rec("cat", "ann", 9000), A(30, 40), rec("ann", "cat", 9000, 1000)])).toEqual([1000, 0]);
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
