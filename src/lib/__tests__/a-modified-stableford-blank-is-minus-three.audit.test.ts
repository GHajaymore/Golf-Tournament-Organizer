import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { modifiedStablefordBoard } = await import("@/lib/services/points-standings");
const { loadEventState } = await import("@/lib/services/tournament");
const { skinsPotFor } = await import("@/lib/services/skins-pot");

/**
 * ON A MODIFIED STABLEFORD ROUND THAT IS OVER, A BLANK HOLE IS -3, NEVER 0 (Golf Pro, 8 Dec 2026),
 * on the round's board (`modifiedStablefordBoard`) and in the standings (`aggregateStroke`, through
 * `loadEventState`); and a Modified pick-up is NO SCORE in a skins pot, as a standard one is.
 *
 * Invented players, scratch, every hole a par 4, stroke index 1 to 18. Worked by hand:
 *   Ann  3 on the 1st, 6 on the 2nd, pars after       +2 -3 = -1
 *   Bea  3 on the 1st, BLANK on the 2nd, pars after   live: +2 thru 17; closed: +2 -3 = -1
 *   Cat  3 on the 1st, picked up on the 2nd (5), pars  -1: pressed, so -3 whatever figure is beside it
 * Closed, the three are level on -1 and on every hole, so they share first. Live, Bea leads on +2:
 * the blank is a hole still to come, as a board "thru 17" always read.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-MODBLANK";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const NAMES = ["ann", "bea", "cat"] as const;
type Who = (typeof NAMES)[number];

let eventId = "";
let stageId = "";
const id = {} as Record<Who, string>;

const round = (change: Record<number, number | null> = {}) => PARS.map((p, i) => (i + 1 in change ? change[i + 1] : p));

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** `up`: the one hole (by number) each player pressed Picked up on. */
async function cards(by: Record<Who, (number | null)[]>, up: Partial<Record<Who, number>>) {
  await prisma.scorecard.deleteMany({ where: { eventId } });
  for (const w of NAMES) {
    const pickUpMarks = up[w] ? JSON.stringify(PARS.map((_, i) => (i + 1 === up[w] ? true : null))) : null;
    await prisma.scorecard.create({ data: { eventId, stageId, playerId: id[w], strokes: JSON.stringify(by[w]), pickUpMarks, status: "entered" } });
  }
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: org.id,
        name: `${TAG} medal`,
        status: "live",
        shape: "single",
        moneyMode: "split",
        format: "stroke",
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${process.pid}`,
        customPars: JSON.stringify(PARS),
        customYards: JSON.stringify(new Array(18).fill(380)),
        customStrokeIndex: JSON.stringify(SI),
      },
    })
  ).id;
  stageId = (
    await prisma.stage.create({
      data: { eventId, position: 0, type: "Stroke Play Round", format: "Modified Stableford", holes: 18, scoringBasis: "net" },
    })
  ).id;
  for (const [i, w] of NAMES.entries()) {
    id[w] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${w}`, email: `${TAG}.${w}@example.invalid`.toLowerCase(), seed: i + 1, status: "confirmed", handicap: 0 },
      })
    ).id;
  }
  const pot = await prisma.skinsPot.create({ data: { eventId, stageId, buyInCents: 1000, net: false } });
  await prisma.skinsEntry.createMany({ data: NAMES.map((w) => ({ potId: pot.id, playerId: id[w], confirmed: true })) });
}, 120_000);

beforeEach(async () => {
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
  await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
  await cards({ ann: round({ 1: 3, 2: 6 }), bea: round({ 1: 3, 2: null }), cat: round({ 1: 3, 2: 5 }) }, { cat: 2 });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const boardBy = async () => {
  const rows = await modifiedStablefordBoard(eventId, stageId, PARS, SI);
  return Object.fromEntries(rows.map((r) => [r.name.replace(`${TAG} `, ""), r]));
};
const standingPoints = async (w: Who) => (await loadEventState(eventId))!.strokeStandings.find((s) => s.player.id === id[w])!.points;

describe("the round's board", () => {
  it("live: Bea's blank is a hole still to come, so she leads on +2 thru 17", async () => {
    const by = await boardBy();
    expect([by.ann.points, by.bea.points, by.cat.points]).toEqual([-1, 2, -1]);
    expect([by.bea.played, by.bea.place]).toEqual([17, 1]);
  });

  it("closed: Bea's blank is -3, so the three are level on -1 and share first", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    const by = await boardBy();
    expect([by.ann.points, by.bea.points, by.cat.points]).toEqual([-1, -1, -1]);
    expect([by.ann.place, by.bea.place, by.cat.place]).toEqual([1, 1, 1]);
    expect(by.bea.played, "a blank is not a hole played").toBe(17);
  });

  it("the event completed is over too", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed" } });
    expect((await boardBy()).bea.points).toBe(-1);
  });
});

describe("the standings that feed the cut, the honours board and the season", () => {
  it("live: +2 for Bea", async () => {
    expect(await standingPoints("bea")).toBe(2);
  });

  it("closed: -1 for Bea, the same as the board", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect(await standingPoints("bea")).toBe(-1);
    expect(await standingPoints("ann")).toBe(-1);
    expect(await standingPoints("cat"), "picked up, with a 5 beside it").toBe(-1);
  });
});

describe("a skins pot on a Modified round", () => {
  it("a pick-up is no score: it never beats a worse score holed out, nor halves a skin", async () => {
    // Hole 1, par 4, scratch: the pick-up is recorded at net double bogey, 6. Bea picked up;
    // Ann holed out in 7, Cat in 8. The skin is Ann's, the low score among those who HOLED OUT.
    await cards({ ann: round({ 1: 7 }), bea: round({ 1: 6 }), cat: round({ 1: 8 }) }, { bea: 1 });
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.holes.find((h) => h.hole === 1)?.playerId).toBe(id.ann);
  });

  it("a 6 nobody marked was holed, and wins: a Modified card offered no pick-up before the mark", async () => {
    await cards({ ann: round({ 1: 7 }), bea: round({ 1: 6 }), cat: round({ 1: 8 }) }, {});
    const view = await skinsPotFor(eventId, stageId, false, "full", "");
    expect(view?.holes.find((h) => h.hole === 1)?.playerId).toBe(id.bea);
  });
});
