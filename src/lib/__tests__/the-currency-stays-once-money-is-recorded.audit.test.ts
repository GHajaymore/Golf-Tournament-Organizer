import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * H6 7 (M11, 12 Dec 2026), on real rows: an amount already recorded does not move. 725 in the smallest unit is $7.25, and
 * was ¥725 and 0.725 dinar after the currency was changed under it.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));

import { PrismaClient } from "@prisma/client";
import { clubCurrencyRefusal, eventCurrencyRefusal } from "@/lib/services/money-recorded";
import { moneyClub, WHO, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-currency-stays");
beforeAll(club.open, 60_000);
afterAll(async () => {
  await club.scrub();
  await prisma.$disconnect();
}, 60_000);

const draft = () => club.event({ status: "draft" });
const nobodyIn = async (e: MoneyEvent, buyInCents: number) =>
  prisma.sideGame.create({ data: { eventId: e.eventId, stageId: await e.stage(), kind: "birdies", buyInCents, entryMode: "opt-in" }, select: { id: true } });

describe("a tournament's currency", () => {
  it("stays once a bill, a payment, a kitty line or a stake is in", async () => {
    const put: Array<(e: MoneyEvent) => Promise<unknown>> = [
      (e) => prisma.expense.create({ data: { eventId: e.eventId, paidBy: e.id.Ann, description: "Cart", amountCents: 725, shares: { create: WHO.map((w) => ({ playerId: e.id[w] })) } } }),
      (e) => prisma.settlement.create({ data: { eventId: e.eventId, fromPlayerId: e.id.Ann, toPlayerId: e.id.Bea, cents: 725, recordedBy: "zz" } }),
      (e) => prisma.tournamentFund.create({ data: { eventId: e.eventId, direction: "in", description: "Entry", amountCents: 725, category: "entry-fee" } }),
      async (e) => prisma.sideGameEntry.create({ data: { sideGameId: (await nobodyIn(e, 725)).id, playerId: e.id.Ann } }),
    ];
    for (const [i, money] of put.entries()) {
      const e = await draft();
      expect(await eventCurrencyRefusal(e.eventId, "JPY"), `${i}: nothing in yet`).toBeNull();
      await money(e);
      expect(await eventCurrencyRefusal(e.eventId, "JPY"), `${i}`).toContain("so its currency stays");
      // Saying out loud the one it is already in changes nothing, and neither does following the club.
      expect(await eventCurrencyRefusal(e.eventId, "USD")).toBeNull();
      expect(await eventCurrencyRefusal(e.eventId, "")).toBeNull();
    }
  });

  it("a price nobody has taken up can still be put right before the launch, and not after it", async () => {
    const e = await draft();
    await nobodyIn(e, 725);
    await prisma.prize.create({ data: { eventId: e.eventId, category: "Winner", amount: 50 } });
    expect(await eventCurrencyRefusal(e.eventId, "JPY")).toBeNull();
    await prisma.event.update({ where: { id: e.eventId }, data: { status: "live" } });
    expect(await eventCurrencyRefusal(e.eventId, "JPY")).toContain("so its currency stays");
    // A free game carries no money.
    const free = await club.event();
    await nobodyIn(free, 0);
    expect(await eventCurrencyRefusal(free.eventId, "JPY")).toBeNull();
  });

  it("the club's is refused by name while a tournament with money follows it, and not once that one says its own", async () => {
    await prisma.event.deleteMany({ where: { name: { startsWith: "zz-currency-stays" } } });
    const e = await club.event();
    await club.event();
    const organizationId = e.organizationId;
    expect(await clubCurrencyRefusal(organizationId, "CAD")).toBeNull();
    await prisma.settlement.create({ data: { eventId: e.eventId, fromPlayerId: e.id.Ann, toPlayerId: e.id.Bea, cents: 725, recordedBy: "zz" } });
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: e.eventId }, select: { name: true } });
    expect(await clubCurrencyRefusal(organizationId, "CAD")).toMatch(new RegExp(`^${name} already has money`));
    expect(await clubCurrencyRefusal(organizationId, "USD")).toBeNull();
    await prisma.event.update({ where: { id: e.eventId }, data: { currencyOverride: "USD" } });
    expect(await clubCurrencyRefusal(organizationId, "CAD")).toBeNull();
  });
});
