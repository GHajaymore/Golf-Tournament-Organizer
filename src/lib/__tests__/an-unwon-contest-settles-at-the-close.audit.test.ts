import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { completeAnyway } from "./complete-anyway";

/**
 * A CLOSEST TO THE PIN NOBODY WON DOES NOT HOLD THE SETTLE-UP FOR EVER (11 Dec 2026).
 *
 * Nobody hitting the green is ordinary. A staked contest with no winner named used to wait for a name that was never
 * coming, and nothing on any screen said so. No Rule of Golf says where its stakes go: it is the Committee's to state in
 * the Terms of the Competition (Committee Procedures, 5A). The term here is on the game's card from set-up: if nobody
 * wins it, every stake goes back, and closing the round (asked, by name) is the organizer saying nobody did.
 *
 * Worked by hand. Four people at $5 each, so a pot of $20:
 *
 *   the round open, nobody named     nobody moves; the settle-up names the game it waits for
 *   the round open, Bea named        Bea leads; nobody moves; still waiting
 *   the round closed, nobody named   every stake back: everybody 0; nothing waits
 *   the round closed, Bea named      Bea + $15 (20 less her own 5), the other three - $5 each
 *   a whole-tournament contest       the round's close is not its close: it waits until the tournament is completed
 *   a casual round                   has no Close: the last hole in is what decides it
 *   no stake, or nobody in           holds nothing up and is never asked about
 *
 * Through the real close action, the ledger every money screen reads, and the report.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-UNWON-CONTEST";
const session = { email: `${TAG}.sec@example.invalid`.toLowerCase(), name: `${TAG} secretary`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setRoundClosed, setEventStatus } = await import("@/app/actions/tournament");
const { moneyFor } = await import("../services/expenses");
const { eventReport } = await import("../services/event-report");

const WHO = ["abe", "bea", "cal", "dot"] as const;
type Who = (typeof WHO)[number];
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const fours = (holes: number) => JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < holes ? 4 : null)));

let orgId = "";
let eventId = "";
let stageId = "";
const player = {} as Record<Who, string>;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function field(inEvent: string): Promise<Record<Who, string>> {
  const out = {} as Record<Who, string>;
  for (const [i, who] of WHO.entries()) {
    out[who] = (
      await prisma.player.create({ data: { eventId: inEvent, name: `Zz ${who}`, email: at(who), seed: i + 1, handicap: 0, status: "confirmed" } })
    ).id;
  }
  return out;
}

const event = (name: string, extra: Record<string, unknown> = {}) =>
  prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${name}`, status: "live", launchedAt: new Date(), dates: "Saturday", course: "Home", city: "", address: "",
      regDeadline: "", shareToken: `${TAG}-${name.replace(/ /g, "-")}-${process.pid}`, scoreApproval: "staff", moneyMode: "split",
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...extra,
    },
  });

/** A contest with everybody named in `ids` in it and paid. */
async function contest(inEvent: string, onStage: string, name: string, buyInCents: number, ids: string[]) {
  const c = await prisma.contest.create({ data: { eventId: inEvent, stageId: onStage, kind: "closest-pin", name, hole: 0, buyInCents, createdBy: "zz" } });
  await prisma.contestEntry.createMany({ data: ids.map((playerId) => ({ contestId: c.id, playerId, confirmed: true })) });
  return c.id;
}
const nameWinner = (contestId: string, playerId: string) => prisma.contestEntry.updateMany({ where: { contestId, playerId }, data: { won: true } });

/** Everybody's own figure, read as that person. */
async function figures(inEvent: string): Promise<Record<Who, number>> {
  const out = {} as Record<Who, number>;
  for (const who of WHO) out[who] = (await moneyFor(inEvent, at(who))).gamesCents;
  return out;
}
const SQUARE = { abe: 0, bea: 0, cal: 0, dot: 0 };
const BEA_WON = { abe: -500, bea: 1_500, cal: -500, dot: -500 };

beforeAll(async () => {
  await scrub();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  eventId = (await event("outing")).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: session.email, name: session.name, role: "admin" } });
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  Object.assign(player, await field(eventId));
  // Every card in and approved, so nothing but the contest can be what the close asks about.
  await prisma.scorecard.createMany({
    data: WHO.map((who) => ({ eventId, stageId, playerId: player[who], strokes: fours(18), status: "approved", approvedBy: "zz", approvedAt: new Date() })),
  });
  // A shared cost, so there is a settle-up to hold back: Abe paid $40 for four, so the others owe him $10 each.
  await prisma.expense.create({
    data: {
      eventId, description: `${TAG} cart`, amountCents: 4_000, paidBy: player.abe, createdBy: at("abe"),
      shares: { create: WHO.map((who) => ({ playerId: player[who], weight: 1 })) },
    },
  });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a contest on one round", () => {
  let pin = "";

  beforeAll(async () => {
    pin = await contest(eventId, stageId, `${TAG} pin`, 500, WHO.map((w) => player[w]));
    // CONTROLS on the same round: one with no stake, and one nobody has joined.
    await contest(eventId, stageId, `${TAG} free drive`, 0, WHO.map((w) => player[w]));
    await contest(eventId, stageId, `${TAG} nobody in`, 500, []);
  });

  it("still open: it is the one game the settle-up waits for, and the report holds the list back and says why", async () => {
    const view = await moneyFor(eventId, at("abe"));
    expect(view.contests.find((c) => c.id === pin)).toMatchObject({ state: "open", potCents: 2_000, yourCents: 0 });
    expect(view.waitingContests, "a free game, or one nobody is in, was waited for").toEqual([`${TAG} pin`]);
    expect(await figures(eventId)).toEqual(SQUARE);
    const report = await eventReport(eventId, { kind: "staff", email: session.email });
    expect(report!.settleUp).toBeNull();
    expect(report!.moneyPending).toBe(`Still to be decided: ${TAG} pin. What everybody owes can change until then.`);
  });

  it("named while the round is open: leading, nobody moves, and it still waits", async () => {
    await nameWinner(pin, player.bea);
    try {
      const view = await moneyFor(eventId, at("bea"));
      expect(view.contests.find((c) => c.id === pin)).toMatchObject({ state: "leading", winners: ["Zz bea"], yourCents: 0 });
      expect(view.waitingContests).toEqual([`${TAG} pin`]);
      expect(await figures(eventId)).toEqual(SQUARE);
      // Named, so the close has nothing to ask about.
      expect(await setRoundClosed(stageId, true)).toEqual({ ok: true });
      expect(await figures(eventId)).toEqual(BEA_WON);
      expect(await setRoundClosed(stageId, false)).toEqual({ ok: true });
    } finally {
      await prisma.contestEntry.updateMany({ where: { contestId: pin }, data: { won: false } });
      await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
    }
  });

  it("closing the round ASKS about it by name, says where the stakes go, and changes nothing until it is answered", async () => {
    const question = `Nobody is named as the winner of ${TAG} pin, so every stake in it goes back. Close Round 1 anyway? You can still name a winner afterwards.`;
    expect(await setRoundClosed(stageId, true)).toEqual({ ok: false, needsUnsignedConfirm: true, error: question });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt, "asked, and closed anyway").toBeNull();
    expect((await moneyFor(eventId, at("abe"))).waitingContests).toEqual([`${TAG} pin`]);
  });

  it("closed, nobody named: every stake back, nothing waits, and the settle-up is there", async () => {
    expect(await setRoundClosed(stageId, true, true)).toEqual({ ok: true });
    const view = await moneyFor(eventId, at("abe"));
    expect(view.contests.find((c) => c.id === pin)).toMatchObject({ state: "nobody-won", yourCents: 0 });
    expect(view.waitingContests).toEqual([]);
    expect(await figures(eventId)).toEqual(SQUARE);
    const report = await eventReport(eventId, { kind: "staff", email: session.email });
    expect(report!.moneyPending).toBe("");
    // $20 of stakes in the organizer's hand goes back, and the $10 each owed to Abe for the cart comes off it: Abe is paid
    // $35 ($30 and his own stake) by the pot and by those who still owe $5, so four payments.
    expect(report!.settleUp?.lines.length, "a game nobody won still holds the settle-up back").toBe(4);
  });

  it("a winner found after the close is named, and the money follows the name", async () => {
    await nameWinner(pin, player.bea);
    const view = await moneyFor(eventId, at("bea"));
    expect(view.contests.find((c) => c.id === pin)).toMatchObject({ state: "won", yourCents: 1_500 });
    expect(await figures(eventId)).toEqual(BEA_WON);
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });
});

describe("a contest across the whole tournament", () => {
  it("waits through the round's close, and is decided when the tournament is completed", async () => {
    const before = await figures(eventId);
    const whole = await contest(eventId, "", `${TAG} best shirt`, 500, WHO.map((w) => player[w]));
    const standsAt = async () => (await moneyFor(eventId, at("abe"))).contests.find((c) => c.id === whole)!.state;
    try {
      // CONTROL: the round is closed (the block above), and that is not this game's close.
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt).not.toBeNull();
      expect(await standsAt()).toBe("open");
      expect((await moneyFor(eventId, at("abe"))).waitingContests).toEqual([`${TAG} best shirt`]);
      // Nor is it the round's question: re-opened, the round closes again without being asked about it.
      expect(await setRoundClosed(stageId, false)).toEqual({ ok: true });
      expect(await setRoundClosed(stageId, true)).toEqual({ ok: true });

      // Completing is its close, so completing asks, by name, and changes nothing until it is answered (M1).
      expect(await setEventStatus(eventId, "completed")).toEqual({
        ok: false,
        needsUnplayedConfirm: true,
        error: `Nobody is named as the winner of ${TAG} best shirt, so every stake in it goes back. You can still name a winner afterwards.`,
      });
      expect(await standsAt()).toBe("open");
      expect(await completeAnyway((yes) => setEventStatus(eventId, "completed", false, yes))).toMatchObject({ ok: true });
      expect(await standsAt()).toBe("nobody-won");
      expect((await moneyFor(eventId, at("abe"))).waitingContests).toEqual([]);
      expect(await figures(eventId), "a game nobody won moved somebody").toEqual(before);
      await nameWinner(whole, player.abe);
      // Abe + $15, everybody else - $5, on top of what the round's own game did.
      expect(await figures(eventId)).toEqual({ abe: before.abe + 1_500, bea: before.bea - 500, cal: before.cal - 500, dot: before.dot - 500 });
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { status: "live", completedAt: null } });
      await prisma.contest.delete({ where: { id: whole } });
    }
  });
});

describe("a casual round, which has no Close", () => {
  it("is decided by the last hole going in: unwon then, its stakes go back and nothing waits", async () => {
    const casual = (await event("sunday four", { shape: "match" })).id;
    const round = (await prisma.stage.create({ data: { eventId: casual, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
    const ids = await field(casual);
    await prisma.scorecard.createMany({
      data: WHO.map((who) => ({ eventId: casual, stageId: round, playerId: ids[who], strokes: fours(who === "dot" ? 17 : 18) })),
    });
    const pin = await contest(casual, round, `${TAG} casual pin`, 500, WHO.map((w) => ids[w]));

    // One hole of one card still out, so it is still open.
    expect((await moneyFor(casual, at("abe"))).waitingContests).toEqual([`${TAG} casual pin`]);
    await nameWinner(pin, ids.bea);
    expect(await figures(casual)).toEqual(SQUARE);

    await prisma.scorecard.updateMany({ where: { stageId: round, playerId: ids.dot }, data: { strokes: fours(18) } });
    expect(await figures(casual)).toEqual(BEA_WON);
    await prisma.contestEntry.updateMany({ where: { contestId: pin }, data: { won: false } });
    const view = await moneyFor(casual, at("abe"));
    expect(view.contests.find((c) => c.id === pin)).toMatchObject({ state: "nobody-won" });
    expect(view.waitingContests).toEqual([]);
    expect(await figures(casual)).toEqual(SQUARE);
  });
});
