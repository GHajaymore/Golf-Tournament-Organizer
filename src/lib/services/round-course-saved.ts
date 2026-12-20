import "server-only";
import { courseJustRemovedFor, justScored, roundMovedLine, roundsCourseClosedRound } from "../domain/course-after-scores-words";
import { coursePlayedAt } from "./course-after-scores";
import { otherRoundsGivenACard } from "./course-not-chosen";
import { enteredCardCount } from "./round-cards";
import type { LockDb } from "./tournament-facts";
import { tournamentRead } from "./tournament-read";

/**
 * A ROUND'S COURSE SAVED, under the lock: what is asked again, the write, and the line on the record (golf ruling, 20 Dec 2026).
 *
 * Two presses move a round: its own course (`setStageCourse`) and one save for the whole round (`saveRound`). Both asked the rounds rule
 * before the Event was locked, and only the first asked again after it, so scores that landed while the other was being pressed were
 * moved to a course nobody played. Both ask here now, after `lockEventFirst` and BEFORE anything else of the save is written, because a
 * format written first changes what a score on the round is.
 */

/** A course looked up in the club's library before the lock, to be named if it has gone since. */
export interface CourseGoing {
  id: string;
  name: string;
}

interface Pressed {
  assistant: boolean;
  /** The same press held something besides the course, which a refusal does not save either. */
  otherChanges: boolean;
}

/** What the move was allowed on. Null where the round has gone: the write (`writeRoundVenue`) says so. */
export type RoundMayMove = { ok: true; from: { round: string; course: string | null; onTheRecord: boolean } | null };

/** "ask-again": the tournament was completed or the round closed meanwhile, and the rounds rule has the words for it. */
export async function roundMayMove(
  tx: LockDb,
  eventId: string,
  stageId: string,
  going: CourseGoing | null,
  by: Pressed,
): Promise<RoundMayMove | { ok: false; error: string } | "ask-again"> {
  const t = await tournamentRead(tx, eventId);
  const round = t?.rounds.find((r) => r.id === stageId);
  if (!t || !round) return { ok: true, from: null };

  const justPlayed = (await enteredCardCount(eventId, stageId, tx)) > 0;
  if (t.completed || (round.closed && justPlayed)) return "ask-again";
  const course = coursePlayedAt(t, stageId);
  if (justPlayed) {
    const at = { round: round.name, course, knockout: round.knockout, published: t.published };
    return { ok: false, error: justScored(at, by.assistant, by.otherChanges) };
  }
  if (going) {
    const gone = await courseGoneSince(tx, going, round.name);
    if (gone) return { ok: false, error: gone };
    // The tournament's first course is read by every round that names none: a closed one scored without would be given a card.
    const closed = new Set(t.rounds.filter((r) => r.closed).map((r) => r.id));
    const inTheWay = (await otherRoundsGivenACard(eventId, stageId, tx)).find((r) => closed.has(r.stageId));
    if (inTheWay) return { ok: false, error: roundsCourseClosedRound(round.name, inTheWay.round) };
  }
  return { ok: true, from: { round: round.name, course, onTheRecord: t.published && !t.casual } };
}

/**
 * Has somebody removed this course from the club's list while `forWhat` was being given it? The sentence, or null: and then it is held
 * until this is saved, so that it cannot be removed in between.
 */
export async function courseGoneSince(tx: LockDb, going: CourseGoing, forWhat: string): Promise<string | null> {
  await tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${going.id} FOR KEY SHARE`;
  const there = await tx.course.findUnique({ where: { id: going.id }, select: { id: true } });
  return there ? null : courseJustRemovedFor(forWhat, going.name);
}

/** The move is written (`writeRoundVenue`): once the field has been told where it plays, that is on the record. Its nine and its tees are not a move. */
export async function recordMovedRound(tx: LockDb, eventId: string, stageId: string, from: RoundMayMove["from"], actor: string): Promise<void> {
  if (!from?.onTheRecord) return;
  const after = await tournamentRead(tx, eventId);
  const to = after && coursePlayedAt(after, stageId);
  if (to && to !== from.course) {
    await tx.auditLog.create({ data: { eventId, matchId: null, actor, action: "round.course-changed", detail: roundMovedLine(from.round, from.course, to) } });
  }
}
