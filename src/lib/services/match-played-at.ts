import "server-only";
import { unstable_rethrow } from "next/navigation";
import type { Prisma } from "@prisma/client";
import type { Session } from "../auth";
import { prisma } from "../db";
import { SCORE_CORRECTED } from "../domain/confirm-again";
import type { CourseResult } from "../domain/course-payload";
import { NO_LONGER_IN_DISPUTE } from "../domain/course-put-right";
import { logAudit } from "./action-shared";
import { resultsUnderAwards, takeBackAwardsIfChanged } from "./confirm-again";
import { cardCorrectorIn, type CourseNamer } from "./course-after-scores";
import { drawAgainIfClosed } from "./knockout-result";
import { playsInMatch } from "./match-access";
import { matchMayBeAt, matchMayLeaveItsCourse, type CourseForAMatch } from "./match-course-saved";
import { cardsCannotBeScoredAt, moveMatchTo, type PlayedAt } from "./match-from-cards";
import { assertOwnMatch } from "./match-membership";
import { myPlayerIdsFor } from "./me";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "./round-cards";
import { addVenue, nameWhereAResultWasPlayed } from "./round-venue";
import { refuseScoreWriteIfCompleted } from "./tournament-status";
import { holdEveryTournamentAt } from "./tournaments-at-a-course";

/**
 * WHERE ONE MATCH WAS PLAYED, written down or corrected, for both doors (`setMatchCourse`, `nameMatchVenue`). What else in the
 * tournament the course would be read by is asked in `match-course-saved.ts`; this writes.
 */

/** What the door does once the match is saved: the screens and the board the session is on are read again. */
type Refresh = () => Promise<void>;

/** A match, and who plays in it. */
interface MatchOfTheirs {
  id: string;
  stageId: string;
  playerAId: string;
  playerBId: string;
  teamAId: string;
  teamBId: string;
}

/**
 * MAY THIS MATCH'S COURSE BE CORRECTED NOW, in words, or null (F5, 13 Dec 2026).
 *
 * The course decides who won each hole, so correcting it is a score write and asks what a card save asks: nobody once the
 * tournament is completed; and a player, as ever, only in their own match, in an open round, on a result not signed off.
 */
export async function matchVenueRefusal(session: Session, match: MatchOfTheirs): Promise<string | null> {
  if (session.role === "player") {
    // S5. Any signed-in player could repoint ANYBODY's match at another course, which silently rescores it.
    if (!(await playsInMatch(session.eventId, session.email, match))) return "That isn't your match.";
    try {
      await assertOwnMatch(session, session.eventId, match.id);
    } catch (e) {
      unstable_rethrow(e);
      return e instanceof Error ? e.message : "That isn't your match.";
    }
  }
  return refuseScoreWriteIfCompleted(session.eventId, "change where a match was played");
}

/** Who is naming a match's course, for the way out a refusal gives him. */
const namerOf = (session: Session): CourseNamer => (session.role === "player" ? "player" : session.role === "assistant" ? "assistant" : "organizer");

/** Where a match is said to have been played, worked out with nothing written yet. */
export interface PlayedWhere {
  course: CourseForAMatch;
  /** The course's card was typed with this press: the club had only its name. */
  typedItsCard: boolean;
  nine: string;
  /** What is stored beside the match, once nothing is in the way: a course new to the club, the card typed for one that had none, a set of tees. */
  write: (tx: Prisma.TransactionClient) => Promise<{ ok: true; courseId: string; teeId: string | null } | { ok: false; error: string }>;
}

/**
 * Where a match was played: the one door behind both presses. A result with no course to its name has the course written down and
 * keeps everything else (`nameWhereAResultWasPlayed`). Any other match is moved there and worked again (`putMatchAt`).
 *
 * The course is made one of the tournament's either way, and a round that names none keeps its own (`addVenue`).
 *
 * ASKED WITH THE EVENT LOCKED, and before anything at all is written (golf ruling, 20 Dec 2026): what else the course would be read by
 * (`matchMayBeAt`). A card typed for a course of the club's reaches every tournament with it, so all of them are held.
 */
export async function matchPlayedAt(session: Session, match: MatchOfTheirs, to: PlayedWhere, refresh: Refresh): Promise<CourseResult> {
  const { eventId } = session;
  const { course, nine } = to;
  const cards = course.id !== null && !to.typedItsCard ? await cardsCannotBeScoredAt(eventId, match.id, course.id) : null;
  if (cards) return { ok: false, error: cards };

  // Who could put a card right instead, where one is being typed. Read here: the transaction below asks nothing on another connection.
  const corrector = to.typedItsCard ? await cardCorrectorIn(eventId, session) : "assistant";

  type Done = { ok: true; named: boolean; courseId: string; teeId: string | null };
  const done = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx: Prisma.TransactionClient): Promise<Done | { ok: false; error: string } | "ask-again"> => {
          let typedOnto: string[] | null = null;
          if (to.typedItsCard && course.id !== null) {
            typedOnto = await holdEveryTournamentAt(tx, course.id, [eventId]);
            if (typedOnto === null) return { ok: false, error: EVENT_BUSY_REFUSAL };
          } else await lockEventFirst(tx, eventId);
          const no = await matchMayBeAt(tx, eventId, match, course, namerOf(session), typedOnto, corrector);
          if (no) return no;
          const at = await to.write(tx);
          if (!at.ok) return at;
          const { courseId, teeId } = at;
          const named = await nameWhereAResultWasPlayed(tx, eventId, match.id, { courseId, teeId, nine });
          if (!named) await addVenue(tx, eventId, courseId, null);
          return { ok: true, named, courseId, teeId };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (done === "ask-again") return { ok: false, error: (await matchVenueRefusal(session, match)) ?? EVENT_BUSY_REFUSAL };
  if (!done.ok) return done;
  if (!done.named) return putMatchAt(session, match, { courseId: done.courseId, teeId: done.teeId, nine }, refresh);
  await logAudit(eventId, "score", "Where it was played was written down; the result and the strokes stay as they were", { matchId: match.id });
  await refresh();
  return { ok: true };
}

/** A match put back to no course of its own. Its tees go with the course it had. */
export async function matchLeavesItsCourse(session: Session, match: MatchOfTheirs, at: { teeId: string | null; nine: string }, refresh: Refresh): Promise<CourseResult> {
  const { eventId } = session;
  const no = await refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx) => {
          await lockEventFirst(tx, eventId);
          return matchMayLeaveItsCourse(tx, eventId, match.stageId, namerOf(session));
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
  if (no === "ask-again") return { ok: false, error: (await matchVenueRefusal(session, match)) ?? EVENT_BUSY_REFUSAL };
  return no ?? putMatchAt(session, match, { courseId: null, ...at }, refresh);
}

/** The one write behind both doors: the match moves, its result is worked again from its cards, and a closed round's draw is asked. */
async function putMatchAt(session: Session, match: { id: string; stageId: string }, to: Omit<PlayedAt, "courseKept">, refresh: Refresh): Promise<CourseResult> {
  const { eventId } = session;
  const author = session.role === "player" ? ([...(await myPlayerIdsFor(session, eventId))][0] ?? "") : "";
  // The course decides who won each hole, so a correction can change a result prizes were given on: they are taken back
  // where it did, as after a corrected score, and asked for again from the result that now stands.
  const stood = await resultsUnderAwards(eventId, match.stageId);
  const moved = await moveMatchTo(eventId, match.id, to, { name: session.name, playerId: author }, session.role === "player");
  if (!moved.ok) return { ok: false, error: moved.error };
  if (moved.holes) {
    const said = "Where it was played was corrected; result worked again from the cards";
    await logAudit(eventId, "score", moved.disputeEnded ? `${said}. ${NO_LONGER_IN_DISPUTE}` : said, { matchId: match.id });
    await takeBackAwardsIfChanged(eventId, match.stageId, stood, SCORE_CORRECTED, session.role === "player" ? session.name : undefined);
    await drawAgainIfClosed(eventId, match.stageId);
  }
  await refresh();
  return { ok: true, ...(moved.holes ? { reworked: moved.holes } : {}) };
}
