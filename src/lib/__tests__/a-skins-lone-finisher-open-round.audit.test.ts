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
    // The round's cards may all be in; the SKINS money is still not final, so none is reported.
    expect(row?.standing ?? [], "the open pot's money was reported as final").toEqual([]);
    expect(row?.yourCents ?? 0).toBe(0);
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
