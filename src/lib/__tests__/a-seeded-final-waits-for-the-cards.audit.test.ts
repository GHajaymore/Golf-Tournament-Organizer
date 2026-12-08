import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * GOLF PRO RULING 1 (8 Dec 2026), AGAINST REAL ROWS: a final seeded "first
 * against second" is drawn only off a FINAL standing.
 *
 * The unit file (`domain/__tests__/a-seeded-final-waits-for-the-cards.test.ts`)
 * holds the rule. This holds the WIRING: that `singleMatchFor` reads the cards
 * of the round that feeds the board, counts only the field's (a withdrawn
 * player's twelve holes are on the record and nobody's result), asks the
 * event's approval setting, and lets the committee's close release it — the
 * same view `createSingleMatch` refuses on.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { singleMatchFor } from "@/lib/services/single-match";

const prisma = new PrismaClient();
const TAG = "zz-seed-waits";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
/** `n` holes of `score` each, the rest unplayed. */
const holes = (n: number, score: number) => JSON.stringify(PARS.map((_, i) => (i < n ? score : null)));

let eventId = "";
let medalId = "";
let finalId = "";
const player: Record<string, string> = {};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function setCard(who: string, strokes: string, status: string) {
  await prisma.scorecard.upsert({
    where: { stageId_playerId: { stageId: medalId, playerId: player[who] } },
    create: { eventId, stageId: medalId, playerId: player[who], strokes, status },
    update: { strokes, status },
  });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal and final`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: `${TAG} course`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  eventId = event.id;
  const medal = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" },
  });
  const final = await prisma.stage.create({
    data: {
      eventId,
      position: 1,
      type: "Single Match Stage",
      format: "Match Play",
      holes: 18,
      scoringBasis: "gross",
      singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }),
    },
  });
  medalId = medal.id;
  finalId = final.id;
  for (const [i, who] of ["ann", "bea", "cat", "dan"].entries()) {
    const p = await prisma.player.create({
      data: {
        eventId,
        name: `${TAG} ${who}`,
        email: `${TAG}.${who}@example.invalid`,
        seed: i + 1,
        handicap: 10,
        // Dan withdrew mid-round: his card stays on the record.
        status: who === "dan" ? "withdrawn" : "confirmed",
      },
    });
    player[who] = p.id;
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a seeded final waits for the cards that feed it", () => {
  it("case 1: Ann and Bea thru 3, Cat not started: no final, the cards out named, the pairing provisional", async () => {
    await setCard("ann", holes(3, 4), "entered");
    await setCard("bea", holes(3, 5), "entered");
    const view = await singleMatchFor(eventId, finalId);
    expect(view, "the final round was not found").not.toBeNull();
    expect(view!.resolution.pairing, "a final was drawn off two players thru 3").toBeNull();
    expect(view!.canCreate).toBe(false);
    expect(view!.resolution.problem).toMatch(/^2 cards are still out in Round 1 \(2 need your approval\)\./);
    expect(view!.resolution.provisional).toEqual({ playerAId: player.ann, playerBId: player.bea });
    expect(view!.resolution.problem).toContain(`As it stands, provisionally: ${TAG} ann v ${TAG} bea.`);
  });

  it("case 2 and 3 (CONTROL): every field card approved, the withdrawn player's 12 holes left out: drawn", async () => {
    await setCard("ann", holes(18, 4), "approved");
    await setCard("bea", holes(18, 5), "approved");
    await setCard("cat", holes(18, 6), "approved");
    await setCard("dan", holes(12, 3), "entered");
    const view = await singleMatchFor(eventId, finalId);
    expect(view!.resolution.problem).toBe("");
    expect(view!.resolution.pairing).toEqual({ playerAId: player.ann, playerBId: player.bea });
    expect(view!.canCreate).toBe(true);
  });

  it("case 4: Cat's card back to 12 holes, no mark: held again, one card out", async () => {
    await setCard("cat", holes(12, 6), "entered");
    const view = await singleMatchFor(eventId, finalId);
    expect(view!.resolution.pairing).toBeNull();
    expect(view!.resolution.problem).toMatch(/^1 card is still out in Round 1/);
  });

  it("the committee closing Round 1 releases it", async () => {
    await prisma.stage.update({ where: { id: medalId }, data: { closedAt: new Date() } });
    const view = await singleMatchFor(eventId, finalId);
    expect(view!.resolution.problem).toBe("");
    expect(view!.resolution.pairing).toEqual({ playerAId: player.ann, playerBId: player.bea });
  });
});
