import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { parseHoleArray } from "@/lib/courses";

/**
 * AN EMPTY BOX IS NOT A PAR (C2), against real rows. A course saved by its name alone is stored with
 * NO card (so `parseHoleArray` is null, which is what launch reads as "missing"), and a card with one
 * blank par is refused naming the hole and writes nothing.
 *
 * Fence: one throwaway club this file creates and deletes by id; the session is a mock.
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/club-course-name-only-has-no-card.audit.test.ts
 */
const prisma = new PrismaClient();
const MARK = "zz-c2";
let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
const actions = await import("@/app/actions/courses");

const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const SI = [7, 1, 15, 5, 11, 3, 17, 9, 13, 8, 2, 16, 6, 12, 4, 18, 10, 14];
const zeros = new Array(18).fill(0);
let orgId = "";
let userId = "";

beforeAll(async () => {
  const u = await prisma.user.create({ data: { email: `${MARK}-${process.pid}@example.invalid`, name: `${MARK} owner`, emailVerifiedAt: new Date() } });
  userId = u.id;
  const o = await prisma.organization.create({
    data: { name: `${MARK} club ${process.pid}`, kind: "club", members: { create: [{ userId: u.id, role: "owner" }] } },
  });
  orgId = o.id;
  session = { eventId: "", email: u.email, viewRole: "player", name: "zz", role: "player", userId: u.id, accountId: "" };
});

afterAll(async () => {
  try {
    // By the mark, so a run that died before an id was held still cleans up.
    await prisma.course.deleteMany({ where: { organization: { name: { startsWith: MARK } } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("saveClubCourse and an empty box", () => {
  it("a name-only course is stored with no card", async () => {
    const r = await actions.saveClubCourse({ name: `${MARK} name only`, city: "", pars: zeros, yards: zeros, strokeIndex: zeros });
    expect(r.ok).toBe(true);
    const row = await prisma.course.findFirstOrThrow({ where: { organizationId: orgId, name: `${MARK} name only` } });
    expect(row.pars).toBe("");
    expect(row.strokeIndex).toBe("");
    expect(parseHoleArray(row.pars)).toBeNull();
    expect(parseHoleArray(row.strokeIndex)).toBeNull();
    expect(row.yards).not.toContain("400");
  });

  it("one blank par is refused, naming the hole, and nothing is written", async () => {
    const pars = [...PARS];
    pars[6] = 0;
    const r = await actions.saveClubCourse({ name: `${MARK} one blank`, city: "", pars, yards: zeros, strokeIndex: SI });
    expect(r).toEqual({ ok: false, error: "Par is needed for hole 7." });
    expect(await prisma.course.count({ where: { organizationId: orgId, name: `${MARK} one blank` } })).toBe(0);
  });

  it("pars with no index save pars and an empty index; some index boxes blank is refused", async () => {
    const r = await actions.saveClubCourse({ name: `${MARK} gross`, city: "", pars: PARS, yards: zeros, strokeIndex: zeros });
    expect(r.ok).toBe(true);
    const row = await prisma.course.findFirstOrThrow({ where: { organizationId: orgId, name: `${MARK} gross` } });
    expect(parseHoleArray(row.pars)).toEqual(PARS);
    expect(row.strokeIndex).toBe("");
    const si = [...SI];
    si[6] = 0;
    const bad = await actions.saveClubCourse({ name: `${MARK} some blank`, city: "", pars: PARS, yards: zeros, strokeIndex: si });
    expect(bad).toEqual({ ok: false, error: "Stroke index is needed for hole 7." });
  });

  it("a full card still saves, as typed", async () => {
    const r = await actions.saveClubCourse({ name: `${MARK} full`, city: "", pars: PARS, yards: zeros, strokeIndex: SI });
    expect(r.ok).toBe(true);
    const row = await prisma.course.findFirstOrThrow({ where: { organizationId: orgId, name: `${MARK} full` } });
    expect(parseHoleArray(row.pars)).toEqual(PARS);
    expect(parseHoleArray(row.strokeIndex)).toEqual(SI);
  });
});
