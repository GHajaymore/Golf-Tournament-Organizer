import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE ONE "NEXT", AGAINST REAL ROWS (navigation slice S1). `eventNextForMany` reads the sign-up, the prizes and
 * the field off real rows and hands them to `eventNext`: the entries hinge, the placing prizes owed, and no home
 * for a casual round.
 *
 * Throwaway club and events marked `zz-event-next`, invented names, `@example.invalid`, removed before and
 * after. Development database only. The day is TOLD (`TODAY`): this file has no clock.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-next-job-reads-real-rows.audit.test.ts
 */

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { eventNextForMany } = await import("@/lib/services/event-next");

const prisma = new PrismaClient();
const TAG = "zz-event-next";
const TODAY = "2026-11-03";
const ids = { open: "", finished: "", casual: "" };
const finishedPlayers: string[] = [];

async function clean() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function eventWith(orgId: string, name: string, over: Record<string, unknown>) {
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${name}`,
      organizationId: orgId,
      dates: "14 Nov 2026",
      startOn: "2026-11-14",
      course: "Invented Links",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}`,
      status: "draft",
      ...over,
    },
    select: { id: true },
  });
  return ev.id;
}

async function players(eventId: string, n: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const p = await prisma.player.create({
      data: { eventId, name: `Invented Player ${i + 1}`, email: `${TAG}-${eventId.slice(-6)}-${i + 1}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 10 },
      select: { id: true },
    });
    out.push(p.id);
  }
  return out;
}

beforeAll(async () => {
  await clean();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });

  // A draft medal with its sign-up link open and a closing date a week ahead: the hinge.
  ids.open = await eventWith(org.id, "open", { registrationOpen: true, regDeadline: "2026-11-10" });
  await prisma.stage.create({ data: { eventId: ids.open, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  await players(ids.open, 3);

  // A completed medal with two placing prizes (one awarded) and one skill prize nobody has won.
  ids.finished = await eventWith(org.id, "finished", { status: "completed" });
  await prisma.stage.create({ data: { eventId: ids.finished, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, closedAt: new Date() } });
  finishedPlayers.push(...(await players(ids.finished, 3)));
  await prisma.prize.create({ data: { eventId: ids.finished, position: 0, category: "Winner", amount: 40, winnerId: finishedPlayers[0] } });
  await prisma.prize.create({ data: { eventId: ids.finished, position: 1, category: "Runner-up", amount: 20 } });
  await prisma.prize.create({ data: { eventId: ids.finished, position: 2, category: "Closest to Pin (Hole 7)", amount: 10, countsForOnePrize: false } });

  // A casual round has no event home.
  ids.casual = await eventWith(org.id, "casual", { shape: "match", status: "live" });
  await prisma.stage.create({ data: { eventId: ids.casual, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  await players(ids.casual, 2);
}, 120_000);

afterAll(async () => {
  await clean();
  await prisma.$disconnect();
}, 120_000);

describe("the one 'next', read from real rows", () => {
  it("entries open with a closing date ahead: Entries is the Now, the job is a quiet wait, and the draw waits for it", async () => {
    const n = (await eventNextForMany([ids.open], TODAY)).get(ids.open)!;
    const entries = n.stops.find((s) => s.key === "setup-entries")!;
    expect(entries.state).toBe("todo");
    expect(entries.reason).toMatch(/^Open · closes /);
    const draw = n.stops.find((s) => s.key === "setup-draw")!;
    expect(draw.reason).toMatch(/^Waits for entries to close /);
  });

  it("the same event, asked on its closing day's other side, is told the day and nothing else", async () => {
    const before = (await eventNextForMany([ids.open], "2026-11-09")).get(ids.open)!;
    const after = (await eventNextForMany([ids.open], "2026-11-11")).get(ids.open)!;
    expect(before.stops.find((s) => s.key === "setup-entries")!.reason).toMatch(/^Open · closes /);
    // The closing day has gone by: the entries are closed by the date, whatever the server's own clock says.
    expect(after.stops.find((s) => s.key === "setup-entries")!.state).toBe("done");
  });

  it("a completed event with a placing prize unawarded is Results final, owes one prize, and the skill prize is not counted", async () => {
    const n = (await eventNextForMany([ids.finished], TODAY)).get(ids.finished)!;
    expect(n.phase).toBe("results-final");
    expect(n.job.key).toBe("award");
    expect(n.job.text).toBe("1 prize to award");
    expect(n.stops.find((s) => s.key === "winners")!.state).toBe("now");
  });

  it("award the second placing prize and the event is Complete, with no Now", async () => {
    const owed = await prisma.prize.findFirstOrThrow({ where: { eventId: ids.finished, category: "Runner-up" } });
    await prisma.prize.update({ where: { id: owed.id }, data: { winnerId: finishedPlayers[1] } });
    const n = (await eventNextForMany([ids.finished], TODAY)).get(ids.finished)!;
    expect(n.phase).toBe("complete");
    expect(n.now).toBeNull();
    expect(n.stops.every((s) => s.state === "done" || s.state === "not-used")).toBe(true);
  });

  it("a casual round has no event home, and a missing id is absent", async () => {
    const got = await eventNextForMany([ids.casual, "zz-event-next-missing"], TODAY);
    expect(got.size).toBe(0);
  });
});
