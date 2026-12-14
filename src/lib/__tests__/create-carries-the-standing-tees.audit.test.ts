import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE CREATE CARRIES THE CLUB'S STANDING TEES, from real rows (RD-05): what `createContextsFor` reads, and what
 * `createDraft` would store from it. The rule itself is unit tested; this is that the rows reach it.
 *
 *   - the standing set, every set of the card and the ladies' set reach the draft the writer stores;
 *   - a set deleted, or one that lost its rating, or moved to another course, is asked about again;
 *   - another club's set is refused, and reading for a create writes nothing.
 *
 * Rows are this file's own, under `zz-std-tees`, deleted in a `finally` (Hard rule 1).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/create-carries-the-standing-tees.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-std-tees-create";
const mail = (who: string) => `${TAG}-${who}@example.invalid`;
const { createContextsFor } = await import("@/lib/services/create-contexts");
const { createDraft, createTeesRefusal } = await import("@/lib/domain/create-answers");
const { keepStandingTees } = await import("@/lib/services/standing-tees");

async function scrub() {
  const orgs = (await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((o) => o.id);
  await prisma.organization.updateMany({ where: { id: { in: orgs } }, data: { defaultCourseId: null } });
  await prisma.course.deleteMany({ where: { organizationId: { in: orgs } } });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

async function club(who: string) {
  const user = await prisma.user.create({ data: { email: mail(who), name: `${TAG} ${who}` } });
  const org = await prisma.organization.create({ data: { name: `${TAG} ${who}`, kind: "club", members: { create: { userId: user.id, role: "owner" } } } });
  const links = async (name: string) => (await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} ${who} ${name}`, pars: "", yards: "", strokeIndex: "" } })).id;
  const course = await links("Links");
  const other = await links("Moss");
  await prisma.organization.update({ where: { id: org.id }, data: { defaultCourseId: course } });
  const tee = async (name: string, gender: string, courseRating: number, slopeRating: number, position: number) =>
    (await prisma.tee.create({ data: { courseId: course, name, gender, courseRating, slopeRating, position } })).id;
  // Blue is first by position: what a guess from the card's order would take. Gold keeps two to choose between once White is gone.
  await tee("Gold", "men", 69.2, 119, 3);
  return { org: org.id, course, other, blue: await tee("Blue", "men", 73.5, 135, 0), white: await tee("White", "any", 71, 128, 1), red: await tee("Red", "women", 70.1, 121, 2) };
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

/** What a create for one course, on a day a month out, would store with the rows as they are. */
async function drafted(teeId?: string) {
  const [ctx] = await createContextsFor(mail("mine"), "");
  const a = { kind: "tournament" as const, firstDay: "2099-01-10", days: 1, where: "one" as const, name: TAG, teeId };
  return { ctx, draft: createDraft(a, ctx.register, ctx.today, ctx.home), refused: createTeesRefusal(a, ctx.home) };
}

describe("the standing tees, from the course's rows to the draft", () => {
  it("a club that has never said is asked, and its card's sets are all there to choose from", async () => {
    const { ctx, draft } = await drafted();
    expect(ctx.home).toMatchObject({ id: f.mine.course, standard: { state: "ask", why: "not-said", women: { id: f.mine.red } } });
    expect(ctx.home!.sets.map((t) => t.name)).toEqual(["Blue", "White", "Red", "Gold"]);
    // Both courses to choose from, by name, and no tees with them: only the home course's are read by the create.
    expect(ctx.courses).toEqual([{ id: f.mine.course, name: `${TAG} mine Links` }, { id: f.mine.other, name: `${TAG} mine Moss` }]);
    expect(draft.answers.teeId).toBe("");
  });

  it("the standing set reaches the draft, and departing from it for one event changes nothing on the course", async () => {
    expect(await keepStandingTees(f.mine.org, f.mine.course, f.mine.white)).toBeNull();
    expect((await drafted()).draft).toMatchObject({ answers: { courseId: f.mine.course, teeId: f.mine.white }, keep: null });
    expect((await drafted(f.mine.blue)).draft).toMatchObject({ answers: { teeId: f.mine.blue }, tees: { source: "event" }, keep: null });
    expect((await drafted()).draft.answers.teeId, "the standard moved").toBe(f.mine.white);
  });

  it("another club's set is refused in words", async () => {
    const { refused, draft } = await drafted(f.theirs.white);
    expect(refused).toMatch(/no longer on this course/);
    expect(draft.answers.teeId).toBe("");
  });

  it("a set that lost its rating, moved to another course or was deleted is asked about again, never replaced by Blue", async () => {
    await prisma.tee.update({ where: { id: f.mine.white }, data: { courseRating: 0 } });
    expect((await drafted()).draft).toMatchObject({ tees: { state: "ask" }, answers: { teeId: "" } });
    await prisma.tee.update({ where: { id: f.mine.white }, data: { courseRating: 71, courseId: f.mine.other } });
    expect((await drafted()).draft).toMatchObject({ tees: { state: "ask" }, answers: { teeId: "" } });
    await prisma.tee.update({ where: { id: f.mine.white }, data: { courseId: f.mine.course } });
    expect((await drafted()).draft.answers.teeId, "CONTROL: put back, it is used").toBe(f.mine.white);
    await prisma.tee.delete({ where: { id: f.mine.white } });
    expect((await drafted()).draft).toMatchObject({ tees: { state: "ask" }, answers: { teeId: "" } });
    // With Gold gone too there is nothing to choose between: Blue is filled in, and the course still has no standing set.
    await prisma.tee.deleteMany({ where: { courseId: f.mine.course, name: "Gold" } });
    expect((await drafted()).draft).toMatchObject({ tees: { state: "set", source: "only" }, answers: { teeId: f.mine.blue }, keep: null });
    expect(await prisma.course.count({ where: { id: f.mine.course, standingTeeId: null } })).toBe(1);
  });
});
