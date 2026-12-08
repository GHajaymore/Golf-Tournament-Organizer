import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

/**
 * LAUNCH REFUSES A FIELD ON TEES NOBODY CHOSE (GP-2 interim, 8 Dec 2026), at the SERVER DOORS, against real rows.
 *
 * The Golf Pro's trace: an event created on the shortest path links the home course and writes no tee; launch said
 * nothing; every man was then priced off the first rated set BY POSITION — real numbers off a set nobody named, frozen
 * at the first card. A Course Handicap is worked from the tees PLAYED (Rules of Handicapping 6.1).
 *
 *   both doors   `launchTournament()` and `setEventStatus("live")` refuse in one sentence, nothing is written, and the
 *                dashboard's launch press says the same words with its way out to Tournament details
 *   chosen       the tournament's tees chosen (White): launch goes through, and the field is priced off White —
 *                2.0 plays 1 and 18.0 plays 19, worked from the Rule here, where Blue by position gave 4 and 23
 *   flights      a flight on its own set resolves its players; a woman plays the ladies' set; only the rest are counted
 *
 * Throwaway club `zz-gp2-tees`, invented names, `@example.invalid`, deleted before and in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/launch-refuses-unchosen-tees.audit.test.ts
 */
import { createSession, setActiveEvent } from "@/lib/auth";
import { launchTournament, setEventStatus } from "@/app/actions/tournament";
import { setupRailFor, tournamentStatusNow } from "@/lib/services/tournament-status";
import { handicapsForRound } from "@/lib/services/handicaps";

const prisma = new PrismaClient();
const TAG = "zz-gp2-tees";
const PARS = JSON.stringify(new Array(18).fill(4));
const SI = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));

/** Rule 6.1 in whole 1130ths of a stroke (index in tenths), rounded once, a half up: a route the code does not take. */
const ruleOf = (tenths: number, t: { courseRating: number; slopeRating: number; par: number }) =>
  Math.floor((2 * (tenths * t.slopeRating + (Math.round(t.courseRating * 10) - t.par * 10) * 113) + 1130) / 2260);
const BLUE = { name: "Blue", courseRating: 73.5, slopeRating: 135, par: 72 };
const WHITE = { name: "White", courseRating: 71.0, slopeRating: 128, par: 72 };
const RED = { name: "Red", gender: "F", courseRating: 70.2, slopeRating: 121, par: 72 };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

let orgId = "";
let userId = "";

/** A dated net medal at a two-set course (Blue first by position), four men entered, no tees chosen anywhere. */
async function medal(name: string) {
  const course = await prisma.course.create({
    data: { organizationId: orgId, name: `${TAG} ${name} links`, city: "", pars: PARS, yards: JSON.stringify(new Array(18).fill(400)), strokeIndex: SI },
    select: { id: true },
  });
  const blue = await prisma.tee.create({ data: { courseId: course.id, ...BLUE, position: 0 }, select: { id: true } });
  const white = await prisma.tee.create({ data: { courseId: course.id, ...WHITE, position: 1 }, select: { id: true } });
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${name}`,
      organizationId: orgId,
      status: "draft",
      format: "stroke",
      dates: "14 Nov 2026",
      startOn: "2026-11-14",
      course: `${TAG} ${name} links`,
      courseId: course.id,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}`,
    },
    select: { id: true },
  });
  await prisma.eventCourse.create({ data: { eventId: ev.id, courseId: course.id } });
  await prisma.stage.create({
    data: { eventId: ev.id, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net" },
  });
  const players: string[] = [];
  for (const [n, handicap] of [2.0, 18.0, 9.4, 27.3].entries()) {
    const p = await prisma.player.create({
      data: { eventId: ev.id, name: `${TAG} golfer ${n + 1}`, email: `${TAG}-${name}-${n + 1}@example.invalid`, status: "confirmed", handicap, gender: "M", seed: n + 1 },
      select: { id: true },
    });
    players.push(p.id);
  }
  await prisma.account.create({ data: { eventId: ev.id, name: `${TAG} Secretary`, email: `${TAG}-secretary@example.invalid`, role: "admin" } });
  return { eventId: ev.id, courseId: course.id, blue: blue.id, white: white.id, players };
}

const statusOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).status;
const refusalWords = (players: number) =>
  `${players === 1 ? "1 player has" : `${players} players have`} no tees chosen for Round 1, so there is no Course Handicap to give them: handicaps are worked from the tees played. Choose the tees on Tournament details, then launch.`;

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  userId = (
    await prisma.user.create({
      data: { email: `${TAG}-secretary@example.invalid`, name: `${TAG} Secretary`, password: "x:unusable", emailVerifiedAt: new Date() },
      select: { id: true },
    })
  ).id;
  await createSession(userId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("launch refuses a field on tees nobody chose (GP-2 interim)", () => {
  it("refuses at both server doors, in the dialog's words, and writes nothing", async () => {
    const { eventId } = await medal("refused");
    await setActiveEvent(eventId);
    const before = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true, launchedAt: true, updatedAt: true } });

    expect(await launchTournament()).toEqual({ ok: false, error: refusalWords(4) });
    expect(await setEventStatus("live")).toEqual({ ok: false, error: refusalWords(4) });
    const after = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true, launchedAt: true, updatedAt: true } });
    expect(after).toEqual(before);
    expect(await prisma.auditLog.count({ where: { eventId, action: "tournament-launched" } })).toBe(0);

    // The screen says the same words, and its way out is the screen the tees are chosen on.
    expect((await setupRailFor(eventId))!.launch.refusal).toBe(refusalWords(4));
    const press = (await tournamentStatusNow(eventId))!.status.nextAction!;
    expect(press.kind).toBe("launch");
    expect(press.enabled).toBe(false);
    expect(press.wayOut).toEqual({ says: "Choose the tees on Tournament details", href: "/event" });
  });

  it("launches once the tournament's tees are chosen, and prices the field off them by Rule 6.1", async () => {
    const { eventId, white } = await medal("chosen");
    await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: white } });
    await setActiveEvent(eventId);
    expect((await setupRailFor(eventId))!.launch.refusal).toBeNull();
    expect(await launchTournament()).toEqual({ ok: true });
    expect(await statusOf(eventId)).toBe("live");

    const rows = await handicapsForRound(eventId, 18, white);
    const byIndex = new Map(rows.map((r) => [r.index, r]));
    for (const index of [2.0, 18.0, 9.4, 27.3]) {
      const row = byIndex.get(index)!;
      expect(row.teeName, `${index} on its tees`).toBe("White");
      expect(row.courseHandicap, `${index} off White`).toBe(ruleOf(Math.round(index * 10), WHITE));
    }
    // The Golf Pro's figures: White's 1 and 19, never Blue's 4 and 23.
    expect(byIndex.get(2.0)!.courseHandicap).toBe(1);
    expect(byIndex.get(18.0)!.courseHandicap).toBe(19);
    expect(ruleOf(20, BLUE)).toBe(4);
    expect(ruleOf(180, BLUE)).toBe(23);
  });

  it("counts only who has no set: a flight on its own tees and a woman on the ladies' set resolve", async () => {
    const { eventId, courseId, blue, players } = await medal("flights");
    await prisma.tee.create({ data: { courseId, ...RED, position: 2 } });
    await prisma.event.update({ where: { id: eventId }, data: { teePolicy: "flight" } });
    const flight = await prisma.group.create({ data: { eventId, name: `${TAG} A`, position: 0, teeId: blue }, select: { id: true } });
    await prisma.player.update({ where: { id: players[0] }, data: { groupId: flight.id } });
    await prisma.player.update({ where: { id: players[1] }, data: { gender: "F" } });
    await setActiveEvent(eventId);

    // Golfers 3 and 4: no flight's set, not a woman, no tournament set.
    expect(await launchTournament()).toEqual({ ok: false, error: refusalWords(2) });
    expect(await statusOf(eventId)).toBe("draft");

    // CONTROL: the two put on the flight, and nobody is left without a set.
    await prisma.player.updateMany({ where: { id: { in: players.slice(2) } }, data: { groupId: flight.id } });
    expect((await setupRailFor(eventId))!.launch.refusal).toBeNull();
  });
});
