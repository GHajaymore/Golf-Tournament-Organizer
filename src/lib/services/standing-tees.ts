import "server-only";
import { prisma } from "@/lib/db";
import { standardTeesFor, standingTeeRefusal, type CourseStanding, type StandardTee, type StandardTees } from "@/lib/domain/standard-tees";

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
 */
export async function keepStandingTees(organizationId: string, courseId: string, teeId: string | null): Promise<string | null> {
  const course = await prisma.course.findFirst({ where: { id: courseId, organizationId }, select: STANDING_COURSE });
  if (!course) return "That course is not one of your club's courses.";
  if (teeId !== null) {
    const refused = standingTeeRefusal(course, teeId);
    if (refused) return refused;
  }
  await prisma.course.update({ where: { id: course.id }, data: { standingTeeId: teeId } });
  return null;
}
