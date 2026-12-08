import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

// The report reads the board, which is `unstable_cache`d and throws outside a Next request; the identity runs the real builder.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: () => {},
  revalidatePath: () => {},
}));
import { PrismaClient } from "@prisma/client";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { settleHalfFor } from "@/lib/services/money-settle";
import { eventReport } from "@/lib/services/event-report";
import { casualMoney } from "@/lib/services/casual-round";
import { STAKE_HOLDER_ID } from "@/lib/domain/held-stakes";

/**
 * A NAMED CONTEST PAYS ONLY WHEN IT IS FINAL (Golf Pro R13; FINDING contest-live-8dec, go-live blocker).
 *
 * R13 (golf money rulings 8 Dec, section 6; GPL S16.5): a closest to the pin or a long drive can change until the last group
 * has played the hole, and the committee can still change a named winner. So a contest on ONE round is final when that round
 * is closed and a winner is named; a contest across the whole event (stageId "") is final at the tournament's Completed.
 * Before that a screen shows "Leading: <name>" and NO amount owed or won.
 *
 * The finding: on main the amount counts the moment staff tick a winner (`gameNets`, `contestNets`, `yourCents`), and reaches
 * every place below. Each place is asked here on real rows, as the person who reads it:
 *
 *   /me/money, Split    a player's ledger (`moneyFor`: standing, transfers, the games figure, each contest's yourCents)
 *                       and the round lines on the same page (`roundMoneyFor`)
 *   the organizer       the ledger on Winners & money (`settleHalfFor`), whose "Mark settled" records a transfer as paid
 *   the report          the staff copy of "the results so far" (`eventReport`): On the course, the settle-up, the standing
 *   a casual round      the handovers and positions (`casualMoney`)
 *
 * THE FIELD, worked by hand from R13. Four players, two rounds, a Split tournament. Two contests, everybody in, opt-in:
 *   - Closest to the pin, hole 7, ROUND 1, $10 each: 4 x $10 = a $40 pot. Ann is named. Once final, Ann +$30, the rest -$10.
 *   - Long drive, hole 12, THE WHOLE EVENT (stageId ""), $5 each: 4 x $5 = a $20 pot. Bea is named. Once final, Bea +$15,
 *     the rest -$5.
 *
 *   state                                         final             Ann      Bea      Cat      Dan
 *   1. round 1 every card in, NOT closed           nothing           0        0        0        0
 *   2. both rounds closed, tournament live          the pin only      +30      -10      -10      -10
 *   3. tournament Completed                         both              +25      +5       -15      -15
 *
 * State 1 is the hard one: every card is in, so "the round is finished" by the cards, and a fix that gates on the cards alone
 * (as `roundMoneyFor` does today) still leaks. State 2 is the outing's contest: closing every round does not make a contest
 * across the event final. State 3 is the CONTROL that passes on main: a test that could not see contest money would fail it.
 *
 * Every assertion that is red on main is `it.fails`, naming the finding; PR 2c ("contest final at the sink") turns each into
 * `it`. Fixtures are `zz-` marked, invented names, `@example.invalid`, deleted in a finally.
 *
 *   npx vitest run --config vitest.audit.config.ts a-contest-pays-only-when-final
 */

const prisma = new PrismaClient();
const TAG = "zz-contest-final";
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const FULL = JSON.stringify(PARS);
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const nameOf = (who: string) => `${TAG} ${who}`;
const SEC = "sec";

let eventId = "";
const stageIds: string[] = [];
const ids: Record<string, string> = {};
let pinId = "";
let driveId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function contest(event: string, stageId: string, kind: string, name: string, hole: number, buyInCents: number, entrants: string[], winner: string) {
  const c = await prisma.contest.create({ data: { eventId: event, stageId, kind, name, hole, buyInCents, entryMode: "opt-in" } });
  for (const playerId of entrants) {
    await prisma.contestEntry.create({ data: { contestId: c.id, playerId, confirmed: true, won: playerId === winner } });
  }
  return c.id;
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} two-day medal`,
      status: "live",
      moneyMode: "split",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: FULL,
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  for (const position of [0, 1]) {
    const s = await prisma.stage.create({
      data: { eventId, position, description: `Round ${position + 1}`, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" },
    });
    stageIds.push(s.id);
  }
  for (const [i, who] of ["Ann", "Bea", "Cat", "Dan"].entries()) {
    const p = await prisma.player.create({ data: { eventId, name: nameOf(who), email: at(who), seed: i + 1, status: "confirmed", handicap: 0 } });
    ids[who] = p.id;
  }
  const field = Object.values(ids);
  // Staff tick the morning's leaders: Ann nearest the 7th in round 1, Bea longest on the 12th across the event.
  pinId = await contest(eventId, stageIds[0], "closest-pin", "Closest to the pin", 7, 1000, field, ids.Ann);
  driveId = await contest(eventId, "", "long-drive", "Long drive", 12, 500, field, ids.Bea);
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const ledgerOf = (who: string) => moneyFor(eventId, at(who), { name: nameOf(who) });
const roundsOf = (who: string) => roundMoneyFor(eventId, at(who));
const organizerLedger = async () =>
  (await settleHalfFor({ eventId, email: at(SEC), name: nameOf("Sec"), isStaff: true, moneyMode: "split" })).ledger!;
const staffReport = async () => (await eventReport(eventId, { kind: "staff", email: at(SEC) }))!;
const netBy = (standing: Array<{ playerId: string; netCents: number }>) =>
  Object.fromEntries(Object.entries(ids).map(([who, id]) => [who, standing.find((s) => s.playerId === id)?.netCents ?? 0]));
const paidTo = (transfers: Array<{ toPlayerId: string; cents: number }>, who: string) =>
  transfers.filter((t) => t.toPlayerId === ids[who]).reduce((a, t) => a + t.cents, 0);
const onTheCourse = (r: Awaited<ReturnType<typeof staffReport>>, what: string) => r.onTheCourse.find((x) => x.what.startsWith(what));
const SQUARE = { Ann: 0, Bea: 0, Cat: 0, Dan: 0 };

describe("state 1: round 1 has every card in, nobody has closed it, the tournament is live", () => {
  beforeAll(async () => {
    for (const id of Object.values(ids)) {
      await prisma.scorecard.create({ data: { eventId, stageId: stageIds[0], playerId: id, strokes: FULL, status: "approved" } });
    }
  });

  it("FINDING contest-live-8dec: /me/money (Split): nobody is up or down, nothing is handed over, the games figure is 0", async () => {
    const v = await ledgerOf("Ann");
    expect(netBy(v.standing), "a contest nobody has made final moved the standing").toEqual(SQUARE);
    expect(v.transfers, "a handover was worked out for a contest still open").toEqual([]);
    expect(v.gamesCents).toBe(0);
    expect(v.netCents).toBe(0);
  });

  it("FINDING contest-live-8dec: /me/money (Split): each contest line's yourCents is 0 (yourCents, expenses.ts)", async () => {
    for (const who of ["Ann", "Bea", "Cat"]) {
      const v = await ledgerOf(who);
      for (const c of v.contests) expect(c.yourCents, `${who}, ${c.name}`).toBe(0);
    }
  });

  it("the leader is still named on /me/money (R13: \"Leading: <name>\"), so the tests above are not passing on an empty screen", async () => {
    const v = await ledgerOf("Cat");
    expect(v.contests.find((c) => c.id === pinId)?.winners).toEqual([nameOf("Ann")]);
    expect(v.contests.find((c) => c.id === driveId)?.winners).toEqual([nameOf("Bea")]);
  });

  it("FINDING contest-live-8dec: /me/money round lines: every card in is not \"closed\", so round 1 pays nobody (roundMoneyFor)", async () => {
    const r = await roundsOf("Ann");
    expect(r.rounds.length).toBe(2);
    for (const round of r.rounds) {
      expect(round.standing, round.label).toEqual([]);
      expect(round.yourCents, round.label).toBe(0);
    }
    expect(r.yourTotalCents).toBe(0);
    expect(r.outingStanding).toEqual([]);
  });

  it("FINDING contest-live-8dec: the organizer's ledger shows nobody up or down and nothing to Mark settled (settleHalfFor)", async () => {
    const ledger = await organizerLedger();
    expect(netBy(ledger.standing)).toEqual(SQUARE);
    expect(ledger.transfers, "Mark settled would record this as a debt cleared").toEqual([]);
  });

  it("FINDING contest-live-8dec: the report's results so far: On the course names the leader with no amount; no settle-up", async () => {
    const r = await staffReport();
    expect(r.completed).toBe(false);
    const pin = onTheCourse(r, "Closest to the pin");
    const drive = onTheCourse(r, "Long drive");
    expect(pin?.who).toContain(nameOf("Ann"));
    expect(drive?.who).toContain(nameOf("Bea"));
    expect(pin?.detail, "the pin's pot is printed before round 1 is closed").not.toMatch(/\d/);
    expect(drive?.detail, "the long drive's pot is printed before Completed").not.toMatch(/\d/);
    expect(r.settleUp, "a settle-up was drawn from contests still open").toBeNull();
    expect(r.standing).toBeNull();
  });
});

describe("state 2: both rounds closed, the tournament not yet Completed", () => {
  beforeAll(async () => {
    await prisma.stage.updateMany({ where: { id: { in: stageIds } }, data: { closedAt: new Date() } });
  });

  // R13: the round-1 pin is final (its round is closed, Ann named): Ann +$30, the rest -$10. The long drive is across the
  // event and waits for Completed, however many rounds are closed.
  // What is LEFT (money finding A1): every stake is ticked, so the organizer already holds the pin's $40. The rest owe
  // nothing more; the organizer pays Ann the $40 (her +$30 result and her own $10 back).
  const PIN_ONLY = { Ann: 4000, Bea: 0, Cat: 0, Dan: 0 };

  it("FINDING contest-live-8dec: /me/money (Split): the pin pays, the event's long drive does not (Ann +$30, the rest -$10)", async () => {
    const v = await ledgerOf("Ann");
    expect(netBy(v.standing)).toEqual(PIN_ONLY);
    expect(v.standing.find((s) => s.playerId === STAKE_HOLDER_ID)?.netCents, "the organizer pays out the pin's $40").toBe(-4000);
    expect(paidTo(v.transfers, "Ann")).toBe(4000);
    expect(paidTo(v.transfers, "Bea"), "Bea is paid for a long drive the committee has not made final").toBe(0);
    expect(v.gamesCents).toBe(3000);
  });

  it("FINDING contest-live-8dec: /me/money (Split): Bea's long-drive line reads 0, her pin line -$10", async () => {
    const v = await ledgerOf("Bea");
    expect(v.contests.find((c) => c.id === pinId)?.yourCents).toBe(-1000);
    expect(v.contests.find((c) => c.id === driveId)?.yourCents, "the outing's contest paid before Completed").toBe(0);
  });

  it("/me/money round lines: round 1 is closed, so its pin pays Ann +$30 there (the CONTROL that flips at closed)", async () => {
    const r = await roundsOf("Ann");
    const r1 = r.rounds.find((x) => x.stageId === stageIds[0])!;
    expect(r1.final).toBe(true);
    expect(r1.yourCents).toBe(3000);
    expect(r.yourTotalCents).toBe(3000);
  });

  it("FINDING contest-live-8dec: the organizer's ledger: the pin only, nothing to Bea", async () => {
    const ledger = await organizerLedger();
    expect(netBy(ledger.standing)).toEqual(PIN_ONLY);
    expect(paidTo(ledger.transfers, "Bea")).toBe(0);
  });

  it("FINDING contest-live-8dec: the report: the pin's $40 is printed, the long drive's pot is not, and no line pays Bea", async () => {
    const r = await staffReport();
    expect(onTheCourse(r, "Closest to the pin")?.detail).toMatch(/40/);
    expect(onTheCourse(r, "Long drive")?.detail, "the outing's pot printed before Completed").not.toMatch(/\d/);
    for (const line of r.settleUp?.lines ?? []) expect(line.to, "a settle-up line pays the long drive's leader").not.toBe(nameOf("Bea"));
  });
});

describe("state 3, the CONTROL: the tournament is Completed, so both contests are final (passes on main)", () => {
  beforeAll(async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed" } });
  });

  // Pin: Ann +30, the rest -10. Long drive: Bea +15, the rest -5. Ann 30 - 5 = +25; Bea -10 + 15 = +5; Cat and Dan -10 - 5 = -15.
  // 25 + 5 - 15 - 15 = 0.
  // What is LEFT (money finding A1): every stake ($10 + $5 each, $60) is already in the organizer's hands, so each result
  // gains the $15 handed in: Ann +40, Bea +20, Cat and Dan 0; the organizer pays out the $60.
  const BOTH = { Ann: 4000, Bea: 2000, Cat: 0, Dan: 0 };

  it("/me/money (Split): Ann +$25, Bea +$5, Cat and Dan -$15 as results; the organizer hands Ann $40 and Bea $20", async () => {
    const v = await ledgerOf("Ann");
    expect(netBy(v.standing)).toEqual(BOTH);
    expect(v.standing.find((s) => s.playerId === STAKE_HOLDER_ID)?.netCents).toBe(-6000);
    expect(paidTo(v.transfers, "Ann")).toBe(4000);
    expect(paidTo(v.transfers, "Bea")).toBe(2000);
    expect(v.transfers.every((t) => t.fromPlayerId === STAKE_HOLDER_ID), "a loser is asked for a stake already held").toBe(true);
    expect(v.contests.find((c) => c.id === pinId)?.yourCents).toBe(3000);
    expect(v.contests.find((c) => c.id === driveId)?.yourCents).toBe(-500);
  });

  it("the organizer's ledger holds the same figures", async () => {
    expect(netBy((await organizerLedger()).standing)).toEqual(BOTH);
  });

  it("the report prints both pots ($40 and $20) and a settle-up", async () => {
    const r = await staffReport();
    expect(r.completed).toBe(true);
    expect(onTheCourse(r, "Closest to the pin")?.detail).toMatch(/40/);
    expect(onTheCourse(r, "Long drive")?.detail).toMatch(/20/);
    expect(r.settleUp?.lines.length ?? 0).toBeGreaterThan(0);
  });
});

/**
 * A CASUAL ROUND: three friends, one round, a $10 closest to the pin on the 3rd, Eve named. Every card is in, so by the cards
 * the round is over and its skins would be final; the contest is not, until the round is closed (R13: closed and a winner
 * named; the finding: `roundMoneyFor` holds a contest only until every card is in). Worked by hand: 3 x $10 = a $30 pot, Eve
 * +$20, Fay and Gus each pay her $10 (a casual round's players settle between themselves: nobody holds the stakes,
 * `stakesAreHeld`, money finding A1).
 */
describe("a casual round: every card in, the round not closed", () => {
  let casualId = "";
  let casualStage = "";
  beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: `${TAG} personal`, kind: "personal" } });
    casualId = (
      await prisma.event.create({
        data: {
          organizationId: org.id,
          name: `${TAG} Sunday three-ball`,
          status: "live",
          shape: "match",
          format: "stroke",
          moneyMode: "none",
          dates: "",
          course: "Home",
          city: "",
          address: "",
          regDeadline: "",
          shareToken: `${TAG}-casual-${process.pid}`,
          customPars: FULL,
          customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        },
      })
    ).id;
    casualStage = (
      await prisma.stage.create({
        data: { eventId: casualId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" },
      })
    ).id;
    const three: string[] = [];
    for (const [i, who] of ["Eve", "Fay", "Gus"].entries()) {
      const p = await prisma.player.create({ data: { eventId: casualId, name: nameOf(who), email: at(who), seed: i + 1, status: "confirmed", handicap: 0 } });
      await prisma.scorecard.create({ data: { eventId: casualId, stageId: casualStage, playerId: p.id, strokes: FULL, status: "approved" } });
      three.push(p.id);
    }
    await contest(casualId, casualStage, "closest-pin", "Closest to the pin", 3, 1000, three, three[0]);
  });

  it("FINDING contest-live-8dec: no handover and no amount beside anybody while the round is open", async () => {
    const cash = await casualMoney(casualId, at("Fay"));
    expect(cash.anyGame).toBe(true);
    expect(cash.handovers, "the round's screen tells Fay to pay a contest the round has not closed").toEqual([]);
    for (const p of cash.positions) expect(p.text, p.name).not.toMatch(/\d/);
  });

  it("CONTROL: once the round is closed, Fay and Gus each hand Eve $10 and Eve is +$20", async () => {
    await prisma.stage.update({ where: { id: casualStage }, data: { closedAt: new Date() } });
    const cash = await casualMoney(casualId, at("Fay"));
    expect(cash.final).toBe(true);
    expect(cash.handovers.length).toBe(2);
    for (const h of cash.handovers) expect(h).toMatch(new RegExp(`pays ${nameOf("Eve")} \\D*10\\.00`));
    expect(cash.positions.find((p) => p.name === nameOf("Eve"))?.text).toMatch(/^\+\D*20\.00$/);
  });
});
