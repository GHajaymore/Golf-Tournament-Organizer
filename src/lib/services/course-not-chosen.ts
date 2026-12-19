import "server-only";
import { prisma } from "../db";
import { needsCourseData } from "../courses";
import { roundOrWeekLabel } from "../domain/round-label";
import { scoredBeforeItsCourse, scoredWithNoCourse, scoresNeedACourse, type CourselessReader } from "../domain/round-without-a-course";
import { courseModeOf } from "../domain/venue";
import { filedOnMatches } from "../stage-types";
import { isMatch } from "../tournament-shape";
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
  const stage = await theRound(stageId, db);
  return stage && withNoCourse(stage, matchId, db);
}

function theRound(stageId: string, db: LockDb) {
  return db.stage.findUnique({
    where: { id: stageId },
    select: {
      id: true, eventId: true, type: true, format: true, scoringBasis: true, courseId: true, description: true,
      event: {
        select: {
          shape: true, courseId: true, customPars: true, customStrokeIndex: true, courseMode: true, playKind: true, leaguePoints: true,
          attendanceMode: true, courses: { select: { courseId: true } },
        },
      },
    },
  });
}
type TheRound = NonNullable<Awaited<ReturnType<typeof theRound>>>;

async function withNoCourse(stage: TheRound, matchId: string | null, db: LockDb): Promise<RoundWithNoCourse | null> {
  const stageId = stage.id;
  if (!needsCourseData([stage])) return null;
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
  const round = await roundAsNamed(db, eventId, stageId, leagueOf(event), stage.description);
  return { eventId, stageId, round, at: answer.at, scored, gross: stage.scoringBasis === "gross" };
}

/** A round whose course may still be chosen though it has scores (`round-course-put-right.ts`). */
export interface RoundToPutRight {
  eventId: string;
  stageId: string;
  round: string;
  gross: boolean;
  /** The one course it can be put right at: it is read there already, and its strokes were worked out before it was. Null: any. */
  only: string | null;
  /** What is wrong, in the one sentence Home, Rounds & formats and Score entry all say. */
  said: string;
}

/**
 * A ROUND SCORED WITH NO COURSE, WHOSE STROKES CAN STILL BE WORKED OUT. Null for every other round.
 *
 * Two ways there. It still has no course (`roundWithNoCourse`). Or the TOURNAMENT has since been given a course, or that course its
 * tees, and the round reads them: its strokes are the bare indexes it froze with all the same, and nobody chose a course for the
 * ROUND. That is seen on the rows, not guessed: every player's figure was worked from no par (`RoundHandicap.frozenPar` is 0) and
 * the course has rated tees today. A round with a course of its own is never one: that was chosen, and is changed by clearing its
 * scores.
 */
export async function roundToPutRight(stageId: string, db: LockDb = prisma): Promise<RoundToPutRight | null> {
  const stage = await theRound(stageId, db);
  if (!stage || isMatch(stage.event.shape)) return null;
  const bare = await withNoCourse(stage, null, db);
  if (bare) return bare.scored ? { eventId: bare.eventId, stageId, round: bare.round, gross: bare.gross, only: null, said: scoredWithNoCourse(bare.round, bare.gross) } : null;

  const { event, eventId } = stage;
  const gross = stage.scoringBasis === "gross";
  if (gross || stage.courseId !== null || !needsCourseData([stage])) return null;
  if (filedOnMatches(stage.type, stage.format) && courseModeOf(event.courseMode) === "open") return null;
  const answer = courseAnswer({ match: null, round: null, event, venues: event.courses.map((c) => c.courseId) });
  if (answer.at !== "course") return null;
  const figures = await db.roundHandicap.findMany({ where: { eventId, stageId, frozen: { not: null }, override: null }, select: { frozenPar: true } });
  if (figures.length === 0 || figures.some((f) => f.frozenPar !== 0)) return null;
  const rated = await db.tee.count({ where: { courseId: answer.courseId, courseRating: { gt: 0 }, slopeRating: { gt: 0 } } });
  if (rated === 0) return null;
  const round = await roundAsNamed(db, eventId, stageId, leagueOf(event), stage.description);
  return { eventId, stageId, round, gross, only: answer.courseId, said: scoredBeforeItsCourse(round) };
}

/** A tournament as its screens have loaded it (`loadEventState`). With no `courses` read, each round below is asked for itself. */
interface LoadedTournament {
  event: { id: string; courseId: string | null; customPars: string; customStrokeIndex: string; courses?: readonly { course: { id: string } }[] };
  stages: readonly { id: string; courseId: string | null }[];
  roundsWithResults: ReadonlySet<string>;
}

/**
 * Every round of a tournament that can be put right, in playing order.
 *
 * ASKED ON HOME AND ON EVERY DRAW OF SCORE ENTRY, so from the tournament already loaded: where it has a card of its own, or every
 * round names its course, nothing is read. Where the rounds are read at the tournament's course, one read says whether any of them
 * was scored before that.
 */
export async function roundsToPutRight({ event, stages, roundsWithResults }: LoadedTournament): Promise<RoundToPutRight[]> {
  const venues = (event.courses ?? []).map((c) => c.course.id);
  let ids = stages.filter((s) => roundsWithResults.has(s.id) && (s.courseId === null || !venues.includes(s.courseId))).map((s) => s.id);
  const { at } = courseAnswer({ match: null, round: null, event, venues });
  if (ids.length === 0 || at === "typed-card") return [];
  if (at === "course") {
    const bare = { eventId: event.id, stageId: { in: ids }, frozen: { not: null }, frozenPar: 0, override: null };
    const rows = await prisma.roundHandicap.findMany({ where: bare, distinct: ["stageId"], select: { stageId: true } });
    ids = ids.filter((id) => rows.some((r) => r.stageId === id));
  }
  const found: RoundToPutRight[] = [];
  for (const id of ids) {
    const round = await roundToPutRight(id);
    if (round) found.push(round);
  }
  return found;
}

/** The round as its own tournament names it: "Round 2", "Week 3", or what it is called. */
async function roundAsNamed(db: LockDb, eventId: string, stageId: string, league: boolean, description: string): Promise<string> {
  const stages = await db.stage.findMany({ where: { eventId }, select: { id: true, type: true, position: true } });
  return roundOrWeekLabel(stages, stageId, league) || description.trim() || "This round";
}

/** The sentence a score is refused with, or null. Asked by every writer of a score before its first write. */
export async function courseNotChosenRefusal(stageId: string, matchId: string | null, reader: CourselessReader, db: LockDb = prisma): Promise<string | null> {
  const bare = await roundWithNoCourse(stageId, matchId, db);
  return bare && bare.at === "not-chosen" && !bare.scored ? scoresNeedACourse(bare.round, reader) : null;
}
