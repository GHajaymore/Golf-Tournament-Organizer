import "server-only";
import { hasUsableIndex, isWholeCard, needsCourseData } from "../courses";
import { matchResultStored } from "../domain/committee-figure";
import { isFinished, isLaunched } from "../domain/lifecycle-state";
import { BOARDS_NEED_AN_INDEX_FROM, completedBefore } from "../domain/rule-dates";
import { roundKicker, roundOrWeekLabel } from "../domain/round-label";
import { courseModeOf, courseOfSets } from "../domain/venue";
import { givesStrokes } from "../domain/week-basis";
import { isKnockoutRound, isPlayingRound } from "../stage-types";
import { isMatch } from "../tournament-shape";
import { courseAnswer, type CourseAnswer } from "./course-resolution";
import { keepsNoSet } from "./handicaps";
import { hasAStroke } from "./round-cards";
import { leagueOf, type LockDb } from "./tournament-facts";

/**
 * A TOURNAMENT AS ITS COURSES ARE READ: its rounds, which of them hold scores, and the card and the tees each is scored on. What a press
 * may do to it is asked of this in `course-after-scores.ts`, before the change and after it.
 */

const COURSE = { select: { id: true, name: true, pars: true, strokeIndex: true, tees: { select: { id: true } } } } as const;

const TOURNAMENT = {
  id: true, name: true, organizationId: true, createdAt: true, status: true, completedAt: true, shape: true, archivedAt: true, playKind: true, leaguePoints: true,
  attendanceMode: true, course: true, courseId: true, customPars: true, customStrokeIndex: true, courseMode: true, defaultTeeId: true,
  defaultTeeKept: true,
  courseRef: COURSE,
  courses: { select: { courseId: true, course: COURSE } },
  stages: { orderBy: { position: "asc" }, select: { id: true, type: true, position: true, description: true, courseId: true, teeId: true, closedAt: true, format: true, scoringBasis: true, course: COURSE } },
  scorecards: { select: { stageId: true, strokes: true } },
  teamScorecards: { select: { stageId: true, matchId: true, strokes: true } },
  matches: {
    select: { id: true, stageId: true, courseId: true, holes: true, forfeitedBy: true, course: COURSE, matchScorecards: { select: { strokes: true } } },
  },
  bracketWinners: { select: { winnerId: true } },
} as const;

export interface StoredCard {
  id: string;
  name: string;
  pars: string;
  strokeIndex: string;
}

/** What a tournament says its course is. The part of it that a press changes is swapped for the answer after the press. */
export interface CourseSaid {
  /** The club's course it names. */
  courseId: string | null;
  /** The name beside it, or the name of the course somebody typed. */
  course: string;
  customPars: string;
  customStrokeIndex: string;
  /** The club's courses offered on it. */
  venues: readonly string[];
}

interface MatchRead {
  id: string;
  courseId: string | null;
  scored: boolean;
}

export interface RoundRead {
  id: string;
  /** "Round 2", "Week 3", as its own tournament says it. */
  name: string;
  /** What it is called in a list of the club's, where the tournament is named beside it. */
  listed: string;
  knockout: boolean;
  closed: boolean;
  /** It is a round somebody plays, and not a step between two of them. */
  playing: boolean;
  courseId: string | null;
  teeId: string | null;
  /** Somebody has a score in it that is read off the ROUND's card. A match that names a course of its own is read off that one. */
  scored: boolean;
  /** The same from strokes or a stored result alone: a knockout tie decided on the Bracket has no card to have been scored off. */
  scoredOffItsCard: boolean;
  /** Its scoring needs a course's card at all. Gross match play does not: who won each hole is told without one. */
  readsACard: boolean;
  /** It is scored off handicap, so its strokes fall by the card's stroke index. A gross round needs par only. */
  givesStrokes: boolean;
  matches: MatchRead[];
}

export interface TournamentRead {
  id: string;
  name: string;
  organizationId: string;
  createdAt: Date;
  published: boolean;
  completed: boolean;
  /** Completed before a card with no stroke index stopped a table (`BOARDS_NEED_AN_INDEX_FROM`): it published one, and that one is kept. */
  publishedWithoutAnIndex: boolean;
  archived: boolean;
  casual: boolean;
  /** Players choose the course, match by match. */
  open: boolean;
  said: CourseSaid;
  defaultTeeId: string | null;
  /**
   * The app kept the tournament's set after it was taken off, so with no `defaultTeeId` it keeps NO set (`keepsNoSet`). Always given
   * by `tournamentsRead`.
   */
  defaultTeeKept: boolean;
  rounds: RoundRead[];
  cards: ReadonlyMap<string, StoredCard>;
  sets: readonly { id: string; courseId: string }[];
}

/** Read together and in one go, on the caller's transaction: the rows as they are now that the Event is locked. */
export async function tournamentsRead(db: LockDb, where: { id: { in: string[] } }): Promise<TournamentRead[]> {
  const rows = await db.event.findMany({ where, select: TOURNAMENT, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map((e) => {
    const cards = new Map<string, StoredCard>();
    const sets: { id: string; courseId: string }[] = [];
    for (const c of [e.courseRef, ...e.courses.map((v) => v.course), ...e.stages.map((s) => s.course), ...e.matches.map((m) => m.course)]) {
      if (!c || cards.has(c.id)) continue;
      cards.set(c.id, { id: c.id, name: c.name, pars: c.pars, strokeIndex: c.strokeIndex });
      for (const t of c.tees) sets.push({ id: t.id, courseId: c.id });
    }
    const venues = e.courses.map((c) => c.courseId);
    const ownCard = (courseId: string | null) => wholeCard(cards, venues, courseId) !== null;
    const league = leagueOf(e);
    const decided = e.bracketWinners.some((w) => w.winnerId.trim() !== "");
    const rounds = e.stages.map((s): RoundRead => {
      const sides = e.teamScorecards.filter((c) => c.stageId === s.id && hasAStroke(c.strokes));
      const matches = e.matches.filter((m) => m.stageId === s.id).map((m) => ({
        id: m.id,
        courseId: m.courseId,
        scored: matchResultStored(m) || m.matchScorecards.some((c) => hasAStroke(c.strokes)) || sides.some((c) => c.matchId === m.id),
      }));
      const knockout = isKnockoutRound(s.type);
      const scoredOffItsCard =
        e.scorecards.some((c) => c.stageId === s.id && hasAStroke(c.strokes)) ||
        sides.some((c) => !matches.some((m) => m.id === c.matchId)) ||
        matches.some((m) => m.scored && !ownCard(m.courseId));
      return {
        id: s.id,
        name: roundOrWeekLabel(e.stages, s.id, league) || s.description.trim() || "This round",
        listed: roundKicker(s.description, s.type),
        knockout,
        closed: s.closedAt !== null,
        playing: isPlayingRound(s.type),
        courseId: s.courseId,
        teeId: s.teeId,
        scored: (knockout && decided) || scoredOffItsCard,
        scoredOffItsCard,
        readsACard: needsCourseData([s]),
        givesStrokes: givesStrokes(s.scoringBasis, s.format),
        matches,
      };
    });
    return {
      id: e.id,
      name: e.name,
      organizationId: e.organizationId,
      createdAt: e.createdAt,
      published: isLaunched(e.status),
      completed: isFinished(e.status),
      publishedWithoutAnIndex: completedBefore(e, BOARDS_NEED_AN_INDEX_FROM),
      archived: e.archivedAt !== null,
      casual: isMatch(e.shape),
      open: courseModeOf(e.courseMode) === "open",
      // The tournament's ROW, whole: `courseAnswer` is handed this, so a field it comes to read cannot be left behind here.
      said: { ...e, venues },
      defaultTeeId: e.defaultTeeId,
      defaultTeeKept: e.defaultTeeKept,
      rounds,
      cards,
      sets,
    };
  });
}

/** The one tournament. It is read after it was locked, so it is there unless it was deleted during the press. */
export async function tournamentRead(db: LockDb, eventId: string): Promise<TournamentRead | null> {
  return (await tournamentsRead(db, { id: { in: [eventId] } }))[0] ?? null;
}

/** The card of a course a round or a match names, where the course is still on the tournament and has a whole one. */
function wholeCard(cards: ReadonlyMap<string, StoredCard>, venues: readonly string[], courseId: string | null): StoredCard | null {
  const card = courseId !== null && venues.includes(courseId) ? cards.get(courseId) : undefined;
  return card && isWholeCard(card.pars, card.strokeIndex) ? card : null;
}

/** What a round is scored on: which course answers for it, the pars and stroke index it reads and whose they are, and where its tees are. */
export interface Reading {
  at: CourseAnswer["at"];
  /** The club's course whose card it is, "typed" for the card typed onto the tournament, or null for no card. */
  from: string | null;
  figures: string;
  teesAt: string | null;
}

export const TYPED = "typed";

/** The course a round names, where it is still on the tournament. */
const courseNamed = (round: Pick<RoundRead, "courseId">, said: CourseSaid): string | null =>
  round.courseId !== null && said.venues.includes(round.courseId) ? round.courseId : null;

/** The card a round is read off: its own course's, the tournament's, the one typed on it, its only course's. Each only where whole. */
function cardRead(t: TournamentRead, round: Pick<RoundRead, "courseId">, said: CourseSaid): Pick<StoredCard, "id" | "pars" | "strokeIndex"> | null {
  const stored = (id: string | null): StoredCard | null => {
    const card = id === null ? undefined : t.cards.get(id);
    return card && isWholeCard(card.pars, card.strokeIndex) ? card : null;
  };
  const typed = isWholeCard(said.customPars, said.customStrokeIndex) ? { id: TYPED, pars: said.customPars, strokeIndex: said.customStrokeIndex } : null;
  const only = said.venues.length === 1 ? stored(said.venues[0]) : null;
  return stored(courseNamed(round, said)) ?? stored(said.courseId) ?? typed ?? only;
}

/** Is this round read off a card that has its pars and no stroke index? */
export function readOffNoIndex(t: TournamentRead, round: RoundRead): boolean {
  const card = cardRead(t, round, t.said);
  return card !== null && !hasUsableIndex(card.strokeIndex);
}

/** Were its own strokes given off such a card? Nobody can say where they fell. */
export const strokesOffNoIndex = (t: TournamentRead, round: RoundRead): boolean => round.readsACard && round.givesStrokes && readOffNoIndex(t, round);

export function readingOf(t: TournamentRead, round: Pick<RoundRead, "courseId" | "teeId">, said: CourseSaid): Reading {
  const named = courseNamed(round, said);
  const card = cardRead(t, round, said);
  const offered = t.sets.filter((s) => said.venues.includes(s.courseId) || s.courseId === said.courseId);
  return {
    at: courseAnswer({ match: null, round: named, event: said, venues: said.venues }).at,
    from: card?.id ?? null,
    figures: card ? `${card.pars}|${card.strokeIndex}` : "",
    // A round naming no course in a tournament that keeps no set is played where nothing is rated, as `teesForRound` prices it: no
    // course's sets, whatever set was chosen at another.
    teesAt: round.courseId ?? said.courseId ?? (keepsNoSet(t) ? null : courseOfSets(offered, [round.teeId, t.defaultTeeId])),
  };
}

export const sameReading = (a: Reading, b: Reading) => a.from === b.from && a.figures === b.figures && a.teesAt === b.teesAt;

/**
 * THE ROUNDS STILL TO PLAY THAT ARE READ OFF THIS COURSE BY NAMING NONE, or off the card typed for it on the tournament. The course's
 * card is being corrected and the results kept, so the old card is the tournament's own from here on: it is for the rounds scored on it,
 * and these are played on the corrected one, as a round that names the course is. A card typed for this course is for its rounds already
 * played in the same way (20 Dec 2026). None where players choose, or once the tournament is completed or in a lapsed club's archive.
 */
export function roundsToPlayOn(t: TournamentRead, courseId: string): string[] {
  if (t.completed || t.archived || t.open) return [];
  const toPlay = t.rounds.filter((r) => r.playing && !r.scored && !r.closed && r.courseId === null);
  return toPlay
    .filter((r) => {
      const { from } = readingOf(t, r, t.said);
      return from === courseId || (from === TYPED && t.said.courseId === courseId);
    })
    .map((r) => r.id);
}
