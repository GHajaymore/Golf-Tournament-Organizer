import "server-only";
import { lockEventFirst } from "./round-cards";
import type { LockDb } from "./tournament-facts";

/**
 * EVERY TOURNAMENT A COURSE OF THE CLUB'S REACHES, and all of them held at once.
 *
 * A change to the course itself (it is removed, one of its sets of tees is, or its card is corrected or typed) is asked about in each
 * tournament that uses it. A CASUAL ROUND IS KEPT IN THE PLAYER'S OWN NAME, in an organization of its own, so they are looked for
 * everywhere and not only in the club.
 */

/** Every tournament that names this course, has it among its own, or has a round or a match at it, in ANY organization. */
async function tournamentsWithTheCourse(tx: LockDb, courseId: string): Promise<string[]> {
  const rows = await tx.event.findMany({
    where: { OR: [{ courseId }, { courses: { some: { courseId } } }, { stages: { some: { courseId } } }, { matches: { some: { courseId } } }] },
    select: { id: true },
  });
  return rows.map((e) => e.id).sort();
}

/**
 * Each of them locked, in the order of their ids so that two presses cannot each wait for the other, and then the course: a score, or a
 * round given this course, that lands while somebody is pressing is seen. `also` is the tournament being pressed in, which may not have
 * the course yet.
 *
 * Null where a tournament took the course in between: it was not locked, so the press is told to try again.
 */
export async function holdEveryTournamentAt(tx: LockDb, courseId: string, also: readonly string[] = []): Promise<string[] | null> {
  const locked = [...new Set([...(await tournamentsWithTheCourse(tx, courseId)), ...also])].sort();
  for (const id of locked) await lockEventFirst(tx, id);
  await tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId} FOR UPDATE`;
  const now = await tournamentsWithTheCourse(tx, courseId);
  return now.some((id) => !locked.includes(id)) ? null : now;
}
