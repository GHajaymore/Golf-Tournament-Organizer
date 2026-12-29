import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { seedOrganizer, MEDAL_COURSE } from "./organizer-fixture.mjs";

/**
 * THE NEW ORGANIZER OF `organizer-fixture.mjs`, WITH A COURSE WHOSE TEES ARE NOT 72.0 / 113.
 *
 * That fixture's catalogue course is rated 72.0 / 113 over par 72 on purpose: a
 * course handicap equals the index, so a medal's net can be worked by hand. It
 * is also why no walk from an empty club could tell a tee that was READ from a
 * tee that was not: both give the index. A net knockout's strokes are the case
 * where that matters (finding F2, 28 Dec 2026), so this is the same organizer
 * and the same course in the catalogue with its one set rated 71.3 / 128.
 *
 * Nothing new to sweep: the catalogue row is the organizer fixture's own, and
 * `teardownOrganizer` removes it with everything else the run made.
 */
export const RATED = { courseRating: 71.3, slopeRating: 128, par: 72 };

export async function seedOrganizerOnRatedTees() {
  const seeded = await seedOrganizer();
  const prisma = new PrismaClient();
  try {
    const row = await prisma.courseCatalog.findFirstOrThrow({ where: { name: MEDAL_COURSE }, select: { id: true, tees: true } });
    const tees = JSON.parse(row.tees);
    if (!Array.isArray(tees) || tees.length !== 1) throw new Error(`the organizer fixture's course no longer has exactly one set: ${row.tees}`);
    await prisma.courseCatalog.update({ where: { id: row.id }, data: { tees: JSON.stringify(tees.map((t) => ({ ...t, ...RATED }))) } });
    return seeded;
  } finally {
    await prisma.$disconnect();
  }
}
