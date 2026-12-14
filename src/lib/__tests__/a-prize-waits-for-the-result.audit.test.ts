import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PRIZE IS AWARDED ONCE PLAY IS OVER (walk A, WA-1; the Golf Pro's ruling of 6 Dec: no exceptions, skill lines included).
 *
 * Driven through the real action against real rows. A LIVE event with a card part-way out refuses the award in words and
 * `winnerId` stays null; clearing is never refused; once every round is closed (play over) and once completed it is accepted
 * (the ledger never locks). The same answer is what the screens draw (`prizeAwardWhenNow`).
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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { setPrizeWinner } from "@/app/actions/tournament";
import { PRIZE_AWARD_WAITS, PRIZE_AWARD_WAITS_FOR_CUP } from "@/lib/domain/prize-award";
import { prizeAwardWhenNow } from "@/lib/services/prize-field";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-WA1";

let eventId = "";
let stageId = "";
let playerId = "";
const prizeIds: Record<string, string> = {};
const LINES = ["Best gross", "Nearest the pin (Hole 7)", "Day 1 winner"];

const winnerOf = async (id: string) => (await prisma.prize.findUniqueOrThrow({ where: { id } })).winnerId;

beforeAll(async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });

  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  eventId = (
    await prisma.event.create({
      data: {
        name: `${TAG} medal`,
        organizationId: org.id,
        status: "live",
        launchedAt: new Date(),
        dates: "",
        course: "",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-share`,
      },
      select: { id: true },
    })
  ).id;
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 }, select: { id: true } })).id;
  playerId = (
    await prisma.player.create({
      data: { eventId, name: `${TAG} player`, email: `${TAG.toLowerCase()}-player@example.invalid`, seed: 1, status: "confirmed", handicap: 10 },
      select: { id: true },
    })
  ).id;
  let position = 1;
  for (const category of LINES) {
    prizeIds[category] = (await prisma.prize.create({ data: { eventId, position: position++, category: `${TAG} ${category}`, amount: 50 }, select: { id: true } })).id;
  }
  const user = await prisma.user.create({
    data: { email: `${TAG.toLowerCase()}-admin@example.invalid`, name: `${TAG} Admin`, password: "x:unusable", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  await prisma.account.create({ data: { eventId, name: `${TAG} Admin`, email: `${TAG.toLowerCase()}-admin@example.invalid`, role: "admin" } });
  await createSession(user.id);
  await setActiveEvent(eventId);
});

afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("an award waits for the result (WA-1)", () => {
  it("live, with the round open: every line, skill lines included, is refused in words and nobody is recorded", async () => {
    expect((await prizeAwardWhenNow(eventId)).step).toBe("live");
    for (const line of LINES) {
      expect(await setPrizeWinner(prizeIds[line], playerId), line).toEqual({ ok: false, error: PRIZE_AWARD_WAITS });
      expect(await winnerOf(prizeIds[line]), line).toBeNull();
    }
  });

  it("CONTROL: play over (every round closed) accepts the award", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    expect((await prizeAwardWhenNow(eventId)).step).toBe("play-over");
    expect(await setPrizeWinner(prizeIds["Best gross"], playerId)).toEqual({ ok: true });
    expect(await winnerOf(prizeIds["Best gross"])).toBe(playerId);
    expect(await setPrizeWinner(prizeIds["Nearest the pin (Hole 7)"], playerId)).toEqual({ ok: true });
  });

  it("taking an award back is accepted while live (a round un-ticked after awards were made)", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
    expect((await prizeAwardWhenNow(eventId)).step).toBe("live");
    expect(await setPrizeWinner(prizeIds["Best gross"], "")).toEqual({ ok: true });
    expect(await winnerOf(prizeIds["Best gross"])).toBeNull();
    // ...and awarding another is still refused.
    expect(await setPrizeWinner(prizeIds["Day 1 winner"], playerId)).toEqual({ ok: false, error: PRIZE_AWARD_WAITS });
  });

  it("a round re-opened while the award waits for its turn refuses it, and nobody is recorded (L2)", async () => {
    const press = async (reopens: boolean) => {
      await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
      let pressed: ReturnType<typeof setPrizeWinner> = Promise.resolve({ ok: false });
      // A colleague holds the tournament: the award's first look sees the round closed, then it waits for this to commit.
      await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
          if (reopens) await tx.stage.update({ where: { id: stageId }, data: { closedAt: null } });
          pressed = setPrizeWinner(prizeIds["Day 1 winner"], playerId);
          await new Promise((r) => setTimeout(r, 1_200));
        },
        { timeout: 10_000 },
      );
      return pressed;
    };
    expect(await press(true)).toEqual({ ok: false, error: PRIZE_AWARD_WAITS });
    expect(await winnerOf(prizeIds["Day 1 winner"])).toBeNull();
    // CONTROL: the same wait behind a colleague who re-opened nothing is awarded.
    expect(await press(false)).toEqual({ ok: true });
    expect(await winnerOf(prizeIds["Day 1 winner"])).toBe(playerId);
    await setPrizeWinner(prizeIds["Day 1 winner"], "");
  });

  it("CONTROL: completed accepts the award (the ledger never locks)", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt: new Date() } });
    expect(await setPrizeWinner(prizeIds["Day 1 winner"], playerId)).toEqual({ ok: true });
    expect(await winnerOf(prizeIds["Day 1 winner"])).toBe(playerId);
  });
});

describe("a team cup waits until every session is closed (WA-1, the Golf Pro's cup condition)", () => {
  it("a cup with one session open is refused in the cup's words; every session closed is accepted", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    await prisma.prize.update({ where: { id: prizeIds["Day 1 winner"] }, data: { winnerId: null } });
    await prisma.stage.update({ where: { id: stageId }, data: { type: "Team Session", closedAt: new Date() } });
    const second = await prisma.stage.create({ data: { eventId, position: 1, type: "Team Session", format: "Stroke Play", holes: 18 }, select: { id: true } });
    expect(await prizeAwardWhenNow(eventId)).toMatchObject({ family: "teamCup", sessionsClosed: false });
    expect(await setPrizeWinner(prizeIds["Day 1 winner"], playerId)).toEqual({ ok: false, error: PRIZE_AWARD_WAITS_FOR_CUP });
    expect(await winnerOf(prizeIds["Day 1 winner"])).toBeNull();
    // CONTROL: the last session closed.
    await prisma.stage.update({ where: { id: second.id }, data: { closedAt: new Date() } });
    expect(await setPrizeWinner(prizeIds["Day 1 winner"], playerId)).toEqual({ ok: true });
    expect(await winnerOf(prizeIds["Day 1 winner"])).toBe(playerId);
  });
});
