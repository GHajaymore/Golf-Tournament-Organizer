import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { cardsNotReturned, roundMoneyIsFinal } from "@/lib/domain/money-layout";

/**
 * WA-2b (ruled 6 Dec 2026): a round's money is final only when every card is
 * RETURNED, which is `certified` or `approved` (Rule 3.3b(2)), not merely
 * written down (`entered`).
 *
 * The expectation is worked from the Rule, not from the code: an `entered`
 * card can still be changed, so the amount it feeds can still change, so the
 * round is not final until the tick/completion or until every card is signed.
 *
 * Real rows, because the property is about what the Scorecard status column
 * actually holds for a complete field. The call site (`roundMoneyFinality`,
 * services/expenses.ts:451) is held by #1443: OWED, held by #1443. Until it
 * passes `cardsNotReturned`, this file proves the pure answer the call site
 * will take, fed from the same rows it reads.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-wa2b";
const HOLES = 18;
const FULL = JSON.stringify(Array.from({ length: HOLES }, () => 4));

let eventId = "";
let stageId = "";
const players: string[] = [];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** What the call site will do: read the stage's real cards and ask. */
async function finalNow(roundComplete = false): Promise<boolean> {
  const cards = await prisma.scorecard.findMany({ where: { stageId } });
  const complete = cards.filter((c) => {
    const arr = JSON.parse(c.strokes) as (number | null)[];
    return c.status !== "disputed" && arr.length >= HOLES && arr.slice(0, HOLES).every((v) => v != null);
  });
  const fieldIn = complete.length >= players.length;
  return roundMoneyIsFinal({
    holesReturned: fieldIn ? HOLES : 0,
    holeCount: HOLES,
    roundComplete,
    cardsNotReturned: cardsNotReturned(cards),
  });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open`,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
    },
  });
  eventId = event.id;
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: HOLES, teeSheet: "" },
  });
  stageId = stage.id;
  for (const [i, who] of ["ann", "bob", "cat", "dan"].entries()) {
    const p = await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`, seed: i + 1, status: "confirmed" },
    });
    players.push(p.id);
    await prisma.scorecard.create({ data: { eventId, stageId, playerId: p.id, strokes: FULL, status: "entered" } });
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("WA-2b: money is final on returned cards, not written-down ones", () => {
  it("a complete field whose cards are only entered is NOT final, and not ticked", async () => {
    expect(await finalNow()).toBe(false);
  });

  it("one card still entered among certified and approved ones holds the round open", async () => {
    await prisma.scorecard.updateMany({ where: { stageId, playerId: players[0] }, data: { status: "certified" } });
    await prisma.scorecard.updateMany({ where: { stageId, playerId: players[1] }, data: { status: "approved" } });
    await prisma.scorecard.updateMany({ where: { stageId, playerId: players[2] }, data: { status: "certified" } });
    expect(await finalNow()).toBe(false);
  });

  it("the committee closing the round still settles it (the tick is the other way in)", async () => {
    expect(await finalNow(true)).toBe(true);
  });

  it("CONTROL: the same complete field, every card certified or approved, IS final", async () => {
    await prisma.scorecard.updateMany({ where: { stageId, playerId: players[3] }, data: { status: "certified" } });
    expect(await finalNow()).toBe(true);
  });

  it("a card reopened to entered takes the round back out of final", async () => {
    await prisma.scorecard.updateMany({ where: { stageId, playerId: players[3] }, data: { status: "entered" } });
    expect(await finalNow()).toBe(false);
  });

  it("a disputed card never counts as returned", async () => {
    await prisma.scorecard.updateMany({ where: { stageId, playerId: players[3] }, data: { status: "disputed" } });
    expect(await finalNow()).toBe(false);
  });
});
