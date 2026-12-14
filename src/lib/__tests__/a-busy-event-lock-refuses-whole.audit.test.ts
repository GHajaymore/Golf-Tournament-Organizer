import "dotenv/config";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A BUSY EVENT LOCK MEANS NOTHING HAPPENED (B145), on two real connections.
 *
 * For the move, `racer` holds the Event row past `lockEventFirst`'s 3 s `lock_timeout`; the press waits, times out (55P03)
 * and is told in words (`EVENT_BUSY_REFUSAL`: he moved a player, and redrew nothing). The other presses write the Event row BEFORE they reach the lock, so a held
 * row would stall them earlier; there the regroup functions are made to throw the same 55P03 (`inject`). For each press that takes the lock the test asserts the state AFTER
 * the refusal (the rows are as they were, no audit line) and AFTER the retry (the work is done, the line is written once).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-busy-event-lock-refuses-whole.audit.test.ts
 */

const prisma = new PrismaClient();
const racer = new PrismaClient();
const TAG = "zz-busy-lock";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

/** Injected busy: the wrapped regroup functions throw what Postgres says for a lock that timed out (55P03), and do nothing. */
const inject = { busy: false };
const busyError = () => Object.assign(new Error("canceling statement due to lock timeout"), { code: "P2010", meta: { code: "55P03" } });
vi.mock("@/lib/services/regroup", async (orig) => {
  const real = await orig<typeof import("@/lib/services/regroup")>();
  return {
    ...real,
    repairPlayerPairings: async (...a: Parameters<typeof real.repairPlayerPairings>) => {
      if (inject.busy) throw busyError();
      return real.repairPlayerPairings(...a);
    },
    regenerateGroupsAndSchedule: async (...a: Parameters<typeof real.regenerateGroupsAndSchedule>) => {
      if (inject.busy) throw busyError();
      return real.regenerateGroupsAndSchedule(...a);
    },
  };
});

const { movePlayerToGroup, addSignup, regenGroups, applyManualCount } = await import("@/app/actions/tournament");
const { EVENT_BUSY_REFUSAL, REDRAW_BUSY_REFUSAL } = await import("@/lib/services/round-cards");

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(status = "draft") {
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} event`, status, shape: "tournament", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
    },
    select: { id: true },
  });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", holes: 18 }, select: { id: true },
  });
  const [flightA, flightB] = await Promise.all(
    ["A", "B"].map((n, i) => prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight ${n}`, position: i }, select: { id: true } })),
  );
  const mk = (i: number, groupId: string) =>
    prisma.player.create({ data: { eventId: event.id, name: `${TAG} p${i}`, seed: i, status: "confirmed", groupId }, select: { id: true } });
  const [a1, a2, b1] = [await mk(1, flightA.id), await mk(2, flightA.id), await mk(3, flightB.id)];
  const holes = JSON.stringify(new Array(18).fill(null));
  await prisma.match.create({
    data: { eventId: event.id, stageId: stage.id, groupId: flightA.id, round: 1, playerAId: a1.id, playerBId: a2.id, holes },
  });
  return { eventId: event.id, stageId: stage.id, flightA: flightA.id, flightB: flightB.id, a1: a1.id, a2: a2.id, b1: b1.id };
}

/** Run `press` while `racer` holds the Event row past the 3 s lock timeout; return what the press answered. */
async function pressWhileBusy<T>(eventId: string, press: () => Promise<T>): Promise<T> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let held!: () => void;
  const isHeld = new Promise<void>((r) => (held = r));
  const holder = racer.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
      held();
      await gate;
    },
    { timeout: 30000, maxWait: 5000 },
  );
  try {
    await isHeld;
    return await press();
  } finally {
    release();
    await holder;
  }
}

const audits = (eventId: string, action: string) => prisma.auditLog.count({ where: { eventId, action } });

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await racer.$disconnect();
});

describe("a busy Event lock refuses the whole press (B145)", () => {
  it("moving a player: busy leaves them in the old flight with their matches; the retry moves and repairs", async () => {
    await cleanup();
    const f = await makeEvent();
    session.eventId = f.eventId;
    try {
      const refused = await pressWhileBusy(f.eventId, () => movePlayerToGroup(f.a2, f.flightB, true));
      expect(refused).toEqual({ ok: false, error: EVENT_BUSY_REFUSAL });
      expect((await prisma.player.findUniqueOrThrow({ where: { id: f.a2 } })).groupId).toBe(f.flightA);
      expect(await prisma.match.count({ where: { eventId: f.eventId, OR: [{ playerAId: f.a2 }, { playerBId: f.a2 }] } })).toBe(1);

      expect(await movePlayerToGroup(f.a2, f.flightB, true)).toEqual({ ok: true });
      expect((await prisma.player.findUniqueOrThrow({ where: { id: f.a2 } })).groupId).toBe(f.flightB);
      const mine = await prisma.match.findMany({ where: { eventId: f.eventId, OR: [{ playerAId: f.a2 }, { playerBId: f.a2 }] } });
      expect(mine.map((m) => [m.playerAId, m.playerBId].sort().join())).toEqual([[f.a2, f.b1].sort().join()]);
    } finally {
      await cleanup();
    }
  }, 40000);

  it("adding a late entrant to a flight: busy still adds them, unplaced and said so; Place in flight then draws them", async () => {
    await cleanup();
    const f = await makeEvent();
    session.eventId = f.eventId;
    try {
      inject.busy = true;
      const busy = await addSignup({ name: `${TAG} late`, handicap: 10, flightId: f.flightB }).finally(() => (inject.busy = false));
      expect(busy).toMatchObject({ ok: true });
      expect((busy as { said?: string }).said).toMatch(/not placed in a flight yet/);
      const late = await prisma.player.findFirstOrThrow({ where: { eventId: f.eventId, name: `${TAG} late` } });
      expect(late.groupId).toBeNull();
      expect(await prisma.match.count({ where: { eventId: f.eventId, OR: [{ playerAId: late.id }, { playerBId: late.id }] } })).toBe(0);
      expect(await audits(f.eventId, "added")).toBe(1);

      const { placeInFlight } = await import("@/app/actions/tournament");
      expect(await placeInFlight(late.id, f.flightB)).toMatchObject({ ok: true });
      expect(await prisma.match.count({ where: { eventId: f.eventId, OR: [{ playerAId: late.id }, { playerBId: late.id }] } })).toBe(1);
    } finally {
      await cleanup();
    }
  }, 40000);

  it("a LAUNCHED round robin: the busy add says one true sentence, never 'matches are drawn'", async () => {
    await cleanup();
    const f = await makeEvent("live");
    session.eventId = f.eventId;
    try {
      inject.busy = true;
      const busy = await addSignup({ name: `${TAG} late`, handicap: 10, flightId: f.flightB }).finally(() => (inject.busy = false));
      // (An entry with no email also hears that round codes are on: a separate sentence, said after.)
      const sentence = `${TAG} late is in the field but not placed in a flight yet: the tournament was busy. Place them in a flight from Entries, then in a group on the Tee sheet.`;
      expect(busy).toMatchObject({ ok: true });
      expect((busy as { said: string }).said.startsWith(sentence)).toBe(true);
      expect((busy as { said: string }).said).not.toMatch(/Put them in a group on the Tee sheet\./);
      expect((busy as { said: string }).said).not.toMatch(/are drawn/);
      const late = await prisma.player.findFirstOrThrow({ where: { eventId: f.eventId, name: `${TAG} late` } });
      expect(late.groupId).toBeNull();
    } finally {
      await cleanup();
    }
  }, 40000);

  it("once a score is in, the busy add's words follow the placement rule: it names Entries only because Entries WILL place them (B152)", async () => {
    await cleanup();
    const f = await makeEvent();
    session.eventId = f.eventId;
    try {
      // A score elsewhere in the event no longer shuts the door: placing discards only THEIR OWN matches (none), so the
      // words may send the secretary to Entries, and the press there must work. The guarantee is that the two agree.
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageId, playerId: f.a1, strokes: JSON.stringify([4, ...new Array(17).fill(null)]) } });
      inject.busy = true;
      const busy = await addSignup({ name: `${TAG} late`, handicap: 10, flightId: f.flightB }).finally(() => (inject.busy = false));
      expect(busy).toMatchObject({ ok: true });
      const said = (busy as { said: string }).said;
      const late = await prisma.player.findFirstOrThrow({ where: { eventId: f.eventId, name: `${TAG} late` } });
      expect(late.groupId).toBeNull();
      expect(said).toMatch(/Place them in a flight from Entries/);
      expect(said).not.toMatch(/scores are now in|discards the scored matches/);
      const { placeInFlight } = await import("@/app/actions/tournament");
      expect(await placeInFlight(late.id, f.flightB)).toMatchObject({ ok: true });
    } finally {
      await cleanup();
    }
  }, 40000);

  it("regenerating flights and resizing the field: busy writes no audit line and keeps the matches; the retry writes it once", async () => {
    await cleanup();
    const f = await makeEvent();
    session.eventId = f.eventId;
    try {
      const before = await prisma.match.count({ where: { eventId: f.eventId } });
      expect(before, "the fixture's one drawn match, which the flights replace").toBe(1);

      inject.busy = true;
      const regen = await regenGroups("balanced", "auto", 0, true, before).finally(() => (inject.busy = false));
      expect(regen).toEqual({ ok: false, error: REDRAW_BUSY_REFUSAL });
      expect(await audits(f.eventId, "regenerate-flights")).toBe(0);
      expect(await prisma.match.count({ where: { eventId: f.eventId } })).toBe(before);
      expect(await regenGroups("balanced", "auto", 0, true, before)).toEqual({ ok: true });
      expect(await audits(f.eventId, "regenerate-flights")).toBe(1);

      // One recorded card, so the resize discards something and says so; over it the flights are refused, yes or no.
      await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageId, playerId: f.a1, strokes: JSON.stringify([4, ...new Array(17).fill(null)]) } });
      expect(await regenGroups("balanced", "auto", 0, true, 99)).toEqual({ ok: false, error: "Round 1 has scores — clear them on Score entry first." });
      inject.busy = true;
      const resize = await applyManualCount(3, true).finally(() => (inject.busy = false));
      expect(resize).toEqual({ ok: false, error: REDRAW_BUSY_REFUSAL });
      expect(await audits(f.eventId, "resize-field")).toBe(0);
      expect(await applyManualCount(3, true)).toEqual({ ok: true });
      expect(await audits(f.eventId, "resize-field")).toBe(1);
    } finally {
      await cleanup();
    }
  }, 60000);
});
