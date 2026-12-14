import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE ONE CREATE READS EACH CLUB'S OWN FACTS (R5), against real rows.
 *
 * `createContextsFor` is what the form is drawn from: the club's day, its words, its home course and its plan. A club's
 * home course is the one the writer links to every new event, so the form must say THAT course, never another club's
 * and never a name the club has no row for: a screen that promises "Larchmere Links" and an event that lands on nothing
 * is the fault this holds. Worked by hand from rows made here:
 *
 *   - a club with a home course names it, in its own zone's today and its country's words
 *   - a club whose `defaultCourseId` points at ANOTHER club's course (a stale pointer) names none
 *   - a club with no home course names none
 *   - a person who runs nothing yet gets the one about to be made, with no course
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-CREATECTX";
const ME = `${TAG}-secretary@example.invalid`.toLowerCase();
const NOBODY = `${TAG}-nobody@example.invalid`.toLowerCase();

const { createContextsFor } = await import("@/lib/services/create-contexts");

async function scrub() {
  await prisma.organization.updateMany({ where: { name: { startsWith: TAG } }, data: { defaultCourseId: null } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { in: [ME, NOBODY] } } });
}

const card = {
  city: "Invented Bay",
  pars: JSON.stringify([4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5]),
  yards: JSON.stringify([380, 510, 165, 420, 395, 405, 150, 410, 525, 400, 385, 175, 430, 540, 395, 160, 415, 505]),
  strokeIndex: JSON.stringify([7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14]),
  source: "manual",
};

beforeAll(scrub);
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("what the create is drawn from", () => {
  it("names a club's own home course, in its own country's golf", async () => {
    await scrub();
    const user = await prisma.user.create({ data: { email: ME, name: `${TAG} Rowan` }, select: { id: true } });
    const org = await prisma.organization.create({ data: { name: `${TAG} Heath Club`, kind: "club", country: "GB", timeZone: "Europe/London" }, select: { id: true } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
    const course = await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} Larchmere Links`, ...card }, select: { id: true } });
    await prisma.organization.update({ where: { id: org.id }, data: { defaultCourseId: course.id } });

    const [ctx] = await createContextsFor(ME, "");
    expect(ctx.organizationId).toBe(org.id);
    expect(ctx.home, "the home course is not named").toMatchObject({ id: course.id, name: `${TAG} Larchmere Links`, sets: [], standard: { state: "ask", why: "not-said" } });
    expect(ctx.register, "a British club is not offered British golf").toBe("uk");
    expect(ctx.today, "the day is not a calendar day").toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("names none when the pointer is to another club's course (a stale pointer is never a home)", async () => {
    await scrub();
    const user = await prisma.user.create({ data: { email: ME, name: `${TAG} Rowan` }, select: { id: true } });
    const mine = await prisma.organization.create({ data: { name: `${TAG} Mine`, kind: "club" }, select: { id: true } });
    const theirs = await prisma.organization.create({ data: { name: `${TAG} Theirs`, kind: "club" }, select: { id: true } });
    await prisma.organizationMember.create({ data: { organizationId: mine.id, userId: user.id, role: "owner" } });
    const foreign = await prisma.course.create({ data: { organizationId: theirs.id, name: `${TAG} Theirs Links`, ...card }, select: { id: true } });
    await prisma.organization.update({ where: { id: mine.id }, data: { defaultCourseId: foreign.id } });

    const [ctx] = await createContextsFor(ME, "");
    expect(ctx.organizationId).toBe(mine.id);
    expect(ctx.home, "another club's course was offered as this club's home").toBeNull();
  });

  it("names none for a club with no home course", async () => {
    await scrub();
    const user = await prisma.user.create({ data: { email: ME, name: `${TAG} Rowan` }, select: { id: true } });
    const org = await prisma.organization.create({ data: { name: `${TAG} Bare Club`, kind: "club" }, select: { id: true } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "owner" } });
    const [ctx] = await createContextsFor(ME, "");
    expect(ctx.home).toBeNull();
  });

  it("gives a person who runs nothing yet the outfit about to be made, with no course", async () => {
    await scrub();
    const contexts = await createContextsFor(NOBODY, "GB");
    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toMatchObject({ organizationId: "", home: null, plan: "free", register: "uk" });
  });
});
