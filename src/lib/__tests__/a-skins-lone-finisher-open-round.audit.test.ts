import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * AN OPEN ROUND IS NOT FINAL UNTIL TWO ENTRANTS HAVE A COUNTED CARD (money: final only, never live).
 *
 * Two entrants at $10. Bea paid in and withdrew at the turn (a part card, which
 * does not count); Ann finished all 18 holes. On an OPEN round the pot used to
 * read "stakes go back" as FINAL (`holesUnplayedIn` lets a card that does not
 * count through, so nothing was out) — and closing the round then pays the lone
 * finisher, a different figure. Worked by hand: Ann is alone on every hole, so
 * she wins all 18 skins and the whole $20: Ann +$10.00, Bea -$10.00.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-skins-lone-finisher-open-round.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-LONESKINS";
const tag = TAG.toLowerCase();

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { roundMoneyFor } = await import("@/lib/services/expenses");

const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const card = (holes: number): (number | null)[] => Array.from({ length: 18 }, (_, i) => (i < holes ? 4 : null));

let orgId = "";
let courseId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeCase(label: string, closed: boolean) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${label}`,
      status: "live",
      dates: "",
      course: `${TAG} home`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${tag}-${label}-${randomBytes(6).toString("hex")}`,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(SI),
      teePolicy: "one",
    },
  });
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId } });
  const tee = await prisma.tee.findFirstOrThrow({ where: { courseId }, select: { id: true } });
  await prisma.event.update({ where: { id: event.id }, data: { defaultTeeId: tee.id } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 0,
      type: "Stroke Play Round",
      format: "Stroke Play",
      holes: 18,
      scoringBasis: "gross",
      handicapAllowance: 100,
      courseId,
      closedAt: closed ? new Date() : null,
    },
  });
  const email = { ann: `${tag}.${label}.ann@example.invalid`, bea: `${tag}.${label}.bea@example.invalid` };
  const ann = await prisma.player.create({
    data: { eventId: event.id, name: `${TAG} ann`, email: email.ann, handicap: 0, seed: 1, status: "confirmed" },
  });
  const bea = await prisma.player.create({
    data: { eventId: event.id, name: `${TAG} bea`, email: email.bea, handicap: 0, seed: 2, status: "confirmed" },
  });
  await prisma.scorecard.create({
    data: { eventId: event.id, stageId: stage.id, playerId: ann.id, strokes: JSON.stringify(card(18)), status: "entered" },
  });
  await prisma.scorecard.create({
    data: { eventId: event.id, stageId: stage.id, playerId: bea.id, strokes: JSON.stringify(card(9)), status: "entered" },
  });
  await prisma.skinsPot.create({
    data: {
      eventId: event.id,
      stageId: stage.id,
      net: false,
      scope: "full",
      groupKey: "",
      buyInCents: 1000,
      entrants: { create: [ann, bea].map((p) => ({ playerId: p.id, confirmed: true })) },
    },
  });
  await prisma.player.update({ where: { id: bea.id }, data: { status: "withdrawn" } });
  return { eventId: event.id, stageId: stage.id, ann: ann.id, bea: bea.id, email };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  orgId = org.id;
  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG} home`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  courseId = course.id;
  await prisma.tee.create({
    data: { courseId, name: `${TAG} whites`, courseRating: 72, slopeRating: 113, par: 72, position: 0 },
  });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("one counted card among two entrants", () => {
  it("OPEN round: provisional, so nothing is final and no money is reported", async () => {
    const c = await makeCase("open", false);
    const view = await skinsPotFor(c.eventId, c.stageId, false, "full", "");
    expect(view?.result?.provisional, "an open round with one counted card read as final").toBe(true);
    const money = await roundMoneyFor(c.eventId, c.email.ann);
    const row = money.rounds.find((r) => r.stageId === c.stageId);
    // Every card owed is in (Bea left), but the pot cannot settle: the round is NOT final,
    // so the screen says "Nothing settled yet" and shows Ann's $10 at stake, never
    // "no pot changed hands".
    expect(row?.final, "an open round with a withheld pot read as final").toBe(false);
    expect(row?.standing ?? []).toEqual([]);
    expect(money.stake.cents, "Ann's exposure was not shown").toBe(1000);
  });

  it("CLOSED round: final, Ann +$10.00 and Bea -$10.00 (the lone finisher wins every hole)", async () => {
    const c = await makeCase("closed", true);
    const view = await skinsPotFor(c.eventId, c.stageId, false, "full", "");
    expect(view?.result?.provisional).toBe(false);
    const share = (id: string) => view?.result?.shares.find((s) => s.playerId === id);
    expect(share(c.ann)?.netCents).toBe(1000);
    expect(share(c.bea)?.netCents).toBe(-1000);
  });
});

describe("QA's hand example, CLOSED round, Stableford: a leaver's part card and a pick-up both count for nothing", () => {
  /**
   * Three at $10 (pot $30). Cat withdrew at the turn (no card). Bea picked up on
   * hole 3 (recorded 6, net double bogey on a scratch par 4), where Ann holed
   * out in 7: Ann is alone on it and wins it. Bea birdies holes 1, 2, 4, 5, 6
   * outright. 6 skins won, 12 unclaimed: Ann 1/6 = $5.00, Bea 5/6 = $25.00.
   * Ann -$5.00 (+$5 -$10), Bea +$15.00, Cat -$10.00. They sum to nothing.
   */
  it("pays Ann -500, Bea +1500, Cat -1000", async () => {
    const c = await makeCase("stab", true);
    await prisma.stage.update({ where: { id: c.stageId }, data: { format: "Stableford", scoringBasis: "stableford" } });
    const cat = await prisma.player.create({
      data: { eventId: c.eventId, name: `${TAG} cat`, email: `${tag}.stab.cat@example.invalid`, handicap: 0, seed: 3, status: "withdrawn" },
    });
    await prisma.scorecard.deleteMany({ where: { stageId: c.stageId } });
    const strokes = (f: (h: number) => number | null) => JSON.stringify(Array.from({ length: 18 }, (_, i) => f(i + 1)));
    await prisma.scorecard.create({
      data: { eventId: c.eventId, stageId: c.stageId, playerId: c.ann, strokes: strokes((h) => (h === 3 ? 7 : 4)), status: "entered" },
    });
    await prisma.scorecard.create({
      data: {
        eventId: c.eventId,
        stageId: c.stageId,
        playerId: c.bea,
        strokes: strokes((h) => (h === 3 ? 6 : [1, 2, 4, 5, 6].includes(h) ? 3 : 4)),
        status: "entered",
      },
    });
    await prisma.scorecard.create({
      data: { eventId: c.eventId, stageId: c.stageId, playerId: cat.id, strokes: strokes((h) => (h <= 9 ? 4 : null)), status: "entered" },
    });
    await prisma.player.update({ where: { id: c.bea }, data: { status: "confirmed" } });
    const pot = await prisma.skinsPot.findFirstOrThrow({ where: { stageId: c.stageId } });
    await prisma.skinsEntry.create({ data: { potId: pot.id, playerId: cat.id, confirmed: true } });
    const view = await skinsPotFor(c.eventId, c.stageId, false, "full", "");
    const net = (id: string) => view?.result?.shares.find((s) => s.playerId === id)?.netCents;
    expect(view?.result?.potCents).toBe(3000);
    expect(net(c.ann)).toBe(-500);
    expect(net(c.bea)).toBe(1500);
    expect(net(cat.id)).toBe(-1000);
  });
});
