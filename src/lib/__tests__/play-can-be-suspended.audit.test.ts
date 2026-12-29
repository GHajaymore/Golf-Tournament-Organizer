import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * SUSPEND AND RESUME PLAY (Rule 5.7, 2026-09-28), driven through the real
 * actions against real rows: the committee can stop the field and start it
 * again, the record says who and why, and nobody else can do either.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; name: string; role: string; viewRole: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
/** Every alert that left for a phone: the real sender, with the network taken away. */
const buzzed = vi.hoisted(() => [] as string[]);
vi.mock("web-push", () => ({
  default: { setVapidDetails: () => {}, sendNotification: async (_: unknown, body: string) => (buzzed.push((JSON.parse(body) as { title: string }).title), {}) },
}));
process.env.VAPID_PUBLIC_KEY = "zz-public";
process.env.VAPID_PRIVATE_KEY = "zz-private";

const { suspendPlay, resumePlay } = await import("@/app/actions/play-status");
const { tournamentStatusNow } = await import("@/lib/services/tournament-status");
const { consoleOffersPlayStop } = await import("@/lib/domain/play-status");
const { isMatch } = await import("@/lib/tournament-shape");
const { GET } = await import("@/app/api/console-play-status/route");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-SUSPEND";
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
      shareToken: `audit-suspend-${stamp}`,
    },
  });
  return event.id;
}
const as = (eventId: string, role: string) => {
  session = { eventId, email: `${TAG.toLowerCase()}-${role}@example.invalid`, name: `${TAG} ${role}`, role, viewRole: role };
};
const row = (id: string) => prisma.event.findUnique({ where: { id }, select: { playSuspendedAt: true, playSuspendedNote: true } });
const lines = (eventId: string) =>
  prisma.auditLog.findMany({ where: { eventId, action: { startsWith: "play-" } }, orderBy: { createdAt: "asc" }, select: { action: true, detail: true } });

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});
afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("the committee stops and restarts the field", () => {
  it("suspends with a reason, then resumes, and records both", async () => {
    const id = await seed();
    as(id, "admin");
    expect(await suspendPlay("  Lightning in the area ")).toEqual({ ok: true });
    const off = await row(id);
    expect(off!.playSuspendedAt).not.toBeNull();
    expect(off!.playSuspendedNote).toBe("Lightning in the area");

    expect(await resumePlay()).toEqual({ ok: true });
    const on = await row(id);
    expect(on!.playSuspendedAt).toBeNull();
    expect(on!.playSuspendedNote).toBe("");

    expect(await lines(id)).toEqual([
      { action: "play-suspended", detail: "Play suspended: Lightning in the area" },
      { action: "play-resumed", detail: "Play resumed" },
    ]);
  });

  it("an assistant may do it too — it is a committee job on the day", async () => {
    const id = await seed();
    as(id, "assistant");
    expect((await suspendPlay("")).ok).toBe(true);
    expect((await row(id))!.playSuspendedAt).not.toBeNull();
  });

  it("resuming play that was never suspended changes nothing and tells nobody", async () => {
    const id = await seed();
    as(id, "admin");
    expect(await resumePlay()).toEqual({ ok: true });
    expect(await lines(id)).toEqual([]);
  });

  it("a player can do neither", async () => {
    const id = await seed();
    as(id, "player");
    await expect(suspendPlay("fake storm")).rejects.toThrow();
    expect((await row(id))!.playSuspendedAt).toBeNull();
    as(id, "admin");
    await suspendPlay("");
    as(id, "player");
    await expect(resumePlay()).rejects.toThrow();
    expect((await row(id))!.playSuspendedAt).not.toBeNull();
  });
});

/**
 * THE CONSOLE'S PROBE (`/api/console-play-status`, re-review of #1149): what
 * an open console asks every 20 seconds instead of re-rendering the shell. A
 * door, so held against real rows: staff only, the session's own tournament
 * only, one timestamp.
 */
describe("the console's probe answers staff, about their own tournament only", () => {
  const ask = async () => {
    const res = await GET();
    return { status: res.status, body: (await res.json()) as { ok: boolean; since?: string } };
  };

  it("nobody signed in, or a player: refused, with no answer", async () => {
    const id = await seed();
    session = null;
    expect(await ask()).toEqual({ status: 401, body: { ok: false } });
    as(id, "player");
    await prisma.event.update({ where: { id }, data: { playSuspendedAt: new Date() } });
    expect(await ask(), "a player read the committee's probe").toEqual({ status: 401, body: { ok: false } });
  });

  it("staff: \"\" while play is on, the stamp while it is suspended — the action's own stamp", async () => {
    const id = await seed();
    as(id, "assistant");
    expect(await ask()).toEqual({ status: 200, body: { ok: true, since: "" } });
    await suspendPlay("Lightning");
    const stamped = (await row(id))!.playSuspendedAt!.toISOString();
    expect(await ask()).toEqual({ status: 200, body: { ok: true, since: stamped } });
    await resumePlay();
    expect((await ask()).body.since).toBe("");
  });

  it("never another tournament's: a storm at the club next door is not this console's", async () => {
    const mine = await seed();
    const theirs = await seed();
    await prisma.event.update({ where: { id: theirs }, data: { playSuspendedAt: new Date(), playSuspendedNote: "Not yours" } });
    as(mine, "admin");
    expect((await ask()).body.since).toBe("");
  });
});

/**
 * AND THE CONSOLE OFFERS IT ON THE MACHINE'S REAL STEP (simplicity cut 2, 14 Nov).
 *
 * The shell draws Suspend play on every console screen by `consoleOffersPlayStop`,
 * handed the step the shell's chip shows (`tournamentStatusFor` on the club's day).
 * Asked here of real rows through the same service, so the rule is held to the
 * machine and not to a hand-made step: a draft is never offered it, a launched
 * tournament with a round to play is, and a completed one is offered neither
 * the stop nor the way back.
 */
describe("the console offers Suspend play on the machine's step, from real rows", () => {
  async function seedWithRound(status: string, shape?: string) {
    const id = await seed();
    await prisma.event.update({ where: { id }, data: shape ? { status, shape } : { status } });
    await prisma.stage.create({ data: { eventId: id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } });
    return id;
  }
  /** What the shell would draw for this viewer: its step, its row, its rule. */
  async function offered(id: string, viewRole: string) {
    const step = (await tournamentStatusNow(id))?.status.step ?? null;
    const r = await prisma.event.findUniqueOrThrow({ where: { id }, select: { playSuspendedAt: true, shape: true } });
    return { step, offered: consoleOffersPlayStop({ viewRole, step, suspended: !!r.playSuspendedAt, casualRound: isMatch(r.shape) }) };
  }

  it("a casual round: created live and never closed, and never offered it — the creator is no committee (#1149 C1)", async () => {
    const id = await seedWithRound("live", "match");
    expect(await offered(id, "admin"), "Suspend play over a game between friends").toEqual({ step: "live", offered: false });
  });

  it("a draft: not offered", async () => {
    const id = await seedWithRound("draft");
    expect(await offered(id, "admin")).toEqual({ step: "setting-up", offered: false });
  });

  it("launched with a round to play: offered to staff, never to a player", async () => {
    const id = await seedWithRound("live");
    expect(await offered(id, "admin")).toEqual({ step: "live", offered: true });
    expect((await offered(id, "assistant")).offered).toBe(true);
    expect((await offered(id, "player")).offered).toBe(false);
  });

  it("play over, and suspended before it was: the way back is offered, and it goes once resumed", async () => {
    const id = await seedWithRound("live");
    as(id, "assistant");
    expect((await suspendPlay("Lightning")).ok).toBe(true);
    await prisma.stage.updateMany({ where: { eventId: id }, data: { closedAt: new Date() } });
    expect(await offered(id, "assistant"), "suspended, with no way back on the screen").toEqual({ step: "play-over", offered: true });
    expect((await resumePlay()).ok).toBe(true);
    expect((await offered(id, "assistant")).offered).toBe(false);
  });

  // It was suspended here until 28 Dec 2026, and the way back offered on it: nothing suspends a completed one now (below).
  it("completed: not offered, and a press from a screen drawn before does not bring it back", async () => {
    const id = await seedWithRound("completed");
    expect(await offered(id, "admin")).toEqual({ step: "completed", offered: false });
    as(id, "assistant");
    expect((await suspendPlay("Lightning")).ok).toBe(false);
    expect((await offered(id, "assistant")).offered).toBe(false);
  });
});

/**
 * A COMPLETED TOURNAMENT HAS NO PLAY TO STOP AND NONE TO RESUME (Rule 5.7; 28 Dec 2026). One organizer makes the results final; the
 * other's screen, drawn before, still offers Suspend play and its confirm. Pressed, it told every phone to stop over a finished event,
 * and nothing showed it or offered the way back. Both presses are refused in the sentence every completed tournament says, and
 * nobody hears of it: no stamp, no line in the record, no alert.
 */
describe("a completed tournament: neither press stops or restarts anybody", () => {
  const PHONE = `https://push.example.invalid/${TAG}`;
  const MEMBER = `${TAG.toLowerCase()}-member@example.invalid`;
  const LOCKED = "Locked because the tournament is completed.";

  beforeAll(async () => {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: PHONE } });
    await prisma.pushSubscription.create({ data: { endpoint: PHONE, email: MEMBER, p256dh: "zz-p256dh", auth: "zz-auth" } });
  });
  afterAll(async () => {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: PHONE } });
  });

  /** A live tournament with one player, whose phone takes alerts. */
  async function withAPhone() {
    const id = await seed();
    await prisma.player.create({ data: { eventId: id, name: "Orla Fenwright", email: MEMBER, status: "confirmed", handicap: 10, seed: 1 } });
    buzzed.length = 0;
    return id;
  }

  it("CONTROL: on a live one both go through, the phone buzzes for each and the record says both", async () => {
    const id = await withAPhone();
    as(id, "admin");
    expect(await suspendPlay("Lightning")).toEqual({ ok: true });
    expect(await resumePlay()).toEqual({ ok: true });
    expect(buzzed).toEqual(["Play is suspended", "Play has resumed"]);
    expect((await lines(id)).map((l) => l.action)).toEqual(["play-suspended", "play-resumed"]);
  });

  it("Suspend play is refused: nothing stored, no line, no alert", async () => {
    const id = await withAPhone();
    await prisma.event.update({ where: { id }, data: { status: "completed" } });
    as(id, "admin");
    expect(await suspendPlay("Lightning")).toEqual({ ok: false, error: `${LOCKED} Reopen it on the dashboard to suspend play.` });
    expect(await row(id)).toEqual({ playSuspendedAt: null, playSuspendedNote: "" });
    expect(await lines(id)).toEqual([]);
    expect(buzzed, "the field was told to stop over a final result").toEqual([]);
  });

  it("Resume play is refused, with a suspension still stored from before that day or with none: nobody is told to play on", async () => {
    for (const stored of [new Date(), null]) {
      const id = await withAPhone();
      await prisma.event.update({ where: { id }, data: { status: "completed", playSuspendedAt: stored } });
      as(id, "assistant");
      expect(await resumePlay()).toEqual({ ok: false, error: `${LOCKED} Ask the Organizer to reopen it on the dashboard to resume play.` });
      expect((await row(id))!.playSuspendedAt).toEqual(stored);
      expect(await lines(id)).toEqual([]);
      expect(buzzed, "a finished field was told to play on").toEqual([]);
    }
  });

  it("completed by somebody else while the press was on its way: refused all the same, whichever press it is", async () => {
    for (const [press, suspended] of [[() => suspendPlay("Lightning"), false], [() => resumePlay(), true]] as const) {
      const id = await withAPhone();
      if (suspended) await prisma.event.update({ where: { id }, data: { playSuspendedAt: new Date() } });
      as(id, "admin");
      let answer: ReturnType<typeof press> | null = null;
      await prisma.$transaction(
        async (tx) => {
          await tx.event.update({ where: { id }, data: { status: "completed", playSuspendedAt: null, playSuspendedNote: "" } });
          answer = press();
          // Until the press is seen waiting for this one: it has read a live tournament and stands at its write.
          let waits = 0;
          for (let i = 0; i < 200 && waits === 0; i += 1) {
            await new Promise((r) => setTimeout(r, 25));
            const [seen] = await prisma.$queryRaw<{ n: number }[]>`
              SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0`;
            waits = seen.n;
          }
          expect(waits, "CONTROL: the press never met the completion").toBeGreaterThan(0);
        },
        { timeout: 20_000 },
      );
      expect(await answer).toMatchObject({ ok: false, error: expect.stringContaining(LOCKED) });
      expect((await row(id))!.playSuspendedAt, "suspended after it was completed").toBeNull();
      expect(await lines(id)).toEqual([]);
      expect(buzzed).toEqual([]);
    }
  });
});
