import "server-only";
import { prisma } from "../db";
import { asksAfterItsCourse, courseGoneFrom } from "../domain/copied-course";

/**
 * THE COURSE A TOURNAMENT STILL NEEDS, for several at once (P-COPY-CARD): the name of the course it was last played at when that
 * course is no longer in the club's courses and nothing has taken its place, by event id; absent is nothing to ask. The rule is
 * `courseGoneFrom`; this reads its two facts, in two queries, and only for a tournament that remembers a course and has none.
 * Read by the Event details screen and by `eventNextForMany`, so the course line, the Now stop and the one job say one thing.
 */
export async function courseGoneForMany(
  events: readonly { id: string; courseId: string | null; fromCourseId: string; course: string; customPars: string }[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const asking = events.filter(asksAfterItsCourse);
  if (asking.length === 0) return out;
  const [there, links] = await Promise.all([
    prisma.course.findMany({ where: { id: { in: asking.map((e) => e.fromCourseId) } }, select: { id: true } }),
    prisma.eventCourse.findMany({ where: { eventId: { in: asking.map((e) => e.id) } }, select: { eventId: true }, distinct: ["eventId"] }),
  ]);
  const stillThere = new Set<string>(there.map((c) => c.id));
  const linked = new Set<string>(links.map((l) => l.eventId));
  for (const e of asking) {
    const gone = courseGoneFrom(e, { stillThere: stillThere.has(e.fromCourseId), linked: linked.has(e.id) });
    if (gone !== null) out.set(e.id, gone);
  }
  return out;
}
