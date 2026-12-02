import "server-only";
import { prisma } from "@/lib/db";
import { clubToday } from "@/lib/domain/club-clock";
import { golfRegister } from "@/lib/domain/golf-terms";
import { resolveLocale } from "@/lib/domain/locale";
import { organizationsForOrganizer } from "@/lib/services/organization";
import type { CreateContext } from "@/lib/domain/create-context";

/**
 * WHAT THE CREATE NEEDS TO KNOW OF EACH CLUB THE PERSON ORGANIZES (R5): the club's own day and locale (the first day
 * is proposed and checked in the club's time, never the server's), which golf it speaks (the kind words), its home
 * course (the one-course answer, already chosen) and its plan (what is said before anything is made).
 *
 * In the order a new tournament is filed by (`organizationsForOrganizer`), so the first IS the one chosen silently.
 * Somebody who organizes nothing yet gets the one about to be made: a personal outfit, on the server's day until it
 * has a zone, in the words of the country the person said (`country`).
 */
export async function createContextsFor(email: string, country: string): Promise<CreateContext[]> {
  const orgs = await organizationsForOrganizer(email);
  if (orgs.length === 0) {
    return [
      {
        organizationId: "",
        name: "",
        today: clubToday(""),
        locale: resolveLocale(null),
        register: golfRegister(country),
        home: null,
        courses: [],
        plan: "free",
        termsApply: true,
      },
    ];
  }
  const rows = await prisma.organization.findMany({
    where: { id: { in: orgs.map((o) => o.id) } },
    select: { id: true, timeZone: true, locale: true, country: true, golfTerms: true, defaultCourseId: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const homes = await prisma.course.findMany({
    where: { id: { in: rows.map((r) => r.defaultCourseId).filter((id): id is string => !!id) } },
    select: { id: true, name: true, organizationId: true },
  });
  const home = new Map(homes.map((c) => [c.id, c]));
  // Every course of each club, for "two or more courses". This and `/new`'s own loader (`SetupOrg`) read the same facts
  // twice while both doors exist; the duplicate dies with `SetupQuestions` at R17.
  const all = await prisma.course.findMany({
    where: { organizationId: { in: orgs.map((o) => o.id) } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, organizationId: true },
  });
  return orgs.map((o) => {
    const row = byId.get(o.id);
    const course = row?.defaultCourseId ? home.get(row.defaultCourseId) : undefined;
    return {
      organizationId: o.id,
      name: o.name,
      today: clubToday(row?.timeZone ?? ""),
      locale: resolveLocale(row ?? null),
      register: golfRegister(row?.country ?? o.country, row?.golfTerms),
      // Only a course of THIS club: the writer links the home course through the same test.
      home: course && course.organizationId === o.id ? { id: course.id, name: course.name } : null,
      courses: all.filter((c) => c.organizationId === o.id).map((c) => ({ id: c.id, name: c.name })),
      plan: o.plan,
      termsApply: o.termsApply,
    };
  });
}
