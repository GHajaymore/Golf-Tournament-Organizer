import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { EVENT_BUSY_REFUSAL } from "@/lib/services/round-cards";

/**
 * THE INDEX PRESS ALWAYS ANSWERS IN WORDS (slot 17 of the launch order, part c). Hard cases written before the build, by the Test
 * Engineer, not the builder. Real rows. `the-index-door-judges-every-figure-seen.audit.test.ts` holds what it judges (D1 to D5);
 * this file holds what it does when the tournament is busy, and what a resend is told.
 *
 * `setPlayerIndex` writes the player's row and THEN its history line, whose foreign key waits for the Event row. Every other staff
 * press takes the Event row first (`lockEventFirst`). So behind a draw or a redraw the index press waits with no limit of its own
 * and is thrown out raw (P2028), and against a press that already holds the Event row and wants that player it deadlocks (40P01).
 * The secretary sees the error page and does not know whether the index was saved.
 *
 *   IB-1  another press holds the tournament: refused in the app's busy sentence, nothing changed, no history line, nothing thrown
 *   IB-2  another press holds the tournament and then writes that very player: neither is thrown out, and the other press is kept
 *   IB-3  the same figure sent again after a lost answer says "Done. ... index is 15.3", never an empty Saved (Golf, 23 Dec)
 *   IB-C  CONTROLS, green today: with nobody else about, the press is saved, says so, and writes one line; a resend writes none
 *
 *   npx vitest run --config vitest.audit.config.ts the-index-door-answers-in-words
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setPlayerIndex } = await import("@/app/actions/player-index");

const prisma = new PrismaClient();
const MARK = "zz-lastbox-index";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-sec-${RUN}@example.invalid`;
const NAME = `${MARK} Elowen`;
const LINES = ["Index changed", "Committee adjustment (Rule 7.1)"];
const f = { event: "", player: "" };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}
beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  const org = (await prisma.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  f.event = (
    await prisma.event.create({
      data: {
        organizationId: org, name: `${MARK} autumn open ${RUN}`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: randomBytes(10).toString("hex"),
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: f.event, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  await prisma.stage.create({ data: { eventId: f.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  f.player = (
    await prisma.player.create({
      data: { eventId: f.event, name: NAME, email: `${MARK}-elowen-${RUN}@example.invalid`, handicap: 12.4, handicapType: "18", handicapSource: "manual", seed: 1, status: "confirmed" },
    })
  ).id;
  session.current = { email: EMAIL, name: `${MARK} secretary`, eventId: f.event, role: "admin", viewRole: "admin" };
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});
beforeEach(async () => {
  await prisma.player.update({ where: { id: f.player }, data: { handicap: 12.4, handicapType: "18", handicapSource: "manual", seed: 1 } });
  await prisma.auditLog.deleteMany({ where: { eventId: f.event } });
});

type Answer = { ok: boolean; error?: string; said?: string; thrown?: string };
/** 15.3 typed over the 12.4 the row shows; what is thrown comes back as `thrown`. Both ways of saying what was seen, so it stands either side of the build. */
const press = (index = 15.3): Promise<Answer> =>
  setPlayerIndex(f.player, {
    index, kind: "18", expectedFrom: 12.4, expectedKind: "18", saw: { handicap: 12.4, handicapType: "18" }, alsoMember: false, reason: "",
  } as unknown as Parameters<typeof setPlayerIndex>[1]).then(
    (said): Answer => said,
    (e: unknown): Answer => ({ ok: false, thrown: e instanceof Error ? e.message : String(e) }),
  );
const entry = () => prisma.player.findUniqueOrThrow({ where: { id: f.player }, select: { handicap: true, handicapType: true } });
const lines = async () => (await prisma.auditLog.findMany({ where: { eventId: f.event, action: { in: LINES } }, select: { action: true } })).map((l) => l.action);
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Another staff press takes the Event row, as every one of them does first. The index is pressed; `then` runs once it is seen waiting. */
async function whileTheTournamentIsHeld(then: (tx: Prisma.TransactionClient, pressed: Promise<Answer>) => Promise<unknown>): Promise<Answer> {
  let pressed: Promise<Answer> = Promise.resolve({ ok: false, thrown: "STAGING: never pressed" });
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${f.event} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      pressed = press();
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i += 1) {
        await wait(25);
        const [{ n }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND ${pid}::int = ANY(pg_blocking_pids(pid))`;
        waiting = n > 0;
      }
      expect(waiting, "STAGING: the index press was never seen waiting for the tournament").toBe(true);
      await then(tx, pressed);
    },
    { maxWait: 5_000, timeout: 30_000 },
  );
  return pressed;
}

describe("the tournament is busy", () => {
  it("IB-1 another press holds the tournament: told it was busy, 12.4 stands, no history line, nothing thrown", async () => {
    // Held for eight seconds at most, or until the press answers: longer than any limit the app gives a wait of this kind.
    const said = await whileTheTournamentIsHeld((_tx, pressed) => Promise.race([pressed, wait(8_000)]));
    expect(said.thrown, "thrown at the screen: the secretary is shown the error page").toBeUndefined();
    expect(said).toMatchObject({ ok: false, error: EVENT_BUSY_REFUSAL });
    expect(await entry(), "told it was not saved, and it was").toEqual({ handicap: 12.4, handicapType: "18" });
    expect(await lines()).toEqual([]);
  });

  it("IB-2 another press holds the tournament and writes that player: neither is thrown out, and the other press is kept", async () => {
    let other = "kept";
    const said = await whileTheTournamentIsHeld((tx) => tx.player.update({ where: { id: f.player }, data: { seed: 7 } })).catch((e: unknown): Answer => {
      other = e instanceof Error ? e.message : String(e);
      return { ok: false, thrown: "the other press was thrown out" };
    });
    expect(other, "the two presses each held what the other wanted, and the draw was thrown out").toBe("kept");
    expect(said.thrown, "the two presses each held what the other wanted, and the index press was thrown at the screen").toBeUndefined();
    expect((await prisma.player.findUniqueOrThrow({ where: { id: f.player } })).seed).toBe(7);
    // Saved after its wait, or told it was busy: both are honest. The figure held says which.
    expect((await entry()).handicap).toBe(said.ok ? 15.3 : 12.4);
  });
});

describe("what the press says", () => {
  it("IB-C CONTROL nobody else about: 15.3 is saved, said by name, and one history line is written", async () => {
    const said = await press();
    expect(said.ok, said.error ?? said.thrown ?? "").toBe(true);
    expect(said.said ?? "").toContain(`Done. ${NAME}'s index is 15.3`);
    expect(await entry()).toEqual({ handicap: 15.3, handicapType: "18" });
    expect(await lines()).toEqual(["Index changed"]);
  });

  it("IB-C CONTROL the same 15.3 sent again after its answer was lost: Saved, and still one history line", async () => {
    await press();
    expect((await press()).ok).toBe(true);
    expect(await lines()).toEqual(["Index changed"]);
  });

  it("IB-3 the same 15.3 sent again after its answer was lost: the answer names the player and the index, never an empty Saved", async () => {
    await press();
    const again = await press();
    expect(again.said ?? "", "she pressed because she was told nothing, and is told nothing again").toContain(`Done. ${NAME}'s index is 15.3`);
  });
});
