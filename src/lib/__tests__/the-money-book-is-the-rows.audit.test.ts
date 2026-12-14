import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { moneyBookOf, roundsOfEvent, sidesOfEvent } from "@/lib/services/money-book";
import { LEVEL, WHO, moneyClub, type MoneyEvent, type Who } from "./money-fixture";

/**
 * THE MONEY IS WORKED OUT OF ONE READING OF THE TOURNAMENT'S ROWS (`services/money-book.ts`, 14 Dec 2026), and each reader
 * takes its round, its group and its own tournament out of it. This is that taking, against figures worked by hand from the
 * stakes: two rounds, a skins pot in each scope, one group's pot and one group's game, games everybody is in, a contest for
 * the whole tournament, and a second tournament beside it with money of its own.
 *
 * Level par 4s, everybody scratch, gross. Group 1 is Ann and Cat, Group 2 is Bea and Dot.
 *
 *   Round 1    Ann 3 on the 1st and 2nd (70), Bea 3 on the 3rd (71), Dot 3 on the 10th (71), Cat 72
 *   Round 2    Bea 3 on the 1st (71), the rest 72
 *
 *   Round 1                                        Ann     Bea     Cat     Dot
 *   skins, 18, $10: Ann, Bea, Cat                  +10       0     -10             $30 over 3 skins: Ann 2, Bea 1
 *   skins, front, $2: Bea, Cat, Dot                         +4      -2      -2     $6, one skin, Bea's
 *   skins, back, $3: Ann, Dot                       -3                      +3     $6, one skin, Dot's
 *   Group 1's skins, 18, $5: Ann, Cat               +5              -5             $10 over 2 skins, both Ann's
 *   low gross, everybody, $4                       +12      -4      -4      -4     $16, Ann's
 *                                                  +24       0     -21      -3
 *   Round 2
 *   Group 2's low gross, everybody in it, $1                +1              -1     $2, Bea's
 *
 *   The whole tournament's contest, $5, Dot's       -5      -5      -5     +15
 *
 *   In all                                         +19      -4     -26     +11
 *
 *   npx vitest run --config vitest.audit.config.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-money-book";
const club = moneyClub(prisma, TAG);

const threeOn = (...holes: number[]) => LEVEL.map((par, i) => (holes.includes(i + 1) ? 3 : par));
const ROUND_1: Record<Who, number> = { Ann: 2400, Bea: 0, Cat: -2100, Dot: -300 };
const ROUND_2: Record<Who, number> = { Ann: 0, Bea: 100, Cat: 0, Dot: -100 };
const CONTEST: Record<Who, number> = { Ann: -500, Bea: -500, Cat: -500, Dot: 1500 };
const allOf = (who: Who) => ROUND_1[who] + ROUND_2[who] + CONTEST[who];

let ours: MoneyEvent;
let theirs: MoneyEvent;
let first = "";
let second = "";

const sheetOf = (e: MoneyEvent) =>
  JSON.stringify({
    groups: [
      { name: "Group 1", time: "08:00", startHole: 1, playerIds: [e.id.Ann, e.id.Cat] },
      { name: "Group 2", time: "08:10", startHole: 1, playerIds: [e.id.Bea, e.id.Dot] },
    ],
  });
const skins = (e: MoneyEvent, stageId: string, scope: string, buyInCents: number, who: Who[], groupKey = "") =>
  prisma.skinsPot.create({ data: { eventId: e.eventId, stageId, net: false, scope, groupKey, buyInCents, entrants: { create: who.map((w) => ({ playerId: e.id[w] })) } } });

beforeAll(async () => {
  await club.open();
  ours = await club.event();
  theirs = await club.event();

  first = await ours.stage({ teeSheet: sheetOf(ours) });
  second = await ours.stage({ teeSheet: sheetOf(ours) });
  await ours.card(first, ours.id.Ann, threeOn(1, 2));
  await ours.card(first, ours.id.Bea, threeOn(3));
  await ours.card(first, ours.id.Cat, LEVEL);
  await ours.card(first, ours.id.Dot, threeOn(10));
  for (const w of WHO) await ours.card(second, ours.id[w], w === "Bea" ? threeOn(1) : LEVEL);

  await skins(ours, first, "full", 1000, ["Ann", "Bea", "Cat"]);
  await skins(ours, first, "front", 200, ["Bea", "Cat", "Dot"]);
  await skins(ours, first, "back", 300, ["Ann", "Dot"]);
  await skins(ours, first, "full", 500, ["Ann", "Cat"], "Group 1");
  await ours.game(first, "low-gross", { buyInCents: 400 });
  await ours.game(second, "low-gross", { buyInCents: 100, groupKey: "Group 2" });
  await prisma.contest.create({
    data: {
      eventId: ours.eventId, stageId: "", kind: "other", name: `${TAG} week`, buyInCents: 500, entryMode: "opt-out",
      entrants: { create: [{ playerId: ours.id.Dot, won: true }] },
    },
  });

  // The other tournament: the same four names, bigger stakes, and Cat wins everything in it.
  const other = await theirs.stage({ teeSheet: sheetOf(theirs) });
  for (const w of WHO) await theirs.card(other, theirs.id[w], w === "Cat" ? threeOn(1) : LEVEL);
  await skins(theirs, other, "full", 7000, [...WHO]);
  await theirs.game(other, "low-gross", { buyInCents: 7000 });
  await prisma.contest.create({
    data: {
      eventId: theirs.eventId, stageId: "", kind: "other", name: `${TAG} other week`, buyInCents: 7000, entryMode: "opt-out",
      entrants: { create: [{ playerId: theirs.id.Cat, won: true }] },
    },
  });
  // A contest for a whole tournament is over when the tournament is.
  await prisma.event.updateMany({ where: { id: { in: [ours.eventId, theirs.eventId] } }, data: { status: "completed", completedAt: new Date() } });
});

afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("every money figure is worked from this tournament's rows, each in its own round and its own group", () => {
  it("gives each player the settle-up worked by hand", async () => {
    for (const who of WHO) expect((await moneyFor(ours.eventId, ours.email(who))).gamesCents, who).toBe(allOf(who));
  });

  it("gives each round its own money, and adds them to the settle-up", async () => {
    for (const who of WHO) {
      const view = await roundMoneyFor(ours.eventId, ours.email(who));
      expect(view.rounds.map((r) => [r.stageId, r.final, r.yourCents]), who).toEqual([
        [first, true, ROUND_1[who]],
        [second, true, ROUND_2[who]],
      ]);
      expect(view.yourTotalCents, `${who} in all`).toBe(allOf(who));
      expect(view.stake, `${who} has nothing left to play for`).toEqual({ games: 0, cents: 0 });
    }
  });

  it("keeps the other tournament's money in the other tournament", async () => {
    // $70 each in three games of four: Cat takes $210 in each, and the rest lose $70 in each.
    for (const who of WHO) expect((await moneyFor(theirs.eventId, theirs.email(who))).gamesCents, who).toBe(who === "Cat" ? 63000 : -21000);
  });

  it("holds the rows of one tournament and no other's", async () => {
    const book = await moneyBookOf(ours.eventId);
    expect(book.stages.map((s) => s.id)).toEqual([first, second]);
    expect(book.players.map((p) => p.id).sort()).toEqual(WHO.map((w) => ours.id[w]).sort());
    expect(book.pots.map((p) => `${p.scope} ${p.groupKey} ${p.buyInCents} ${p.entrants.length}`).sort()).toEqual(["back  300 2", "front  200 3", "full  1000 3", "full Group 1 500 2"]);
    expect(book.sideGames.map((g) => `${g.stageId === first ? 1 : 2} ${g.groupKey} ${g.buyInCents}`).sort()).toEqual(["1  400", "2 Group 2 100"]);
    expect(book.contests.map((c) => c.buyInCents)).toEqual([500]);
    expect((await roundsOfEvent(ours.eventId)).event?.status).toBe("completed");
    expect((await sidesOfEvent(ours.eventId)).size, "a side that is nobody's").toBe(0);
  });
});
