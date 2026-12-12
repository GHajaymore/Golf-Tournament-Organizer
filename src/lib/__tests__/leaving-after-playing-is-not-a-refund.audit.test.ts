import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * H1 5, 6 and 15 (12 Dec 2026), on real rows. Four players at $10 in everyone-in games. Whoever leaves after striking a
 * ball has put $10 in, so every figure below is a share of $40: the winner is $30 up and each of the other three $10 down,
 * the one who left or was disqualified included.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
const who = vi.hoisted(() => ({ session: null as Record<string, unknown> | null }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session }));

import { PrismaClient } from "@prisma/client";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { removeSignup } from "@/app/actions/tournament";
import { moneyFor } from "@/lib/services/expenses";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-not-a-refund");
beforeAll(club.open, 60_000);
afterAll(async () => {
  await club.scrub();
  await prisma.$disconnect();
}, 60_000);

const asOrganizer = (e: MoneyEvent) => {
  who.session = { eventId: e.eventId, email: e.email("Host"), name: "zz host", role: "admin", viewRole: "admin", userId: "zz", accountId: "" };
};
const nets = async (e: MoneyEvent) => {
  const { standing } = await moneyFor(e.eventId, "");
  const of = (w: Who) => standing.find((s) => s.playerId === e.id[w])?.netCents ?? 0;
  return Object.fromEntries(WHO.map((w) => [w, of(w)]));
};
const close = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
const pin = async (e: MoneyEvent, stageId: string, winner?: Who) =>
  prisma.contest.create({
    data: { eventId: e.eventId, stageId, name: "Closest", kind: "closest-pin", buyInCents: 1000, entryMode: "opt-out", entrants: winner ? { create: [{ playerId: e.id[winner], won: true }] } : undefined },
  });
const THREE_DOWN = { Ann: 3000, Bea: -1000, Cat: -1000, Dot: -1000 };

/** Ann goes round in 71, the rest in 72. */
async function cards(e: MoneyEvent) {
  const stageId = await e.stage();
  for (const w of WHO) await e.card(stageId, e.id[w], w === "Ann" ? [3, ...LEVEL.slice(1)] : LEVEL);
  return stageId;
}

describe("a stake in an everyone-in game stays when its player leaves after playing", () => {
  it("disqualified: the pot and the contest are still four stakes", async () => {
    const e = await club.event();
    const stageId = await cards(e);
    await e.game(stageId, "low-gross");
    asOrganizer(e);
    expect((await disqualifyPlayer(e.id.Bea, "Signed for a lower score.")).ok).toBe(true);
    await close(stageId);
    expect(await nets(e)).toEqual(THREE_DOWN);
    await pin(e, stageId, "Ann");
    // The contest was set up after he had gone, so it is the three who are left: $30, and Ann is $20 up on it.
    expect(await nets(e)).toEqual({ Ann: 5000, Bea: -1000, Cat: -2000, Dot: -2000 });
  });

  it("withdrawn: a contest keeps the stake, on the round and across the whole outing", async () => {
    const e = await club.event();
    const stageId = await cards(e);
    await pin(e, stageId, "Ann");
    await pin(e, "", "Ann");
    asOrganizer(e);
    expect(await removeSignup(e.id.Bea)).toMatchObject({ ok: true, outcome: "withdrawn" });
    await close(stageId);
    expect(await nets(e)).toEqual(THREE_DOWN);
    await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed", completedAt: new Date("2027-01-01T12:00:00Z") } });
    expect(await nets(e)).toEqual({ Ann: 6000, Bea: -2000, Cat: -2000, Dot: -2000 });
  });

  it("a match scored hole by hole holds no card, and its players have played", async () => {
    const e = await club.event();
    const { stageId } = await e.singles([["Ann", "Bea", "AAAAAAAAAA........"], ["Cat", "Dot", "BBBBBBBBBB........"]]);
    await pin(e, stageId, "Ann");
    asOrganizer(e);
    expect(await removeSignup(e.id.Bea)).toMatchObject({ ok: true, outcome: "withdrawn" });
    await close(stageId);
    expect(await nets(e)).toEqual(THREE_DOWN);
  });

  it("CONTROL: nobody is put into a round they never played, nor into another group's pot", async () => {
    const e = await club.event();
    const stageId = await cards(e);
    await prisma.stage.update({
      where: { id: stageId },
      data: { teeSheet: JSON.stringify({ groups: [{ name: "Group 1", time: "08:00", playerIds: [e.id.Ann, e.id.Cat, e.id.Dot] }, { name: "Group 2", time: "08:10", playerIds: [e.id.Bea] }] }) },
    });
    await e.game(stageId, "low-gross", { groupKey: "Group 1" });
    const next = await e.stage();
    await pin(e, next);
    asOrganizer(e);
    await removeSignup(e.id.Bea);
    await close(stageId);
    expect(await nets(e)).toEqual({ Ann: 2000, Bea: 0, Cat: -1000, Dot: -1000 });
    expect(await prisma.contestEntry.count({ where: { playerId: e.id.Bea } })).toBe(0);
  });
});
