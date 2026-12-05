import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * ONE ALARM PER SUSPENSION (B47 part 2, QA ruling 5 Dec 2026), driven through the
 * real actions against real rows, with the push spied on.
 *
 * A second Suspend with no Resume between is the same suspension: no second
 * urgent push, and the first press's time and reason stand (the phones were sent
 * the first reason). A new suspension after a Resume always pushes, with no
 * cooldown. Suspend and Resume are each claimed in ONE conditional update, so
 * two presses racing cannot both win.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; name: string; role: string; viewRole: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
const pushes: { urgent: boolean; title: string }[] = [];
vi.mock("@/lib/services/push", () => ({
  sendPushTo: async (_to: unknown, payload: { urgent?: boolean; title: string }) => {
    pushes.push({ urgent: !!payload.urgent, title: payload.title });
    return { sent: 0 };
  },
}));

const { suspendPlay, resumePlay } = await import("@/app/actions/play-status");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-ONEALARM";
let orgId = "";

async function seed() {
  const stamp = `${Date.now()}-${Math.random()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${stamp}`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 0,
      status: "live",
      shareToken: `audit-onealarm-${stamp}`,
    },
  });
  session = { eventId: event.id, email: `${TAG.toLowerCase()}@example.invalid`, name: `${TAG} admin`, role: "admin", viewRole: "admin" };
  return event.id;
}
const row = (id: string) => prisma.event.findUniqueOrThrow({ where: { id }, select: { playSuspendedAt: true, playSuspendedNote: true } });
const lines = (eventId: string) =>
  prisma.auditLog.findMany({ where: { eventId, action: { startsWith: "play-" } }, orderBy: { createdAt: "asc" }, select: { action: true, detail: true } });
const LIGHTNING = "Lightning, go to the clubhouse";

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});
beforeEach(() => {
  pushes.length = 0;
});
afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("one alarm per suspension", () => {
  it("A1: a second Suspend with no Resume between sends no push and leaves the time and the reason alone", async () => {
    const id = await seed();
    expect(await suspendPlay(LIGHTNING)).toEqual({ ok: true });
    const first = await row(id);
    expect(await suspendPlay("")).toEqual({ ok: true, alreadySuspended: true });
    expect(pushes, "the repeat rang the siren again").toEqual([{ urgent: true, title: "Play is suspended" }]);
    const after = await row(id);
    expect(after.playSuspendedAt!.getTime(), "the repeat moved the start of the suspension").toBe(first.playSuspendedAt!.getTime());
    expect(after.playSuspendedNote, "the repeat wiped the lightning reason").toBe(LIGHTNING);
    expect((await lines(id)).map((l) => l.action)).toEqual(["play-suspended", "play-suspend-repeat"]);
  });

  it("A2: a repeat that offers another reason changes nothing, and the log carries what it offered", async () => {
    const id = await seed();
    await suspendPlay(LIGHTNING);
    await suspendPlay("zz rain");
    expect((await row(id)).playSuspendedNote).toBe(LIGHTNING);
    expect(pushes).toHaveLength(1);
    const log = await lines(id);
    expect(log[1]).toEqual({ action: "play-suspend-repeat", detail: "Suspend pressed again while suspended: zz rain" });
  });

  it("A3: suspend, resume, suspend in the same second: every real transition pushes, with no cooldown", async () => {
    const id = await seed();
    expect(await suspendPlay("zz first")).toEqual({ ok: true });
    const first = (await row(id)).playSuspendedAt!;
    expect(await resumePlay()).toEqual({ ok: true });
    expect(await suspendPlay("zz again")).toEqual({ ok: true });
    expect(pushes.map((p) => p.urgent), "suspend, resume, suspend pushes").toEqual([true, false, true]);
    const second = await row(id);
    expect(second.playSuspendedNote).toBe("zz again");
    expect(second.playSuspendedAt!.getTime(), "the second suspension kept the first one's start").toBeGreaterThanOrEqual(first.getTime());
    expect((await lines(id)).map((l) => l.action)).toEqual(["play-suspended", "play-resumed", "play-suspended"]);
  });

  it("A4: two Suspend presses racing on a field that is playing send ONE urgent push", async () => {
    const id = await seed();
    const [a, b] = await Promise.all([suspendPlay("zz a"), suspendPlay("zz b")]);
    expect(a.ok && b.ok).toBe(true);
    expect(pushes.filter((p) => p.urgent), "both racing presses rang the siren").toHaveLength(1);
    const log = await lines(id);
    expect(log.filter((l) => l.action === "play-suspended")).toHaveLength(1);
    expect(log.filter((l) => l.action === "play-suspend-repeat")).toHaveLength(1);
    const winner = log.find((l) => l.action === "play-suspended")!.detail.replace("Play suspended: ", "");
    expect((await row(id)).playSuspendedNote, "the note is not the winner's").toBe(winner);
  });

  it("A5: two Resume presses racing while suspended send ONE play-has-resumed push", async () => {
    const id = await seed();
    await suspendPlay(LIGHTNING);
    pushes.length = 0;
    await Promise.all([resumePlay(), resumePlay()]);
    expect(pushes, "both racing resumes told the field").toEqual([{ urgent: false, title: "Play has resumed" }]);
    expect((await lines(id)).filter((l) => l.action === "play-resumed")).toHaveLength(1);
    expect((await row(id)).playSuspendedAt).toBeNull();
  });
});
