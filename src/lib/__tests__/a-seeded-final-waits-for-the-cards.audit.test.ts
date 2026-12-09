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

/**
 * A second event per describe below: stroke rounds then a final set to first
 * against second, every player handicap 10, named `${TAG} <who>`.
 */
async function eventWith(name: string, rounds: Array<{ cutEnabled?: boolean }>, who: Array<[string, string]>) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name}`,
      status: "live",
      shape: "single",
      format: "stroke",
      dates: "",
      course: `${TAG} course`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  const stages = [];
  for (const [i, r] of rounds.entries()) {
    stages.push(
      await prisma.stage.create({
        data: { eventId: event.id, position: i, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", cutEnabled: !!r.cutEnabled },
      }),
    );
  }
  const final = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: rounds.length,
      type: "Single Match Stage",
      format: "Match Play",
      holes: 18,
      scoringBasis: "gross",
      singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }),
    },
  });
  const ids: Record<string, string> = {};
  for (const [i, [name, status]] of who.entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email: `${TAG}.${name}@example.invalid`, seed: i + 1, handicap: 10, status },
    });
    ids[name] = p.id;
  }
  const card = (stageId: string, playerId: string, strokes: string, status: string) =>
    prisma.scorecard.upsert({
      where: { stageId_playerId: { stageId, playerId } },
      create: { eventId: event.id, stageId, playerId, strokes, status },
      update: { strokes, status },
    });
  return { eventId: event.id, stages, finalId: final.id, ids, card };
}

describe("follow-up 'no card row': a player not yet out holds the final until the round is closed", () => {
  it("cases 1, 2, 3 and 5: four not out (no row, then blank rows) hold it; the withdrawn one does not; the close releases it", async () => {
    const six = ["ann", "bea", "cat", "dot", "eve", "fay"].map((n): [string, string] => [n, "confirmed"]);
    const e = await eventWith("no card", [{}], [...six, ["gus", "withdrawn"]]);
    const r1 = e.stages[0].id;
    await e.card(r1, e.ids.ann, holes(18, 4), "approved");
    await e.card(r1, e.ids.bea, holes(18, 5), "approved");

    const noRows = await singleMatchFor(e.eventId, e.finalId);
    expect(noRows!.resolution.pairing, "a final was drawn with four players not yet out").toBeNull();
    expect(noRows!.canCreate).toBe(false);
    expect(noRows!.resolution.problem).toMatch(/^4 players have no card yet in Round 1\. Mark Round 1 finished when everyone is in\./);

    for (const n of ["cat", "dot", "eve", "fay"]) await e.card(r1, e.ids[n], holes(0, 0), "entered");
    const blankRows = await singleMatchFor(e.eventId, e.finalId);
    expect(blankRows!.resolution.problem, "a blank row and no row read differently").toBe(noRows!.resolution.problem);

    await prisma.stage.update({ where: { id: r1 }, data: { closedAt: new Date() } });
    const closed = await singleMatchFor(e.eventId, e.finalId);
    expect(closed!.resolution.problem).toBe("");
    expect(closed!.resolution.pairing).toEqual({ playerAId: e.ids.ann, playerBId: e.ids.bea });
  });

  it("case 10: after a cut, a survivor not yet out holds it; the player who missed the cut never does", async () => {
    const e = await eventWith("after the cut", [{}, { cutEnabled: true }], ["ann", "bea", "cat"].map((n): [string, string] => [n, "confirmed"]));
    const [r1, r2] = e.stages.map((s) => s.id);
    for (const [n, score] of [["ann", 4], ["bea", 5], ["cat", 6]] as const) await e.card(r1, e.ids[n], holes(18, score), "approved");
    // Round 1 closed and the cut made: Ann and Bea through, each given a Round 2 card; Cat none.
    await prisma.stage.update({ where: { id: r1 }, data: { closedAt: new Date() } });
    await prisma.stage.update({ where: { id: r2 }, data: { cutMadeAt: new Date() } });
    await e.card(r2, e.ids.ann, holes(18, 4), "approved");
    await e.card(r2, e.ids.bea, holes(0, 0), "entered");

    const held = await singleMatchFor(e.eventId, e.finalId);
    expect(held!.resolution.pairing).toBeNull();
    expect(held!.resolution.problem).toMatch(/^1 player has no card yet in Round 2\./);

    await e.card(r2, e.ids.bea, holes(18, 5), "approved");
    const drawn = await singleMatchFor(e.eventId, e.finalId);
    expect(drawn!.resolution.problem, "the player who missed the cut held the final").not.toMatch(/no card yet|still out/);
  });
});
