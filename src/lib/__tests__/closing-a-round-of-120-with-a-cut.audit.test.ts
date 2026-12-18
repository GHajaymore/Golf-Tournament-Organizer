import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * HOW LONG THE EVENT'S LOCK IS HELD WHEN A ROUND OF 120 IS CLOSED AND CUT TO 60 (T1, PE review S1, 11 Dec 2026).
 *
 * Closing the round and making its cut are one transaction, with the event's lock held, so its length is what a colleague's
 * press waits for. This prints the figure, with the number of statements, because the wait in production is the statements
 * times the distance to its database, which this machine does not have. It asserts what does not depend on the machine:
 * the survivors' cards are ONE statement however many there are, and the transaction stays well inside its 15 seconds.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/closing-a-round-of-120-with-a-cut.audit.test.ts
 */
const TAG = "zz-close-120";
const FIELD = 120;
const CUT = 60;
const session = { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

// The app's own client, made here so that its statements can be read (`src/lib/db.ts` takes the one already there).
const prisma = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
let seen: { at: number; sql: string }[] = [];
prisma.$on("query", (e) => void seen.push({ at: e.timestamp.getTime(), sql: e.query }));
(globalThis as unknown as { prisma?: unknown }).prisma = prisma;

const { setRoundClosed } = await import("@/app/actions/tournament");
let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** Four players on each total from 66 up, so the 60th and the 61st are a stroke apart and the cut to 60 is 60. */
const cardOf = (total: number) => JSON.stringify(Array.from({ length: 18 }, (_, h) => Math.floor(total / 18) + (h < total % 18 ? 1 : 0)));

async function build() {
  const { id: eventId } = await prisma.event.create({
    data: {
      name: `${TAG} medal ${randomBytes(3).toString("hex")}`, organizationId: orgId, status: "live", launchedAt: new Date(), format: "stroke",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  session.eventId = eventId;
  const base = { eventId, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
  const r1 = (await prisma.stage.create({ data: { ...base, position: 0 }, select: { id: true } })).id;
  const r2 = (await prisma.stage.create({ data: { ...base, position: 1, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: CUT }, select: { id: true } })).id;
  const id = (i: number) => `${eventId}-p${i}`;
  const all = Array.from({ length: FIELD }, (_, i) => i);
  await prisma.player.createMany({
    data: all.map((i) => ({ id: id(i), eventId, name: `${TAG} p${i}`, email: `${TAG}.p${i}@example.invalid`, seed: i + 1, status: "confirmed", handicap: (i % 28) + 0.4 })),
  });
  await prisma.scorecard.createMany({
    data: all.map((i) => ({ eventId, stageId: r1, playerId: id(i), strokes: cardOf(66 + Math.floor(i / 4)), status: "approved" })),
  });
  return { eventId, r1, r2, id };
}

describe("closing a round of 120 players and cutting it to 60", () => {
  it("prints how long the event's lock is held; the survivors' cards are one statement", async () => {
    for (const run of ["first", "second", "third"]) {
      const t = await build();
      await new Promise((r) => setTimeout(r, 50));
      seen = [];
      const started = performance.now();
      expect(await setRoundClosed(t.r1, true)).toEqual({ ok: true });
      const press = performance.now() - started;
      await new Promise((r) => setTimeout(r, 50));

      const begin = seen.findIndex((q) => /^BEGIN/i.test(q.sql));
      const end = seen.findIndex((q, i) => i > begin && /^COMMIT/i.test(q.sql));
      expect(begin, "the transaction is seen").toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(begin);
      const inside = seen.slice(begin, end + 1);
      const held = seen[end].at - seen[begin].at;
      console.log(`[close 120, cut to ${CUT}] ${run} run: transaction ${held} ms, ${inside.length} statements; the whole press ${Math.round(press)} ms`);

      const through = (await prisma.scorecard.findMany({ where: { stageId: t.r2 }, select: { playerId: true } })).map((c) => c.playerId);
      expect(new Set(through)).toEqual(new Set(Array.from({ length: CUT }, (_, i) => t.id(i))));
      expect(inside.filter((q) => /^INSERT INTO .*"Scorecard"/i.test(q.sql))).toHaveLength(1);
      expect(held).toBeLessThan(10_000);
    }
  });
});
