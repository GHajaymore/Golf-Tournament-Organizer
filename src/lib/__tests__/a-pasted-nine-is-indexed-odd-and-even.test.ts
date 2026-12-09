import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * S6, the importer half (gate 1 on #1511): a nine pasted or photographed on Courses is SAVED as eighteen holes, and
 * its eighteen-hole index was saved `[k, k + 9]`. Once saved it is an eighteen-hole card, so `applyNine` keeps it as
 * the club's own index: a nine typed on Courses was dealt 5 and 4 off 9, the same nine pasted 9 and 0.
 *
 * By the Rules (Appendix E; the Golf Pro's ruling, 6 Dec 2026): nine-hole index k is 2k - 1 on loop one and 2k on
 * loop two. The expectation is written out by hand below, not computed.
 */

const session = { email: "zz-s6-import@example.invalid", name: "zz organizer", eventId: "zz-s6-event", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/club-archive", async (orig) => ({ ...(await orig<object>()), assertEventWritable: async () => {} }));
vi.mock("@/lib/db", () => ({ prisma: { event: { findUnique: async () => ({ organizationId: "zz-s6-org" }) } } }));

const saved: { pars: string; yards: string; strokeIndex: string }[] = [];
vi.mock("@/lib/services/course-library", async (orig) => ({
  ...(await orig<object>()),
  addCourseToLibrary: async (args: { data: { pars: string; yards: string; strokeIndex: string } }) => {
    saved.push(args.data);
    return { ok: true, courseId: "zz-s6-course" };
  },
}));

const { importClubCourseCard } = await import("@/app/actions/courses");

beforeEach(() => {
  saved.length = 0;
});

describe("a nine pasted on Courses is saved with the odd and even index (S6)", () => {
  it("nine-hole index [5,9,1,3,7,8,2,4,6] is saved as [9,17,1,5,13,15,3,7,11] then [10,18,2,6,14,16,4,8,12]", async () => {
    const res = await importClubCourseCard({
      name: "zz-s6 Pasted Nine",
      pars: "4 4 3 5 4 4 3 5 4",
      strokeIndex: "5 9 1 3 7 8 2 4 6",
      holes: 9,
    });
    expect(res).toEqual({ ok: true, courseId: "zz-s6-course" });
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0].pars)).toEqual([4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4]);
    // Loop one 2k - 1, loop two 2k; before the fix, [5,9,1,3,7,8,2,4,6, 14,18,10,12,16,17,11,13,15].
    expect(JSON.parse(saved[0].strokeIndex)).toEqual([9, 17, 1, 5, 13, 15, 3, 7, 11, 10, 18, 2, 6, 14, 16, 4, 8, 12]);
  });

  it("an eighteen-hole card is saved exactly as pasted", async () => {
    const si = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
    await importClubCourseCard({
      name: "zz-s6 Pasted Eighteen",
      pars: "4 5 3 4 4 4 3 4 5 4 4 3 4 5 4 3 4 4",
      strokeIndex: si.join(" "),
      holes: 18,
    });
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0].strokeIndex)).toEqual(si);
  });
});
