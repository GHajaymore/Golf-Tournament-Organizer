import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * NO EVENT IS PUBLISHED ON TEES NOBODY CHOSE (RD-39), AT EVERY SERVER DOOR, AGAINST REAL ROWS.
 *
 * The Golf Pro's trace: an event made on the shortest path names its course and no tees, and every man was then priced off
 * the first rated set BY POSITION, frozen at his first card. A Course Handicap is worked from the tees PLAYED (Rules of
 * Handicapping 6.1). The pure cases are worked in `domain/__tests__/tees-owed.test.ts`; this proves the rows reach it.
 *
 *   the doors      `publishToPlayers` and `setEventStatus("live")` refuse in one sentence and write nothing, and the launch
 *                  box and the button under it say the same words with the way to choose
 *   the choosing   `setEventDefaultTee` and, for a round at another course, `setStageCourse`: the same press then goes
 *                  through, and the field is priced off the set chosen
 *   not a medal    a knockout and a team cup go through the same gate
 *   side games     a gross round with a net skins pot or a low net to play for is priced off a handicap, so it asks too
 *   never blocks   (ruling H16.6) a gross round, no course, a course with no tees, one with none rated, one set on the card
 *   by player      flight tees and a player's own answer for their players; a woman plays the women's set on the card
 *   after a card   a round played keeps its tees; the next one is asked for on itself
 *   published      an event already published is asked nothing
 *
 * Throwaway club `zz-audit-teesowed`, invented names, `@example.invalid`, deleted before and in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/publish-needs-tees.audit.test.ts
 */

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
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { publishToPlayers, setEventStatus } from "@/app/actions/tournament";
import { setEventDefaultTee, setStageCourse } from "@/app/actions/courses";
import { setupRailFor, tournamentStatusNow } from "@/lib/services/tournament-status";
import { handicapsForRound } from "@/lib/services/handicaps";
import { clubToday } from "@/lib/domain/club-clock";

const prisma = new PrismaClient();
const TAG = "zz-audit-teesowed";
const ZONE = "UTC";
const EMAIL = `${TAG}.organizer@example.invalid`;
const CHOOSE = "Choose the tees first. Handicaps are worked from the tees played.";
const FOUR = [2.0, 18.0, 9.4, 27.3];

type Set = { name: string; courseRating: number; slopeRating: number; gender?: string };
// Blue is FIRST on the card: a rule that took the first rated set would price the field off it and refuse nothing.
const BLUE: Set = { name: "Blue", courseRating: 73.5, slopeRating: 135 };
const WHITE: Set = { name: "White", courseRating: 71.0, slopeRating: 128 };
const RED: Set = { name: "Red", courseRating: 70.2, slopeRating: 121, gender: "women" };

let orgId = "";
let userId = "";
let n = 0;

const clubDayFrom = (d: number) => {
  const [y, m, day] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + d, 12)).toISOString().slice(0, 10);
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A course with a whole card and the sets given, in the card's order. */
async function courseWith(sets: Set[]) {
  n += 1;
  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG} Links ${n}`,
      city: "",
      pars: JSON.stringify(new Array(18).fill(4)),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true, name: true },
  });
  const tees: Record<string, string> = {};
  for (const [position, t] of sets.entries()) {
    tees[t.name] = (await prisma.tee.create({ data: { courseId: course.id, gender: "any", par: 72, position, ...t }, select: { id: true } })).id;
  }
  return { ...course, tees };
}

interface Options {
  sets?: Set[];
  noCourse?: boolean;
  basis?: string;
  rounds?: number;
  gender?: string;
  type?: string;
  format?: string;
}

/** A dated net medal (or the round type given) with four confirmed players and nobody's tees chosen: ready to publish but for them. */
async function medal({ sets = [BLUE, WHITE], noCourse = false, basis = "net", rounds = 1, gender = "M", type = "Stroke Play Round", format = "Stroke Play" }: Options = {}) {
  const course = noCourse ? null : await courseWith(sets);
  n += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} Medal ${n}`,
      dates: "Soon",
      startOn: clubDayFrom(7),
      endOn: clubDayFrom(6 + rounds),
      course: course?.name ?? `${TAG} typed card`,
      courseId: course?.id ?? null,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${Date.now()}-${n}`,
      status: "draft",
      moneyMode: "none",
      // With no course named, the card the club typed: the round can be scored, and there is no set to choose.
      ...(course
        ? {}
        : {
            customPars: JSON.stringify(new Array(18).fill(4)),
            customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
            customYards: JSON.stringify(new Array(18).fill(400)),
          }),
    },
    select: { id: true },
  });
  if (course) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: `${TAG} Organizer`, role: "admin" } });
  const stages: string[] = [];
  for (let position = 0; position < rounds; position++) {
    stages.push(
      (
        await prisma.stage.create({
          data: { eventId: event.id, position, type, format, holes: 18, scoringBasis: basis, playedOn: clubDayFrom(7 + position) },
          select: { id: true },
        })
      ).id,
    );
  }
  const players: string[] = [];
  for (const [i, handicap] of FOUR.entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} Golfer ${i + 1}`, email: `${TAG}.${n}.${i + 1}@example.invalid`, handicap, handicapSource: "manual", gender, seed: i + 1, status: "confirmed" },
      select: { id: true },
    });
    players.push(p.id);
  }
  await setActiveEvent(event.id);
  return { eventId: event.id, stages, players, tees: course?.tees ?? {} };
}

const stands = async (eventId: string) => ({
  event: await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true, launchedAt: true, updatedAt: true } }),
  lines: await prisma.auditLog.count({ where: { eventId } }),
});
const statusOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true } })).status;

/** Every door at once: what each says, and that none of them wrote anything. */
async function everyDoorRefuses(eventId: string, words: string, wayOut: { says: string; href: string }) {
  const before = await stands(eventId);
  expect(await publishToPlayers(eventId), "Publish to players").toMatchObject({ ok: false, error: words });
  expect(await setEventStatus(eventId, "live"), "the status door").toMatchObject({ ok: false, error: words });
  expect((await setupRailFor(eventId))!.launch.refusal, "the launch box").toBe(words);
  const { status } = (await tournamentStatusNow(eventId))!;
  expect(status.refusals.launch, "the machine").toBe(words);
  expect(status.nextAction, "the button").toMatchObject({ kind: "launch", enabled: false, disabledBecause: words, wayOut });
  expect(await stands(eventId), "a refused press wrote something").toEqual(before);
}

async function publishes(eventId: string) {
  expect((await setupRailFor(eventId))!.launch.refusal).toBeNull();
  const res = await publishToPlayers(eventId);
  expect(res, res.error).toMatchObject({ ok: true });
  expect(await statusOf(eventId)).toBe("live");
}

const ON_EVENT = { says: "Choose tees on Event details", href: "/event#default-tee" };

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE }, select: { id: true } })).id;
  userId = (await prisma.user.create({ data: { email: EMAIL, name: `${TAG} Organizer`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } })).id;
});
beforeEach(async () => {
  jar.clear();
  await createSession(userId);
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("an event with a choice of tees and none chosen is not published", () => {
  it("every door refuses in the same words and writes nothing; the tees chosen, the same press goes through, priced off them", async () => {
    const m = await medal();
    await everyDoorRefuses(m.eventId, CHOOSE, ON_EVENT);

    expect(await setEventDefaultTee(m.tees.White)).toEqual({ ok: true });
    // CONTROL: the status door now refuses for its own reason, not for tees.
    expect((await setEventStatus(m.eventId, "live")).error).toContain("Publish to players");
    await publishes(m.eventId);

    // Rule 6.1 by hand. White: 2.0 x 128/113 - 1 = 1.27, so 1; 18.0 x 128/113 - 1 = 19.39, so 19.
    // Blue, first on the card, would have given 2.0 x 135/113 + 1.5 = 3.89, so 4, and 23.
    const rows = await handicapsForRound(m.eventId, 18, m.tees.White, { stage: null });
    const of = (index: number) => rows.find((r) => r.index === index)!;
    expect([of(2.0).teeName, of(2.0).courseHandicap, of(18.0).courseHandicap]).toEqual(["White", 1, 19]);
  });

  it("the round's own set answers it as well as the event's", async () => {
    const m = await medal();
    await prisma.stage.update({ where: { id: m.stages[0] }, data: { teeId: m.tees.White } });
    await publishes(m.eventId);
  });

  it("an event already published is asked nothing, and is still live", async () => {
    const m = await medal();
    await prisma.event.update({ where: { id: m.eventId }, data: { status: "live", launchedAt: new Date() } });
    const { status } = (await tournamentStatusNow(m.eventId))!;
    expect(status.step).not.toBe("setting-up");
    expect(status.refusals.play).toBeNull();
    expect(JSON.stringify(status.nextAction)).not.toContain("tees");
  });
});

describe("a knockout and a team cup go through the same gate", () => {
  it("a net knockout: refused until the tees are chosen, then published", async () => {
    const m = await medal({ type: "Bracket Stage", format: "Match Play" });
    await everyDoorRefuses(m.eventId, CHOOSE, ON_EVENT);
    expect(await setEventDefaultTee(m.tees.White)).toEqual({ ok: true });
    await publishes(m.eventId);
  });

  it("a team cup, its two teams named and its session paired: refused until the tees are chosen, then published", async () => {
    const m = await medal({ type: "Team Session", format: "Match Play" });
    const [oaks, elms] = await Promise.all(
      ["Oaks", "Elms"].map((name, position) => prisma.group.create({ data: { eventId: m.eventId, name: `${TAG} ${name}`, position }, select: { id: true } })),
    );
    await prisma.player.updateMany({ where: { id: { in: m.players.slice(0, 2) } }, data: { groupId: oaks.id } });
    await prisma.player.updateMany({ where: { id: { in: m.players.slice(2) } }, data: { groupId: elms.id } });
    const carrier = await prisma.group.create({ data: { eventId: m.eventId, name: "Match Play — cup session", position: 2, stageId: m.stages[0], isCarrier: true } });
    await prisma.match.create({ data: { eventId: m.eventId, stageId: m.stages[0], groupId: carrier.id, round: 1, playerAId: m.players[0], playerBId: m.players[2] } });
    await everyDoorRefuses(m.eventId, CHOOSE, ON_EVENT);
    expect(await setEventDefaultTee(m.tees.White)).toEqual({ ok: true });
    await publishes(m.eventId);
  });
});

describe("a gross medal with a side game on it", () => {
  const pot = (m: { eventId: string; stages: string[] }, net: boolean, stake: { buyInCents?: number; stakeNote?: string }) =>
    prisma.skinsPot.create({ data: { eventId: m.eventId, stageId: m.stages[0], net, ...stake } });
  const game = (m: { eventId: string; stages: string[] }, kind: string, stake: { buyInCents?: number; stakeNote?: string }) =>
    prisma.sideGame.create({ data: { eventId: m.eventId, stageId: m.stages[0], kind, ...stake } });

  it.each([
    ["a net skins pot for money", (m) => pot(m, true, { buyInCents: 500 })],
    ["a net skins pot for a pint", (m) => pot(m, true, { stakeNote: "a pint" })],
    ["a low net for money", (m) => game(m, "low-net", { buyInCents: 500 })],
  ] as [string, (m: { eventId: string; stages: string[] }) => Promise<unknown>][])("%s: a handicap is used, so every door refuses until the tees are chosen", async (_name, start) => {
    const m = await medal({ basis: "gross" });
    await start(m);
    await everyDoorRefuses(m.eventId, CHOOSE, ON_EVENT);
    expect(await setEventDefaultTee(m.tees.White)).toEqual({ ok: true });
    await publishes(m.eventId);
  });

  it.each([
    ["a gross skins pot", (m) => pot(m, false, { buyInCents: 500 })],
    ["a low gross", (m) => game(m, "low-gross", { buyInCents: 500 })],
    ["a net pot with nothing to play for", (m) => pot(m, true, {})],
  ] as [string, (m: { eventId: string; stages: string[] }) => Promise<unknown>][])("%s: no handicap is used, so it publishes", async (_name, start) => {
    const m = await medal({ basis: "gross" });
    await start(m);
    await publishes(m.eventId);
  });
});

describe("nothing to choose never stops it (H16.6)", () => {
  it.each([
    ["a gross round", { basis: "gross" }],
    ["no course named, the card typed", { noCourse: true }],
    ["a course with no tees", { sets: [] }],
    ["a course with none rated", { sets: [BLUE, WHITE].map((t) => ({ ...t, courseRating: 0, slopeRating: 0 })) }],
    ["one set on the card", { sets: [WHITE] }],
    ["one men's set and the women's", { sets: [WHITE, RED] }],
  ] as [string, Options][])("%s", async (_name, options) => {
    const m = await medal(options);
    await publishes(m.eventId);
  });
});

describe("who each player's tees come from", () => {
  it("flights on their own tees: refused while one flight has none, published when every flight has its set", async () => {
    const m = await medal();
    await prisma.event.update({ where: { id: m.eventId }, data: { teePolicy: "flight" } });
    const a = await prisma.group.create({ data: { eventId: m.eventId, name: `${TAG} A`, position: 0, teeId: m.tees.Blue }, select: { id: true } });
    const b = await prisma.group.create({ data: { eventId: m.eventId, name: `${TAG} B`, position: 1 }, select: { id: true } });
    await prisma.player.updateMany({ where: { id: { in: m.players.slice(0, 2) } }, data: { groupId: a.id } });
    await prisma.player.updateMany({ where: { id: { in: m.players.slice(2) } }, data: { groupId: b.id } });
    await everyDoorRefuses(m.eventId, CHOOSE, ON_EVENT);
    await prisma.group.update({ where: { id: b.id }, data: { teeId: m.tees.White } });
    await publishes(m.eventId);
  });

  it("one player's own tees answer for him and nobody else", async () => {
    const m = await medal();
    await prisma.player.update({ where: { id: m.players[0] }, data: { teeId: m.tees.White } });
    await everyDoorRefuses(m.eventId, CHOOSE, ON_EVENT);
    await prisma.player.updateMany({ where: { id: { in: m.players } }, data: { teeId: m.tees.White } });
    await publishes(m.eventId);
  });

  it("a field of women plays the women's set on the card; one man among them, and it is asked", async () => {
    const m = await medal({ sets: [BLUE, WHITE, RED], gender: "F" });
    expect((await setupRailFor(m.eventId))!.launch.refusal).toBeNull();
    await prisma.player.update({ where: { id: m.players[0] }, data: { gender: "M" } });
    await everyDoorRefuses(m.eventId, CHOOSE, ON_EVENT);
    await prisma.player.update({ where: { id: m.players[0] }, data: { gender: "F" } });
    await publishes(m.eventId);
  });
});

describe("a round that needs tees of its own", () => {
  it("at a second course the event's set does not count: that round is named, and choosing it there publishes", async () => {
    const m = await medal({ rounds: 2 });
    const away = await courseWith([{ ...BLUE, name: "Yellow" }, { ...WHITE, name: "Black" }]);
    expect(await setEventDefaultTee(m.tees.White)).toEqual({ ok: true });
    expect(await setStageCourse(m.stages[1], away.id, undefined, true)).toEqual({ ok: true });
    await everyDoorRefuses(m.eventId, "Choose the tees for Round 2 first. Handicaps are worked from the tees played.", {
      says: "Choose Round 2’s tees on Rounds & formats",
      href: `/stages?round=${m.stages[1]}`,
    });
    expect(await setStageCourse(m.stages[1], away.id, undefined, true, away.tees.Black)).toEqual({ ok: true });
    await publishes(m.eventId);
  });

  it("a round played before publishing keeps its tees and is not asked for; the next one is, on itself", async () => {
    const m = await medal({ rounds: 2 });
    await prisma.scorecard.create({
      data: { eventId: m.eventId, stageId: m.stages[0], playerId: m.players[0], strokes: JSON.stringify(new Array(18).fill(4)) },
    });
    const refusal = (await setupRailFor(m.eventId))!.launch.refusal;
    expect(refusal).toBe("Choose the tees for Round 2 first. Handicaps are worked from the tees played.");
    await prisma.stage.update({ where: { id: m.stages[1] }, data: { teeId: m.tees.White } });
    expect((await setupRailFor(m.eventId))!.launch.refusal).toBeNull();
  });
});
