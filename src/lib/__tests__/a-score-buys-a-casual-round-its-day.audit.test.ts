import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { scoreReachedTheRound } from "@/lib/services/casual-day";
import { expiryFrom } from "@/lib/domain/round-expiry";

/**
 * WHAT A SCORE REACHING THE CLUB MAY DO TO A ROW (P2, Golf Product Lead, 22 Dec 2026), against real rows.
 *
 * `scoreReachedTheRound` is the one writer every scoring door calls (`every-door-that-scores-a-casual-round-buys-its-day.test.ts`
 * holds the doors to it). It may give a casual round a full day from the score, and nothing else: a tournament (no
 * expiry) is never given one, a round whose day already runs later is never shortened (two saves that land out of
 * order), and no other row moves. Rows are invented, marked `zz-casual-day-door`, and deleted in `afterAll`.
 */

const prisma = new PrismaClient();
const TAG = "zz-casual-day-door";
const HOUR = 3_600_000;
let orgId = "";

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const make = (name: string, expiresAt: Date | null) =>
  prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${Date.now()}`,
      expiresAt,
    },
    select: { id: true },
  });

const expiryOf = async (id: string) => (await prisma.event.findUniqueOrThrow({ where: { id }, select: { expiresAt: true } })).expiresAt;

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "personal" } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a score reaching the club buys a casual round its day, and nothing else", () => {
  it("a casual round with an hour left is given a full day from the score", async () => {
    const now = new Date();
    const round = await make("an hour left", new Date(now.getTime() + HOUR));
    await scoreReachedTheRound(round.id, now);
    expect((await expiryOf(round.id))?.getTime()).toBe(expiryFrom(now).getTime());
  });

  it("a tournament, which has no expiry, is never given one", async () => {
    const tournament = await make("a tournament", null);
    await scoreReachedTheRound(tournament.id, new Date());
    expect(await expiryOf(tournament.id)).toBeNull();
  });

  it("a round whose day already runs later is not shortened by a save that arrives late", async () => {
    const now = new Date();
    const later = new Date(now.getTime() + 30 * HOUR);
    const round = await make("already later", later);
    await scoreReachedTheRound(round.id, now);
    expect((await expiryOf(round.id))?.getTime()).toBe(later.getTime());
  });

  it("no other round moves", async () => {
    const now = new Date();
    const scored = await make("scored", new Date(now.getTime() + HOUR));
    const beside = await make("beside", new Date(now.getTime() + HOUR));
    await scoreReachedTheRound(scored.id, now);
    expect((await expiryOf(beside.id))?.getTime()).toBe(now.getTime() + HOUR);
  });
});
