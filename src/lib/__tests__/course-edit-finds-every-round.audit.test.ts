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
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { saveClubCourse } from "@/app/actions/courses";
import { resolveCourse } from "@/lib/courses";

/**
 * EDITING A COURSE CARD FINDS EVERY ROUND SCORED ON IT, NOT ONLY THE EVENT'S OWN.
 *
 * The check asked `Event.courseId` and nothing else. Scoring walks match ->
 * round -> event, then the event's only venue, so a COMPLETED event whose
 * round, match or sole venue sat on the edited course was re-scored in
 * silence, and "keep history" (which writes a card onto the event) could not
 * protect a round whose own course resolves first.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-COURSE-ROUTES";
const arr = (n: number, v: number) => JSON.stringify(new Array(n).fill(v));
const SI = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));
const PAR_4S = arr(18, 4);
const WITH_A_FIVE = [4, 4, 4, 5, ...new Array(14).fill(4)];
let orgId = "";
let n = 0;

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
}

const makeCourse = (label: string) =>
  prisma.course.create({
    data: { organizationId: orgId, name: `${TAG} ${label} ${++n}`, city: "", pars: PAR_4S, yards: arr(18, 400), strokeIndex: SI },
  });

type Route = "event" | "venue" | "round" | "match";

/**
 * A COMPLETED event, played, whose reach to the course under test (`target`)
 * is only through `route`. Its own course is `home`, a different course, for
 * the round and match routes. `played: false` is the control.
 */
async function fixture(route: Route, played = true) {
  const target = await makeCourse("target");
  const home = await makeCourse("home");
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${route} ${++n}`,
      status: "completed", shape: "series", format: route === "match" ? "matchplay" : "stroke", formationRule: "balanced",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      courseId: route === "event" ? target.id : route === "venue" ? null : home.id,
      shareToken: `audit-routes-${Date.now()}-${Math.random()}`,
      registrationToken: `r-${Date.now()}-${Math.random()}`,
    },
  });
  if (route === "venue") await prisma.eventCourse.create({ data: { eventId: event.id, courseId: target.id } });
  const stage = await prisma.stage.create({
    data: {
      eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross",
      courseId: route === "round" ? target.id : null,
    },
  });
  const group = await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 } });
  const mk = (who: string) =>
    prisma.player.create({
      data: {
        eventId: event.id, name: `${TAG} ${who}`,
        email: `${TAG.toLowerCase()}-${who}-${Date.now()}-${Math.random()}@example.invalid`,
        handicap: 10, seed: 1, status: "confirmed", groupId: group.id,
      },
    });
  const [a, b] = [await mk("a"), await mk("b")];
  let matchId = "";
  if (route === "match") {
    const m = await prisma.match.create({
      data: {
        eventId: event.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id,
        courseId: target.id,
        holes: played ? JSON.stringify(["A", "H", "B", ...new Array(15).fill(null)]) : "[]",
      },
    });
    matchId = m.id;
  } else if (played) {
    await prisma.scorecard.create({ data: { eventId: event.id, stageId: stage.id, playerId: a.id, strokes: arr(18, 4), status: "approved" } });
  }

  const email = `${TAG.toLowerCase()}-org-${Date.now()}-${Math.random()}@example.invalid`;
  const user = await prisma.user.create({ data: { email, name: `${TAG} Org`, password: "x", emailVerifiedAt: new Date() } });
  await prisma.account.create({ data: { eventId: event.id, email, name: `${TAG} Org`, role: "admin" } });
  await prisma.organizationMember.create({ data: { organizationId: orgId, userId: user.id, role: "owner" } });
  jar.clear();
  await createSession(user.id);
  await setActiveEvent(event.id);
  return { courseId: target.id, eventId: event.id, stageId: stage.id, matchId };
}

const edit = (courseId: string, played?: "keep-history" | "rescore") =>
  saveClubCourse({
    id: courseId, name: `${TAG} edited`, city: "", pars: WITH_A_FIVE,
    yards: new Array(18).fill(400), strokeIndex: Array.from({ length: 18 }, (_, i) => i + 1), played,
  });

const parsOf = async (courseId: string) => (await prisma.course.findUniqueOrThrow({ where: { id: courseId } })).pars;

beforeAll(async () => {
  await scrub();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe.each(["event", "venue", "round", "match"] as const)("a completed event that reaches the course by its %s", (route) => {
  it("asks first, names the event, and writes nothing", async () => {
    const { courseId, eventId } = await fixture(route);
    const res = await edit(courseId);
    expect(res, `${route} route was re-scored without asking`).toMatchObject({ ok: false, needsConfirm: true });
    expect(res.cards).toBeGreaterThan(0);
    expect(res.events?.[0]).toContain(`${TAG} ${route}`);
    expect(await parsOf(courseId), "refused and wrote anyway").toBe(PAR_4S);
    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(event.customPars).toBe("");
  });

  it("saves without a question when nothing was played — the control", async () => {
    const { courseId } = await fixture(route, false);
    expect(await edit(courseId)).toMatchObject({ ok: true });
    expect(await parsOf(courseId)).toBe(JSON.stringify(WITH_A_FIVE));
  });

  it("re-scores only when the organizer says so", async () => {
    const { courseId } = await fixture(route);
    expect(await edit(courseId, "rescore")).toMatchObject({ ok: true });
    expect(await parsOf(courseId)).toBe(JSON.stringify(WITH_A_FIVE));
  });
});

describe("keep history", () => {
  it.each(["event", "venue"] as const)("keeps the %s route's result on the old card", async (route) => {
    const { courseId, eventId } = await fixture(route);
    expect(await edit(courseId, "keep-history")).toMatchObject({ ok: true });
    expect(await parsOf(courseId)).toBe(JSON.stringify(WITH_A_FIVE));
    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(event.customPars, "the old card, snapshotted").toBe(PAR_4S);
    expect(event.courseId).toBeNull();
  });

  it.each(["round", "match"] as const)(
    "cannot protect a %s played away, so it refuses in words and leaves the course and the round alone",
    async (route) => {
      const { courseId, stageId, matchId } = await fixture(route);
      const res = await edit(courseId, "keep-history");
      expect(res.ok).toBe(false);
      expect(res.needsConfirm).toBeUndefined();
      expect(res.error).toContain(`${TAG} ${route}`);
      expect(await parsOf(courseId), "refused and wrote anyway").toBe(PAR_4S);
      if (route === "round") expect((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).courseId).toBe(courseId);
      else expect((await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).courseId).toBe(courseId);
    },
  );

  it("tells the screen when keeping is not on offer", async () => {
    const { courseId, eventId } = await fixture("round");
    const { name } = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { name: true } });
    expect(await edit(courseId)).toMatchObject({ needsConfirm: true, cannotKeep: { away: [name], noCard: [] } });
    const own = await fixture("event");
    expect((await edit(own.courseId)).cannotKeep).toEqual({ away: [], noCard: [] });
  });
});

describe("an event that holds a card of its own AND a course", () => {
  const OWN = JSON.stringify([5, ...new Array(17).fill(3)]);
  async function withOwnCard() {
    const f = await fixture("event");
    await prisma.event.update({ where: { id: f.eventId }, data: { customPars: OWN, customYards: arr(18, 300), customStrokeIndex: SI } });
    return f;
  }

  it("is scored on the COURSE's card, because the link is read first", async () => {
    const { eventId } = await withOwnCard();
    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, include: { courseRef: true } });
    expect(resolveCourse(event).pars).toEqual(JSON.parse(PAR_4S));
  });

  it("is counted and asked about, and nothing is written", async () => {
    const { courseId, eventId } = await withOwnCard();
    expect(await edit(courseId)).toMatchObject({ ok: false, needsConfirm: true, cannotKeep: { away: [], noCard: [] } });
    expect(await parsOf(courseId)).toBe(PAR_4S);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).customPars).toBe(OWN);
  });

  it("keeps the card it was scored on when asked to", async () => {
    const { courseId, eventId } = await withOwnCard();
    expect(await edit(courseId, "keep-history")).toMatchObject({ ok: true });
    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, include: { courseRef: true } });
    expect(event.courseId).toBeNull();
    expect(resolveCourse(event).pars, "the finished event moved with the edit").toEqual(JSON.parse(PAR_4S));
  });
});
