import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * DETAILS IS NOT DONE UNTIL THE TEES ARE CHOSEN (GP-2), READ THROUGH THE REAL WIRING:
 * `tournament-facts.ts` (stage teeId, policy, event tee, course) -> `setupFactsOf` -> the
 * rail's first step. The pure rule is unit-tested; this proves the fields reach it, so a
 * wrong field cannot leave GP-2 silently never firing.
 *
 * Throwaway club `zz-details-tees`, invented names, `@example.invalid`, removed before and after.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/details-done-needs-course-and-tees.audit.test.ts
 */

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setupRailFor } = await import("@/lib/services/tournament-status");
const { setupSideFactsFor } = await import("@/lib/services/tournament-facts");
const { setupFactsOf } = await import("@/lib/domain/tournament-status");

const prisma = new PrismaClient();
const TAG = "zz-details-tees";
const ids: Record<string, string> = {};
let teeId = "";

async function clean() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.course.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await clean();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  const course = await prisma.course.create({ data: { organizationId: org.id, name: `${TAG} Links`, pars: "[]", yards: "[]", strokeIndex: "[]" }, select: { id: true } });
  const tee = await prisma.tee.create({ data: { courseId: course.id, name: "White", courseRating: 71.2, slopeRating: 128, par: 72, position: 0 }, select: { id: true } });
  teeId = tee.id;
  await prisma.tee.create({ data: { courseId: course.id, name: "Blue", courseRating: 73.1, slopeRating: 133, par: 72, position: 1 } });

  const make = async (name: string, event: Record<string, unknown>, stage: Record<string, unknown> = {}) => {
    ids[name] = (
      await prisma.event.create({
        data: {
          name: `${TAG} ${name}`,
          organizationId: org.id,
          status: "draft",
          dates: "14 Nov 2026",
          startOn: "2026-11-14",
          course: `${TAG} Links`,
          courseId: course.id,
          city: "",
          address: "",
          regDeadline: "",
          shareToken: `${TAG}-${name}-${process.pid}`,
          stages: { create: [{ position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", ...stage }] },
          ...event,
        },
        select: { id: true },
      })
    ).id;
  };
  await make("nothing-chosen", {});
  await make("event-tee", { defaultTeeId: teeId });
  await make("round-tee", {}, { teeId });
  await make("by-flight", { teePolicy: "flight" });
  await make("open-course", { courseMode: "open", courseId: null });
  await make("gross-only", {}, { scoringBasis: "gross" });
});

afterAll(async () => {
  try {
    await clean();
  } finally {
    await prisma.$disconnect();
  }
});

const factsOf = async (name: string) => (await setupSideFactsFor(ids[name]))!;

describe("the tees fact reaches the Details step through the real read", () => {
  it("fixed course with tees and nothing chosen: not done, and says so", async () => {
    const facts = await factsOf("nothing-chosen");
    expect(facts.teesOwed).toMatchObject({ rounds: [{ label: "Round 1" }], on: "event" });
    expect(setupFactsOf(facts).teesOwed).toEqual(facts.teesOwed);
    const rail = (await setupRailFor(ids["nothing-chosen"]))!;
    expect(rail.steps[0].done).toBe(false);
    expect(rail.steps[0].missing).toBe("Choose the tees it is played from.");
  });

  it.each(["event-tee", "round-tee", "by-flight", "open-course", "gross-only"])("%s: tees are not outstanding, Details is done", async (name) => {
    expect((await factsOf(name)).teesOwed).toBeNull();
    expect((await setupRailFor(ids[name]))!.steps[0].done).toBe(true);
  });
});
