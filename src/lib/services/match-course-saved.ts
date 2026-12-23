import "server-only";
import { matchResultStored } from "../domain/committee-figure";
import { THIS_MATCH, type CardCorrector } from "../domain/course-after-scores-words";
import { closedRefusal, matchOfItsRoundSideGamesRefusal } from "../domain/course-put-right";
import { movedCardRefusal, roundCardStatus } from "../domain/round-card-status";
import { matchCourseRefusal, whatTheCardWouldChange, type CourseNamer } from "./course-after-scores";
import { courseAnswer } from "./course-resolution";
import { cardSourceOf } from "./round-card-lines";
import { courseGoneSince } from "./round-course-saved";
import type { LockDb } from "./tournament-facts";
import { tournamentsRead, type TournamentRead } from "./tournament-read";

/**
 * WHERE A MATCH WAS PLAYED, asked under the lock and before anything is written (golf ruling, 20 Dec 2026).
 *
 * Both doors (`setMatchCourse`, `nameMatchVenue`) asked who may change it, and nothing of what naming it does to the rest of the
 * tournament: its first course is read by every round that names none, so a closed one changed its results. A course new to the club, a
 * card typed for one that had none and a set of tees were stored before that. They are now written with the match or not at all.
 */

/** The course as it will be once this is saved. */
export interface CourseForAMatch {
  /** Null: the club does not have it yet. */
  id: string | null;
  name: string;
  pars: string;
  strokeIndex: string;
  source: string;
  verifiedAt: Date | null;
}

interface MatchPressed {
  id: string;
  stageId: string;
}

/** A course the club does not have yet has no id. No stored one can be this. */
const NEW_TO_THE_CLUB = "new to the club";

/**
 * Was this shut while it was being pressed? The tournament completed, or the round closed on a player: the door's own question has the
 * words for both ("ask-again"). Staff may still say where a match of a closed round was played.
 */
function shut(own: TournamentRead, stageId: string, who: CourseNamer): boolean {
  const round = own.rounds.find((r) => r.id === stageId);
  return own.completed || !round || (who === "player" && round.closed);
}

/** A match put back to no course of its own: only whether it was shut meanwhile. */
export async function matchMayLeaveItsCourse(tx: LockDb, eventId: string, stageId: string, who: CourseNamer): Promise<"ask-again" | null> {
  const [own] = await tournamentsRead(tx, { id: { in: [eventId] } });
  return !own || shut(own, stageId, who) ? "ask-again" : null;
}

/**
 * MAY THIS MATCH BE GIVEN THIS COURSE? Null, or why not. `typedOnto` is every tournament with the course, where its card is being typed
 * with this press and the club had only its name; null where its card is as it was. `corrector` is who would put a card right instead.
 */
export async function matchMayBeAt(
  tx: LockDb,
  eventId: string,
  match: MatchPressed,
  course: CourseForAMatch,
  who: CourseNamer,
  typedOnto: readonly string[] | null,
  corrector: CardCorrector,
): Promise<{ ok: false; error: string } | "ask-again" | null> {
  const read = await tournamentsRead(tx, { id: { in: [...new Set([eventId, ...(typedOnto ?? [])])] } });
  const own = read.find((t) => t.id === eventId);
  if (!own || shut(own, match.stageId, who)) return "ask-again";
  const no = (error: string) => ({ ok: false as const, error });

  // Its own round was scored with no course and closed, so its results stand until somebody opens it. A match that HAS a course is
  // corrected, as ever. Gross match play keeps its results at any course: only a side game worked off the card holds it, asked of the
  // whole round, and a player is told what he was before (`shut` has answered him).
  const round = own.rounds.find((r) => r.id === match.stageId)!;
  const on = (id: string | null) => (id !== null && own.said.venues.includes(id) ? id : null);
  const { at } = courseAnswer({ match: on(round.matches.find((m) => m.id === match.id)?.courseId ?? null), round: on(round.courseId), event: own.said, venues: own.said.venues });
  if (round.closed && round.scored && (at === "none" || at === "not-chosen")) {
    const changed = await whatTheCardWouldChange(tx, eventId, [round]);
    if (changed) return no(changed.games === null ? closedRefusal(round.name) : matchOfItsRoundSideGamesRefusal(round.name, changed.games));
  }

  if (course.id !== null) {
    const gone = await courseGoneSince(tx, { id: course.id, name: course.name }, THIS_MATCH);
    if (gone) return no(gone);
  }
  const card = { id: course.id ?? NEW_TO_THE_CLUB, name: course.name, pars: course.pars, strokeIndex: course.strokeIndex };
  const ownFirst = typedOnto === null ? null : [own, ...read.filter((t) => t !== own)];
  const refused = await matchCourseRefusal(tx, own, card, match.id, who, ownFirst, corrector);
  if (refused) return no(refused);

  // Published, it is not sent to a course it cannot be scored on, as its round is not. A result it has already needs no card.
  if (own.published && !own.casual) {
    const now = await tx.match.findUnique({ where: { id: match.id }, select: { courseId: true, holes: true, forfeitedBy: true } });
    const stage = await tx.stage.findUnique({ where: { id: match.stageId }, select: { type: true, format: true, scoringBasis: true } });
    if (now && stage && now.courseId !== course.id && !matchResultStored(now)) {
      const status = roundCardStatus({ round: stage, roundVenue: cardSourceOf(course), eventCard: null, matchVenues: null, unchosen: false, openCourse: false });
      if (status === "missing") return no(movedCardRefusal({ label: "This match", course: course.name }, who !== "organizer"));
    }
  }
  return null;
}
