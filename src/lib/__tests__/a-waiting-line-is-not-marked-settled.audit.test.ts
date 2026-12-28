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
const dinner = (e: MoneyEvent) =>
  prisma.expense.create({
    data: { eventId: e.eventId, paidBy: e.id.Bea, description: "Dinner", amountCents: 6000, createdBy: "zz", shares: { create: [{ playerId: e.id.Ann }, { playerId: e.id.Bea }] } },
  });
const short = (name: string) => name.split(" ").pop();
/** The list as it is asked: who pays whom, the line's cents, and how many of them wait. */
const list = (view: Awaited<ReturnType<typeof moneyFor>>) => view.transfers.map((t) => `${short(t.fromName)}>${short(t.toName)} ${t.cents} waits ${t.waitsCents ?? 0}`).sort();
const stands = (view: Awaited<ReturnType<typeof moneyFor>>, e: MoneyEvent, w: (typeof WHO)[number]) => {
  const row = view.standing.find((s) => s.playerId === e.id[w]);
  return [row?.netCents ?? 0, row?.waitsCents ?? 0];
};
const payments = (e: MoneyEvent) => prisma.settlement.count({ where: { eventId: e.eventId } });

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
    // AS RULED, the limit is what Bea has paid Ann less what Ann has paid Bea: 1000 - 3000, so nothing waits now and the $10 is
    // asked. The amounts cannot tell the dinner from a hand-back (placed as a finding, 28 Dec 2026). Ann is still never square.
    const after = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect([after.netCents, list(after)]).toEqual([-1000, ["Ann>Bea 1000 waits 0"]]);
  });

  /**
   * WHAT HAPPENS TODAY, PINNED AND NOTHING MORE (the whole read of K3, M2). Once the $30 that was asked is on record the $10 is
   * asked at once, in the game that is still not final. The Golf Product Lead ruled on 28 Dec 2026 that the part from a game not
   * yet final keeps waiting until that game is final; that is built with the next money change, and this row changes with it.
   * By hand: Ann owed 40, has paid 30, and still owes 10. Bea is owed 10. The list asks all of it and says none of it waits.
   */
  it("P2, after the $30 is recorded, as it is today: the $10 that waited is asked, and no part of any line waits", async () => {
    const { e } = await beaPaidAndTheGameWaits();
    await dinner(e);
    signIn(e, "Ann");
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 3000)).toEqual({ ok: true });
    const after = await moneyFor(e.eventId, e.email("Ann"), { isStaff: true });
    expect(after.gamesWait, "fixture: the pot is still not final").toBe(true);
    expect(list(after)).toEqual(["Ann>Bea 1000 waits 0"]);
    expect([stands(after, e, "Ann"), stands(after, e, "Bea")]).toEqual([[-1000, 0], [1000, 0]]);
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
