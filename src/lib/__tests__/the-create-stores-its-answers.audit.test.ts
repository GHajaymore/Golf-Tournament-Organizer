import "dotenv/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE ONE CREATE STORES WHAT "SET FOR YOU" SAYS (RD-05, 14 Dec 2026), through the real action and real rows.
 *
 *   tees       the course's standing set is the event's own copy, on the policy "own"; kept as the standard only when asked;
 *              another club's set, or a women-only one, sent by hand is refused and NO event is made
 *   closing    the day before the first day, or the day itself once that has gone, in the CLUB's day: the clock is held at
 *              10:30 UTC on 4 Dec 2026, which is already the 5th at this club (UTC+14)
 *   knockout   one net match-play bracket
 *   a failed "keep" never turns a made event into an error
 *
 * Rows are this file's own, under its mark, deleted in a `finally` (Hard rule 1).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-create-stores-its-answers.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-std-tees-stored";
const EMAIL = `${TAG}@example.invalid`;
const session = { email: EMAIL, name: `${TAG} Rowan`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
const keep = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, renewSession: async () => false, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/standing-tees", async (original) => {
  const real = await original<typeof import("@/lib/services/standing-tees")>();
  return {
    ...real,
    keepStandingTees: async (...args: Parameters<typeof real.keepStandingTees>) => {
      if (keep.fails) throw new Error("the database went away");
      return real.keepStandingTees(...args);
    },
  };
});
const { createEventFromAnswers } = await import("@/app/actions/tournament");

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
const at = { org: "", course: "", blue: "", white: "", red: "", theirs: "" };

async function scrub() {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.updateMany({ where: { id: { in: orgs } }, data: { defaultCourseId: null } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

async function courseOf(organizationId: string, name: string) {
  const course = await prisma.course.create({
    data: { organizationId, name: `${TAG} ${name}`, pars: JSON.stringify(PARS), yards: JSON.stringify(PARS.map(() => 400)), strokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)) },
  });
  const tee = async (teeName: string, gender: string, courseRating: number, slopeRating: number, position: number) =>
    (await prisma.tee.create({ data: { courseId: course.id, name: teeName, gender, courseRating, slopeRating, par: 72, position } })).id;
  // Blue is first on the card: what a guess would take.
  const blue = await tee("Blue", "men", 73.5, 135, 0);
  const white = await tee("White", "men", 71.4, 128, 1);
  const red = await tee("Red", "women", 70.4, 119, 2);
  return { course: course.id, blue, white, red };
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-04T10:30:00Z") });
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name } });
  session.userId = user.id;
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", country: "US", timeZone: "Pacific/Kiritimati" } });
  await prisma.subscription.create({ data: { organizationId: org.id, plan: "society", planTermsApply: false } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
  Object.assign(at, { org: org.id }, await courseOf(org.id, "Larchmere"));
  await prisma.organization.update({ where: { id: org.id }, data: { defaultCourseId: at.course } });
  const other = await prisma.organization.create({ data: { name: `${TAG} other club`, kind: "club", country: "US" } });
  at.theirs = (await courseOf(other.id, "Hollins")).white;
});
afterEach(async () => {
  keep.fails = false;
  await prisma.course.update({ where: { id: at.course }, data: { standingTeeId: null } });
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    vi.useRealTimers();
    await prisma.$disconnect();
  }
});

const create = (name: string, over: Record<string, unknown> = {}) =>
  createEventFromAnswers({ create: { kind: "tournament", firstDay: "2026-12-12", days: 1, where: "one", name: `${TAG} ${name}`, ...over }, organizationId: at.org });
const made = (name: string) => prisma.event.findFirstOrThrow({ where: { name: `${TAG} ${name}` }, include: { stages: true } });
const standing = async () => (await prisma.course.findUniqueOrThrow({ where: { id: at.course } })).standingTeeId;

describe("what the create stores", () => {
  it("the course's standing set is the event's own, on its own policy, and entries close the day before", async () => {
    await prisma.course.update({ where: { id: at.course }, data: { standingTeeId: at.white } });
    expect(await create("standard")).toMatchObject({ ok: true });
    expect(await made("standard")).toMatchObject({ defaultTeeId: at.white, teePolicy: "own", courseId: at.course, regDeadline: "2026-12-11" });
  });

  it("a club that has not said is given no set, never the first on the card", async () => {
    expect(await create("not said")).toMatchObject({ ok: true });
    expect((await made("not said")).defaultTeeId).toBeNull();
  });

  it("an event on the club's today closes that day: the club is on the 5th while the server is on the 4th", async () => {
    expect(await create("today", { firstDay: "2026-12-05" })).toMatchObject({ ok: true });
    expect((await made("today")).regDeadline).toBe("2026-12-05");
  });

  it("a knockout is one net match-play bracket", async () => {
    expect(await create("knockout", { shape: "knockout" })).toMatchObject({ ok: true });
    const ev = await made("knockout");
    expect(ev).toMatchObject({ shape: "knockout", bracketMode: "single", teePolicy: "own" });
    expect(ev.stages.map((s) => [s.type, s.format, s.scoringBasis])).toEqual([["Bracket Stage", "Match Play", "net"]]);
  });

  it("a set for this event alone leaves the standard as it was; kept only where that was asked", async () => {
    expect(await create("once", { teeId: at.blue })).toMatchObject({ ok: true });
    expect((await made("once")).defaultTeeId).toBe(at.blue);
    expect(await standing()).toBeNull();
    expect(await create("kept", { teeId: at.white, keepTees: true })).toMatchObject({ ok: true });
    expect((await made("kept")).defaultTeeId).toBe(at.white);
    expect(await standing()).toBe(at.white);
  });

  it("another club's set is refused in words, and no event is made", async () => {
    const before = await prisma.event.count({ where: { organizationId: at.org } });
    const res = await create("stolen", { teeId: at.theirs, keepTees: true });
    expect(res).toMatchObject({ ok: false, at: "tees", error: "Those tees are no longer on this course. Choose the tees." });
    expect(await prisma.event.count({ where: { organizationId: at.org } })).toBe(before);
    expect(await standing()).toBeNull();
  });

  it("a women-only set sent by hand is refused on the Tees line: no event is made, and the standard stays as it was", async () => {
    await prisma.course.update({ where: { id: at.course }, data: { standingTeeId: at.white } });
    const before = await prisma.event.count({ where: { organizationId: at.org } });
    const res = await create("women only", { teeId: at.red, keepTees: true });
    expect(res).toMatchObject({ ok: false, at: "tees" });
    expect(res.error).toMatch(/rated for women only/);
    expect(await prisma.event.count({ where: { organizationId: at.org } })).toBe(before);
    expect(await standing()).toBe(at.white);
  });

  it("a standard that cannot be kept is logged, and the event is still made, with its own tees", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      keep.fails = true;
      expect(await create("keep fails", { teeId: at.white, keepTees: true })).toMatchObject({ ok: true });
      expect(log.mock.calls.flat().join(" ")).toContain("the standing tees were not kept");
    } finally {
      log.mockRestore();
    }
    expect((await made("keep fails")).defaultTeeId).toBe(at.white);
    expect(await standing()).toBeNull();
  });
});
