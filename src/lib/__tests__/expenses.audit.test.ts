import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * The expense actions, driven as a real outing with real rows.
 *
 * The domain module is proved to the cent over 2,000 randomised outings. This
 * is the other half: everything between an HTTP request and that arithmetic —
 * who may write, whose ids are accepted, what is recorded, and what happens
 * when the input is hostile rather than merely awkward.
 *
 * Money between friends is the highest bar in this app. Every `"use server"`
 * export here is a public endpoint that will be called with whatever the
 * caller likes.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import {
  addExpense,
  updateExpense,
  removeExpense,
  recordSettlement,
  removeSettlement,
} from "@/app/actions/expenses";
import { moneyFor } from "@/lib/services/expenses";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-EXPENSES";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

let orgId = "";
let eventId = "";
let otherEventId = "";
let stageId = "";
const player: Record<string, string> = {};
const userIds: Record<string, string> = {};
let strangerPlayerId = "";

async function signIn(who: string, event = eventId) {
  jar.clear();
  await createSession(userIds[who]);
  await setActiveEvent(event);
}

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const newEvent = (name: string) => ({
  organizationId: orgId,
  name: `${TAG} ${name}`,
  dates: "",
  course: "",
  city: "",
  address: "",
  regDeadline: "",
  shareToken: `${TAG}-${name}-${Date.now()}`,
});

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  orgId = org.id;

  const [event, other] = await Promise.all([
    prisma.event.create({ data: newEvent("outing") }),
    prisma.event.create({ data: newEvent("other outing") }),
  ]);
  eventId = event.id;
  otherEventId = other.id;

  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 },
  });
  stageId = stage.id;

  for (const [i, who] of ["dave", "ann", "rob", "sam"].entries()) {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: at(who), seed: i + 1, status: "confirmed" },
    });
    player[who] = p.id;
    const u = await prisma.user.create({ data: { email: at(who), name: who, password: "x", emailVerifiedAt: new Date() } });
    userIds[who] = u.id;
    await prisma.account.create({ data: { eventId, email: at(who), name: who, role: "player" } });
  }

  // An organizer, and a player who belongs to a DIFFERENT tournament.
  const org1 = await prisma.user.create({ data: { email: at("organizer"), name: "Organizer", password: "x", emailVerifiedAt: new Date() } });
  userIds.organizer = org1.id;
  await prisma.account.create({ data: { eventId, email: at("organizer"), name: "Organizer", role: "admin" } });

  const stranger = await prisma.player.create({
    data: { eventId: otherEventId, name: `${TAG} stranger`, seed: 1, status: "confirmed" },
  });
  strangerPlayerId = stranger.id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Every net in the event, straight from the service. */
async function nets() {
  const view = await moneyFor(eventId, at("dave"));
  return view;
}

describe("adding what you paid for", () => {
  it("splits evenly across the field by default", async () => {
    await signIn("dave");
    const res = await addExpense({ description: "Dinner", amountCents: 26_000, paidBy: player.dave });
    expect(res.ok).toBe(true);

    const view = await nets();
    expect(view.expenses).toHaveLength(1);
    expect(view.expenses[0].shares).toHaveLength(4);
    // Dave laid out 260 and owes 65 of it.
    expect(view.standing.find((s) => s.playerId === player.dave)!.netCents).toBe(19_500);
  });

  it("leaves the whole ledger summing to zero", async () => {
    const view = await nets();
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });

  it("takes a refund as a negative", async () => {
    await signIn("ann");
    const res = await addExpense({
      description: "Cart refund",
      amountCents: -4_000,
      paidBy: player.ann,
      shares: [player.ann, player.dave].map((playerId) => ({ playerId, weight: 1 })),
    });
    expect(res.ok).toBe(true);
    const view = await nets();
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });

  it("splits between a chosen few — the foursome case", async () => {
    await signIn("rob");
    const res = await addExpense({
      description: "Carts",
      amountCents: 9_000,
      paidBy: player.rob,
      stageId,
      shares: [player.rob, player.sam].map((playerId) => ({ playerId, weight: 1 })),
    });
    expect(res.ok).toBe(true);
    const view = await nets();
    const carts = view.expenses.find((e) => e.description === "Carts")!;
    expect(carts.shares.map((s) => s.cents)).toEqual([4_500, 4_500]);
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });
});

describe("what it refuses", () => {
  it("refuses an amount that is not money", async () => {
    await signIn("dave");
    for (const amountCents of [NaN, Infinity, 1e12]) {
      const res = await addExpense({ description: "Junk", amountCents, paidBy: player.dave });
      expect(res.ok, String(amountCents)).toBe(false);
    }
  });

  it("refuses a zero-amount line", async () => {
    await signIn("dave");
    expect((await addExpense({ description: "Nothing", amountCents: 0, paidBy: player.dave })).ok).toBe(false);
  });

  it("refuses a line with no description", async () => {
    await signIn("dave");
    expect((await addExpense({ description: "   ", amountCents: 100, paidBy: player.dave })).ok).toBe(false);
  });

  it("refuses a payer from another tournament", async () => {
    // Otherwise an expense credits somebody who is not on the trip, and every
    // other player's balance moves to pay them.
    await signIn("dave");
    const res = await addExpense({ description: "Ghost", amountCents: 5_000, paidBy: strangerPlayerId });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/in this tournament/i);
  });

  it("drops a share naming somebody from another tournament", async () => {
    // The share list is re-queried against this event's field rather than
    // trusted: a stranger's id in a split would put a stranger in a settle-up.
    await signIn("dave");
    const res = await addExpense({
      description: "Range balls",
      amountCents: 2_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.dave, weight: 1 },
        { playerId: strangerPlayerId, weight: 1 },
      ],
    });
    expect(res.ok).toBe(true);

    const view = await nets();
    const line = view.expenses.find((e) => e.description === "Range balls")!;
    expect(line.shares.map((s) => s.playerId)).toEqual([player.dave]);
    expect(view.standing.some((s) => s.playerId === strangerPlayerId)).toBe(false);
  });

  it("refuses a round from another tournament", async () => {
    const otherStage = await prisma.stage.create({
      data: { eventId: otherEventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 },
    });
    await signIn("dave");
    const res = await addExpense({
      description: "Wrong round",
      amountCents: 1_000,
      paidBy: player.dave,
      stageId: otherStage.id,
    });
    expect(res.ok).toBe(false);
  });
});

describe("who may change a line", () => {
  let lineId = "";

  it("lets the person who entered it edit it", async () => {
    await signIn("sam");
    const created = await addExpense({ description: "Drinks", amountCents: 6_000, paidBy: player.sam });
    lineId = created.id!;
    const res = await updateExpense(lineId, {
      description: "Drinks at the turn",
      amountCents: 7_000,
      paidBy: player.sam,
    });
    expect(res.ok).toBe(true);
  });

  it("refuses somebody else in the outing", async () => {
    // The amount you are owed being edited by somebody else, silently, is the
    // one thing that would make a group stop trusting the ledger.
    await signIn("rob");
    const res = await updateExpense(lineId, {
      description: "Drinks",
      amountCents: 100,
      paidBy: player.rob,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/entered this|organizer/i);
  });

  it("lets an organizer edit anything", async () => {
    await signIn("organizer");
    const res = await updateExpense(lineId, {
      description: "Drinks at the turn",
      amountCents: 6_500,
      paidBy: player.sam,
    });
    expect(res.ok).toBe(true);
  });

  it("refuses an expense id from another tournament", async () => {
    const foreign = await prisma.expense.create({
      data: { eventId: otherEventId, description: "Theirs", amountCents: 1_000, paidBy: strangerPlayerId },
    });
    await signIn("organizer");
    expect((await removeExpense(foreign.id)).ok).toBe(false);
    expect(await prisma.expense.findUnique({ where: { id: foreign.id } })).not.toBeNull();
    await prisma.expense.delete({ where: { id: foreign.id } });
  });

  it("lets the person who entered a line remove it, and the ledger re-balances", async () => {
    await signIn("sam");
    const created = await addExpense({ description: "Wrong entry", amountCents: 3_300, paidBy: player.sam });
    const before = await nets();
    expect(before.expenses.some((e) => e.description === "Wrong entry")).toBe(true);

    // Somebody else may not remove it.
    await signIn("rob");
    expect((await removeExpense(created.id!)).ok).toBe(false);

    await signIn("sam");
    expect((await removeExpense(created.id!)).ok).toBe(true);

    const after = await nets();
    expect(after.expenses.some((e) => e.description === "Wrong entry")).toBe(false);
    expect(after.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
    // And its shares went with it rather than being left behind.
    expect(await prisma.expenseShare.count({ where: { expenseId: created.id! } })).toBe(0);
  });

  it("replaces the shares wholesale rather than merging them", async () => {
    await signIn("organizer");
    await updateExpense(lineId, {
      description: "Drinks at the turn",
      amountCents: 6_500,
      paidBy: player.sam,
      shares: [{ playerId: player.sam, weight: 1 }],
    });
    const view = await nets();
    const line = view.expenses.find((e) => e.description === "Drinks at the turn")!;
    expect(line.shares).toHaveLength(1);
  });
});

describe("settling up", () => {
  it("records who handed what to whom", async () => {
    await signIn("dave");
    const res = await recordSettlement(player.ann, player.dave, 5_000);
    expect(res.ok).toBe(true);

    const view = await nets();
    expect(view.settlements).toHaveLength(1);
    expect(view.settlements[0].cents).toBe(5_000);
  });

  it("moves the standing position by exactly what was handed over", async () => {
    const view = await nets();
    // Still balanced, and the settlement is part of the position rather than
    // a note beside it.
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
    expect(view.settledCents).not.toBe(0);
  });

  it("refuses a settlement to yourself, or of nothing", async () => {
    await signIn("dave");
    expect((await recordSettlement(player.dave, player.dave, 100)).ok).toBe(false);
    expect((await recordSettlement(player.ann, player.dave, 0)).ok).toBe(false);
    expect((await recordSettlement(player.ann, player.dave, -500)).ok).toBe(false);
  });

  it("refuses a settlement naming another tournament's player", async () => {
    await signIn("dave");
    expect((await recordSettlement(strangerPlayerId, player.dave, 500)).ok).toBe(false);
  });

  it("can be undone by whoever recorded it", async () => {
    const view = await nets();
    const id = view.settlements[0].id;
    await signIn("rob");
    expect((await removeSettlement(id)).ok, "not yours to undo").toBe(false);
    await signIn("dave");
    expect((await removeSettlement(id)).ok).toBe(true);
  });

  it("does not record the same handover twice on a double-tap", async () => {
    // "Mark settled" pressed twice must log ONE payment, not two — a duplicate
    // would understate what is still owed. Distinctive amount so the count is
    // independent of the other settlements in this block.
    await signIn("rob");
    const first = await recordSettlement(player.rob, player.ann, 1_777);
    const second = await recordSettlement(player.rob, player.ann, 1_777);
    expect(first.ok).toBe(true);
    // The second tap succeeds too — it is an idempotent no-op, not an error.
    expect(second.ok).toBe(true);
    const view = await nets();
    expect(view.settlements.filter((s) => s.cents === 1_777)).toHaveLength(1);
  });
});

describe("the audit trail", () => {
  it("records every money write with a name against it", async () => {
    // Money actions in this app did not log, and the 2026-08-12 audit called
    // that out. A number that changed with nobody's name against it is a
    // number a group cannot resolve an argument about.
    const rows = await prisma.auditLog.findMany({ where: { eventId } });
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ["expense.add", "expense.update", "expense.remove", "expense.settle", "expense.settle.undo"]) {
      expect(actions.has(a), `${a} must be audited`).toBe(true);
    }
    expect(rows.every((r) => r.actor.trim().length > 0), "every row names an actor").toBe(true);
  });
});

describe("the ledger under everything at once", () => {
  it("still balances, and settles square", async () => {
    // The invariant the whole feature rests on, asserted after a full outing:
    // even splits, a foursome split, a refund, an edit, a removal and a
    // settlement have all happened above.
    const view = await nets();
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);

    const after = new Map(view.standing.map((s) => [s.playerId, s.netCents]));
    for (const t of view.transfers) {
      after.set(t.fromPlayerId, (after.get(t.fromPlayerId) ?? 0) + t.cents);
      after.set(t.toPlayerId, (after.get(t.toPlayerId) ?? 0) - t.cents);
      expect(t.cents).toBeGreaterThan(0);
      expect(t.fromPlayerId).not.toBe(t.toPlayerId);
    }
    for (const [id, cents] of after) expect(cents, `${id} must end square`).toBe(0);
  });

  it("keeps balancing when a player is deleted out from under it", async () => {
    // A Player row with no scores can still be hard-deleted. The expense that
    // names them must not take its side of the balance with it.
    const doomed = await prisma.player.create({
      data: { eventId, name: `${TAG} leaver`, email: at("leaver"), seed: 9, status: "confirmed" },
    });
    await signIn("organizer");
    await addExpense({
      description: "Coach",
      amountCents: 12_000,
      paidBy: doomed.id,
      shares: [doomed.id, player.dave, player.ann].map((playerId) => ({ playerId, weight: 1 })),
    });
    await prisma.player.delete({ where: { id: doomed.id } });

    const view = await nets();
    expect(view.standing.reduce((a, s) => a + s.netCents, 0), "the ledger must still balance").toBe(0);
    const coach = view.expenses.find((e) => e.description === "Coach")!;
    expect(coach.unknownPayer, "and the screen must be able to say who is missing").toBe(true);
  });
});

/**
 * The rules the 2026-08-25 audit found enforced in code and pinned by nothing.
 *
 * Each was a real defect that day. The reason none were caught is that the
 * suite tested the HAPPY path of each action — a settlement between the right
 * people, an expense with sensible shares. The failures live one step off it.
 */
describe("a settle-up is between the two people in it", () => {
  it("refuses a third party recording a payment between two others", async () => {
    // THE BUG: this checked only that both parties were in the tournament, so
    // any signed-in player could record a payment between two OTHER people —
    // one that never happened, moving both their balances, with a third
    // person's name on the record.
    await signIn("rob");
    const res = await recordSettlement(player.ann, player.dave, 5_000);
    expect(res.ok, "Rob is neither party and recorded their settlement").toBe(false);
    expect(res.error).toMatch(/two people involved/i);
  });

  it("lets either party record their own", async () => {
    await signIn("ann");
    expect((await recordSettlement(player.ann, player.dave, 1_000)).ok).toBe(true);
    await signIn("dave");
    expect((await recordSettlement(player.dave, player.ann, 1_000)).ok).toBe(true);
  });

  it("lets an organizer record one for anybody", async () => {
    // A treasurer who collected the cash IS the person who knows, and often is
    // not one of the two.
    await signIn("organizer");
    expect((await recordSettlement(player.ann, player.rob, 700)).ok).toBe(true);
  });

  it("lets either party undo one somebody else recorded", async () => {
    // The sharper half of the same bug: a settlement recorded between two
    // people could not be undone by either of them. A wrong entry nobody named
    // in it can remove is worse than one anybody can make.
    await signIn("organizer");
    await recordSettlement(player.ann, player.rob, 300);
    const view = await moneyFor(eventId, at("ann"));
    const mine = view.settlements.find((s) => s.cents === 300)!;
    expect(mine, "setup: the settlement should exist").toBeTruthy();

    await signIn("sam");
    expect((await removeSettlement(mine.id)).ok, "Sam is not in it").toBe(false);
    await signIn("ann");
    expect((await removeSettlement(mine.id)).ok, "Ann is a party to it").toBe(true);
  });
});

describe("a bill that does not add up is refused, not stored", () => {
  it("refuses payers whose amounts miss the total", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "Dinner short",
      amountCents: 20_000,
      paidBy: player.dave,
      payers: [
        { playerId: player.dave, amountCents: 12_000 },
        { playerId: player.ann, amountCents: 5_000 },
      ],
    });
    expect(res.ok, "19,000 paid against a 20,000 bill").toBe(false);
    expect(res.error).toMatch(/unaccounted for/i);
  });

  it("refuses exact shares that miss the total", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "Rooms short",
      amountCents: 40_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.dave, weight: 1, amountCents: 18_137 },
        { playerId: player.ann, weight: 1, amountCents: 21_000 },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/short|over/i);
  });

  it("takes exact shares that do total it, to the cent", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "Rooms exact",
      amountCents: 40_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.dave, weight: 1, amountCents: 18_137 },
        { playerId: player.ann, weight: 1, amountCents: 21_863 },
      ],
    });
    expect(res.ok).toBe(true);

    const view = await moneyFor(eventId, at("dave"));
    const row = view.expenses.find((e) => e.description === "Rooms exact")!;
    expect(row.shares.find((s) => s.playerId === player.dave)?.cents).toBe(18_137);
    expect(row.shares.find((s) => s.playerId === player.ann)?.cents).toBe(21_863);
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });
});

describe("a repeated id is a double share, not a crash", () => {
  it("collapses a duplicate share instead of throwing on the unique key", async () => {
    // THE BUG: a repeated playerId passed every check and then violated
    // @@unique([expenseId, playerId]) on the way in, throwing out of the
    // action — a 500 to the browser rather than a message, on a money screen.
    await signIn("dave");
    const res = await addExpense({
      description: "Buggies",
      amountCents: 9_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.dave, weight: 1 },
        { playerId: player.dave, weight: 1 },
        { playerId: player.ann, weight: 1 },
      ],
    });
    expect(res.ok, "a duplicate id must not throw").toBe(true);

    const view = await moneyFor(eventId, at("dave"));
    const row = view.expenses.find((e) => e.description === "Buggies")!;
    // Two rows of weight 1 for one person is a DOUBLE share — summed rather
    // than dropped, which is what shareOf does with them. Dave takes two
    // thirds; dropping the duplicate would have halved what he owes.
    expect(row.shares).toHaveLength(2);
    expect(row.shares.find((s) => s.playerId === player.dave)?.cents).toBe(6_000);
    expect(row.shares.find((s) => s.playerId === player.ann)?.cents).toBe(3_000);
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });

  it("collapses a duplicate payer the same way", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "Bar tab",
      amountCents: 6_000,
      paidBy: player.dave,
      payers: [
        { playerId: player.dave, amountCents: 2_000 },
        { playerId: player.dave, amountCents: 4_000 },
      ],
    });
    expect(res.ok, "two lines from one payer is one payer paying twice").toBe(true);
    const view = await moneyFor(eventId, at("dave"));
    expect(view.standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });
});

/**
 * A bill's PARTS are bounded, not only its total.
 *
 * From the 2026-08-27 exploratory audit. `isValidAmount` was checked on
 * `amountCents` and on nothing else, and the only other test was that the
 * shares add up to the whole. Two parts can do that and still be absurd: a £10
 * round of drinks split as +£20,000,000 on one player and -£19,999,990 on
 * another sums to £10 exactly, passes every check, and fits the column.
 *
 * `addExpense` is a "use server" export, so any signed-in player of the
 * tournament can post it — and the target cannot take it off again, because
 * `canChangeExpense` grants that only to the line's creator or to staff. It
 * stands in their balance, in the standings, and in the settle-up's transfer
 * sheet until an organizer removes it.
 */
describe("planting a debt through the shares", () => {
  it("refuses a share far larger than a bill could be", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "Beers",
      amountCents: 1_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.ann, weight: 1, amountCents: 2_000_000_000 },
        { playerId: player.rob, weight: 1, amountCents: -1_999_999_000 },
      ],
    });
    expect(res.ok, "an arbitrary debt must be refused").toBe(false);
    expect(res.error).toMatch(/share has to be at most/i);
  });

  it("writes nothing when it refuses", async () => {
    // The money is what matters, not the message.
    const before = await prisma.expense.count({ where: { eventId } });
    await signIn("dave");
    await addExpense({
      description: "Beers",
      amountCents: 1_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.ann, weight: 1, amountCents: 2_000_000_000 },
        { playerId: player.rob, weight: 1, amountCents: -1_999_999_000 },
      ],
    });
    expect(await prisma.expense.count({ where: { eventId } })).toBe(before);
  });

  it("refuses it in the other direction too", async () => {
    // A huge CREDIT is the same defect wearing a different sign: it moves
    // everybody else's number by the same amount.
    await signIn("dave");
    const res = await addExpense({
      description: "Beers",
      amountCents: 1_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.ann, weight: 1, amountCents: -2_000_000_000 },
        { playerId: player.rob, weight: 1, amountCents: 2_000_001_000 },
      ],
    });
    expect(res.ok).toBe(false);
  });

  it("still takes an ordinary uneven split", async () => {
    // The guard must not refuse the thing exact amounts exist for: three
    // people, one had the steak.
    await signIn("dave");
    const res = await addExpense({
      description: "Dinner",
      amountCents: 9_000,
      paidBy: player.dave,
      shares: [
        { playerId: player.dave, weight: 1, amountCents: 4_500 },
        { playerId: player.ann, weight: 1, amountCents: 3_000 },
        { playerId: player.rob, weight: 1, amountCents: 1_500 },
      ],
    });
    expect(res.ok, res.error ?? "").toBe(true);
  });
});

describe("planting a debt through the payers", () => {
  it("refuses a payment far larger than the bill", async () => {
    // The same hole on the other side of the ledger: "they add up to the
    // bill" is not enough, because a huge positive and a huge negative add up
    // to anything you like.
    await signIn("dave");
    const res = await addExpense({
      description: "Cart fees",
      amountCents: 5_000,
      paidBy: player.dave,
      payers: [
        { playerId: player.dave, amountCents: 2_000_000_000 },
        { playerId: player.ann, amountCents: -1_999_995_000 },
      ],
    });
    expect(res.ok, "an arbitrary credit must be refused").toBe(false);
    expect(res.error).toMatch(/paid has to be at most/i);
  });

  it("still takes two people genuinely splitting the tab", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "Cart fees",
      amountCents: 5_000,
      paidBy: player.dave,
      payers: [
        { playerId: player.dave, amountCents: 3_000 },
        { playerId: player.ann, amountCents: 2_000 },
      ],
    });
    expect(res.ok, res.error ?? "").toBe(true);
  });
});

/**
 * EVERY SHARED COST IS VISIBLE TO EVERYONE IN THE TOURNAMENT.
 *
 * A settle-up is only trusted if it can be checked, and it cannot be checked
 * from the half of the ledger you happen to be on. Somebody looking at "you
 * owe $228.50" has to be able to see the bills that produced it — including
 * the ones between two other people, because those move the transfers they are
 * asked to make.
 *
 * True today because `moneyFor` reads `where: { eventId }` and filters
 * nothing. That is a property nobody wrote down, and the obvious "optimisation"
 * — only load the rows this player is a share of — would take it away while
 * every screen still rendered and every total for the viewer stayed correct.
 * So it is asserted rather than left to be inferred from an absent filter.
 *
 * The second half is the boundary: transparent WITHIN a tournament, never
 * across two. The stranger belongs to a different event.
 */
describe("shared costs are transparent to the whole field", () => {
  it("shows a player a bill they are not on, in full", async () => {
    await signIn("ann");
    const res = await addExpense({
      description: "ZZ caddie for two",
      amountCents: 8_000,
      paidBy: player.ann,
      // Ann and Rob only. Dave and Sam are deliberately not on it.
      shares: [player.ann, player.rob].map((playerId) => ({ playerId, weight: 1 })),
    });
    expect(res.ok, res.error ?? "").toBe(true);

    // Dave, who is not on the bill and did not pay it.
    const view = await moneyFor(eventId, at("dave"));
    const row = view.expenses.find((e) => e.description === "ZZ caddie for two");
    expect(row, "a bill between two other players was hidden from the rest of the field").toBeTruthy();

    // Not merely listed — itemised. The amount, who paid, and what each of
    // them owes, which is what makes it checkable rather than just visible.
    expect(row!.amountCents).toBe(8_000);
    expect(row!.paidBy).toBe(player.ann);
    expect(row!.shares.filter((s) => s.weight > 0)).toHaveLength(2);
    expect(row!.shares.filter((s) => s.weight > 0).map((s) => s.cents).sort()).toEqual([4_000, 4_000]);

    // And Dave owes nothing on it — visible is not the same as chargeable.
    expect(row!.shares.find((s) => s.playerId === player.dave)?.cents ?? 0).toBe(0);
  });

  it("shows the same ledger to everyone, whoever is asking", async () => {
    /**
     * The assertion that a per-viewer filter could not satisfy. Four people
     * ask for the ledger and get the same set of bills — the SHARES differ by
     * viewer, the BILLS do not.
     */
    const views = await Promise.all(
      ["dave", "ann", "rob", "sam"].map((who) => moneyFor(eventId, at(who))),
    );
    const idsFor = (v: (typeof views)[number]) => v.expenses.map((e) => e.id).sort().join(",");
    for (const v of views.slice(1)) {
      expect(idsFor(v), "two players in one tournament saw different bills").toBe(idsFor(views[0]));
    }
    expect(views[0].expenses.length).toBeGreaterThan(1);
  });

  it("does not leak the ledger to a player in another tournament", async () => {
    // Transparency is inside a tournament, not across the club's whole estate.
    const outside = await moneyFor(otherEventId, at("dave"));
    expect(outside.expenses.some((e) => e.description === "ZZ caddie for two")).toBe(false);
  });
});

/**
 * THE UNDO BUTTON IS OFFERED TO EXACTLY WHO MAY USE IT.
 *
 * `removeSettlement` shipped fully authorized, audit-tested — and wired to no
 * screen at all, so a handover marked settled by mistake could not be taken
 * back by anybody. The rule lived only inside the action, where a screen had
 * no way to ask it.
 *
 * It is `canUndoSettlement` in the domain now, read by both. The rule itself
 * is unit-tested; what this pins is the WIRING, which is the half that fails
 * silently: pass the wrong player id into the view and `canRemove` is false
 * for everyone (the button never appears) or true for everyone (it appears and
 * the server refuses it). Both look fine in a screenshot.
 */
describe("who is offered the undo", () => {
  let settlementId = "";

  beforeAll(async () => {
    await signIn("dave");
    const res = await recordSettlement(player.ann, player.dave, 2_500);
    expect(res.ok, res.error ?? "").toBe(true);
    const view = await moneyFor(eventId, at("dave"));
    settlementId = view.settlements[0].id;
  });

  const rowFor = async (who: string) => {
    const view = await moneyFor(eventId, at(who));
    return view.settlements.find((s) => s.id === settlementId);
  };

  it("offers it to the person who recorded it", async () => {
    expect((await rowFor("dave"))?.canRemove).toBe(true);
  });

  it("offers it to the OTHER party, who did not record it", async () => {
    // Ann paid; Dave recorded it. She knows whether the money left her hand.
    expect((await rowFor("ann"))?.canRemove).toBe(true);
  });

  it("does not offer it to a player who is neither", async () => {
    // Rob is in the tournament and can SEE the settlement — transparency —
    // but undoing somebody else's handover is not his to do.
    const row = await rowFor("rob");
    expect(row, "a settlement between two others was hidden from Rob").toBeTruthy();
    expect(row!.canRemove).toBe(false);
  });

  it("agrees with what the action actually does", async () => {
    /**
     * The contract that matters: the screen never offers a button the server
     * refuses, and never hides one it would allow. Asserted by asking both.
     */
    await signIn("rob");
    expect((await rowFor("rob"))!.canRemove, "offered to Rob").toBe(false);
    expect((await removeSettlement(settlementId)).ok, "and refused for Rob").toBe(false);

    await signIn("ann");
    expect((await rowFor("ann"))!.canRemove, "offered to Ann").toBe(true);
    expect((await removeSettlement(settlementId)).ok, "and allowed for Ann").toBe(true);
  });
});

/**
 * A BILL SPLIT BY PERCENTAGES IS STORED AS TYPED (QA finding F5, 2026-12-07).
 *
 * The form rounded each percentage to a whole one and the action rounded and
 * clamped the weights again, so 50.4 / 49.6 was stored as weights 50 / 50 and
 * paid as $50.00 / $50.00. Now a percent line arrives as basis points
 * (`splitBy: "percent"`), is stored as them, must come to exactly 100%, and a
 * shares line that is not whole numbers up to 99 is refused rather than rounded.
 * Driven through the real action and read back through the real service.
 */
describe("a split by percentages", () => {
  const stored = async (description: string) => {
    const row = await prisma.expense.findFirst({
      where: { eventId, description },
      select: { shares: { select: { playerId: true, weight: true } } },
    });
    return new Map((row?.shares ?? []).map((s) => [s.playerId, s.weight]));
  };
  const cents = async (description: string) => {
    const view = await moneyFor(eventId, at("dave"));
    const row = view.expenses.find((e) => e.description === description);
    return { row, standing: view.standing };
  };

  it("stores 50.4 / 49.6 as typed and pays $100.01 as 50.41 / 49.60", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "ZZ pct corporate day",
      amountCents: 10_001,
      paidBy: player.dave,
      splitBy: "percent",
      shares: [
        { playerId: player.dave, weight: 5040 },
        { playerId: player.ann, weight: 4960 },
      ],
    });
    expect(res.ok, res.error ?? "").toBe(true);

    const weights = await stored("ZZ pct corporate day");
    expect(weights.get(player.dave), "the 50.4% as typed").toBe(5040);
    expect(weights.get(player.ann), "the 49.6% as typed").toBe(4960);

    // 100.01 x .504 = 50.40504, x .496 = 49.60496; the odd cent to the larger remainder.
    const { row, standing } = await cents("ZZ pct corporate day");
    expect(row!.shares.find((s) => s.playerId === player.dave)?.cents).toBe(5041);
    expect(row!.shares.find((s) => s.playerId === player.ann)?.cents).toBe(4960);
    expect(standing.reduce((a, s) => a + s.netCents, 0)).toBe(0);
  });

  it("stores 33.3 / 33.3 / 33.4 as typed and pays $10.01 as 3.33 / 3.33 / 3.35", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "ZZ pct thirds",
      amountCents: 1_001,
      paidBy: player.dave,
      splitBy: "percent",
      shares: [
        { playerId: player.dave, weight: 3330 },
        { playerId: player.ann, weight: 3330 },
        { playerId: player.rob, weight: 3340 },
      ],
    });
    expect(res.ok, res.error ?? "").toBe(true);
    expect([...(await stored("ZZ pct thirds")).values()].sort()).toEqual([3330, 3330, 3340]);
    // 10.01 x .333 = 3.33333 twice, x .334 = 3.34334: 3.33 + 3.33 + 3.34 = 10.00, the cent to the .334.
    const { row } = await cents("ZZ pct thirds");
    expect(row!.shares.find((s) => s.playerId === player.rob)?.cents).toBe(335);
    expect(row!.shares.find((s) => s.playerId === player.ann)?.cents).toBe(333);
    expect(row!.shares.find((s) => s.playerId === player.dave)?.cents).toBe(333);
  });

  it("keeps the percentages through an edit", async () => {
    await signIn("dave");
    const view = await moneyFor(eventId, at("dave"));
    const id = view.expenses.find((e) => e.description === "ZZ pct thirds")!.id;
    const res = await updateExpense(id, {
      description: "ZZ pct thirds",
      amountCents: 1_001,
      paidBy: player.dave,
      splitBy: "percent",
      shares: [
        { playerId: player.dave, weight: 1250 },
        { playerId: player.ann, weight: 1250 },
        { playerId: player.rob, weight: 7500 },
      ],
    });
    expect(res.ok, res.error ?? "").toBe(true);
    const weights = await stored("ZZ pct thirds");
    expect(weights.get(player.rob)).toBe(7500);
    expect(weights.get(player.dave)).toBe(1250);
  });

  it("THE DEFECT: refuses a line that the old rounding would have called 100%", async () => {
    // 50 + 49.6 = 99.6. Rounded, 50 + 50 = 100 was accepted and stored as an even split.
    await signIn("dave");
    const res = await addExpense({
      description: "ZZ pct short",
      amountCents: 10_000,
      paidBy: player.dave,
      splitBy: "percent",
      shares: [
        { playerId: player.dave, weight: 5000 },
        { playerId: player.ann, weight: 4960 },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe("0.4% still to allocate — the percentages come to 99.6%.");
    expect(await prisma.expense.count({ where: { eventId, description: "ZZ pct short" } })).toBe(0);
  });

  it("refuses a figure no percent box could have sent, rather than rounding it", async () => {
    await signIn("dave");
    const res = await addExpense({
      description: "ZZ pct hand-made",
      amountCents: 10_000,
      paidBy: player.dave,
      splitBy: "percent",
      shares: [
        { playerId: player.dave, weight: 5040.5 },
        { playerId: player.ann, weight: 4959.5 },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe("Each percentage is from 0 to 100, with at most 2 decimal places.");
    expect(await prisma.expense.count({ where: { eventId, description: "ZZ pct hand-made" } })).toBe(0);
  });

  it("refuses shares that are not whole numbers up to 99, rather than rounding or clamping them", async () => {
    await signIn("dave");
    for (const [weight, what] of [[1.5, "a half share"], [120, "more than 99"], [-1, "below nought"]] as const) {
      const description = `ZZ shares ${what}`;
      const res = await addExpense({
        description,
        amountCents: 10_000,
        paidBy: player.dave,
        shares: [
          { playerId: player.dave, weight },
          { playerId: player.ann, weight: 1 },
        ],
      });
      expect(res.ok, what).toBe(false);
      expect(res.error, what).toBe("Shares are whole numbers from 0 to 99. For a split like 50.4%, choose By percent.");
      expect(await prisma.expense.count({ where: { eventId, description } }), what).toBe(0);
    }
  });
});
