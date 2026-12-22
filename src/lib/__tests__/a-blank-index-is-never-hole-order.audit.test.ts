import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { parseHoleArray } from "@/lib/courses";

/**
 * A BLANK STROKE INDEX IS NEVER SAVED AS HOLE ORDER (S2b), against real rows: what each door hands back and
 * what each writes. The worked card and the rule are in `a-blank-index-is-never-hole-order.test.ts`.
 *
 * Fence: one throwaway club this file creates and deletes by its mark; the session and the directory are mocks.
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-blank-index-is-never-hole-order.audit.test.ts
 */
const prisma = new PrismaClient();
const MARK = "zz-s2b";
const DIRECTORY_ID = "zz-s2b-directory";
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const SI = [7, 1, 15, 3, 11, 5, 17, 9, 13, 8, 2, 16, 6, 12, 4, 18, 10, 14];
// The directory's card: the 3rd a four and the 16th a four, and no index (eighteen zeros is how it says so).
const SOURCE_PARS = PARS.map((p, i) => (i === 2 || i === 15 ? 4 : p)).map((p, i) => (i === 3 || i === 12 ? 4 : p));
const zeros = new Array(18).fill(0);

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/course-directory", async (original) => ({
  ...(await original<typeof import("@/lib/services/course-directory")>()),
  fetchLiveDirectoryCourse: async (id: string) =>
    id === DIRECTORY_ID
      ? {
          id, name: "zz directory", city: "", state: "", country: "", website: "", address: "", tees: [],
          card: { usable: true as const, pars: SOURCE_PARS, strokeIndex: zeros, yards: zeros },
        }
      : null,
}));

const courses = await import("@/app/actions/courses");
const { saveCustomCourse } = await import("@/app/actions/tournament");
const { clubCourses, eventCourses } = await import("@/lib/services/courses");

let orgId = "";
let eventId = "";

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
      organizationId: orgId, name: `${MARK} medal`, status: "live", shape: "series", format: "stroke", formationRule: "balanced",
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: `${MARK}-s-${process.pid}`, registrationToken: `${MARK}-r-${process.pid}`,
    },
  })).id;
  session = { eventId, email: u.email, viewRole: "admin", name: `${MARK} owner`, role: "admin", userId: u.id, accountId: "" };
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const makeCourse = (what: string, data: { pars: string; strokeIndex: string; yards?: string; sourceUrl?: string }) =>
  prisma.course.create({ data: { organizationId: orgId, name: `${MARK} ${what}`, city: "", yards: "[]", ...data } });

describe("the club's course list", () => {
  it("a course with pars and no index is handed over with its pars and NO index, and no lengths made up", async () => {
    const c = await makeCourse("pars only", { pars: JSON.stringify(PARS), strokeIndex: "" });
    await prisma.eventCourse.create({ data: { eventId, courseId: c.id } });
    for (const list of [await clubCourses(orgId, eventId), await eventCourses(eventId)]) {
      const got = list.find((x) => x.id === c.id);
      expect(got?.pars).toEqual(PARS);
      expect(got?.strokeIndex, "a stroke index nobody entered").toEqual([]);
      expect(got?.yards, "lengths nobody entered").toEqual([]);
      expect(got?.hasCard).toBe(false);
    }
  });

  it("a course with a name alone is handed over with no pars", async () => {
    const c = await makeCourse("name only", { pars: "", strokeIndex: "" });
    expect((await clubCourses(orgId, null)).find((x) => x.id === c.id)?.pars).toEqual([]);
  });
});

describe("the event's own card, from score entry's prompt", () => {
  it("a blank index is refused and nothing is written", async () => {
    const r = await saveCustomCourse(`${MARK} links`, "", PARS, zeros, zeros);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("troke index") });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).customStrokeIndex).toBe("");
  });

  it("CONTROL: the printed index saves as printed, and a card with no lengths is a card", async () => {
    expect(await saveCustomCourse(`${MARK} links`, "", PARS, zeros, SI)).toEqual({ ok: true });
    const row = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(parseHoleArray(row.customStrokeIndex)).toEqual(SI);
    expect(parseHoleArray(row.customPars)).toEqual(PARS);
    expect(row.customYards, "a length nobody entered").not.toContain("400");
  });
});

describe("taking the directory's card", () => {
  const sourceUrl = `https://api.opengolfapi.org/api/v1/courses/${DIRECTORY_ID}`;

  it("a directory card with no index takes its pars and KEEPS the club's own index, and says so", async () => {
    const c = await makeCourse("keeps its index", { pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), sourceUrl });
    // What the check compared, as the screen sends it with Take (D22): the club's card and the directory's.
    const judged = { club: { pars: PARS, strokeIndex: SI }, source: { pars: SOURCE_PARS, strokeIndex: zeros } };
    expect(await courses.applySourceCard(c.id, "ask", judged)).toMatchObject({ ok: true, keptOwnIndex: true });
    const row = await prisma.course.findUniqueOrThrow({ where: { id: c.id } });
    expect(parseHoleArray(row.pars)).toEqual(SOURCE_PARS);
    expect(parseHoleArray(row.strokeIndex), "the club's index was wiped by a card that has none").toEqual(SI);
    expect(row.verifiedAt, "nobody compared the index, so the card is not marked checked").toBeNull();
  });

  it("the source check does not list eighteen index differences against a card with no index", async () => {
    const c = await makeCourse("compared", { pars: JSON.stringify(SOURCE_PARS), strokeIndex: JSON.stringify(SI), sourceUrl });
    expect((await courses.checkCourseAgainstSource(c.id)).differences).toEqual([]);
  });
});

describe("saving a course whose index the directory never had", () => {
  it("keeps the stored 'no index' marker, so its gross rounds keep their card", async () => {
    const c = await makeCourse("zero marker", { pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(zeros) });
    const r = await courses.saveClubCourse({ id: c.id, name: `${MARK} zero marker`, city: "Elsewhere", pars: PARS, yards: zeros, strokeIndex: zeros });
    expect(r.ok).toBe(true);
    const row = await prisma.course.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.city).toBe("Elsewhere");
    expect(parseHoleArray(row.strokeIndex)).toEqual(zeros);
  });
});
