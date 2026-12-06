import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A COMPLETED TOURNAMENT TAKES NO NEW CARD, CLEARS NO ROUND-FINISHED TICK, REISSUES NO ROUND CODE (WA-7, WA-37).
 *
 * The walk found a completed medal's score entry offering every live control. Completing closes every round and
 * freezes the result (Rule 20.2e), but three presses asked no completion lock: a card for a player who had returned
 * none (the write refuses only an APPROVED card), the round-finished tick (`setRoundClosed(stage, false)` took the
 * close back, so the result was no longer final), and `regenerateRoundCode`. Each now asks the `rounds` scope
 * COMPLETION-ONLY, and Reopen is the way out.
 *
 * Driven through the real actions against real rows. The CONTROL runs first on the launched, live event: all three
 * go through and write, so the lock is not a press that refuses everything. Then completed: each is refused in the
 * machine's words and nothing is written. Then reopened: they go through again.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-completed-round-takes-no-card.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-completed-card";
const PARS = new Array(18).fill(4);

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveScorecard, setRoundClosed } = await import("@/app/actions/tournament");
const { regenerateRoundCode } = await import("@/app/actions/settings");

let eventId = "";
let stageId = "";
let played = "";
let newcomer = "";
let unapproved = "";
const staffEmail = `${TAG}.staff@example.invalid`;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
const setStatus = (status: "live" | "completed") =>
  prisma.event.update({ where: { id: eventId }, data: { status, completedAt: status === "completed" ? new Date() : null } });

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      launchedAt: new Date(),
      shape: "single",
      dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, accessCode: `ZZC${process.pid}` },
  });
  stageId = stage.id;
  played = (await prisma.player.create({ data: { eventId, name: `${TAG} Ann`, email: `${TAG}.ann@example.invalid`, seed: 1, status: "confirmed" } })).id;
  newcomer = (await prisma.player.create({ data: { eventId, name: `${TAG} Bea`, email: `${TAG}.bea@example.invalid`, seed: 2, status: "confirmed" } })).id;
  unapproved = (await prisma.player.create({ data: { eventId, name: `${TAG} Cy`, email: `${TAG}.cy@example.invalid`, seed: 3, status: "confirmed" } })).id;
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: played, strokes: JSON.stringify(PARS), status: "approved" } });
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: unapproved, strokes: JSON.stringify(PARS), status: "entered" } });
  await prisma.account.create({ data: { eventId, name: "zz staff", email: staffEmail, role: "admin" } });
  session = { eventId, email: staffEmail, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const cardCount = () => prisma.scorecard.count({ where: { stageId, playerId: newcomer } });
const closedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt;
const codeNow = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).accessCode;

describe("CONTROL: on the launched, live event all three presses go through and write", () => {
  it("a new card, the round-finished tick on and off, a new round code", async () => {
    expect((await saveScorecard(stageId, newcomer, PARS)).ok).toBe(true);
    expect(await cardCount()).toBe(1);
    await prisma.scorecard.deleteMany({ where: { stageId, playerId: newcomer } });

    // An edit to a card that is not yet approved is accepted live.
    const edited = PARS.map((p, i) => (i === 0 ? p + 1 : p));
    expect((await saveScorecard(stageId, unapproved, edited)).ok).toBe(true);
    expect(JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: unapproved } })).strokes)[0]).toBe(5);

    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
    expect(await closedAt()).not.toBeNull();
    expect(await setRoundClosed(stageId, false)).toMatchObject({ ok: true });
    expect(await closedAt()).toBeNull();

    const before = await codeNow();
    expect(await regenerateRoundCode(stageId)).toEqual({ ok: true });
    expect(await codeNow()).not.toBe(before);
  });
});

describe("completed: each press is refused in the machine's words and nothing is written", () => {
  it("saveScorecard for a player with no card", async () => {
    await setStatus("completed");
    try {
      await expect(saveScorecard(stageId, newcomer, PARS)).rejects.toThrow(
        "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.",
      );
      expect(await cardCount()).toBe(0);
    } finally {
      await setStatus("live");
    }
  });

  it("an edit to a card not yet approved, and an edit to an approved one (Golf Pro: every staff write is refused)", async () => {
    const edited = PARS.map((p, i) => (i === 0 ? p + 1 : p));
    const strokesOf = async (id: string) => (await prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: id } })).strokes;
    const unapprovedBefore = await strokesOf(unapproved);
    const approvedBefore = await strokesOf(played);
    await setStatus("completed");
    try {
      await expect(saveScorecard(stageId, unapproved, edited)).rejects.toThrow(
        "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.",
      );
      await expect(saveScorecard(stageId, played, edited)).rejects.toThrow(
        "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.",
      );
      expect(await strokesOf(unapproved)).toBe(unapprovedBefore);
      expect(await strokesOf(played)).toBe(approvedBefore);
    } finally {
      await setStatus("live");
    }
  });

  it("setRoundClosed(stage, false) leaves the round closed", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    await setStatus("completed");
    try {
      const res = (await setRoundClosed(stageId, false)) as { ok: boolean; error?: string };
      expect(res.ok).toBe(false);
      expect(res.error).toBe("Locked because the tournament is completed. Reopen it on the dashboard to change a round's finished mark.");
      expect(await closedAt()).not.toBeNull();
    } finally {
      await setStatus("live");
      await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
    }
  });

  it("regenerateRoundCode leaves the code as it was", async () => {
    const before = await codeNow();
    await setStatus("completed");
    try {
      const res = (await regenerateRoundCode(stageId)) as { ok: boolean; error?: string };
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/Locked because the tournament is completed/);
      expect(await codeNow()).toBe(before);
    } finally {
      await setStatus("live");
    }
  });
});

describe("reopened (back to live): the same presses go through again", () => {
  it("a card, and the tick, after Reopen", async () => {
    await setStatus("completed");
    await expect(saveScorecard(stageId, newcomer, PARS)).rejects.toThrow(/completed/);
    await setStatus("live");
    expect((await saveScorecard(stageId, newcomer, PARS)).ok).toBe(true);
    expect(await regenerateRoundCode(stageId)).toEqual({ ok: true });
  });
});
