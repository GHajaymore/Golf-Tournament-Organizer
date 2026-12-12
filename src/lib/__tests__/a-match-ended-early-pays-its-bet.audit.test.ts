import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { moneyClub, type MoneyEvent, type Who } from "./money-fixture";
import { moneyFor, roundMoneyFor } from "../services/expenses";
import { nassauBoard } from "../services/points-standings";

/**
 * A CONCEDED MATCH, ONE WON EARLY AND ONE OFF THE 10TH, ON REAL ROWS (M4, 12 Dec 2026). The arithmetic is worked by hand in
 * `domain/__tests__/a-match-ended-early-pays-its-bet.test.ts`; this is the join: the concession, the round's close and the
 * tee sheet reaching `gameNets`. $10 on the match, $10 on each leg of the Nassau.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-match-ended-early-pays-its-bet.audit.test.ts
 */
const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-audit-ended-early");
beforeAll(club.open);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const games = async (e: MoneyEvent, w: Who) => (await moneyFor(e.eventId, e.email(w))).gamesCents;
/** Ann 3 up after eleven, and Bea conceded. */
const CONCEDED: [Who, Who, string, Who?] = ["Ann", "Bea", "AAAHHHHHHHH.......", "Bea"];

describe("a conceded match", () => {
  it("pays its side game, and every leg of the Nassau not yet decided", async () => {
    const e = await club.event();
    const { stageId } = await e.singles([CONCEDED, ["Cat", "Dot", "H................."]]);
    await e.game(stageId, "match");
    expect(await games(e, "Ann"), "the match").toBe(1000);
    expect(await games(e, "Bea")).toBe(-1000);
    expect(await games(e, "Cat"), "still playing").toBe(0);
    await e.game(stageId, "nassau");
    expect(await games(e, "Ann"), "and the three legs").toBe(4000);
    expect((await nassauBoard(e.eventId, stageId)).map((r) => r.outcome.decided)).toEqual([3, 0]);
    // The player's own round money shows it while the other match is out.
    expect((await roundMoneyFor(e.eventId, e.email("Ann"))).rounds[0]).toMatchObject({ final: false, settledSoFarCents: 4000 });
  });

  it("held in dispute, it pays nothing until that is settled", async () => {
    const e = await club.event();
    const { stageId, matchIds } = await e.singles([CONCEDED]);
    await e.game(stageId, "match");
    await prisma.match.update({ where: { id: matchIds[0] }, data: { scoreStatus: "disputed" } });
    expect(await games(e, "Ann")).toBe(0);
  });

  it("a tournament completed before the correction keeps the money it published", async () => {
    const e = await club.event({ status: "completed", completedAt: new Date("2026-12-01T12:00:00Z") });
    const { stageId } = await e.singles([CONCEDED]);
    await e.game(stageId, "match");
    expect(await games(e, "Ann")).toBe(0);
    await prisma.event.update({ where: { id: e.eventId }, data: { completedAt: new Date("2026-12-20T12:00:00Z") } });
    expect(await games(e, "Ann")).toBe(1000);
  });
});

it("off the 10th, won 5&4 on the 5th green: the tee sheet reaches the money", async () => {
  const card: [Who, Who, string] = ["Ann", "Bea", "HHHHH....AAAAAHHHH"];
  const tenth = await club.event();
  const round = await tenth.singles([card], { off: 10 });
  await tenth.game(round.stageId, "match");
  expect(await games(tenth, "Ann")).toBe(1000);
  expect((await roundMoneyFor(tenth.eventId, tenth.email("Ann"))).rounds[0]).toMatchObject({ final: true, yourCents: 1000 });
  // The same card with no sheet went off the 1st, with 6 to 9 missed out.
  const first = await club.event();
  await first.game((await first.singles([card])).stageId, "match");
  expect(await games(first, "Ann")).toBe(0);
});

it("won 5&4 and walked in: the last nine is halved at the close, so nothing is left to wait for", async () => {
  const e = await club.event();
  const { stageId } = await e.singles([["Ann", "Bea", "AAHHHHHHHAAAHH...."]]);
  await e.game(stageId, "nassau");
  const row = async () => (await roundMoneyFor(e.eventId, e.email("Ann"))).rounds[0];
  expect(await row()).toMatchObject({ final: false, settledSoFarCents: 2000 });
  expect((await nassauBoard(e.eventId, stageId))[0].outcome.decided).toBe(2);
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  expect(await row()).toMatchObject({ final: true, yourCents: 2000 });
  expect((await nassauBoard(e.eventId, stageId))[0].outcome.decided).toBe(3);
});
