import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * DELETING A VENUE MUST NOT REWRITE A TOURNAMENT ALREADY PLAYED ON IT.
 *
 * `Event.courseId` is SET NULL, which preserves the ROWS and used to lose the
 * CARD. An event that picked a stored course has no card of its own, so after
 * the delete `resolveCourse` fell through to `UNKNOWN_COURSE` — pars `[]`,
 * stroke index `[]`.
 *
 * The strokes survived and every number made from them was wrong: to-par
 * computed against nothing, so a 70 on a par 72 reads "+70" on the public
 * board, and handicap allocation had no stroke index to allocate down. A
 * silent loss of the derived numbers is worse than a visible loss of the row.
 *
 * The same rule `Player.handicap` already follows: a venue is a live record,
 * the card a round was scored against is history.
 *
 * THE COURSE IS NO LONGER DELETED (golf ruling of 20 Dec 2026). Its card used to
 * be copied onto the tournament and the course removed. A copied card has no
 * tees, so a late entry was given 21 strokes where everybody else had 26. Now
 * the deletion is refused, and the rows below ask for that.
 *
 *   npx vitest run --config vitest.audit.config.ts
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
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { deleteClubCourse } from "@/app/actions/courses";
import { resolveCourse } from "@/lib/courses";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-COURSEDEL";
const PARS = new Array(18).fill(4);
const YARDS = new Array(18).fill(400);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

let orgId = "";
let courseId = "";
let pickedId = "";
let unplayedId = "";
let ownCardId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const newEvent = (name: string, extra: Record<string, unknown>) => ({
  organizationId: orgId,
  name: `${TAG} ${name}`,
  dates: "",
  course: `${TAG}-Bushwood`,
  city: "",
  address: "",
  regDeadline: "",
  shareToken: `${TAG}-${name}-${Date.now()}`,
  ...extra,
});

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  orgId = org.id;

  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG}-Bushwood`,
      city: "Cincinnati, OH",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(YARDS),
      strokeIndex: JSON.stringify(SI),
    },
  });
  courseId = course.id;

  // The ordinary case: an event that PICKED the stored course and so has no
  // card of its own.
  const picked = await prisma.event.create({ data: newEvent("picked", { courseId }) });
  pickedId = picked.id;
  // And was played there, in a round that names no course: an unplayed tournament has no history to keep (19 Dec 2026).
  const round = await prisma.stage.create({
    data: { eventId: pickedId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18 },
  });
  const golfer = await prisma.player.create({
    data: { eventId: pickedId, name: `${TAG} Bea`, email: `${TAG}-bea@example.invalid`.toLowerCase(), seed: 1, status: "confirmed", handicap: 10 },
  });
  await prisma.scorecard.create({ data: { eventId: pickedId, stageId: round.id, playerId: golfer.id, strokes: JSON.stringify(new Array(18).fill(4)) } });

  // And one that points at a course nobody has scored on, and carries its own
  // card, which must not be overwritten. (It was at the course above until the
  // ruling of 20 Dec 2026: that one is not deleted any more.)
  const unplayed = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG}-Unplayed`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(YARDS),
      strokeIndex: JSON.stringify(SI),
    },
  });
  unplayedId = unplayed.id;
  const own = await prisma.event.create({
    data: newEvent("own", {
      courseId: unplayedId,
      customPars: JSON.stringify(new Array(18).fill(3)),
      customYards: JSON.stringify(new Array(18).fill(150)),
      customStrokeIndex: JSON.stringify(SI),
    }),
  });
  ownCardId = own.id;

  const user = await prisma.user.create({
    data: { email: `${TAG}-organizer@example.invalid`.toLowerCase(), name: "Organizer", password: "x", emailVerifiedAt: new Date() },
  });
  await prisma.account.create({
    data: { eventId: pickedId, email: user.email, name: "Organizer", role: "admin" },
  });
  jar.clear();
  await createSession(user.id);
  await setActiveEvent(pickedId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const cardOf = async (id: string) => {
  const ev = await prisma.event.findUnique({ where: { id }, include: { courseRef: true } });
  return resolveCourse(ev!);
};

describe("removing a venue from the library", () => {
  it("resolves the card before the delete, so the test can tell", async () => {
    // The precondition: without it, "18 pars afterwards" would say nothing.
    expect((await cardOf(pickedId)).pars).toHaveLength(18);
  });

  it("is refused where a tournament was played there, which still scores against its card", async () => {
    // The ruling of 20 Dec 2026 replaced the old answer, which was to delete
    // the course and copy its card onto the tournament.
    expect(await deleteClubCourse(courseId)).toEqual({
      ok: false,
      error: `Stroke Play Round of ${TAG} picked was played here, and its scores are worked out from this card. Nothing was removed. You can rename the course instead.`,
    });

    const after = await cardOf(pickedId);
    expect(after.pars, "the card went with the venue").toHaveLength(18);
    expect(after.pars[0]).toBe(4);
    expect(
      after.strokeIndex,
      "no stroke index means handicap strokes have nowhere to fall",
    ).toHaveLength(18);
  });

  it("really did keep the course, and the tournament still names it", async () => {
    // The ruling of 20 Dec 2026 replaced the old answer, "the reference is
    // gone; the card is not". Refusing and removing it anyway would be worst.
    expect(await prisma.course.findUnique({ where: { id: courseId } })).not.toBeNull();
    const ev = await prisma.event.findUnique({ where: { id: pickedId } });
    expect({ courseId: ev!.courseId, customPars: ev!.customPars }, "named, and no card copied onto it").toEqual({ courseId, customPars: "" });
  });

  it("does not overwrite an event that had a card of its own", async () => {
    // A deliberate custom card outranks the club's. Overwriting it would be
    // the delete deciding it knows better than the organizer. Nobody has
    // scored on this course, so it goes, as before the ruling of 20 Dec 2026.
    const res = await deleteClubCourse(unplayedId);
    expect(res.ok, res.error ?? "").toBe(true);
    expect(await prisma.course.findUnique({ where: { id: unplayedId } })).toBeNull();
    const own = await cardOf(ownCardId);
    expect(own.pars[0], "the event's own par was replaced by the club's").toBe(3);
  });
});

/**
 * A ROUND PLAYED HERE IS REFUSED, BECAUSE THERE IS NOWHERE TO PUT ITS CARD.
 *
 * An EVENT carries card fields. A Stage does not:
 * `courseForRound` falls back to the event's course, so deleting the venue of
 * one round in a rotating league re-scores that round against a DIFFERENT
 * course. Measured on a two-course league — par 5 / stroke index 10 before,
 * par 4 / stroke index 1 after.
 *
 * Worse than a missing card, which is visibly wrong. A different course's card
 * is plausible and silent, and since the stroke index decides which holes a
 * player's frozen shots fall on, skins recompute against it. It moves money.
 */
describe("a course a round was played on", () => {
  let otherCourseId = "";
  let playedStageId = "";
  let emptyStageId = "";
  let evId = "";

  beforeAll(async () => {
    const course = await prisma.course.create({
      data: {
        organizationId: orgId,
        name: `${TAG}-Away`,
        city: "",
        pars: JSON.stringify(new Array(18).fill(5)),
        yards: JSON.stringify(new Array(18).fill(500)),
        strokeIndex: JSON.stringify(SI),
      },
    });
    otherCourseId = course.id;

    const ev = await prisma.event.create({ data: newEvent("league", {}) });
    evId = ev.id;

    // One round played there, one merely scheduled there.
    const played = await prisma.stage.create({
      data: {
        eventId: evId, position: 0, description: "Week 2",
        type: "Stroke Play Round", format: "Individual Stroke Play",
        holes: 18, courseId: otherCourseId,
      },
    });
    playedStageId = played.id;
    const empty = await prisma.stage.create({
      data: {
        eventId: evId, position: 1, description: "Week 3",
        type: "Stroke Play Round", format: "Individual Stroke Play",
        holes: 18, courseId: otherCourseId,
      },
    });
    emptyStageId = empty.id;

    const player = await prisma.player.create({
      data: {
        eventId: evId, name: `${TAG} Ann`,
        email: `${TAG}-league-ann@example.invalid`.toLowerCase(),
        seed: 1, status: "confirmed", handicap: 10,
      },
    });
    await prisma.scorecard.create({
      data: {
        eventId: evId, stageId: playedStageId, playerId: player.id,
        strokes: JSON.stringify(new Array(18).fill(4)),
      },
    });
  });

  it("is refused, and says which round", async () => {
    const res = await deleteClubCourse(otherCourseId);
    expect(res.ok, "a played round's venue was deleted out from under it").toBe(false);
    expect(res.error, "the refusal must name the round, or it cannot be acted on").toMatch(/Week 2/);
  });

  it("still exists afterwards", async () => {
    // A refusal that deleted anyway would be the worst of both.
    expect(await prisma.course.findUnique({ where: { id: otherCourseId } })).not.toBeNull();
  });

  it("allows it once no round played there still points at it", async () => {
    /**
     * The other half, and the reason this is not simply "never delete a course
     * in use". A round with no cards has no history to protect, and ordinary
     * tidying up has to keep working — a guard that refuses a real case gets
     * deleted, and takes the real protection with it.
     */
    await prisma.stage.update({ where: { id: playedStageId }, data: { courseId: null } });

    const res = await deleteClubCourse(otherCourseId);
    expect(res.ok, res.error ?? "").toBe(true);
    expect(await prisma.course.findUnique({ where: { id: otherCourseId } })).toBeNull();
    // And the round that only had it scheduled is unharmed by the SET NULL.
    const still = await prisma.stage.findUnique({ where: { id: emptyStageId } });
    expect(still!.courseId).toBeNull();
  });
});
