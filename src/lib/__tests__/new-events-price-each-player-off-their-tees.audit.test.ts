import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A NEW EVENT PRICES A WOMAN OFF THE WOMEN'S TEES, and an event already made keeps what it stores (14 Dec 2026).
 *
 * Against real rows, through the real create and the real reader of strokes. The card is the ruling's, invented: White
 * 71.4 / 128 and Red (women) 70.4 / 119 on a par 72; a man and a woman, both 18.0, at 95%. Worked by hand from Rule 6.1:
 *
 *   White 19.789 x 0.95 = 18.80, so 19.   Red 17.356 x 0.95 = 16.49, so 16.
 *   Red with its OWN hole pars adding to 73: 16.356 x 0.95 = 15.54, so 16, plus the 1 of Rule 6.2b: 17.
 *   A 73 only typed on the set, with no hole pars, is not a card: still 16.
 *   A second women's set nobody has rated yet (0 / 0) never beats Red: still 16. Off no rating she was 18.0 x 0.95 = 17.1,
 *   so 17, and a round that FROZE on that figure keeps it.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/new-events-price-each-player-off-their-tees.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-std-tees-own";
const EMAIL = `${TAG}@example.invalid`;
const session = { email: EMAIL, name: `${TAG} Rowan`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, renewSession: async () => false, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
const { createEvent, cloneEvent } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");
const { teesInPlayFor } = await import("@/lib/services/handicaps");

const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5];
/** The same card with one par four played as a five by the women: 73. */
const RED_PARS = PARS.map((p, i) => (i === 0 ? p + 1 : p));
const tees = { white: "", red: "" };

async function scrub() {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.updateMany({ where: { id: { in: orgs } }, data: { defaultCourseId: null } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name } });
  session.userId = user.id;
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", country: "US" } });
  await prisma.subscription.create({ data: { organizationId: org.id, plan: "society", planTermsApply: false } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
  const course = await prisma.course.create({
    data: {
      organizationId: org.id,
      name: `${TAG} Larchmere`,
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(PARS.map(() => 400)),
      strokeIndex: JSON.stringify(PARS.map((_, i) => i + 1)),
    },
  });
  tees.white = (await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "men", courseRating: 71.4, slopeRating: 128, par: 72, position: 0 } })).id;
  tees.red = (await prisma.tee.create({ data: { courseId: course.id, name: "Red", gender: "women", courseRating: 70.4, slopeRating: 119, par: 72, position: 1 } })).id;
  await prisma.organization.update({ where: { id: org.id }, data: { defaultCourseId: course.id } });
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** A man and a woman, both 18.0, entered in the event, its round played off handicap from White. */
async function field(eventId: string) {
  await prisma.event.update({ where: { id: eventId }, data: { defaultTeeId: tees.white } });
  await prisma.stage.updateMany({ where: { eventId }, data: { scoringBasis: "net" } });
  for (const [i, who] of ["man", "woman"].entries()) {
    await prisma.player.create({
      data: { eventId, name: `${TAG} ${who}`, email: `${TAG}-${who}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 18, gender: who === "man" ? "M" : "F" },
    });
  }
}
const eventNamed = async (name: string) => prisma.event.findFirstOrThrow({ where: { name } });

/** What each plays off, from the reader every board and card uses. */
async function playsOff(eventId: string) {
  const state = (await loadEventState(eventId))!;
  const stage = await prisma.stage.findFirstOrThrow({ where: { eventId } });
  const out: Record<string, number | null> = {};
  for (const p of await prisma.player.findMany({ where: { eventId } })) out[p.name.slice(TAG.length + 1)] = state.strokeHandicapFor(p.id, stage.id);
  return out;
}

describe("the stroke play start, through the create", () => {
  it("a man off White plays off 19, a woman off Red 16; with Red's own card adding to 73, 17", async () => {
    const name = `${TAG} new`;
    expect(await createEvent(name, "club-championship", "single")).toMatchObject({ ok: true });
    const made = await eventNamed(name);
    expect(made.teePolicy).toBe("own");
    await field(made.id);
    expect(await playsOff(made.id)).toEqual({ man: 19, woman: 16 });

    await prisma.tee.update({ where: { id: tees.red }, data: { par: 73 } });
    expect(await playsOff(made.id), "a typed par is not a card").toEqual({ man: 19, woman: 16 });
    await prisma.tee.update({ where: { id: tees.red }, data: { pars: JSON.stringify(RED_PARS) } });
    expect(await playsOff(made.id)).toEqual({ man: 19, woman: 17 });
    await prisma.tee.update({ where: { id: tees.red }, data: { par: 72, pars: "" } });
  });

  it("a women's set nobody has rated never beats Red: 16, and a round frozen at 17 before that still reads 17", async () => {
    const red = await prisma.tee.findUniqueOrThrow({ where: { id: tees.red } });
    const yellow = await prisma.tee.create({ data: { courseId: red.courseId, name: "Yellow", gender: "women", courseRating: 0, slopeRating: 0, par: 72, position: 2 } });
    try {
      const name = `${TAG} unrated`;
      expect(await createEvent(name, "club-championship", "single")).toMatchObject({ ok: true });
      const made = await eventNamed(name);
      await field(made.id);
      expect(await playsOff(made.id)).toEqual({ man: 19, woman: 16 });

      // The publish check reads the same sets: Yellow is nobody's, so it is not warned about.
      const inPlay = await teesInPlayFor([await eventNamed(name)]);
      expect(inPlay.get(made.id)?.tees.map((t) => t.name)).toEqual(["White", "Red"]);

      // What a round that began before 14 Dec 2026 holds on such a card: 18.0 off no rating. 18.0 x 0.95 = 17.1.
      const stage = await prisma.stage.findFirstOrThrow({ where: { eventId: made.id } });
      const woman = await prisma.player.findFirstOrThrow({ where: { eventId: made.id, name: `${TAG} woman` } });
      await prisma.roundHandicap.create({
        data: { eventId: made.id, stageId: stage.id, playerId: woman.id, frozen: 18, frozenExact: 18, frozenAt: new Date() },
      });
      expect(await playsOff(made.id)).toEqual({ man: 19, woman: 17 });
    } finally {
      await prisma.tee.delete({ where: { id: yellow.id } });
    }
  });

  it("an event that stores one set for everybody keeps it, its strokes and its copy", async () => {
    const name = `${TAG} before`;
    expect(await createEvent(name, "club-championship", "single")).toMatchObject({ ok: true });
    const old = await eventNamed(name);
    // What this start stored until 14 Dec 2026.
    await prisma.event.update({ where: { id: old.id }, data: { teePolicy: "one" } });
    await field(old.id);
    expect(await playsOff(old.id)).toEqual({ man: 19, woman: 19 });
    expect((await eventNamed(name)).teePolicy).toBe("one");

    session.eventId = old.id;
    expect(await cloneEvent(old.id, `${TAG} copy`, { startOn: "2099-06-13" })).toMatchObject({ ok: true });
    const copy = await eventNamed(`${TAG} copy`);
    expect(copy.teePolicy).toBe("one");
    await field(copy.id);
    expect(await playsOff(copy.id)).toEqual({ man: 19, woman: 19 });
  });
});
