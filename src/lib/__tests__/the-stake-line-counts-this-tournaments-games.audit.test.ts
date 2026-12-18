import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { roundMoneyFor } from "@/lib/services/expenses";
import { moneyClub, type MoneyEvent } from "./money-fixture";

/**
 * "YOU HAVE X ON N GAMES" COUNTS THIS TOURNAMENT'S GAMES ONLY (14 Dec 2026).
 *
 * A contest for the whole tournament is on no round: its `stageId` is "". The stake line asked for a round's contests by
 * the round alone, so every tournament's whole-tournament contests answered to "", and one that everybody is in counted the
 * player into all of them.
 *
 * Two tournaments, each with one such contest that everybody is in: $5 in the first, $9 in the second. Nobody has played.
 * A player in the first has $5 on one game. Not $14 on two.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-stake-line";
const club = moneyClub(prisma, TAG);
let five: MoneyEvent;
let nine: MoneyEvent;

const contest = (e: MoneyEvent, stageId: string, buyInCents: number) =>
  prisma.contest.create({ data: { eventId: e.eventId, stageId, kind: "other", name: `${TAG} ${buyInCents}`, buyInCents, entryMode: "opt-out" } });

beforeAll(async () => {
  await club.open();
  five = await club.event();
  nine = await club.event();
  await five.stage();
  await nine.stage();
  await contest(five, "", 500);
  await contest(nine, "", 900);
});

afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the stake line and another tournament's contest", () => {
  it("counts the one game this tournament has", async () => {
    expect((await roundMoneyFor(five.eventId, five.email("Ann"))).stake).toEqual({ games: 1, cents: 500 });
    expect((await roundMoneyFor(nine.eventId, nine.email("Ann"))).stake).toEqual({ games: 1, cents: 900 });
  });

  it("CONTROL: counts a second game of this tournament, so one is not all it can say", async () => {
    const more = await contest(five, "", 200);
    try {
      expect((await roundMoneyFor(five.eventId, five.email("Ann"))).stake).toEqual({ games: 2, cents: 700 });
      expect((await roundMoneyFor(nine.eventId, nine.email("Ann"))).stake).toEqual({ games: 1, cents: 900 });
    } finally {
      await prisma.contest.delete({ where: { id: more.id } });
    }
  });
});
