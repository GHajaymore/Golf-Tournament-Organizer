import { prisma } from "@/lib/db";

/**
 * A PERSON AT THE CLUB HAS LOOKED AT THIS CARD AND SAYS IT MATCHES.
 *
 * The one writer of a course's `verifiedAt` / `verifiedBy`: "Mark as checked"
 * on the course screen (`verifyCourseCard`) and the scorecard step of the setup
 * questionnaire (`createEventFromAnswers`) both come here, so the two cannot
 * come to mean different things. Scoped to the organization — the caller has
 * already decided who may.
 *
 * `asRead`: the card the caller judged the press on. One saved since is not the
 * card anybody looked at: it is left unmarked, and the answer is false.
 */
export async function markCourseCardChecked(courseId: string, organizationId: string, by: string, asRead?: { pars: string; strokeIndex: string }): Promise<boolean> {
  const wrote = await prisma.course.updateMany({
    where: { id: courseId, organizationId, ...(asRead ? { pars: asRead.pars, strokeIndex: asRead.strokeIndex } : {}) },
    data: { verifiedAt: new Date(), verifiedBy: by },
  });
  return wrote.count > 0;
}
