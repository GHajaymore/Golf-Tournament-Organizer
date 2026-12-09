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
import { roundContests } from "@/lib/services/contest-board";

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
  const PIN_ONLY = { Ann: 3000, Bea: -1000, Cat: -1000, Dan: -1000 };

  it("FINDING contest-live-8dec: /me/money (Split): the pin pays, the event's long drive does not (Ann +$30, the rest -$10)", async () => {
    const v = await ledgerOf("Ann");
    expect(netBy(v.standing)).toEqual(PIN_ONLY);
    expect(paidTo(v.transfers, "Ann")).toBe(3000);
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
  const BOTH = { Ann: 2500, Bea: 500, Cat: -1500, Dan: -1500 };

  it("/me/money (Split): Ann +$25, Bea +$5, Cat and Dan -$15; Ann is handed $25 and Bea $5", async () => {
    const v = await ledgerOf("Ann");
    expect(netBy(v.standing)).toEqual(BOTH);
    expect(paidTo(v.transfers, "Ann")).toBe(2500);
    expect(paidTo(v.transfers, "Bea")).toBe(500);
    expect(v.contests.find((c) => c.id === pinId)?.yourCents).toBe(3000);
    expect(v.contests.find((c) => c.id === driveId)?.yourCents).toBe(-500);
  });

  it("the organizer's ledger holds the same figures", async () => {
    expect(netBy((await organizerLedger()).standing)).toEqual(BOTH);
  });

  it("the organizer can reach the long drive to name its winner: every round's Side games card lists it (roundContests, QA C3 on #1629)", async () => {
    // The settle-up waits on a staked contest across the event until somebody is named (`outingContestsOpen`), so it must be
    // on a screen where the winner is ticked. Prizes lists `roundContests(event, round)`: before this it asked for the round's
    // own alone, and the drive (stageId "") was on no screen at all. Oldest first, as the card has always listed them.
    expect((await roundContests(eventId, stageIds[0])).map((c) => c.id), "round 1's card: its pin, then the event's drive").toEqual([pinId, driveId]);
    expect((await roundContests(eventId, stageIds[1])).map((c) => c.id), "round 2's card: the event's drive, never round 1's pin").toEqual([driveId]);
    const drive = (await roundContests(eventId, stageIds[1]))[0];
    expect(drive.entrants.filter((e) => e.won).map((e) => e.playerId), "the card is handed who won it").toEqual([ids.Bea]);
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
 * A CASUAL ROUND (Golf Product Lead, 8 Dec 2026, "casual close"): a casual round has no Close control, so R13's "final when
 * its round is closed" would leave its contest money hidden for ever. The ruling: in a casual round ONLY, a contest is final
 * when every card is in AND a winner is named, with no press. Until then "Leading", no amount. (State 1 above is the
 * tournament control: every card in, not closed, still nothing.)
 *
 * Three friends, one round. A $10 closest to the pin on the 3rd, Eve named; a $5 long drive on the 9th, nobody named yet.
 * Worked by hand:
 *   pin:   3 x $10 = a $30 pot to Eve: Eve +$20, Fay -$10, Gus -$10
 *   drive: 3 x $5  = a $15 pot to Gus: Gus +$10, Eve -$5,  Fay -$5
 *
 *   step                                               Eve      Fay      Gus
 *   1. Gus's card one hole short, Eve named on the pin  nothing (Leading; Fay's $15 still riding)
 *   2. Gus's 18th entered, no press, drive unnamed      nothing (the pin is final on its own; the round's money is not)
 *   3. the host names Gus on the long drive             +15      -15      0      the first final state: Fay pays Eve $15
 *
 * Step 2 follows the Golf Pro's ruling b (8 Dec 2026; Fable's DISAGREE on #1629): a staked contest nobody has won is not
 * final, and the round's money (`casualMoney`) is final only once every staked contest on it is, because naming the drive's
 * winner moves every figure. It once read final here, with two handovers to Eve that the press in step 3 then changed.
 */
describe("a casual round: final with every card in and a winner named, no Close", () => {
  let casualId = "";
  let casualStage = "";
  let gusCard = "";
  let driveCasual = "";
  const casualIds: Record<string, string> = {};
  const positionOf = (cash: Awaited<ReturnType<typeof casualMoney>>, who: string) => cash.positions.find((p) => p.name === nameOf(who))?.text;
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
    for (const [i, who] of ["Eve", "Fay", "Gus"].entries()) {
      const p = await prisma.player.create({ data: { eventId: casualId, name: nameOf(who), email: at(who), seed: i + 1, status: "confirmed", handicap: 0 } });
      casualIds[who] = p.id;
      // Gus is walking up the 18th: his card is one hole short.
      const strokes = who === "Gus" ? JSON.stringify([...PARS.slice(0, 17), null]) : FULL;
      const card = await prisma.scorecard.create({ data: { eventId: casualId, stageId: casualStage, playerId: p.id, strokes, status: "approved" } });
      if (who === "Gus") gusCard = card.id;
    }
    const three = Object.values(casualIds);
    await contest(casualId, casualStage, "closest-pin", "Closest to the pin", 3, 1000, three, casualIds.Eve);
    driveCasual = await contest(casualId, casualStage, "long-drive", "Long drive", 9, 500, three, "");
  });

  it("1. a card one hole short, Eve named: no handover, no amount anywhere; Eve is Leading and Fay's stake is still riding", async () => {
    const cash = await casualMoney(casualId, at("Fay"));
    expect(cash.anyGame).toBe(true);
    expect(cash.final).toBe(false);
    expect(cash.handovers, "the round's screen tells Fay to pay a contest Gus can still beat").toEqual([]);
    for (const p of cash.positions) expect(p.text, p.name).not.toMatch(/\d/);
    const book = await moneyFor(casualId, at("Fay"), { name: nameOf("Fay") });
    const pin = book.contests.find((c) => c.name === "Closest to the pin")!;
    expect(pin.decided).toBe(true);
    expect(pin.final, "a casual contest is final before every card is in").toBe(false);
    expect(pin.winners).toEqual([nameOf("Eve")]);
    expect(pin.yourCents).toBe(0);
    expect(book.transfers).toEqual([]);
    // Exposure (`stakeFor`) still counts the pin's $10 and the drive's $5: a stake at risk, never a result.
    expect((await roundMoneyFor(casualId, at("Fay"))).stake.cents).toBe(1500);
  });

  it("2. Gus enters his 18th, nobody presses anything, the drive has nobody named: the round's money is NOT final (ruling b)", async () => {
    await prisma.scorecard.update({ where: { id: gusCard }, data: { strokes: FULL } });
    const cash = await casualMoney(casualId, at("Fay"));
    expect(cash.final, "every card in with a staked drive nobody has won read as final money (Fable, #1629)").toBe(false);
    expect(cash.handovers, "Fay and Gus told to hand Eve $10, figures that move when the drive is named").toEqual([]);
    expect(cash.positions, "a position printed while the drive can still move it").toEqual([]);
    // The pin is final on its own (every card in, Eve named): the contest's own figure, not the round's settle-up.
    const book = await moneyFor(casualId, at("Fay"), { name: nameOf("Fay") });
    expect(book.contests.find((c) => c.name === "Closest to the pin")?.yourCents).toBe(-1000);
    const drive = book.contests.find((c) => c.id === driveCasual)!;
    expect(drive.decided, "a tie nobody has named is not decided").toBe(false);
    expect(drive.final).toBe(false);
    expect(drive.yourCents).toBe(0);
  });

  it("3. the host names Gus on the long drive: the first final state (Eve +$15, Fay -$15, Gus square; Fay pays Eve $15)", async () => {
    await prisma.contestEntry.updateMany({ where: { contestId: driveCasual, playerId: casualIds.Gus }, data: { won: true } });
    const cash = await casualMoney(casualId, at("Fay"));
    expect(cash.final).toBe(true);
    expect(cash.handovers.length, "one handover settles it: Fay pays Eve $15").toBe(1);
    expect(cash.handovers[0]).toMatch(new RegExp(`^${nameOf("Fay")} pays ${nameOf("Eve")} \\D*15\\.00$`));
    expect(positionOf(cash, "Eve")).toMatch(/^\+\D*15\.00$/);
    expect(positionOf(cash, "Fay")).toMatch(/^−\D*15\.00$/);
    expect(positionOf(cash, "Gus")).toBe("square");
    const book = await moneyFor(casualId, at("Gus"), { name: nameOf("Gus") });
    expect(book.contests.find((c) => c.id === driveCasual)?.yourCents).toBe(1000);
    // Nothing was recorded as settled by the app: the handover is a sentence, never a payment.
    expect(await prisma.settlement.count({ where: { eventId: casualId } })).toBe(0);
  });
});
