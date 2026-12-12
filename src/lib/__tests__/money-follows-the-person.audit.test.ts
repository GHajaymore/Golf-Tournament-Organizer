import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * H6 4, 5 and 6, and H11 F6 (12 Dec 2026), on real rows. One bill of $80 paid by Bea and shared by four: $20 each, so Bea
 * is owed $60 and the other three owe $20, whatever her entry says afterwards.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session }));

import { PrismaClient } from "@prisma/client";
import { recordSettlement, updateExpense } from "@/app/actions/expenses";
import { removeSignup } from "@/app/actions/tournament";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { hasPlayingHistory } from "@/lib/services/playing-history";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const TAG = "zz-follows";
const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
beforeAll(club.open, 60_000);
afterAll(async () => {
  await club.scrub();
  await prisma.$disconnect();
}, 60_000);

const as = (e: MoneyEvent, role: "admin" | "player", w = "Host") => {
  who.session = { eventId: e.eventId, email: e.email(w), name: w, role, viewRole: role, userId: "zz", accountId: "" };
};
const house = (e: MoneyEvent) =>
  prisma.expense.create({
    data: {
      eventId: e.eventId, description: "House", amountCents: 8000, paidBy: e.id.Bea, spentOn: "2026-12-12", createdBy: e.email("Bea"),
      shares: { create: WHO.map((w) => ({ playerId: e.id[w], weight: 1 })) },
    },
    select: { id: true },
  });
const pays = async (e: MoneyEvent) => (await moneyFor(e.eventId, "")).transfers.map((t) => `${t.fromName} > ${t.toName} ${t.cents}`).sort();
const THREE = (["Ann", "Cat", "Dot"] as Who[]).map((w) => `${TAG} ${w} > ${TAG} Bea 2000`);

describe("money follows the person", () => {
  it("removed before launch, whoever paid the bill is kept, named and payable", async () => {
    const e = await club.event({ status: "draft" });
    await house(e);
    as(e, "admin");
    expect(await removeSignup(e.id.Bea)).toMatchObject({ ok: true, outcome: "withdrawn" });
    expect(await pays(e)).toEqual(THREE);
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 2000)).toEqual({ ok: true });
    // Somebody with nothing on the tournament is still simply removed.
    const spare = await e.player("Spare");
    expect(await removeSignup(spare)).toMatchObject({ ok: true, outcome: "deleted" });
  });

  it("a share, a payment or a stake keeps its player; asking to join does not", async () => {
    const e = await club.event({ status: "draft" });
    const stageId = await e.stage();
    const kept = async (w: Who) => hasPlayingHistory(e.eventId, e.id[w]);
    expect(await Promise.all(WHO.map(kept))).toEqual([false, false, false, false]);
    await prisma.settlement.create({ data: { eventId: e.eventId, fromPlayerId: e.id.Ann, toPlayerId: e.id.Bea, cents: 100 } });
    const pot = (playerId: string, confirmed: boolean) =>
      prisma.contest.create({ data: { eventId: e.eventId, stageId, name: "Pin", kind: "closest-pin", buyInCents: 500, entrants: { create: [{ playerId, confirmed }] } } });
    await pot(e.id.Cat, true);
    await pot(e.id.Dot, false);
    expect(await Promise.all(WHO.map(kept))).toEqual([true, true, true, false]);
    await e.game(stageId, "birdies", { entryMode: "opt-in" }).then((sideGameId) => prisma.sideGameEntry.create({ data: { sideGameId, playerId: e.id.Dot } }));
    expect(await kept("Dot")).toBe(true);
  });

  it("put back on the waiting list, they keep their name, their figure and their share", async () => {
    const e = await club.event();
    const { id } = await house(e);
    await prisma.player.update({ where: { id: e.id.Bea }, data: { status: "waitlisted" } });
    expect(await pays(e)).toEqual(THREE);
    expect(await moneyFor(e.eventId, e.email("Bea"))).toMatchObject({ playerId: e.id.Bea, netCents: 6000 });
    as(e, "admin");
    const edited = await updateExpense(id, { description: "The house", amountCents: 8000, paidBy: e.id.Bea, shares: WHO.map((w) => ({ playerId: e.id[w], weight: 1 })) });
    expect(edited.ok).toBe(true);
    expect(await pays(e)).toEqual(THREE);
  });

  it("withdrew and entered again is one name and one figure, on both screens", async () => {
    const e = await club.event();
    await house(e);
    const stageId = await e.stage({ closedAt: new Date() });
    for (const w of WHO) await e.card(stageId, e.id[w], w === "Bea" ? [3, ...LEVEL.slice(1)] : LEVEL);
    await e.game(stageId, "low-gross");
    await prisma.player.update({ where: { id: e.id.Bea }, data: { status: "withdrawn" } });
    await prisma.sideGameEntry.create({ data: { sideGameId: (await prisma.sideGame.findFirstOrThrow({ where: { eventId: e.eventId } })).id, playerId: e.id.Bea } });
    const again = await e.player("Bea");
    // $60 for the house and the other three stakes of $10.
    const mine = await moneyFor(e.eventId, e.email("Bea"));
    expect(mine).toMatchObject({ playerId: again, netCents: 9000 });
    expect(mine.standing.filter((s) => s.name === `${TAG} Bea`)).toHaveLength(1);
    expect(await roundMoneyFor(e.eventId, e.email("Bea"))).toMatchObject({ playerId: again, yourTotalCents: 3000 });
    // Either of the two can be paid off, and undone, by her.
    as(e, "player", "Bea");
    expect(await recordSettlement(e.id.Ann, again, 3000)).toEqual({ ok: true });
    expect((await moneyFor(e.eventId, e.email("Bea"))).netCents).toBe(6000);
  });

  it("a beaten player removed before launch stays in the draw, beaten", async () => {
    const e = await club.event({ status: "draft", bracketMode: "single", qualifyPerGroup: 4 });
    await e.stage({ type: "Bracket Stage", format: "Match Play" });
    // Four seeds: 1 v 4 and 2 v 3. Ann (1) beat Dot (4).
    await prisma.bracketWinner.create({ data: { eventId: e.eventId, key: "winners-0-0", winnerId: e.id.Ann, result: "3&2" } });
    expect(await Promise.all(WHO.map((w) => hasPlayingHistory(e.eventId, e.id[w])))).toEqual([true, false, false, true]);
  });
});
