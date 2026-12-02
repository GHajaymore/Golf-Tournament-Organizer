import "dotenv/config";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE EVENT'S "WHO KEEPS THE CARD" MOVES ONLY THE ROUNDS THAT FOLLOWED IT (redesign R4b-2), against real rows.
 *
 * `setEventScoreKeeping` writes the event's answer (what a NEW round starts with) and, in one transaction, each round
 * that still held the event's previous answer and has no result. A round set apart, and a round with a card, keep
 * their own. Three rounds, all starting "group": Round 2 is set apart as "organizer"; Round 3 has a card.
 *
 *   press "each"   Round 1 -> each (followed, nothing played)   Round 2 stays organizer   Round 3 stays group (a card)
 *   a round added afterwards starts "each" (the event's answer), never the bare shape default.
 *   a value the app does not know is refused and writes nothing.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-event-tile-moves-only-rounds-that-followed.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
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

import { createSession, setActiveEvent } from "@/lib/auth";
import { addStage, setEventScoreKeeping } from "@/app/actions/tournament";
import { isRoundException } from "@/lib/domain/round-scoring";

const prisma = new PrismaClient();
const TAG = "zz-r4b2";
const lower = TAG.toLowerCase();

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: lower } } });
}
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

async function build(name: string, eventKeeping: string) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name} club`, kind: "club" }, select: { id: true } });
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${name}`, organizationId: org.id, status: "live", format: "stroke", scoreKeeping: eventKeeping,
      dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${name}-share`,
    },
    select: { id: true },
  });
  const base = { eventId: ev.id, type: "Stroke Play Round", format: "Stroke Play", holes: 18, endCheck: "on" };
  const stages = [
    (await prisma.stage.create({ data: { ...base, position: 0, description: "Round 1", scoreKeeping: "group" }, select: { id: true } })).id,
    (await prisma.stage.create({ data: { ...base, position: 1, description: "Round 2", scoreKeeping: "organizer" }, select: { id: true } })).id,
    (await prisma.stage.create({ data: { ...base, position: 2, description: "Round 3", scoreKeeping: "group" }, select: { id: true } })).id,
  ];
  const player = await prisma.player.create({
    data: { eventId: ev.id, name: `${TAG} ${name} a`, email: `${lower}-${name}-a@example.invalid`, seed: 1, status: "confirmed", handicap: 0 },
    select: { id: true },
  });
  // Round 3 has a card: a hole is a result.
  await prisma.scorecard.create({
    data: { eventId: ev.id, stageId: stages[2], playerId: player.id, strokes: JSON.stringify([4, ...new Array(17).fill(null)]), status: "draft" },
  });
  const email = `${lower}-${name}-admin@example.invalid`;
  const admin = (await prisma.user.create({ data: { email, name: `${TAG} admin`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } })).id;
  await prisma.account.create({ data: { eventId: ev.id, name: `${TAG} admin`, email, role: "admin" } });
  jar.clear();
  await createSession(admin);
  await setActiveEvent(ev.id);
  return { eventId: ev.id, stages };
}

const keepingOf = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { scoreKeeping: true } })).scoreKeeping;

describe("the event's who-keeps-the-card (R4b-2)", () => {
  it("moves the round that followed it, and leaves a round set apart and a round with a card alone", async () => {
    await cleanup();
    const b = await build("moves", "group");
    try {
      expect(await setEventScoreKeeping("each")).toEqual({ ok: true, moved: 1 });
      expect(await keepingOf(b.stages[0])).toBe("each");
      expect(await keepingOf(b.stages[1])).toBe("organizer");
      expect(await keepingOf(b.stages[2])).toBe("group");
      const ev = await prisma.event.findUniqueOrThrow({ where: { id: b.eventId }, select: { scoreKeeping: true, shape: true } });
      expect(ev.scoreKeeping).toBe("each");
      // The two it left read as "This round only", which is true of both.
      const rows = await prisma.stage.findMany({ where: { eventId: b.eventId }, orderBy: { position: "asc" }, select: { scoreKeeping: true, endCheck: true } });
      expect(rows.map((r) => isRoundException(ev, r))).toEqual([false, true, true]);
    } finally {
      await cleanup();
    }
  }, 60000);

  it("a round added afterwards starts with the event's answer", async () => {
    await cleanup();
    await build("adds", "group");
    try {
      expect(await setEventScoreKeeping("organizer")).toMatchObject({ ok: true });
      const made = await addStage("Stroke Play Round", 1);
      expect(made.id).toEqual(expect.any(String));
      expect(await keepingOf(made.id!)).toBe("organizer");
    } finally {
      await cleanup();
    }
  }, 60000);

  it("refuses a value the app does not know, and writes nothing", async () => {
    await cleanup();
    const b = await build("refuses", "group");
    try {
      const res = await setEventScoreKeeping("zz-unknown");
      expect(res.ok).toBe(false);
      expect((await prisma.event.findUniqueOrThrow({ where: { id: b.eventId }, select: { scoreKeeping: true } })).scoreKeeping).toBe("group");
      expect(await keepingOf(b.stages[0])).toBe("group");
    } finally {
      await cleanup();
    }
  }, 60000);

  // R4c (QA gate, item 4). Staff only: the gate THROWS for anybody else, like every staff action, and nothing is written.
  it("refuses a player and a signed-out caller, and writes nothing", async () => {
    await cleanup();
    const b = await build("nonstaff", "group");
    try {
      const email = `${lower}-nonstaff-player@example.invalid`;
      const user = await prisma.user.create({ data: { email, name: `${TAG} player`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } });
      await prisma.account.create({ data: { eventId: b.eventId, name: `${TAG} player`, email, role: "player" } });
      jar.clear();
      await createSession(user.id);
      await setActiveEvent(b.eventId);
      await expect(setEventScoreKeeping("each")).rejects.toThrow();
      jar.clear();
      await expect(setEventScoreKeeping("each")).rejects.toThrow();
      expect((await prisma.event.findUniqueOrThrow({ where: { id: b.eventId }, select: { scoreKeeping: true } })).scoreKeeping).toBe("group");
      expect(await keepingOf(b.stages[0])).toBe("group");
    } finally {
      await cleanup();
    }
  }, 60000);

  // The late-switch rule is SHARED with setStageScoring: a round that followed, with no result yet but two players who have
  // entered their own scores, is not handed to one scorer per group, and the event's answer still changes.
  it("leaves a round alone where two players have already entered their own scores, when the answer is one scorer per group", async () => {
    await cleanup();
    const b = await build("late", "each");
    try {
      // Round 1 and Round 3 follow "each"; Round 1 is the one two players have entered on (matches filed by two players, no hole yet).
      await prisma.stage.update({ where: { id: b.stages[0] }, data: { scoreKeeping: "each" } });
      await prisma.stage.update({ where: { id: b.stages[2] }, data: { scoreKeeping: "each" } });
      await prisma.scorecard.deleteMany({ where: { eventId: b.eventId } });
      const players = [];
      for (const n of ["b", "c", "d", "e"]) {
        players.push(
          (await prisma.player.create({ data: { eventId: b.eventId, name: `${TAG} late ${n}`, email: `${lower}-late-${n}@example.invalid`, seed: 2, status: "confirmed", handicap: 0 }, select: { id: true } })).id,
        );
      }
      // `Match.groupId` is a real foreign key (a flight or a carrier): the matches sit in one the fixture makes.
      const flight = await prisma.group.create({ data: { eventId: b.eventId, name: `${TAG} flight`, position: 0 }, select: { id: true } });
      await prisma.match.create({ data: { eventId: b.eventId, stageId: b.stages[0], groupId: flight.id, round: 1, playerAId: players[0], playerBId: players[1], holes: "[]", enteredById: players[0] } });
      await prisma.match.create({ data: { eventId: b.eventId, stageId: b.stages[0], groupId: flight.id, round: 1, playerAId: players[2], playerBId: players[3], holes: "[]", enteredById: players[2] } });
      expect(await setEventScoreKeeping("group")).toEqual({ ok: true, moved: 1 });
      expect(await keepingOf(b.stages[0]), "the round two players entered on keeps its own").toBe("each");
      expect(await keepingOf(b.stages[2]), "a round nobody has entered on follows").toBe("group");
      expect(await keepingOf(b.stages[1])).toBe("organizer");
      expect((await prisma.event.findUniqueOrThrow({ where: { id: b.eventId }, select: { scoreKeeping: true } })).scoreKeeping).toBe("group");
    } finally {
      await cleanup();
    }
  }, 60000);

  // R4c, N2: an event that never said, over rounds all set alike on the old screen. The tile reads them as the answer, and the
  // press moves them (it reads the same answer, `eventAnswerNow`); before, it moved none and the tile gave an untrue reason.
  it("an unsaid answer over rounds that all agree: pressing a new answer moves every one of them", async () => {
    await cleanup();
    const b = await build("unsaid", "");
    try {
      await prisma.stage.deleteMany({ where: { eventId: b.eventId, id: { not: b.stages[0] } } });
      await prisma.scorecard.deleteMany({ where: { eventId: b.eventId } });
      const more = [];
      for (const n of [1, 2]) {
        more.push((await prisma.stage.create({ data: { eventId: b.eventId, type: "Stroke Play Round", format: "Stroke Play", holes: 18, endCheck: "on", position: n, description: `Round ${n + 1}`, scoreKeeping: "each" }, select: { id: true } })).id);
      }
      await prisma.stage.update({ where: { id: b.stages[0] }, data: { scoreKeeping: "each" } });
      expect(await setEventScoreKeeping("organizer")).toEqual({ ok: true, moved: 3 });
      for (const id of [b.stages[0], ...more]) expect(await keepingOf(id)).toBe("organizer");
    } finally {
      await cleanup();
    }
  }, 60000);
});
