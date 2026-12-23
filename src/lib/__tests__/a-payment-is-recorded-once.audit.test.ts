import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * H6 2 and 3 (12 Dec 2026), on real rows. Worked by hand: $10 each in a group's own skins pot, Ann takes every hole, so
 * Bea, Cat and Dot each hand her $10 and everybody is square.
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

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-paid-once");
beforeAll(club.open, 60_000);
afterAll(async () => {
  await club.scrub();
  await prisma.$disconnect();
}, 60_000);

const THREES = new Array(18).fill(3);
async function annWonIt(data: Parameters<typeof club.event>[0] = {}) {
  const e = await club.event(data);
  const stageId = await e.stage();
  // Signed (D19-MONEY-RETURNED): an open round's pot pays on returned cards, and the payment is what this file asks about.
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? THREES : LEVEL, { status: "certified" });
  await prisma.skinsPot.create({
    data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "Our four", buyInCents: 1000, entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) } },
  });
  return { e, stageId };
}
const signIn = (e: MoneyEvent, w: (typeof WHO)[number]) => {
  who.session = { eventId: e.eventId, email: e.email(w), name: w, role: "player", viewRole: "player" };
};
/** The double-tap window is over: the two of them press on pages opened before. */
const aMinuteLater = (eventId: string) => prisma.settlement.updateMany({ where: { eventId }, data: { settledAt: new Date(Date.now() - 60_000) } });
/** Ann pays for a lunch of 20, Bea's half of it ten dollars more. */
const lunch = (e: MoneyEvent) =>
  prisma.expense.create({
    data: { eventId: e.eventId, paidBy: e.id.Ann, description: "Lunch", amountCents: 2000, createdBy: "zz", shares: { create: [{ playerId: e.id.Ann }, { playerId: e.id.Bea }] } },
  });

describe("a payment is recorded once", () => {
  it("the payer and then the winner press Mark settled for the same ten dollars", async () => {
    const { e } = await annWonIt();
    signIn(e, "Bea");
    expect(await recordSettlement(e.id.Bea, e.id.Ann, 1000)).toEqual({ ok: true });
    await aMinuteLater(e.eventId);
    signIn(e, "Ann");
    const again = await recordSettlement(e.id.Bea, e.id.Ann, 1000);
    expect(again.ok).toBe(false);
    expect(again.error).toContain("already recorded");
    expect(await prisma.settlement.count({ where: { eventId: e.eventId } })).toBe(1);
  });

  it("the same amount owed a second time is a second payment", async () => {
    const { e } = await annWonIt();
    signIn(e, "Bea");
    await recordSettlement(e.id.Bea, e.id.Ann, 1000);
    await aMinuteLater(e.eventId);
    await lunch(e);
    expect(await recordSettlement(e.id.Bea, e.id.Ann, 1000)).toEqual({ ok: true });
    expect(await prisma.settlement.count({ where: { eventId: e.eventId } })).toBe(2);
  });

  it("while the standings are held, a player's same payment is recorded once, and a second is the organizer's to record", async () => {
    const answers = [];
    for (const owedAgain of [false, true]) {
      const { e } = await annWonIt({ leaderboardVisibility: "staff" });
      signIn(e, "Bea");
      expect(await recordSettlement(e.id.Bea, e.id.Ann, 1000)).toEqual({ ok: true });
      await aMinuteLater(e.eventId);
      if (owedAgain) await lunch(e);
      answers.push(await recordSettlement(e.id.Bea, e.id.Ann, 1000));
      expect(await prisma.settlement.count({ where: { eventId: e.eventId } }), `owed again: ${owedAgain}`).toBe(1);
      if (!owedAgain) continue;
      who.session = { eventId: e.eventId, email: "zz-paid-once.desk@example.invalid", name: "Rowan", role: "admin", viewRole: "admin" };
      expect(await recordSettlement(e.id.Bea, e.id.Ann, 1000), "the organizer records it").toEqual({ ok: true });
      expect(await prisma.settlement.count({ where: { eventId: e.eventId } })).toBe(2);
    }
    expect(answers[0]).toMatchObject({ ok: false, error: expect.stringContaining("already recorded") });
    expect(answers[1], "the same answer either way").toEqual(answers[0]);

    // CONTROL: the board open to the players, the second ten dollars is a second payment.
    const { e } = await annWonIt({ leaderboardVisibility: "participants" });
    signIn(e, "Bea");
    await recordSettlement(e.id.Bea, e.id.Ann, 1000);
    await aMinuteLater(e.eventId);
    await lunch(e);
    expect(await recordSettlement(e.id.Bea, e.id.Ann, 1000)).toEqual({ ok: true });
  });

  it("two presses at the same moment write one row", async () => {
    const { e } = await annWonIt();
    signIn(e, "Bea");
    const both = await Promise.all([recordSettlement(e.id.Bea, e.id.Ann, 1000), recordSettlement(e.id.Bea, e.id.Ann, 1000)]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(await prisma.settlement.count({ where: { eventId: e.eventId } })).toBe(1);
  });
});

describe("what has been paid counts, whatever is still to be played", () => {
  it("a hole cleared after everybody paid: the payments stand, the screen is told a game is open, and the hole makes it square", async () => {
    const { e, stageId } = await annWonIt();
    await prisma.settlement.createMany({
      data: (["Bea", "Cat", "Dot"] as const).map((w) => ({ eventId: e.eventId, fromPlayerId: e.id[w], toPlayerId: e.id.Ann, cents: 1000, recordedBy: "zz" })),
    });
    expect(await moneyFor(e.eventId, e.email("Ann"))).toMatchObject({ netCents: 0, gamesWait: false, transfers: [] });

    const score = (strokes: (number | null)[]) =>
      prisma.scorecard.updateMany({ where: { stageId, playerId: e.id.Bea }, data: { strokes: JSON.stringify(strokes) } });
    await score([...LEVEL.slice(0, 17), null]);
    // Ann holds 30 of theirs and the pot is won by nobody yet.
    expect(await moneyFor(e.eventId, e.email("Ann"))).toMatchObject({ netCents: -3000, settledCents: -3000, gamesWait: true });

    await score(LEVEL);
    expect(await moneyFor(e.eventId, e.email("Ann"))).toMatchObject({ netCents: 0, gamesWait: false, transfers: [] });
  });

  it("two dinners on a trip with Sunday's contest still to play: Ann owes Bea thirty", async () => {
    const { e } = await annWonIt();
    await prisma.skinsPot.deleteMany({ where: { eventId: e.eventId } });
    const sunday = await e.stage();
    await prisma.contest.create({ data: { eventId: e.eventId, stageId: sunday, kind: "closest-to-pin", name: "Nearest the pin", buyInCents: 1000, entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: false })) } } });
    const dinner = (by: "Ann" | "Bea") =>
      prisma.expense.create({ data: { eventId: e.eventId, paidBy: e.id[by], description: "Dinner", amountCents: 12000, createdBy: "zz", shares: { create: WHO.map((w) => ({ playerId: e.id[w] })) } } });
    await dinner("Ann");
    await prisma.settlement.createMany({
      data: (["Bea", "Cat", "Dot"] as const).map((w) => ({ eventId: e.eventId, fromPlayerId: e.id[w], toPlayerId: e.id.Ann, cents: 3000, recordedBy: "zz" })),
    });
    await dinner("Bea");
    const view = await moneyFor(e.eventId, e.email("Ann"));
    expect(view.netCents).toBe(-3000);
    const short = (n: string) => n.split(" ").pop();
    expect(view.transfers.map((t) => `${short(t.fromName)}>${short(t.toName)} ${t.cents}`).sort()).toEqual(["Ann>Bea 3000", "Cat>Bea 3000", "Dot>Bea 3000"]);
    expect(view.waitingContests).toEqual([]);
  });
});
