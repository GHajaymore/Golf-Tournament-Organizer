import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * H6 1, ruling 14 (12 Dec 2026), on real rows. Figures worked by hand from the cash: four stakes of $10 ticked as paid in,
 * Ann wins every skin, so the $40 the organizer holds is Ann's and nobody else pays a cent.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));
const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session }));

import { PrismaClient } from "@prisma/client";
import { moneyFor } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { THE_POT, THE_POT_NAME } from "@/lib/domain/pot-in-hand";
import { LEVEL, moneyClub, WHO, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-paid-in");
beforeAll(club.open, 60_000);
afterAll(async () => {
  await club.scrub();
  await prisma.$disconnect();
}, 60_000);

/** Ann one under on every hole, so every skin is hers and there is nothing to share. */
async function annTakesTheLot(e: MoneyEvent, o: { groupKey?: string; ticked?: readonly (typeof WHO)[number][] } = {}) {
  const stageId = await e.stage({ closedAt: new Date() });
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? new Array(18).fill(3) : LEVEL);
  await prisma.skinsPot.create({
    data: {
      eventId: e.eventId, stageId, net: false, scope: "full", groupKey: o.groupKey ?? "", buyInCents: 1000,
      entrants: { create: (o.ticked ?? WHO).map((w) => ({ playerId: e.id[w], confirmed: true })) },
    },
  });
  return stageId;
}
const read = async (e: MoneyEvent, w: (typeof WHO)[number] = "Ann") => {
  const v = await moneyFor(e.eventId, e.email(w));
  return { v, pays: v.transfers.map((t) => `${t.fromName} > ${t.toPlayerId} ${t.cents}`) };
};

describe("a stake ticked as paid in is never charged again", () => {
  it("the organizer pays the winner 40, and the losers are square", async () => {
    const e = await club.event();
    const stageId = await annTakesTheLot(e);
    expect((await read(e)).pays).toEqual([`${THE_POT_NAME} > ${e.id.Ann} 4000`]);
    expect((await read(e, "Bea")).v).toMatchObject({ netCents: 0, gamesCents: -1000, paidInCents: 1000 });
    expect((await read(e)).v).toMatchObject({ netCents: 4000, gamesCents: 3000, paidInCents: 1000 });
    const card = await skinsPotFor(e.eventId, stageId, false, "full", "");
    expect(card?.transfers).toEqual([{ fromPlayerId: THE_POT, toPlayerId: e.id.Ann, cents: 4000 }]);
    expect(card?.nameById[THE_POT]).toBe(THE_POT_NAME);
  });

  it("paying the winner out of the pot is recorded, and then nothing is left", async () => {
    const e = await club.event();
    await annTakesTheLot(e);
    who.session = { eventId: e.eventId, email: e.email("Ann"), name: "Ann", role: "player", viewRole: "player" };
    const { recordSettlement } = await import("@/app/actions/expenses");
    expect(await recordSettlement(THE_POT, e.id.Ann, 4000)).toEqual({ ok: true });
    const { v } = await read(e);
    expect(v.transfers).toEqual([]);
    expect(v.settlements[0]).toMatchObject({ fromName: THE_POT_NAME, cents: 4000, clearedItsDebt: true });
    // Somebody else's winnings are not a player's to record.
    who.session = { ...who.session, email: e.email("Bea"), name: "Bea" };
    expect((await recordSettlement(THE_POT, e.id.Ann, 4000)).ok).toBe(false);
  });

  it("a contest nobody won gives every stake the organizer holds back", async () => {
    const e = await club.event();
    const stageId = await e.stage({ closedAt: new Date() });
    await prisma.contest.create({
      data: { eventId: e.eventId, stageId, name: "Closest", kind: "closest-pin", buyInCents: 500, entrants: { create: [{ playerId: e.id.Ann }, { playerId: e.id.Bea }] } },
    });
    expect((await read(e)).v.standing.filter((s) => s.netCents !== 0).map((s) => [s.playerId, s.netCents]).sort()).toEqual(
      [[e.id.Ann, 500], [e.id.Bea, 500], [THE_POT, -1000]].sort(),
    );
  });

  it("a casual round, a group's own pot and one completed before the correction settle between the players", async () => {
    const between = async (e: MoneyEvent, groupKey = "") => {
      await annTakesTheLot(e, { groupKey });
      const { v } = await read(e);
      expect(v.transfers.map((t) => [t.toPlayerId, t.cents])).toEqual([[e.id.Ann, 1000], [e.id.Ann, 1000], [e.id.Ann, 1000]]);
    };
    await between(await club.event({ shape: "match" }));
    await between(await club.event({ status: "completed", completedAt: new Date("2026-12-01T12:00:00Z") }));
    const grouped = await club.event();
    await between(grouped, "Our four");
  });
});
