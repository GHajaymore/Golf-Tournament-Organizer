import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * H1 10 and 11, H6 8 (12 Dec 2026), on real rows. The report's settle-up is the last word or it is not there: every staked
 * game decided, a group's own included, and shared costs on. The match bet has its own line. Worked by hand: Ann and Cat
 * win their matches at $10 each.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), unstable_cache: (f: unknown) => f }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: () => undefined })), headers: vi.fn(async () => new Map()) }));

import { PrismaClient } from "@prisma/client";
import { eventReport } from "@/lib/services/event-report";
import { moneyFor } from "@/lib/services/expenses";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";
import { LEVEL, moneyClub, WHO, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-report-settles");
beforeAll(club.open, 60_000);
afterAll(async () => {
  await club.scrub();
  await prisma.$disconnect();
}, 60_000);

const WAITS = "Side games settle when the last card is in.";
const report = async (e: MoneyEvent) => (await eventReport(e.eventId, { kind: "staff", email: e.email("Ann") }))!;
const says = async (e: MoneyEvent) => {
  const r = await report(e);
  return { pays: r.settleUp?.lines.map((l) => [l.from.slice(-3), l.to.slice(-3), l.amount]) ?? null, waits: r.moneyPending };
};
const ANN_AND_CAT = [["Bea", "Ann", "$10.00"], ["Dot", "Cat", "$10.00"]];
const WON = "AAAAAHHHHHHHHHHHHH";

describe("the report's settle-up", () => {
  it("waits for a match bet still out, names each one, and prints when the round is closed", async () => {
    const e = await club.event();
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", WON], ["Cat", "Dot", "AAAAA............."]]);
    await e.game(stageId, "match");
    expect(await says(e)).toEqual({ pays: null, waits: WAITS });
    const line = (await report(e)).sideGames.find((g) => g.title.startsWith("The match"));
    expect(line?.winners.map((w) => w.detail.slice(-3))).toEqual(["Ann"]);

    await prisma.match.update({ where: { id: matchIds[1] }, data: { holes: JSON.stringify([...WON]) } });
    const paid = await says(e);
    expect(paid.pays?.sort()).toEqual(ANN_AND_CAT);
    expect(paid.waits).toBe("");
  });

  it("a match nobody finished holds nothing once the round is closed", async () => {
    const e = await club.event();
    const { stageId } = await e.singles([["Ann", "Bea", WON], ["Cat", "Dot", "AAAAA............."]], { closedAt: new Date() });
    await e.game(stageId, "match");
    await e.game(stageId, "nassau");
    // Ann: the match, the front nine and the whole at 10 each, the back nine halved. Cat: the front nine, won 5 and 4; the rest has no result.
    expect(await says(e)).toEqual({ pays: [["Bea", "Ann", "$30.00"], ["Dot", "Cat", "$10.00"]], waits: "" });
  });

  it("a Final result's nines nobody gave hold it until the tournament is completed, and not for good (G2)", async () => {
    const e = await club.event();
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", "."], ["Cat", "Dot", WON]], { closedAt: new Date() });
    await e.game(stageId, "nassau");
    // Ann won 2 up by telephone, and nobody said who won either nine.
    const phoned = marginToHoles("A", "2 UP", 18);
    await prisma.match.update({ where: { id: matchIds[0] }, data: { holes: JSON.stringify(phoned), resultOnly: resultOnlyColumn(phoned, NO_NINES) } });
    const money = () => moneyFor(e.eventId, e.email("Ann"));
    expect(await says(e)).toEqual({ pays: null, waits: WAITS });
    expect((await money()).gamesWait).toBe(true);

    await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed", completedAt: new Date("2026-12-20T12:00:00Z") } });
    // Ann the eighteen, $10; Cat the front, the halved back and the whole, $20. Nobody is paid for a nine nobody gave.
    const last = await says(e);
    expect(last.pays?.sort()).toEqual([["Bea", "Ann", "$10.00"], ["Dot", "Cat", "$20.00"]]);
    expect(last.waits).toBe("");
    expect(await money()).toMatchObject({ gamesWait: false, gamesCents: 1000 });
  });

  it("waits for a group's own pot, though it never names it", async () => {
    const e = await club.event();
    const stageId = await e.stage();
    const lunch = { eventId: e.eventId, paidBy: e.id.Ann, description: "Lunch", amountCents: 4000, createdBy: "zz" };
    await prisma.expense.create({ data: { ...lunch, shares: { create: WHO.map((w) => ({ playerId: e.id[w] })) } } });
    for (const w of WHO) await e.card(stageId, e.id[w], w === "Dot" ? [...LEVEL.slice(0, 9), ...new Array(9).fill(null)] : LEVEL);
    expect((await says(e)).pays).toHaveLength(3);
    await prisma.skinsPot.create({
      data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "Our four", buyInCents: 500, entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) } },
    });
    expect(await says(e)).toEqual({ pays: null, waits: WAITS });
    expect(JSON.stringify(await report(e))).not.toContain("Our four");
  });

  it("stops when shared costs are turned off, and a casual round keeps its own", async () => {
    for (const [data, shown] of [[{ moneyMode: "none" }, false], [{ moneyMode: "float" }, false], [{ moneyMode: "none", shape: "match" }, true]] as const) {
      const e = await club.event(data);
      const { stageId } = await e.singles([["Ann", "Bea", WON], ["Cat", "Dot", WON]]);
      await e.game(stageId, "match");
      const r = await report(e);
      expect(r.settleUp !== null, JSON.stringify(data)).toBe(shown);
      expect(r.standing !== null).toBe(shown);
      expect(r.sideGames[0]?.line.includes("settle-up"), "and nothing points at one that is not there").toBe(shown);
    }
  });
});
