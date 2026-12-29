import "server-only";
import { courseJustRemovedFor, justScored, roundMovedLine, roundsCourseClosedRound, type OnlyChanged } from "../domain/course-after-scores-words";
import { otherRoundsSideGamesRefusal } from "../domain/course-put-right";
import { coursePlayedAt, whatTheCardWouldChange } from "./course-after-scores";
import { otherRoundsGivenACard } from "./course-not-chosen";
import { enteredCardCount } from "./round-cards";
import { movedCardRefusalFor, type RoundCardAsked } from "./round-venue";
import type { LockDb } from "./tournament-facts";
import { tournamentRead } from "./tournament-read";

/**
 * A ROUND'S COURSE SAVED, under the lock: what is asked again, the write, and the line on the record (golf ruling, 20 Dec 2026).
 *
 * Two presses move a round: its own course (`setStageCourse`) and one save for the whole round (`saveRound`). Both asked the rounds rule
 * before the Event was locked, and only the first asked again after it, so scores that landed while the other was being pressed were
 * moved to a course nobody played. Both ask here now, after `lockEventFirst` and BEFORE anything else of the save is written, because a
 * format written first changes what a score on the round is.
 *
 * AND THE CARD OF THE COURSE IT IS GOING TO (M14b, 27 Dec 2026): both asked it before the lock (`venueAsked`) and neither after. A card
 * save holds the course while it writes, so a move that waited behind one that emptied the stroke index put a published round on a
 * course with no card. The same function asks it here (`movedCardRefusalFor`), straight after the course row is held.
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
  /** The round stays at its course and the press changed only this about where it is played. Left out: its course was. */
  only?: OnlyChanged;
}

/** What a press that leaves the round at its course changed about where it is played: its tees or its nine alone, or null. */
export function onlyItsTeesOrNine({ from, to }: Record<"from" | "to", { courseId: string | null; teeId: string | null; nine: string }>): OnlyChanged {
  const [tees, nine] = [from.teeId !== to.teeId, from.nine !== to.nine];
  if (from.courseId !== to.courseId || tees === nine) return null;
  return tees ? "tees" : "nine";
}

/**
 * Where the press would leave the round, for the card question asked again under the lock (`movedCardRefusalFor`): the round as the
 * press read it, with the format the same save gives it, and the course it named (null: the tournament's own).
 */
export interface MovedTo {
  round: RoundCardAsked;
  courseId: string | null;
}

/** What the move was allowed on. Null where the round has gone: the write (`writeRoundVenue`) says so. */
export type RoundMayMove = { ok: true; from: { round: string; course: string | null; onTheRecord: boolean } | null };

/** "ask-again": the tournament was completed or the round closed meanwhile, and the rounds rule has the words for it. */
export async function roundMayMove(
  tx: LockDb,
  eventId: string,
  stageId: string,
  going: CourseGoing | null,
  to: MovedTo,
  by: Pressed,
): Promise<RoundMayMove | { ok: false; error: string } | "ask-again"> {
  const t = await tournamentRead(tx, eventId);
  const round = t?.rounds.find((r) => r.id === stageId);
  if (!t || !round) return { ok: true, from: null };

  // A tie decided on the Bracket is a score with no card to count (`round.scored` has it).
  const justPlayed = round.scored || (await enteredCardCount(eventId, stageId, tx)) > 0;
  if (t.completed || (round.closed && justPlayed)) return "ask-again";
  const course = coursePlayedAt(t, stageId);
  if (justPlayed) {
    const at = { round: round.name, course, knockout: round.knockout, published: t.published };
    return { ok: false, error: justScored(at, by.assistant, by.otherChanges, by.only) };
  }
  const gone = going ? await courseGoneSince(tx, going, round.name) : null;
  if (gone) return { ok: false, error: gone };
  // The card, asked again now that the tournament is held and the course with it (M14b): emptied while this was being pressed.
  const bare = await movedCardRefusalFor(tx, { eventId }, to.round, to.courseId);
  if (bare) return { ok: false, error: bare };
  if (going) {
    // The tournament's first course is read by every round that names none: a closed one scored without would be given a card.
    const given = new Set((await otherRoundsGivenACard(eventId, stageId, tx)).map((r) => r.stageId));
    const changed = await whatTheCardWouldChange(tx, eventId, t.rounds.filter((r) => r.closed && given.has(r.id)));
    if (changed) {
      const { name } = changed.round;
      return { ok: false, error: changed.games === null ? roundsCourseClosedRound(round.name, name) : otherRoundsSideGamesRefusal(name, round.name, changed.games) };
    }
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
