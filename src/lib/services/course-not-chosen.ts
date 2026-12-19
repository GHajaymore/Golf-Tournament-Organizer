import "server-only";
import { prisma } from "../db";
import { needsCourseData } from "../courses";
import { roundOrWeekLabel } from "../domain/round-label";
import { scoresNeedACourse, type CourselessReader } from "../domain/round-without-a-course";
import { courseModeOf } from "../domain/venue";
import { filedOnMatches } from "../stage-types";
import { courseAnswer } from "./course-resolution";
import { hasAStroke, playedOf } from "./round-cards";
import { leagueOf, type LockDb } from "./tournament-facts";

/**
 * NO SCORE GOES INTO A ROUND NOBODY HAS CHOSEN A COURSE FOR (G6 and the golf ruling, 19 Dec 2026).
 *
 * With two courses on the tournament and none chosen, there is no card and no set of tees: an index of 20.6 was given 21 strokes, its
 * bare index, where White gives 22 and the other course 25. Publishing stops on it (`roundCardStatus`). A course added or taken away
 * afterwards brought a round back to the same place, so it is asked again WHERE THE SCORE IS STORED: a card, a side's card, a match's
 * holes, a typed result, a file, and a card sent later from a phone that had no signal, which stays on the phone.
 * `every-score-writer-asks-for-the-course` finds the writers from source.
 *
 *   NOT a round that needs no card (gross match play).
 *   NOT a round of matches where players choose: each match is asked where it was played as it is scored.
 *   NOT a round that already has scores. It goes on taking them, or half a field's cards would be shut out on the day, and whoever
 *   runs it is told to choose the course it was played on.
 *
 * "None at all" is told apart from "not chosen" (`at`): Score entry and publishing have their own words for a tournament with no
 * course, and only "not chosen" is refused here.
 */
export interface RoundWithNoCourse {
  eventId: string;
  stageId: string;
  /** As the tournament names it: "Round 2", "Week 3". */
  round: string;
  at: "not-chosen" | "none";
  /** Somebody has a score in it that no course was read for. */
  scored: boolean;
  gross: boolean;
}

/**
 * The round, where it has no course and needs one. Null for every other round.
 *
 * `matchId` is the match a score is for, and its own course answers for it. Null asks the round: a round of matches has its answer
 * when every match names its own course, and a match that does is not one that was scored with none.
 */
export async function roundWithNoCourse(stageId: string, matchId: string | null, db: LockDb = prisma): Promise<RoundWithNoCourse | null> {
  const stage = await db.stage.findUnique({
    where: { id: stageId },
    select: {
      eventId: true, type: true, format: true, scoringBasis: true, courseId: true, description: true,
      event: {
        select: {
          courseId: true, customPars: true, customStrokeIndex: true, courseMode: true, playKind: true, leaguePoints: true, attendanceMode: true,
          courses: { select: { courseId: true } },
        },
      },
    },
  });
  if (!stage || !needsCourseData([stage])) return null;
  const { event, eventId } = stage;
  const venues = event.courses.map((c) => c.courseId);
  // A course no longer on the tournament names nothing, as the card's own reader has it.
  const here = (id: string | null) => (id !== null && venues.includes(id) ? id : null);
  const answer = courseAnswer({ match: null, round: here(stage.courseId), event, venues });
  if (answer.at !== "not-chosen" && answer.at !== "none") return null;

  const ofMatches = filedOnMatches(stage.type, stage.format);
  if (ofMatches && courseModeOf(event.courseMode) === "open") return null;
  let scored: boolean;
  if (ofMatches) {
    const matches = await db.match.findMany({
      where: { eventId, stageId },
      select: { id: true, courseId: true, holes: true, matchScorecards: { select: { strokes: true } } },
    });
    const bare = matches.filter((m) => here(m.courseId) === null);
    if (matches.length > 0 && bare.length === 0) return null;
    if (matchId !== null && matches.some((m) => m.id === matchId) && !bare.some((m) => m.id === matchId)) return null;
    scored = (await playedOf(db, bare)).length > 0;
  } else {
    const [cards, sides] = await Promise.all([
      db.scorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
      db.teamScorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
    ]);
    scored = [...cards, ...sides].some((c) => hasAStroke(c.strokes));
  }
  const stages = await db.stage.findMany({ where: { eventId }, select: { id: true, type: true, position: true } });
  const round = roundOrWeekLabel(stages, stageId, leagueOf(event)) || stage.description.trim() || "This round";
  return { eventId, stageId, round, at: answer.at, scored, gross: stage.scoringBasis === "gross" };
}

/** The sentence a score is refused with, or null. Asked by every writer of a score before its first write. */
export async function courseNotChosenRefusal(stageId: string, matchId: string | null, reader: CourselessReader, db: LockDb = prisma): Promise<string | null> {
  const bare = await roundWithNoCourse(stageId, matchId, db);
  return bare && bare.at === "not-chosen" && !bare.scored ? scoresNeedACourse(bare.round, reader) : null;
}
