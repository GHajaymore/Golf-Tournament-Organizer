import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

const session = { role: "admin", eventId: "", name: "zz-field-index admin", id: "zz-field-index" };
vi.mock("@/lib/auth", () => ({
  getSession: async () => (session.eventId ? { ...session } : null),
}));
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { setPlayerIndex } from "@/app/actions/player-index";

/**
 * A COMPLETED EVENT'S FIELD KEEPS ITS HANDICAPS UNTIL REOPEN (WA-6; Golf Pro, 6 Dec: after
 * completion ANY handicap change is refused until Reopen, Rule 20.2e).
 *
 * `setPlayerIndex` is the one server path that writes a player's index in a tournament; it asks
 * `fieldRefusal(eventId, "index")`. The other writers were read: `updatePlayer` asks `"edit"`, which
 * refuses a completed event; `submitStrokesCorrection` refuses a finished one. The round-figure
 * writers in `tournament.ts` are owed (see the PR).
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-field-after-completion";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function eventWith(orgId: string, name: string, status: string) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      status,
      shape: "single",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: `${TAG} Course`,
      city: `${TAG} Town`,
      address: "",
      regDeadline: "",
      capacity: 40,
      shareToken: randomBytes(10).toString("hex"),
    },
    select: { id: true },
  });
  const player = await prisma.player.create({
    data: { eventId: event.id, name: `${TAG} Player`, email: `${name.replace(/\s/g, "")}@example.invalid`, handicap: 10, seed: 1, status: "confirmed" },
    select: { id: true },
  });
  return { eventId: event.id, playerId: player.id };
}

const change = { index: 6, kind: "18" as const, expectedFrom: 10, expectedKind: "18" as const, alsoMember: false, reason: "" };

let done: { eventId: string; playerId: string };
let live: { eventId: string; playerId: string };

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  done = await eventWith(org.id, "completed", "completed");
  live = await eventWith(org.id, "live", "live");
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("a completed event's field keeps its handicaps", () => {
  it("refuses setPlayerIndex in Reopen words, changes nothing and writes no audit row", async () => {
    session.eventId = done.eventId;
    const r = await setPlayerIndex(done.playerId, change);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/completed/i);
    expect(r.error).toMatch(/reopen/i);
    const p = await prisma.player.findUniqueOrThrow({ where: { id: done.playerId }, select: { handicap: true } });
    expect(p.handicap).toBe(10);
    expect(await prisma.auditLog.count({ where: { eventId: done.eventId } })).toBe(0);
  });

  it("control: the same change on a live event saves, and the audit line is written", async () => {
    session.eventId = live.eventId;
    const r = await setPlayerIndex(live.playerId, change);
    expect(r.ok).toBe(true);
    const p = await prisma.player.findUniqueOrThrow({ where: { id: live.playerId }, select: { handicap: true } });
    expect(p.handicap).toBe(6);
    expect(await prisma.auditLog.count({ where: { eventId: live.eventId } })).toBe(1);
  });
});
