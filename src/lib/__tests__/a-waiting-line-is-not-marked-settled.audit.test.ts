import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A RECORDED PAYMENT THAT WOULD TURN ROUND WAITS, AND IS NOT MARKED SETTLED (row M12), on real rows.
 *
 * Worked by hand. zz Ann, Bea, Cat and Dot put $10 each in a group's own skins pot. Ann's 3s beat everybody's 4s on every
 * hole, so when the pot is final she is $30 up and each of the others $10 down. Bea has already paid Ann her $10.
 *
 *   The game is NOT final (Bea's 18th is not in): the pot pays nothing yet. Ann -1000 (she holds Bea's ten), Bea +1000.
 *     The list is Ann > Bea 1000, and all of it waits: asking for it back makes two payments where none was needed.
 *   And Bea paid a $60 dinner for the two of them, $30 each: Ann -1000 - 3000 = -4000, Bea +4000.
 *     The list is Ann > Bea 4000: 3000 is asked with its press and 1000 waits. Ann is never square.
 *   The game is final: Ann +3000 - 1000 = +2000, Bea -1000 + 1000 = 0, Cat -1000, Dot -1000.
 *     The list is Cat > Ann 1000 and Dot > Ann 1000. Nothing waits and Bea is square.
 *
 * WHAT IS STILL HELD (Treasurer and Golf Product Lead, 2 Jan 2027; written before the build). Money waits only while it is
 * still held: the two people's payments are read in the order recorded. Bea's to Ann add to what is held. Ann's to Bea do not
 * come off it, but after one no more is held than was still owed on the line (what was owed when it was recorded, less the
 * payment, never under nought); one that does not say what was owed comes off whole. Each row below says its sum by hand.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));
const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session }));

import { PrismaClient } from "@prisma/client";
import { recordSettlement } from "@/app/actions/expenses";
import { moneyFor } from "@/lib/services/expenses";
import { LEVEL, moneyClub, WHO, type MoneyEvent } from "./money-fixture";

const TAG = "zz-line-waits";
const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  await club.scrub();
  await prisma.$disconnect();
}, 60_000);

const THREES = new Array(18).fill(3);
const NOT_IN = [...LEVEL.slice(0, 17), null];
/** The pot waits on Bea's 18th, and Bea has paid Ann $10 on a page opened a minute ago. */
async function beaPaidAndTheGameWaits() {
  const e = await club.event();
  const stageId = await e.stage();
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? THREES : w === "Bea" ? NOT_IN : LEVEL, { status: "certified" });
  await prisma.skinsPot.create({
    data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "Our four", buyInCents: 1000, entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) } },
  });
  await prisma.settlement.create({ data: { eventId: e.eventId, fromPlayerId: e.id.Bea, toPlayerId: e.id.Ann, cents: 1000, recordedBy: "zz", settledAt: new Date(Date.now() - 60_000) } });
  return { e, stageId };
}
const signIn = (e: MoneyEvent, w: (typeof WHO)[number]) => {
  who.session = { eventId: e.eventId, email: e.email(w), name: w, role: "player", viewRole: "player" };
};
const asTheDesk = (e: MoneyEvent) => {
  who.session = { eventId: e.eventId, email: `${TAG}.desk@example.invalid`, name: "zz Rowan", role: "admin", viewRole: "admin" };
};
const dinner = (e: MoneyEvent, amountCents = 6000) =>
  prisma.expense.create({
    data: { eventId: e.eventId, paidBy: e.id.Bea, description: "Dinner", amountCents, createdBy: "zz", shares: { create: [{ playerId: e.id.Ann }, { playerId: e.id.Bea }] } },
  });
const short = (name: string) => name.split(" ").pop();
/** The list as it is asked: who pays whom, the line's cents, and how many of them wait. */
const list = (view: Awaited<ReturnType<typeof moneyFor>>) => view.transfers.map((t) => `${short(t.fromName)}>${short(t.toName)} ${t.cents} waits ${t.waitsCents ?? 0}`).sort();
const stands = (view: Awaited<ReturnType<typeof moneyFor>>, e: MoneyEvent, w: (typeof WHO)[number]) => {
  const row = view.standing.find((s) => s.playerId === e.id[w]);
  return [row?.netCents ?? 0, row?.waitsCents ?? 0];
};
const payments = (e: MoneyEvent) => prisma.settlement.count({ where: { eventId: e.eventId } });
/** What the door answers a press on a $10 line from Ann to Bea all of which waits: nothing of it can be recorded now. */
const THE_TEN_WAITS = `Not recorded. $10.00 from ${TAG} Ann to ${TAG} Bea waits for a game that is not final yet. It is worked out when the game is final.`;
/** What Ann has recorded paying Bea, newest first. */
const annsPayments = (e: MoneyEvent) => prisma.settlement.findMany({ where: { eventId: e.eventId, fromPlayerId: e.id.Ann, toPlayerId: e.id.Bea }, orderBy: { settledAt: "desc" } });
/** Bea's 18th goes in: every card is whole and the pot is final. */
const theGameIsFinal = (e: MoneyEvent, stageId: string) => prisma.scorecard.updateMany({ where: { stageId, playerId: e.id.Bea }, data: { strokes: JSON.stringify(LEVEL) } });
/** The list when the pot is final and Bea's ten stays paid: Cat and Dot each hand Ann $10, and nothing waits. */
const P8_LIST = ["Cat>Ann 1000 waits 0", "Dot>Ann 1000 waits 0"];

describe("the game is not final, and Bea has paid Ann", () => {
  it("P1: the line stays in the list and all of it waits; every figure is the one it always was", async () => {
    const { e } = await beaPaidAndTheGameWaits();
    const view = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(view.gamesWait, "fixture: the pot is not final").toBe(true);
    expect(list(view)).toEqual(["Ann>Bea 1000 waits 1000"]);
    expect([view.netCents, stands(view, e, "Ann"), stands(view, e, "Bea")]).toEqual([-1000, [-1000, 1000], [1000, 1000]]);
  });

  it("P10: a second phone presses Mark settled on the waiting line: refused in words at the door, by a player and by the desk, and nothing is recorded", async () => {
    const { e } = await beaPaidAndTheGameWaits();
    const refused = `Not recorded. $10.00 from ${TAG} Ann to ${TAG} Bea waits for a game that is not final yet. It is worked out when the game is final.`;
    signIn(e, "Ann");
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 1000)).toEqual({ ok: false, error: refused });
    asTheDesk(e);
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 1000)).toEqual({ ok: false, error: refused });
    expect(await payments(e), "only Bea's own payment").toBe(1);
    expect(list(await moneyFor(e.eventId, e.email("Bea"), { isStaff: true })), "the first phone's list is as it was").toEqual(["Ann>Bea 1000 waits 1000"]);
  });

  it("P2: with $30 owed for dinner the line is $40: $30 is asked and recorded, $10 waits, and Ann is never called square", async () => {
    const { e } = await beaPaidAndTheGameWaits();
    await dinner(e);
    const view = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(list(view)).toEqual(["Ann>Bea 4000 waits 1000"]);
    expect([view.netCents, stands(view, e, "Ann")]).toEqual([-4000, [-4000, 1000]]);

    signIn(e, "Ann");
    const whole = await recordSettlement(e.id.Ann, e.id.Bea, 4000);
    expect(whole).toEqual({
      ok: false,
      error: `Not recorded. $10.00 from ${TAG} Ann to ${TAG} Bea waits for a game that is not final yet. It is worked out when the game is final. $30.00 can be recorded now.`,
    });
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 3000), "what is asked today is taken").toEqual({ ok: true });
    expect(await payments(e)).toBe(2);
    // By hand: the 30 was recorded when 40 was owed, so 10 was still owed after it and all of Bea's ten is still held. The
    // $10 left waits for the game, and Ann is still never square.
    const after = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect([after.netCents, list(after)]).toEqual([-1000, ["Ann>Bea 1000 waits 1000"]]);
  });

  /**
   * By hand: Ann owed 40, has paid 30, and still owes 10. Bea is owed 10. The 30 was recorded when 40 was owed, so 10 was still
   * owed after it: all of Bea's ten is still held, and the game it was paid for is not final. Nothing is asked of Ann.
   */
  it("P2, after the $30 is recorded: the $10 left waits for the game, nothing is asked of Ann, and a press on it is refused in words", async () => {
    const { e } = await beaPaidAndTheGameWaits();
    await dinner(e);
    signIn(e, "Ann");
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 3000)).toEqual({ ok: true });
    expect((await annsPayments(e)).map((p) => [p.cents, p.owedCents]), "the payment says what was owed when it was made").toEqual([[3000, 4000]]);
    const after = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(after.gamesWait, "fixture: the pot is still not final").toBe(true);
    expect(list(after)).toEqual(["Ann>Bea 1000 waits 1000"]);
    expect([stands(after, e, "Ann"), stands(after, e, "Bea")]).toEqual([[-1000, 1000], [1000, 1000]]);
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 1000), "a press on the $10 that waits").toEqual({ ok: false, error: THE_TEN_WAITS });
    expect(await payments(e), "Bea's payment and Ann's $30").toBe(2);
  });

  it("CONTROL: with no payment recorded nothing waits: Ann's $30 for dinner is asked and taken, in the same game that is not final", async () => {
    const { e } = await beaPaidAndTheGameWaits();
    await prisma.settlement.deleteMany({ where: { eventId: e.eventId } });
    await dinner(e);
    const view = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(list(view)).toEqual(["Ann>Bea 3000 waits 0"]);
    signIn(e, "Ann");
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 3000)).toEqual({ ok: true });
  });
});

describe("what waits is what is still held, read in the order recorded", () => {
  /**
   * (a) By hand: Bea paid Ann 10 and Ann handed it back when 10 was owed, so nothing was still owed after it and nothing is
   * held. Bea then paid a $20 dinner for the two, $10 each: Ann -1000, Bea +1000. The list is Ann > Bea 1000 and none of it
   * waits. (d) The game final, after Ann has paid for the dinner: Ann +3000 (the pot) - 1000 (dinner) - 1000 (received)
   * + 2000 (paid) = +3000; Bea -1000 + 1000 + 1000 - 2000 = -1000; Cat -1000; Dot -1000. Bea owes her stake again.
   */
  it("(a) and (d): Ann has handed the $10 back, so a later $10 for dinner is asked today and is taken; the game final, nothing waits", async () => {
    const { e, stageId } = await beaPaidAndTheGameWaits();
    // A fixture row, because the door takes no hand-back while the game waits: that is the rule at work. Stamped by hand,
    // after Bea's payment of a minute ago and more than the 15 seconds in which the door reads a same payment as one press.
    await prisma.settlement.create({
      data: { eventId: e.eventId, fromPlayerId: e.id.Ann, toPlayerId: e.id.Bea, cents: 1000, owedCents: 1000, recordedBy: "zz", settledAt: new Date(Date.now() - 30_000) },
    });
    await dinner(e, 2000);
    const view = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(view.gamesWait, "fixture: the pot is not final").toBe(true);
    expect(list(view)).toEqual(["Ann>Bea 1000 waits 0"]);
    expect([stands(view, e, "Ann"), stands(view, e, "Bea")]).toEqual([[-1000, 0], [1000, 0]]);

    signIn(e, "Ann");
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 1000), "the $10 for dinner is taken").toEqual({ ok: true });
    expect(await payments(e), "Bea's ten, the hand-back and the dinner").toBe(3);
    const after = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect([after.netCents, list(after)]).toEqual([0, []]);

    await theGameIsFinal(e, stageId);
    const final = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(final.gamesWait).toBe(false);
    expect(list(final)).toEqual(["Bea>Ann 1000 waits 0", ...P8_LIST]);
    expect([stands(final, e, "Ann"), stands(final, e, "Bea"), stands(final, e, "Cat"), stands(final, e, "Dot")]).toEqual([[3000, 0], [-1000, 0], [-1000, 0], [-1000, 0]]);
  });

  /**
   * (b) By hand: the dinner first, $30 each: Ann -3000. She records the 30 when 30 was owed, so nothing was still owed after
   * it. Bea then pays Ann the 10 of the game: Ann -1000, Bea +1000, and that ten was handed over AFTER Ann's payment, so all
   * of it is held. The list is Ann > Bea 1000 and all of it waits. (d) The game final: Ann +3000 - 3000 + 3000 - 1000 = +2000,
   * Bea -1000 + 3000 - 3000 + 1000 = 0: P8's list.
   */
  it("(b) and (d): Ann paid for dinner before Bea paid the $10 of the game: the $10 waits, and a press on it is refused; the game final, nothing waits", async () => {
    const { e, stageId } = await beaPaidAndTheGameWaits();
    await prisma.settlement.deleteMany({ where: { eventId: e.eventId } });
    await dinner(e);
    expect(list(await moneyFor(e.eventId, e.email("Ann"), { isStaff: true })), "nothing is paid yet: the dinner is asked").toEqual(["Ann>Bea 3000 waits 0"]);
    signIn(e, "Ann");
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 3000)).toEqual({ ok: true });
    const [anns] = await annsPayments(e);
    expect([anns.cents, anns.owedCents], "the door wrote what was owed").toEqual([3000, 3000]);
    // Bea's payment, stamped by hand one second after Ann's.
    await prisma.settlement.create({
      data: { eventId: e.eventId, fromPlayerId: e.id.Bea, toPlayerId: e.id.Ann, cents: 1000, recordedBy: "zz", settledAt: new Date(anns.settledAt.getTime() + 1000) },
    });

    const view = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(view.gamesWait, "fixture: the pot is not final").toBe(true);
    expect(list(view)).toEqual(["Ann>Bea 1000 waits 1000"]);
    expect([stands(view, e, "Ann"), stands(view, e, "Bea")]).toEqual([[-1000, 1000], [1000, 1000]]);
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 1000)).toEqual({ ok: false, error: THE_TEN_WAITS });
    expect(await payments(e)).toBe(2);

    await theGameIsFinal(e, stageId);
    const final = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(final.gamesWait).toBe(false);
    expect(list(final)).toEqual(P8_LIST);
    expect([stands(final, e, "Ann"), stands(final, e, "Bea"), stands(final, e, "Cat"), stands(final, e, "Dot")]).toEqual([[2000, 0], [0, 0], [-1000, 0], [-1000, 0]]);
  });

  /**
   * (c) By hand, as P2: Ann owed 40, and 30 of it is recorded for her by somebody else: she owes 10, recorded against 40 owed,
   * so all of Bea's ten is still held. Who pressed changes nothing. (d) The game final: P8's list, as (b).
   */
  it.each([
    ["the desk", (e: MoneyEvent) => asTheDesk(e)],
    ["Bea, on her own phone", (e: MoneyEvent) => signIn(e, "Bea")],
  ] as const)("(c) and (d): Ann's $30 recorded by %s: the $10 left waits all the same, and a press on it is refused; the game final, nothing waits", async (by, recorder) => {
    const { e, stageId } = await beaPaidAndTheGameWaits();
    await dinner(e);
    recorder(e);
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 3000)).toEqual({ ok: true });
    expect((await annsPayments(e)).map((p) => [p.cents, p.owedCents])).toEqual([[3000, 4000]]);
    const view = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(list(view)).toEqual(["Ann>Bea 1000 waits 1000"]);
    expect([stands(view, e, "Ann"), stands(view, e, "Bea")]).toEqual([[-1000, 1000], [1000, 1000]]);
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 1000), `a press on the $10 that waits, by ${by}`).toEqual({ ok: false, error: THE_TEN_WAITS });
    expect(await payments(e), `Bea's payment and the $30 recorded by ${by}`).toBe(2);

    await theGameIsFinal(e, stageId);
    const final = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(final.gamesWait).toBe(false);
    expect(list(final)).toEqual(P8_LIST);
    expect([stands(final, e, "Ann"), stands(final, e, "Bea")]).toEqual([[2000, 0], [0, 0]]);
  });

  /**
   * By hand: Bea paid Ann 10, and Ann paid Bea 4 on a row that does not say what was owed: it comes off whole. Ann -1000 + 400
   * = -600, and 10 less 4 = 6 is held: all of the $6 line waits. The game final: Ann +3000 - 1000 + 400 = +2400, Bea -1000
   * + 1000 - 400 = -400, Cat -1000, Dot -1000.
   */
  it("a payment that does not say what was owed comes off whole: $10 less $4, and the $6 line waits; the game final, nothing waits", async () => {
    const { e, stageId } = await beaPaidAndTheGameWaits();
    await prisma.settlement.create({ data: { eventId: e.eventId, fromPlayerId: e.id.Ann, toPlayerId: e.id.Bea, cents: 400, recordedBy: "zz", settledAt: new Date(Date.now() - 30_000) } });
    expect((await annsPayments(e)).map((p) => p.owedCents), "fixture: the row does not say what was owed").toEqual([null]);
    const view = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(list(view)).toEqual(["Ann>Bea 600 waits 600"]);
    expect([stands(view, e, "Ann"), stands(view, e, "Bea")]).toEqual([[-600, 600], [600, 600]]);

    await theGameIsFinal(e, stageId);
    const final = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(final.gamesWait).toBe(false);
    expect(list(final)).toEqual(["Bea>Ann 400 waits 0", ...P8_LIST]);
  });
});

describe("the game becomes final", () => {
  it("P8: Ann won $30: Cat and Dot each hand her $10, Bea is square, and no line is left from the wait", async () => {
    const { e, stageId } = await beaPaidAndTheGameWaits();
    await prisma.scorecard.updateMany({ where: { stageId, playerId: e.id.Bea }, data: { strokes: JSON.stringify(LEVEL) } });
    const view = await moneyFor(e.eventId, e.email("Bea"), { isStaff: true });
    expect(view.gamesWait).toBe(false);
    expect(list(view)).toEqual(["Cat>Ann 1000 waits 0", "Dot>Ann 1000 waits 0"]);
    expect([stands(view, e, "Ann"), stands(view, e, "Bea"), stands(view, e, "Cat"), stands(view, e, "Dot")]).toEqual([[2000, 0], [0, 0], [-1000, 0], [-1000, 0]]);
    signIn(e, "Cat");
    expect(await recordSettlement(e.id.Cat, e.id.Ann, 1000), "the press is back with the line").toEqual({ ok: true });
  });
});
