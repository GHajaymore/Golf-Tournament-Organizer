import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * HonoursEntry.playerId HOLDS A PLAYER, NOTHING, OR (LEGACY) A TEAM'S GROUP ID (J18).
 *
 * The board is read through `honoursHolder`: a player champion is a player, a
 * team cup's champion (playerId "") is nobody-to-link, and a legacy row holding
 * a Group id is a team and is never joined to a Player. Every line prints its
 * stored `championName`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-honours-playerid
 */
vi.mock("@/lib/auth", () => ({ getSession: async () => null, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { honoursBoard } = await import("@/lib/services/honours");

const prisma = new PrismaClient();
const TAG = "zz-honours";
let orgId = "";
let eventId = "";

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.honoursEntry.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  orgId = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} cup`,
      status: "completed",
      format: "medal",
      dates: "2026",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      shareToken: `${TAG}-${Date.now()}`,
    },
    select: { id: true },
  });
  eventId = event.id;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the honours board reads playerId through one typed reader", () => {
  it("tells a player, a team cup's champion and a legacy Group id apart, and prints each stored name", async () => {
    const player = await prisma.player.create({
      data: { eventId, name: `${TAG} Wren`, handicap: 10, seed: 1, email: `${TAG}-wren@example.invalid` },
      select: { id: true },
    });
    const row = (n: string, year: number, playerId: string) => ({
      organizationId: orgId,
      eventId: `${TAG}-ev-${n}`,
      eventName: `${TAG} ${n}`,
      dates: String(year),
      year,
      playerId,
      championName: `${TAG} ${n} champion`,
    });
    await prisma.honoursEntry.createMany({
      data: [
        row("player", 2024, player.id),
        row("team", 2025, ""),
        row("legacy", 2026, "zz-group-id-that-is-no-player"),
      ],
    });

    const lines = (await honoursBoard(orgId)).flatMap((y) => y.entries);
    expect(lines).toHaveLength(3);
    const by = (n: string) => lines.find((l) => l.eventName === `${TAG} ${n}`)!;

    expect(by("player").holder).toEqual({ kind: "player", playerId: player.id });
    expect(by("team").holder).toEqual({ kind: "none" });
    expect(by("legacy").holder).toEqual({ kind: "team" });
    for (const n of ["player", "team", "legacy"]) expect(by(n).championName).toBe(`${TAG} ${n} champion`);
  });
});
