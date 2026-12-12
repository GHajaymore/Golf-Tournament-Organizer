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
async function annWonIt() {
  const e = await club.event();
  const stageId = await e.stage();
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? THREES : LEVEL);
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
    // Ann pays for a lunch of 20, Bea's half of it ten dollars more.
    await prisma.expense.create({
      data: { eventId: e.eventId, paidBy: e.id.Ann, description: "Lunch", amountCents: 2000, createdBy: "zz", shares: { create: [{ playerId: e.id.Ann }, { playerId: e.id.Bea }] } },
    });
    expect(await recordSettlement(e.id.Bea, e.id.Ann, 1000)).toEqual({ ok: true });
    expect(await prisma.settlement.count({ where: { eventId: e.eventId } })).toBe(2);
  });

  it("two presses at the same moment write one row", async () => {
    const { e } = await annWonIt();
    signIn(e, "Bea");
    const both = await Promise.all([recordSettlement(e.id.Bea, e.id.Ann, 1000), recordSettlement(e.id.Bea, e.id.Ann, 1000)]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(await prisma.settlement.count({ where: { eventId: e.eventId } })).toBe(1);
  });
});

describe("a hole cleared after everybody has paid", () => {
  it("asks for nothing back while the pot waits, and is square again when the hole is in", async () => {
    const { e, stageId } = await annWonIt();
    await prisma.settlement.createMany({
      data: (["Bea", "Cat", "Dot"] as const).map((w) => ({ eventId: e.eventId, fromPlayerId: e.id[w], toPlayerId: e.id.Ann, cents: 1000, recordedBy: "zz" })),
    });
    expect((await moneyFor(e.eventId, e.email("Ann"))).transfers).toEqual([]);

    const score = (strokes: (number | null)[]) =>
      prisma.scorecard.updateMany({ where: { stageId, playerId: e.id.Bea }, data: { strokes: JSON.stringify(strokes) } });
    await score([...LEVEL.slice(0, 17), null]);
    const open = await moneyFor(e.eventId, e.email("Ann"));
    expect(open.transfers).toEqual([]);
    expect(open).toMatchObject({ netCents: 0, settledCents: 0, heldCents: 3000 });
    expect(open.settlements).toHaveLength(3);

    await score(LEVEL);
    expect(await moneyFor(e.eventId, e.email("Ann"))).toMatchObject({ netCents: 0, heldCents: 0, transfers: [] });
  });
});
