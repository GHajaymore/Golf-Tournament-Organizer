import "dotenv/config";
import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A CLUB DELETED MID-REQUEST (B53). /event calls `courseLibraryFor`; its org lookup is
 * null-tolerant (`org?.defaultCourseId`). If the club goes between the page's session
 * check and this read, the screen must degrade to an empty library, not throw.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/course-library-club-deleted-mid-request.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-b53-deleted-club";

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("courseLibraryFor for a club that no longer exists", () => {
  it("does not throw and returns an empty, safe library", async () => {
    const { courseLibraryFor } = await import("@/lib/services/course-library-view");
    let orgId = "";
    try {
      const org = await prisma.organization.create({
        data: { name: `${TAG} ${Date.now()}` },
      });
      orgId = org.id;
      // CONTROL: the row existed, and is now gone.
      expect(await prisma.organization.findUnique({ where: { id: orgId } })).not.toBeNull();
      await prisma.organization.delete({ where: { id: orgId } });
      expect(await prisma.organization.findUnique({ where: { id: orgId } })).toBeNull();

      const data = await courseLibraryFor(orgId, null, "anything");
      expect(data.courses).toEqual([]);
      expect(data.homeCourseId).toBeNull();
      expect(data.openCourseId).toBeNull();
      expect(typeof data.cardScanAvailable).toBe("boolean");
    } finally {
      await cleanup();
    }
  });
});
