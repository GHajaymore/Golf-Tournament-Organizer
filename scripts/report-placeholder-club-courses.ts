/**
 * READ-ONLY. Counts stored club courses that carry the old "name only" placeholder card: pars exactly
 * 18 x 4, stroke index exactly 1..18 in order, yards exactly 18 x 400 (what `saveClubCourse` used to
 * invent for blank boxes). Prints a COUNT only, no names. Changes nothing; there is no write in it.
 *
 *   DOTENV_CONFIG_PATH=<main checkout>/.env npx tsx scripts/report-placeholder-club-courses.ts
 *
 * Local development database only (refuses any other host).
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { isPlaceholderCard } from "../src/lib/domain/club-course-card";

for (const name of ["PRISMA_DATABASE_URL", "DATABASE_URL"]) {
  const url = process.env[name];
  if (!url) continue;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) throw new Error(`Refusing: ${name} is not this machine.`);
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.course.findMany({ select: { pars: true, yards: true, strokeIndex: true } });
    const hits = rows.filter((r) => isPlaceholderCard(r.pars, r.yards, r.strokeIndex)).length;
    console.log(`club courses stored: ${rows.length}; placeholder fingerprint (18x4, SI 1..18, 18x400): ${hits}`);
  } finally {
    await prisma.$disconnect();
  }
}
main();
