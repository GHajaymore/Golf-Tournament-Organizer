import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { moneyClub, WHO, type MoneyEvent } from "./money-fixture";
import { moneyFor } from "../services/expenses";

/**
 * GOLF RULING 6 IN THE POTS (M10, 12 Dec 2026), on real rows. A Stableford round of par 4s at $10 each, worked by hand. A
 * stroke play score is a ball holed out on every hole (Rule 3.3c), so a card with a pick-up has points and no gross or net.
 */
const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-audit-pick-up-pot");
beforeAll(club.open);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const fours = (over: Record<number, number>) => Array.from({ length: 18 }, (_, i) => over[i + 1] ?? 4);
const stableford = (e: MoneyEvent) => e.stage({ format: "Stableford", scoringBasis: "stableford", closedAt: new Date() });
const won = async (e: MoneyEvent) =>
  Object.fromEntries(await Promise.all(WHO.map(async (w) => [w, (await moneyFor(e.eventId, e.email(w))).gamesCents])));

describe("low gross and low net", () => {
  it("the scorer said picked up: 71 holed out beats 70 with the figure of a pick-up in it", async () => {
    for (const [completedAt, taker] of [[null, "Bea"], [new Date("2026-12-01T12:00:00Z"), "Ann"]] as const) {
      const e = await club.event(completedAt ? { status: "completed", completedAt } : {});
      const stageId = await stableford(e);
      const marks = JSON.stringify(Array.from({ length: 18 }, (_, i) => i === 3));
      await e.card(stageId, e.id.Ann, fours({ 4: 6, 10: 3, 11: 3, 12: 3, 13: 3 }), { pickUpMarks: marks });
      await e.card(stageId, e.id.Bea, fours({ 18: 3 }));
      for (const w of ["Cat", "Dot"] as const) await e.card(stageId, e.id[w], fours({ 1: 5 }));
      await e.game(stageId, "low-gross");
      // A tournament completed before the correction keeps the money it published.
      expect(await won(e)).toEqual({ ...{ Ann: -1000, Bea: -1000, Cat: -1000, Dot: -1000 }, [taker]: 3000 });
    }
  });

  it("nothing was said, off 10.4: a 7 on the 4th is net double bogey and it is still a score, as the board shows it", async () => {
    const e = await club.event();
    await prisma.player.update({ where: { id: e.id.Bea }, data: { handicap: 10.4 } });
    const stageId = await stableford(e);
    // Bea receives 10, one of them on the 4th: 4 + 2 + 1 = 7, the figure a pick-up is recorded as. Nobody said it was one,
    // so the card keeps its gross of 75 (`saidPickedUp`): 75 less 10 is 65, and Ann's 71 off 0 is next.
    await e.card(stageId, e.id.Bea, fours({ 4: 7 }));
    await e.card(stageId, e.id.Ann, fours({ 18: 3 }));
    for (const w of ["Cat", "Dot"] as const) await e.card(stageId, e.id[w], fours({}));
    await e.game(stageId, "low-net");
    expect(await won(e)).toEqual({ Ann: -1000, Bea: 3000, Cat: -1000, Dot: -1000 });
  });
});
