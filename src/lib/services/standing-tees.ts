import "server-only";
import { prisma } from "@/lib/db";
import { standardTeesFor, standingTeeRefusal, type CourseStanding, type StandardTee, type StandardTees } from "@/lib/domain/standard-tees";
import { chosenOverUnseen, type TeePress, type TeesRefusal } from "@/lib/services/tee-press";

/**
 * A CLUB'S STANDING TEES, read and written in one place (RD-04). The rule is `domain/standard-tees.ts`; this is its
 * rows. Whoever calls the write has already decided that the person may change this club.
 */

/** What the rule reads of a course. One select, so no caller can leave out a set's gender or its ratings. */
export const STANDING_COURSE = {
  id: true,
  name: true,
  standingTeeId: true,
  tees: {
    orderBy: [{ position: "asc" as const }, { name: "asc" as const }],
    select: { id: true, courseId: true, name: true, gender: true, courseRating: true, slopeRating: true },
  },
};

export interface StandingCourse {
  id: string;
  name: string;
  standingTeeId: string | null;
  tees: StandardTee[];
}

/** What is asked of a club for this course as if it had said nothing yet: the question and why it must be asked. */
export function standardTeesAsked<T extends StandardTee>(course: CourseStanding<T>): StandardTees<T> {
  return standardTeesFor({ ...course, standingTeeId: null });
}

/** Every course of the club, by name, with what the rule reads; or, with `only`, those of them. */
export async function standingCourses(organizationId: string, only?: readonly string[]): Promise<StandingCourse[]> {
  return prisma.course.findMany({ where: { organizationId, ...(only ? { id: { in: [...only] } } : {}) }, orderBy: { name: "asc" }, select: STANDING_COURSE });
}

/**
 * Keep (or, with null, clear) a course's standing set. The course is read WITH the club's id and the set among that
 * course's own, so another club's course or tees are refused in words. Returns the refusal, or null once kept.
 *
 * `press` says the set the box showed (the Golf Product Lead, 23 Dec 2026). The box shows a set only while it can be used
 * (`standardTeesFor`), so that is what it is compared with, never the column: a stored set whose rating was taken off is drawn as
 * "Not chosen yet", and compared with the column the club could never choose again. No tournament is locked for a club's course, so
 * the write is made only over the answer read here; one that landed in between is read, and judged, again.
 */
export async function keepStandingTees(organizationId: string, courseId: string, teeId: string | null, press?: TeePress): Promise<TeesRefusal | null> {
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId }, select: STANDING_COURSE });
  if (!course) return { ok: false, error: "That course is not one of your club's courses." };
  if (teeId !== null) {
    const refused = standingTeeRefusal(course, teeId);
    if (refused) return { ok: false, error: refused };
  }
  const standard = standardTeesFor(course);
  const unseen = await chosenOverUnseen(prisma, standard.state === "set" ? standard.tee.id : null, teeId, press, { standardAt: course.name });
  if (unseen) return unseen;
  if (course.standingTeeId === teeId) return null;
  const { count } = await prisma.course.updateMany({ where: { id: course.id, standingTeeId: course.standingTeeId }, data: { standingTeeId: teeId } });
  return count > 0 ? null : keepStandingTees(organizationId, courseId, teeId, press);
}
