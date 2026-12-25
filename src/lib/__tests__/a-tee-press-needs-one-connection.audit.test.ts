import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A TEE PRESS READS EVERYTHING IT ASKS BEHIND ITS LOCK ON ITS OWN CONNECTION (slot 17 of the launch order; QA's row 51, the second
 * half). Hard cases written before the build, by the Test Engineer, not the builder. Real rows.
 *
 * A press that holds the Event lock and then asks the pool for a SECOND connection waits for the pool while everybody who needs that
 * tournament waits for the press: on a busy morning the pool is empty because they are all waiting, and nothing moves until a time
 * limit ends it. On cd327411c one read does this: the rounds rule asked behind the lock (`acrossRoundsRefusalUnderLock`) works out
 * the tournament's status, and `lastScoredAt` (`services/score-day.ts`), called from `tournament-facts.ts`, reads on the shared
 * client and not on the transaction it was given.
 *
 * STAGED: the app is given ONE connection and three seconds to wait for another. A press that keeps to its own connection is Saved;
 * one that asks for a second is thrown out (P2024). The row does not name the read: any other bare read behind the lock is caught.
 *
 *   OC-CONTROL  the staging bites: a bare read inside a transaction on this client fails, one on the transaction does not
 *   OC-SAME     CONTROL, green today: the set asked for is the set held, so the rounds rule is not asked behind the lock
 *   OC-1..3     the tournament's, a flight's and a player's tees changed: Saved. RED today
 *
 *   npx vitest run --config vitest.audit.config.ts a-tee-press-needs-one-connection
 */
type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
/** The app's client, with one connection. The address is the one the suite was given, never written out here or printed. */
vi.mock("@/lib/db", async () => {
  await import("dotenv/config");
  const { PrismaClient: Client } = await import("@prisma/client");
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.searchParams.set("connection_limit", "1");
  url.searchParams.set("pool_timeout", "3");
  return { prisma: new Client({ datasourceUrl: url.toString(), log: [] }) };
});

const { prisma: app } = await import("@/lib/db");
const { setEventDefaultTee, setFlightTee, setPlayerTee } = await import("@/app/actions/courses");

const plain = new PrismaClient();
const MARK = "zz-lastbox-oneconn";
const RUN = randomBytes(4).toString("hex");
const EMAIL = `${MARK}-sec-${RUN}@example.invalid`;
const FOURS = new Array<number>(18).fill(4);
const f = { event: "", flight: "", dan: "", white: "", blue: "" };

async function scrub() {
  await plain.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.course.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const user = await plain.user.create({ data: { email: EMAIL, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  const org = (await plain.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  const course = (
    await plain.course.create({
      data: { organizationId: org, name: `${MARK} links`, city: "", pars: JSON.stringify(FOURS), strokeIndex: JSON.stringify(FOURS.map((_, i) => i + 1)), yards: JSON.stringify(FOURS.map(() => 380)) },
    })
  ).id;
  f.white = (await plain.tee.create({ data: { courseId: course, name: "White", gender: "any", courseRating: 70.1, slopeRating: 125, par: 72, position: 0 } })).id;
  f.blue = (await plain.tee.create({ data: { courseId: course, name: "Blue", gender: "any", courseRating: 73.5, slopeRating: 139, par: 72, position: 1 } })).id;
  f.event = (
    await plain.event.create({
      data: {
        organizationId: org, name: `${MARK} medal ${RUN}`, status: "live", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), courseId: course,
      },
    })
  ).id;
  await plain.eventCourse.create({ data: { eventId: f.event, courseId: course } });
  await plain.stage.create({
    data: { eventId: f.event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  f.flight = (await plain.group.create({ data: { eventId: f.event, name: `${MARK} Flight B`, position: 0 } })).id;
  f.dan = (
    await plain.player.create({
      data: { eventId: f.event, name: `${MARK} Dan`, email: `${MARK}-dan-${RUN}@example.invalid`, seed: 1, status: "confirmed", handicap: 12.4, groupId: f.flight },
    })
  ).id;
  await plain.account.create({ data: { eventId: f.event, email: EMAIL, name: `${MARK} secretary`, role: "admin" } });
  session.current = { email: EMAIL, name: `${MARK} secretary`, eventId: f.event, role: "admin", viewRole: "admin" };
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await app.$disconnect();
    await plain.$disconnect();
  }
});
beforeEach(async () => {
  await plain.event.update({ where: { id: f.event }, data: { defaultTeeId: f.white, defaultTeeKept: false, teePolicy: "own" } });
  await plain.group.update({ where: { id: f.flight }, data: { teeId: f.white } });
  await plain.player.update({ where: { id: f.dan }, data: { teeId: f.white } });
});

/** The press's answer, or what it threw, in words: a raw throw is what the person's screen is given today. */
const answered = async (press: () => Promise<{ ok: boolean; error?: string }>): Promise<string> => {
  try {
    const said = await press();
    return said.ok ? "Saved" : `refused: ${said.error ?? ""}`;
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    return `thrown ${code}`.trim();
  }
};

describe("the staging", () => {
  it("OC-CONTROL with one connection, a bare read inside a transaction is thrown out, and one on the transaction is answered", async () => {
    const onIt = await app.$transaction(async (tx) => (await tx.event.findUnique({ where: { id: f.event }, select: { id: true } }))?.id ?? "");
    expect(onIt).toBe(f.event);
    const beside = app.$transaction(
      async (tx) => {
        await tx.event.findUnique({ where: { id: f.event }, select: { id: true } });
        return app.event.count({ where: { id: f.event } });
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
    await expect(beside, "the staging does not bite: a second connection was found").rejects.toThrow();
  });

  it("OC-SAME CONTROL the set asked for is the set held: all three doors answer Saved on one connection", async () => {
    expect(await answered(() => setEventDefaultTee(f.white))).toBe("Saved");
    expect(await answered(() => setFlightTee(f.flight, f.white))).toBe("Saved");
    expect(await answered(() => setPlayerTee(f.dan, f.white))).toBe("Saved");
  });
});

describe("a set changed on one connection", () => {
  it("OC-1 the tournament's tees, White to Blue: Saved", async () => {
    expect(await answered(() => setEventDefaultTee(f.blue)), "a read behind the lock asked the pool for a second connection").toBe("Saved");
    expect((await plain.event.findUniqueOrThrow({ where: { id: f.event } })).defaultTeeId).toBe(f.blue);
  });
  it("OC-2 a flight's tees, White to Blue: Saved", async () => {
    expect(await answered(() => setFlightTee(f.flight, f.blue)), "a read behind the lock asked the pool for a second connection").toBe("Saved");
    expect((await plain.group.findUniqueOrThrow({ where: { id: f.flight } })).teeId).toBe(f.blue);
  });
  it("OC-3 a player's own tees, White to Blue: Saved", async () => {
    expect(await answered(() => setPlayerTee(f.dan, f.blue)), "a read behind the lock asked the pool for a second connection").toBe("Saved");
    expect((await plain.player.findUniqueOrThrow({ where: { id: f.dan } })).teeId).toBe(f.blue);
  });
});
