import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A TEE'S PAR COMES FROM ITS CARD (F3), against real rows, at both doors a person types a set of tees at.
 * The Rules working is in `a-tees-par-comes-from-its-card.test.ts`.
 *
 * Fence: one throwaway club this file creates and deletes by its mark; the session is a mock.
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-tees-par-comes-from-its-card.audit.test.ts
 */
const prisma = new PrismaClient();
const MARK = "zz-f3par";
const PAR_71 = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 4]; // 36 + 35
const SI = [7, 1, 15, 3, 11, 5, 17, 9, 13, 8, 2, 16, 6, 12, 4, 18, 10, 14];

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
const { saveTee, nameMatchVenue } = await import("@/app/actions/courses");

let orgId = "";
let eventId = "";
let matchId = "";
let carded = "";
let bare = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await scrub();
  const u = await prisma.user.create({ data: { email: `${MARK}-${process.pid}@example.invalid`, name: `${MARK} owner`, emailVerifiedAt: new Date() } });
  orgId = (await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: u.id, role: "owner" }] } } })).id;
  eventId = (await prisma.event.create({
    data: {
      organizationId: orgId, name: `${MARK} ladder`, status: "live", shape: "series", format: "stroke", formationRule: "balanced",
      courseMode: "open", dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: `${MARK}-s-${process.pid}`, registrationToken: `${MARK}-r-${process.pid}`,
    },
  })).id;
  const stage = await prisma.stage.create({ data: { eventId, position: 0, type: "Match Play", format: "Singles Match Play", holes: 18, scoringBasis: "net" } });
  const player = (n: string, seed: number) =>
    prisma.player.create({ data: { eventId, name: `${MARK} ${n}`, email: `${MARK}-${n}-${process.pid}@example.invalid`, handicap: 12.4, seed, status: "confirmed" } });
  const [a, b] = [await player("ann", 1), await player("bea", 2)];
  const group = await prisma.group.create({ data: { eventId, name: "Flight A", position: 0 } });
  matchId = (await prisma.match.create({ data: { eventId, stageId: stage.id, groupId: group.id, round: 1, playerAId: a.id, playerBId: b.id } })).id;
  const course = (name: string, pars: string, strokeIndex: string) =>
    prisma.course.create({ data: { organizationId: orgId, name: `${MARK} ${name}`, city: "", pars, yards: "[]", strokeIndex } });
  carded = (await course("carded", JSON.stringify(PAR_71), JSON.stringify(SI))).id;
  bare = (await course("bare", "", "")).id;
  session = { eventId, email: u.email, viewRole: "admin", name: `${MARK} owner`, role: "admin", userId: u.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const tee = (name: string, par: number, courseRating = 71.2) => ({ name, gender: "men", courseRating, slopeRating: 131, par });
const stored = (courseId: string, name: string) => prisma.tee.findFirstOrThrow({ where: { courseId, name } });

describe("the course library", () => {
  it("a set on a par-71 card typed at 72 is stored at 71", async () => {
    expect(await saveTee(carded, tee("Typed 72", 72))).toEqual({ ok: true });
    expect((await stored(carded, "Typed 72")).par).toBe(71);
  });
  it("what is typed is not even judged while there is a card: a par of 0 saves at 71", async () => {
    expect(await saveTee(carded, tee("Typed nothing", 0))).toEqual({ ok: true });
    expect((await stored(carded, "Typed nothing")).par).toBe(71);
  });
  it("a set with a card of its OWN takes that card's par", async () => {
    const own = [...PAR_71];
    own[16] = 5; // her 17th is a five: 72
    const t = await prisma.tee.create({ data: { courseId: carded, name: "Own card", gender: "women", courseRating: 72.9, slopeRating: 127, par: 70, pars: JSON.stringify(own) } });
    expect(await saveTee(carded, { ...tee("Own card", 70, 73.1), gender: "women" }, t.id)).toEqual({ ok: true });
    expect((await stored(carded, "Own card")).par).toBe(72);
  });
  it("CONTROL: with no card the typed par is kept, and an impossible one is still refused", async () => {
    expect(await saveTee(bare, tee("Bare", 70))).toEqual({ ok: true });
    expect((await stored(bare, "Bare")).par).toBe(70);
    expect((await saveTee(bare, tee("Bare 99", 99))).ok).toBe(false);
  });
  it("a set ALREADY stored wrong is not touched by a rename; a new rating brings the card's par with it", async () => {
    const t = await prisma.tee.create({ data: { courseId: carded, name: "Old", gender: "any", courseRating: 71.2, slopeRating: 131, par: 72 } });
    expect(await saveTee(carded, { ...tee("Old renamed", 72), gender: "women" }, t.id)).toEqual({ ok: true });
    expect(await prisma.tee.findUnique({ where: { id: t.id } })).toMatchObject({ name: "Old renamed", gender: "women", par: 72 });
    expect(await saveTee(carded, { ...tee("Old renamed", 72, 71.4), gender: "women" }, t.id)).toEqual({ ok: true });
    expect((await prisma.tee.findUniqueOrThrow({ where: { id: t.id } })).par).toBe(71);
  });
});

describe("naming a match's course", () => {
  it("a set typed there is stored at the card's par, with no par asked for", async () => {
    const r = await nameMatchVenue(matchId, { courseId: carded, tee: { name: "At the match", courseRating: 71.2, slopeRating: 131 } });
    expect(r, JSON.stringify(r)).toEqual({ ok: true });
    expect((await stored(carded, "At the match")).par).toBe(71);
  });
});
