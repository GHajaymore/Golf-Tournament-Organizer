import "dotenv/config";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A STAFF WRITE AND A REDRAW MEET IN THE SAME ORDER (B140), on two real connections.
 *
 * The redraws take Event, then Team, Match and the card tables (`redrawRefusalUnderLock`, B134). Three other staff
 * transactions used to lock Match or Team rows first and reach Event later, so one beside a redraw could deadlock:
 * `setEventCourses` (courses.ts), the three transactions of `regroup.ts`, and the tee sheet's substitute. They now call
 * `lockEventFirst` before their first write. Here `racer` plays a redraw that holds the Event row and then wants the
 * Match row; the staff write runs beside it. Two things are asserted, and the first is what a reorder breaks:
 *   1. while the redraw holds Event, the staff write WAITS for it holding NO Match row (a `FOR UPDATE NOWAIT` on the
 *      match succeeds), so the redraw's next lock cannot meet it;
 *   2. when the redraw moves on and commits, BOTH finish, no deadlock, and the end state is consistent.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-staff-write-takes-the-event-lock-first.audit.test.ts
 */

const prisma = new PrismaClient();
const racer = new PrismaClient();
const TAG = "zz-event-lock-first";

const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setEventCourses } = await import("@/app/actions/courses");
const { lockEventFirst, redrawRefusalUnderLock } = await import("@/lib/services/round-cards");

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent() {
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} event`, status: "draft", shape: "tournament", format: "stroke",
      formationRule: "balanced", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
    },
    select: { id: true },
  });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18 }, select: { id: true },
  });
  const [a, b] = await Promise.all(
    [1, 2].map((i) => prisma.player.create({ data: { eventId: event.id, name: `${TAG} p${i}`, seed: i, status: "confirmed" }, select: { id: true } })),
  );
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 }, select: { id: true } });
  const match = await prisma.match.create({
    data: { eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(new Array(18).fill(null)) }, select: { id: true },
  });
  return { eventId: event.id, stageId: stage.id, matchId: match.id };
}

/** Polls until some backend is blocked by `pid`; says so in words if none ever is. */
async function waitBlockedBy(pid: number): Promise<void> {
  const until = Date.now() + 3000;
  while (Date.now() < until) {
    const rows = await prisma.$queryRaw<{ pid: number }[]>`SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
    if (rows.length > 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("the staff write never waited on the redraw's Event lock");
}

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await racer.$disconnect();
});

describe("a staff write beside a redraw (B140)", () => {
  it("setEventCourses waits for the Event lock holding no Match row, and both finish", async () => {
    await cleanup();
    const { eventId, stageId, matchId } = await makeEvent();
    session.eventId = eventId;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held!: (pid: number) => void;
    const heldPid = new Promise<number>((r) => (held = r));
    try {
      // The redraw: Event first (held), then, once the staff write is waiting, the rows under it.
      const redraw = racer.$transaction(
        async (tx) => {
          await lockEventFirst(tx, eventId);
          held((await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid()::int AS pid`)[0].pid);
          await gate;
          return redrawRefusalUnderLock(tx, eventId, stageId);
        },
        { timeout: 20000, maxWait: 5000 },
      );
      const pid = await heldPid;
      const staff = setEventCourses([]);
      await waitBlockedBy(pid);
      // The staff write waits at Event and has locked nothing under it.
      await expect(
        prisma.$queryRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE NOWAIT`,
      ).resolves.toHaveLength(1);
      release();
      expect(await redraw).toBeNull();
      expect(await staff).toEqual({ ok: true });
      expect(await prisma.match.count({ where: { eventId } })).toBe(1);
    } finally {
      release();
      await cleanup();
    }
  }, 30000);
});
