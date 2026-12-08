/**
 * HOW MANY STORED CARDS HOLD A BLANK OR ZERO PAR (foundation fix S2) — counts only.
 *
 *   npx tsx --env-file=.env scripts/count-blank-par-cards.ts
 *
 * READ-ONLY on every real row: it selects, counts and prints numbers. It never
 * updates a card and never runs `--revalidate`, which destroys the cards it
 * refuses (docs/claude/course-cards.md). It prints counts, never a name or id.
 *
 * Its CONTROL: before it reports, it creates one throwaway `zz-s2-control`
 * organization with a course and a tee that DO hold a zero par, proves the
 * count finds them (and a clean course beside them is not found), and deletes
 * the fixture in a `finally`. A count that cannot find a seeded blank is not a
 * count; if the control fails the script exits 1 and reports no figure.
 *
 * Judged by `storedParsAreBlank` (src/lib/domain/blank-par.ts): an empty row,
 * or any hole that is not a positive number. A TEE's empty row means "inherit
 * the course" and is not a blank; a COURSE's empty row is.
 *
 * Refuses a database that is not on this machine: this is the development
 * database only, never production (Hard rule 1).
 */
import { PrismaClient } from "@prisma/client";
import { storedParsAreBlank } from "../src/lib/domain/blank-par";

const url = process.env.DATABASE_URL ?? "";
if (!url) {
  console.error("No DATABASE_URL — run with --env-file=.env");
  process.exit(2);
}
let host: string;
try {
  host = new URL(url).hostname.toLowerCase();
} catch {
  console.error("DATABASE_URL is not a URL this script can read the host from. Refusing.");
  process.exit(2);
}
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  console.error(`Refusing a database at "${host}": this count is for the development database only.`);
  process.exit(2);
}

const prisma = new PrismaClient();
const FULL = JSON.stringify([4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5]);
const SI = JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1));

async function count(organizationId?: string) {
  const where = organizationId ? { organizationId } : {};
  const courses = await prisma.course.findMany({ where, select: { pars: true } });
  const tees = await prisma.tee.findMany({
    where: organizationId ? { course: { organizationId } } : {},
    select: { pars: true },
  });
  return {
    courses: courses.length,
    coursesBlank: courses.filter((c) => storedParsAreBlank(c.pars)).length,
    tees: tees.length,
    // A tee with an empty row inherits its course: only a row that is filled in AND holds a blank counts.
    teesBlank: tees.filter((t) => t.pars.trim() !== "" && storedParsAreBlank(t.pars)).length,
  };
}

async function control(): Promise<boolean> {
  const org = await prisma.organization.create({
    data: { name: `zz-s2-control-${Date.now()}`, kind: "club" },
  });
  try {
    const blankRow = JSON.stringify([4, 5, 4, 4, 3, 5, 0, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5]);
    const bad = await prisma.course.create({
      data: { organizationId: org.id, name: "zz-s2-blank", pars: blankRow, yards: "", strokeIndex: SI },
    });
    await prisma.tee.create({ data: { courseId: bad.id, name: "zz-s2-tee", pars: blankRow } });
    await prisma.course.create({
      data: { organizationId: org.id, name: "zz-s2-clean", pars: FULL, yards: "", strokeIndex: SI },
    });
    const found = await count(org.id);
    const ok = found.courses === 2 && found.coursesBlank === 1 && found.tees === 1 && found.teesBlank === 1;
    console.log(`control (zz fixture, 1 blank course + 1 blank tee + 1 clean course): ${ok ? "FOUND" : "NOT FOUND"} ${JSON.stringify(found)}`);
    return ok;
  } finally {
    await prisma.organization.delete({ where: { id: org.id } });
  }
}

async function main() {
  try {
    if (!(await control())) {
      console.error("The control did not find its seeded blank par, so no figure is reported.");
      process.exitCode = 1;
    } else {
      const n = await count();
      console.log(`database host: ${host} (local)`);
      console.log(`courses: ${n.courses}, holding a blank or zero par: ${n.coursesBlank}`);
      console.log(`tees: ${n.tees}, holding a blank or zero par (empty = inherits, not counted): ${n.teesBlank}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
