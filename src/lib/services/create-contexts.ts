import "server-only";
import { prisma } from "@/lib/db";
import { clubToday } from "@/lib/domain/club-clock";
import { golfRegister } from "@/lib/domain/golf-terms";
import { isLaunched } from "@/lib/domain/lifecycle-state";
import { resolveLocale } from "@/lib/domain/locale";
import { createCourse } from "@/lib/domain/create-answers";
import { STANDING_COURSE } from "@/lib/services/standing-tees";
import { organizationsForOrganizer } from "@/lib/services/organization";
import { activeEvents, limitStatus } from "@/lib/services/limits";
import { wipesOnClose } from "@/lib/domain/close-terms";
import { planFor } from "@/lib/plans";
import type { CreateContext } from "@/lib/domain/create-context";
import type { CreateLimit } from "@/lib/domain/create-rows";

/**
 * THE PLAN'S LIMIT, ASKED WHEN THE SCREEN LOADS (RD-06): the tournament that has used the club's allowance, or null while the club may
 * make another, or while limits are not enforced for it. Read from the one gate (`limitStatus`, `activeEvents`), so this screen and the
 * refusal `createTournament` gives cannot disagree about whether, or about which event.
 *
 * `long`: may this club run an event over weeks at all? Not where the Par terms hold (`wipesOnClose`): there a tournament's rounds
 * fall within a week and one nobody completes is removed fourteen days after its first golf, a knockout and a league with it
 * (`services/par-sweep.ts` asks no shape). The card offers no event the terms would then refuse or remove (ruling 13, 14 Dec 2026).
 */
async function limitFor(organizationId: string, planTermsApply: boolean): Promise<CreateLimit | null> {
  const status = await limitStatus(organizationId);
  if (!status.enforced || status.activeEvents.allowed) return null;
  const running = (await activeEvents(organizationId))[0];
  if (!running) return null;
  return {
    planName: planFor(status.plan).name,
    max: status.activeEvents.limit ?? 1,
    long: !wipesOnClose({ planTermsApply, plan: status.plan, shape: "knockout", retainUntil: null, archivedAt: null }),
    running: { id: running.id, name: running.name, state: isLaunched(running.status) ? "Published" : "Not published yet" },
  };
}

/**
 * WHAT THE CREATE NEEDS TO KNOW OF EACH CLUB THE PERSON ORGANIZES (R5): the club's own day and locale (the first day
 * is proposed and checked in the club's time, never the server's), which golf it speaks (the kind words), its home
 * course (the one-course answer, already chosen) with the tees the club plays it from (RD-05: the same rows and the same
 * rule as the Courses screen, `STANDING_COURSE` and `standardTeesFor`), and its plan (what is said before anything is made).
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
  // The home courses alone carry their tees: every other course is a name to choose.
  const homes = await prisma.course.findMany({
    where: { id: { in: rows.map((r) => r.defaultCourseId).filter((id): id is string => !!id) } },
    select: { ...STANDING_COURSE, organizationId: true },
  });
  const home = new Map(homes.map((c) => [c.id, c]));
  // Every course of each club, for "two or more courses". This and `/new`'s own loader (`SetupOrg`) read the same facts
  // twice while both doors exist; the duplicate dies with `SetupQuestions` at R17.
  const all = await prisma.course.findMany({
    where: { organizationId: { in: orgs.map((o) => o.id) } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, organizationId: true },
  });
  const limits = await Promise.all(orgs.map((o) => limitFor(o.id, o.termsApply)));
  return orgs.map((o, i) => {
    const row = byId.get(o.id);
    const course = row?.defaultCourseId ? home.get(row.defaultCourseId) : undefined;
    return {
      organizationId: o.id,
      name: o.name,
      today: clubToday(row?.timeZone ?? ""),
      locale: resolveLocale(row ?? null),
      register: golfRegister(row?.country ?? o.country, row?.golfTerms),
      // Only a course of THIS club: the writer links the home course through the same test.
      home: course && course.organizationId === o.id ? createCourse(course) : null,
      courses: all.filter((c) => c.organizationId === o.id).map((c) => ({ id: c.id, name: c.name })),
      plan: o.plan,
      termsApply: o.termsApply,
      limit: limits[i],
    };
  });
}
