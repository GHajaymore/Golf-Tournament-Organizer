import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A COURSE'S STANDING TEES, against real rows (RD-04, migration A066): what only the database can answer.
 *
 *   - the set chosen is kept on the course, and deleting the set CLEARS the answer (SET NULL) and deletes no course;
 *   - another club's set, and another club's course, are refused and nothing is written;
 *   - a set whose rating is taken off later is asked about again, not used;
 *   - a course with a standing set can still be deleted: the two rows point at each other.
 *
 * Rows are this file's own, under `zz-std-tees`, deleted in a `finally` (Hard rule 1).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/standing-tees.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-std-tees-a066";
const mail = (who: string) => `${TAG}-${who}@example.invalid`;
const session = { userId: "", email: mail("mine"), name: `${TAG} Rowan`, eventId: "", role: "player", viewRole: "player", accountId: "" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { setStandingTees } = await import("@/app/actions/standard-tees");
const { standingCourses } = await import("@/lib/services/standing-tees");
const { standardTeesFor } = await import("@/lib/domain/standard-tees");

async function scrub() {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((o) => o.id);
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

async function club(who: string) {
  const user = await prisma.user.create({ data: { email: mail(who), name: `${TAG} ${who}` } });
  const org = await prisma.organization.create({ data: { name: `${TAG} ${who}`, kind: "club", members: { create: { userId: user.id, role: "owner" } } } });
  const course = await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} ${who} Links`, pars: "", yards: "", strokeIndex: "" } });
  // Blue is first by position: what a guess from the card's order would take.
  const blue = await prisma.tee.create({ data: { courseId: course.id, name: "Blue", gender: "men", courseRating: 73.5, slopeRating: 135, position: 0 } });
  const white = await prisma.tee.create({ data: { courseId: course.id, name: "White", gender: "any", courseRating: 71, slopeRating: 128, position: 1 } });
  return { org: org.id, course: course.id, blue: blue.id, white: white.id };
}

const f = {} as { mine: Awaited<ReturnType<typeof club>>; theirs: Awaited<ReturnType<typeof club>> };
beforeAll(async () => {
  await scrub();
  f.mine = await club("mine");
  f.theirs = await club("theirs");
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const kept = async (id: string) => (await prisma.course.findUniqueOrThrow({ where: { id } })).standingTeeId;
const read = async () => standardTeesFor((await standingCourses(f.mine.org))[0]);

describe("a course's standing tees, on real rows", () => {
  it("another club's set and another club's course are refused, and nothing is written", async () => {
    expect((await setStandingTees(f.mine.course, f.theirs.white)).error).toMatch(/no longer on this course/);
    expect((await setStandingTees(f.theirs.course, f.theirs.white)).error).toMatch(/not one of your club's courses/);
    expect(await kept(f.mine.course)).toBeNull();
    expect(await kept(f.theirs.course)).toBeNull();
  });

  it("is kept, asked again once its rating is gone, and used again once it is back", async () => {
    expect(await setStandingTees(f.mine.course, f.mine.white)).toEqual({ ok: true });
    expect(await read()).toMatchObject({ state: "set", tee: { id: f.mine.white } });
    await prisma.tee.update({ where: { id: f.mine.white }, data: { slopeRating: 0 } });
    expect(await read()).toMatchObject({ state: "ask", why: "unrated" });
    await prisma.tee.update({ where: { id: f.mine.white }, data: { slopeRating: 128 } });
    expect(await read()).toMatchObject({ state: "set" });
  });

  it("deleting the set clears the answer: the course stays, and the club is asked, not given Blue", async () => {
    expect(await setStandingTees(f.mine.course, f.mine.white)).toEqual({ ok: true });
    await prisma.tee.delete({ where: { id: f.mine.white } });
    expect(await kept(f.mine.course)).toBeNull();
    expect(await read()).toMatchObject({ state: "ask", why: "not-said" });
  });

  it("a course with a standing set can be deleted, and its sets go with it", async () => {
    expect(await setStandingTees(f.mine.course, f.mine.blue)).toEqual({ ok: true });
    await prisma.course.delete({ where: { id: f.mine.course } });
    expect(await prisma.tee.count({ where: { courseId: f.mine.course } })).toBe(0);
  });
});
