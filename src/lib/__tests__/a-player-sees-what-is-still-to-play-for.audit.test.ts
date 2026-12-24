import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { LEVEL, moneyClub, type MoneyEvent, type Who } from "./money-fixture";
import { moneyFor, roundMoneyFor } from "../services/expenses";
import { potStatusFor } from "../services/money-settle";

/**
 * H1 7, 8, 9 AND 13 (M13, 12 Dec 2026), on real rows, worked by hand at $10 a game. A player's round money says what is won and
 * what is still to play for, and no game is in both.
 */
const prisma = new PrismaClient();
const club = moneyClub(prisma, "zz-audit-still-to-play");
beforeAll(club.open);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const mine = async (e: MoneyEvent, w: Who) => {
  const v = await roundMoneyFor(e.eventId, e.email(w));
  return { so: v.rounds[0]?.settledSoFarCents, from: v.rounds[0]?.settledSoFarFrom, stake: v.stake, total: v.yourTotalCents };
};
const WON = "AAAAAHHHHHHHHHHHHH";
const OUT = "AAAAA.............";

describe("a match bet set up the ordinary way", () => {
  it("is still to play for while the match is out, and won money once it is over", async () => {
    const e = await club.event();
    const { stageId } = await e.singles([["Ann", "Bea", WON], ["Cat", "Dot", OUT]]);
    // Opt-in and nobody ticked, as the organizer's screen makes one: a bet on the match has no door.
    await e.game(stageId, "match", { entryMode: "opt-in" });
    expect(await mine(e, "Ann")).toEqual({ so: 1000, from: ["match"], stake: { games: 0, cents: 0 }, total: 0 });
    expect(await mine(e, "Dot")).toEqual({ so: 0, from: [], stake: { games: 1, cents: 1000 }, total: 0 });
  });

  it("a player with two matches still out has the stake on each", async () => {
    const e = await club.event();
    const { stageId } = await e.singles([["Ann", "Bea", OUT], ["Ann", "Cat", OUT], ["Bea", "Dot", WON]]);
    await e.game(stageId, "match");
    expect((await mine(e, "Ann")).stake).toEqual({ games: 2, cents: 2000 });
    expect(await mine(e, "Bea")).toMatchObject({ so: 1000, stake: { games: 1, cents: 1000 } });
  });
});

it("a group's pot paid while others are still out is won money, and no longer to play for", async () => {
  const e = await club.event();
  const stageId = await e.stage();
  // Ann and Bea have signed (D19-MONEY-RETURNED: a pot pays on returned cards); Cat's half card is only entered.
  await e.card(stageId, e.id.Ann, new Array(18).fill(3), { status: "certified" });
  await e.card(stageId, e.id.Bea, LEVEL, { status: "certified" });
  await e.card(stageId, e.id.Cat, [...LEVEL.slice(0, 9), ...new Array(9).fill(null)]);
  const pot = (names: Who[], groupKey: string) =>
    prisma.skinsPot.create({ data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey, buyInCents: 1000, entrants: { create: names.map((w) => ({ playerId: e.id[w], confirmed: true })) } } });
  await pot(["Ann", "Bea"], "Us two");
  await pot(["Ann", "Cat"], "The others");
  // Ann takes every skin off Bea: both are in. Cat is on the 10th.
  expect((await moneyFor(e.eventId, e.email("Ann"))).gamesCents).toBe(1000);
  expect(await mine(e, "Ann")).toEqual({ so: 1000, from: ["pots"], stake: { games: 1, cents: 1000 }, total: 0 });
  expect(await mine(e, "Bea")).toMatchObject({ so: -1000, stake: { games: 0, cents: 0 } });
});

it("a player marked out this week is in no list of an everyone-in pot, and has nothing riding on it", async () => {
  const e = await club.event({ playKind: "league", attendanceMode: "opt-out" });
  const stageId = await e.stage();
  await e.game(stageId, "birdies");
  const counted = async () => ({
    list: (await moneyFor(e.eventId, e.email("Ann"))).sideGames.map((g) => [g.entrants, g.potCents]),
    stakes: (await potStatusFor(e.eventId)).stakes,
    dot: (await mine(e, "Dot")).stake.cents,
  });
  expect(await counted()).toEqual({ list: [[4, 4000]], stakes: 4, dot: 1000 });
  await prisma.roundAttendance.create({ data: { eventId: e.eventId, stageId, playerId: e.id.Dot, status: "out", decidedBy: "player" } });
  expect(await counted()).toEqual({ list: [[3, 3000]], stakes: 3, dot: 0 });
  // She turned up after all, and is in it again.
  await e.card(stageId, e.id.Dot, LEVEL);
  expect((await counted()).list).toEqual([[4, 4000]]);
});

it("a contest for the whole tournament is still to play for, and then in the total", async () => {
  const e = await club.event();
  await e.stage();
  await prisma.contest.create({
    data: {
      eventId: e.eventId, stageId: "", name: "Longest drive", kind: "long-drive", buyInCents: 1000,
      entrants: { create: [{ playerId: e.id.Ann }, { playerId: e.id.Bea, won: true }] },
    },
  });
  expect(await mine(e, "Bea")).toMatchObject({ stake: { games: 1, cents: 1000 }, total: 0 });
  await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed", completedAt: new Date() } });
  expect(await mine(e, "Bea")).toMatchObject({ stake: { games: 0, cents: 0 }, total: 1000 });
  expect((await mine(e, "Ann")).total).toBe(-1000);
});
