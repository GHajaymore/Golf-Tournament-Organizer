import "server-only";
import { prisma } from "../db";
import { needsCourseData } from "../courses";
import {
  ROUND_COURSE_CHOSEN,
  ROUND_SCORED_WITHOUT,
  alreadyChosenRefusal,
  nothingToPutRightRefusal,
  ownCardRefusal,
  scoredWithoutDetail,
} from "../domain/course-put-right";
import { roundOrWeekLabel } from "../domain/round-label";
import {
  courseStanding,
  scoredBeforeItsCourse,
  scoredWithNoCourse,
  scoresNeedACard,
  scoresNeedACourse,
  type CourseStandingFacts,
  type CourselessReader,
} from "../domain/round-without-a-course";
import { roundCardStatus, usableFor } from "../domain/round-card-status";
import { courseModeOf } from "../domain/venue";
import { filedOnMatches, isKnockoutRound } from "../stage-types";
import { isMatch } from "../tournament-shape";
import { courseAnswer } from "./course-resolution";
import { CARD_SOURCE, cardSourceOf, eventCardOf, roundsMissingCards } from "./round-card-lines";
import { enteredCardCount, hasAStroke, playedOf } from "./round-cards";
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
 *   runs it is told to choose the course it was played on. (A NET match's card is still refused while there is no card to place a
 *   stroke on, in `match-from-cards.ts`; its holes can be saved.)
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

const THE_ROUND = {
  id: true, eventId: true, type: true, format: true, scoringBasis: true, courseId: true, description: true,
  event: {
    select: {
      shape: true, courseId: true, customPars: true, customStrokeIndex: true, courseMode: true, playKind: true, leaguePoints: true,
      attendanceMode: true, courses: { select: { courseId: true } },
    },
  },
} as const;
const theRound = (stageId: string, db: LockDb) => db.stage.findUnique({ where: { id: stageId }, select: THE_ROUND });
type TheRound = NonNullable<Awaited<ReturnType<typeof theRound>>>;

/** The same round with its courses' cards, read once where a score is stored: no screen asks for it. */
const THE_ROUND_AND_ITS_CARDS = {
  ...THE_ROUND,
  event: {
    select: {
      ...THE_ROUND.event.select, course: true, courseRef: { select: { id: true, ...CARD_SOURCE } },
      courses: { select: { courseId: true, course: { select: { id: true, ...CARD_SOURCE } } } },
    },
  },
} as const;
const theRoundAndItsCards = (stageId: string, db: LockDb) => db.stage.findUnique({ where: { id: stageId }, select: THE_ROUND_AND_ITS_CARDS });
type TheRoundAndItsCards = NonNullable<Awaited<ReturnType<typeof theRoundAndItsCards>>>;

/** A course no longer on the tournament names nothing, as the card's own reader has it. */
const onTheEvent = (event: TheRound["event"], id: string | null): string | null => (id !== null && event.courses.some((c) => c.courseId === id) ? id : null);

const answerFor = (stage: TheRound) =>
  courseAnswer({ match: null, round: onTheEvent(stage.event, stage.courseId), event: stage.event, venues: stage.event.courses.map((c) => c.courseId) });

/** Where players choose, each match is asked where it was played, so a round of matches has no course to choose. */
const eachMatchIsAsked = (stage: TheRound): boolean => filedOnMatches(stage.type, stage.format) && courseModeOf(stage.event.courseMode) === "open";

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

async function withNoCourse(stage: TheRound, matchId: string | null, db: LockDb): Promise<RoundWithNoCourse | null> {
  const stageId = stage.id;
  if (!needsCourseData([stage])) return null;
  const { event, eventId } = stage;
  const answer = answerFor(stage);
  if (answer.at !== "not-chosen" && answer.at !== "none") return null;

  if (eachMatchIsAsked(stage)) return null;
  let scored: boolean;
  if (filedOnMatches(stage.type, stage.format)) {
    const matches = await db.match.findMany({
      where: { eventId, stageId },
      select: { id: true, courseId: true, holes: true, matchScorecards: { select: { strokes: true } } },
    });
    const bare = matches.filter((m) => onTheEvent(event, m.courseId) === null);
    if (matches.length > 0 && bare.length === 0) return null;
    if (matchId !== null && matches.some((m) => m.id === matchId) && !bare.some((m) => m.id === matchId)) return null;
    scored = (await playedOf(db, bare)).length > 0;
  } else {
    scored = await aCardHasAStroke(eventId, stageId, db);
  }
  const round = await roundAsNamed(db, eventId, stageId, leagueOf(event), stage.description);
  return { eventId, stageId, round, at: answer.at, scored, gross: stage.scoringBasis === "gross" };
}

/** Is there a stroke on any card of the round, a player's or a side's? */
async function aCardHasAStroke(eventId: string, stageId: string, db: LockDb): Promise<boolean> {
  const [cards, sides] = await Promise.all([
    db.scorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
    db.teamScorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
  ]);
  return [...cards, ...sides].some((c) => hasAStroke(c.strokes));
}

/** Another round with scores that gets its card from the press that chooses one round's course. */
export interface RoundGivenACard {
  stageId: string;
  round: string;
  gross: boolean;
  /** Scored with no course and needing one, so it is put right by a press of its own. */
  toPutRight: boolean;
  /** Its results are read off its cards each time. A match keeps the holes stored on it. */
  fromCards: boolean;
  /** A knockout with no card at all and a tie decided on the Bracket: it keeps its results, and there is no card to work again. */
  decided: boolean;
}

/** Has a tie been decided on the Bracket? No round is written beside the winner, so one answers for every knockout of the tournament. */
export async function aTieIsDecided(db: LockDb, eventId: string): Promise<boolean> {
  return (await db.bracketWinner.findFirst({ where: { eventId, winnerId: { not: "" } }, select: { winnerId: true } })) !== null;
}

/**
 * THE ONE ANSWER TO WHICH OTHER ROUNDS CHOOSING A ROUND'S COURSE CHANGES, in playing order. The tournament's first course is read by
 * every round that names none, so each of those with a score in it has its par and stroke index from then on. With a course, or a card
 * of its own, on the tournament already, none is. The question, its money and the closed rounds in the way all ask here.
 *
 * WIDER THAN THE ROUNDS TO PUT RIGHT: gross match play needs no card, and where players choose each match is asked for its own course,
 * so neither is offered. A birdie pot or net skins played off their cards reads that par and stroke index all the same.
 *
 * A KNOCKOUT DECIDED ON THE BRACKET has a result and no card. It is asked here only, and not in `withNoCourse`: Home calls that.
 */
export async function otherRoundsGivenACard(eventId: string, stageId: string, db: LockDb = prisma): Promise<RoundGivenACard[]> {
  const out: RoundGivenACard[] = [];
  for (const s of await db.stage.findMany({ where: { eventId, id: { not: stageId } }, orderBy: { position: "asc" }, select: THE_ROUND })) {
    if (answerFor(s).at !== "none") continue;
    const bare = await withNoCourse(s, null, db);
    const scored = bare?.scored || (await enteredCardCount(eventId, s.id, db)) > 0;
    const decided = !scored && isKnockoutRound(s.type) && needsCourseData([s]) && (await aTieIsDecided(db, eventId));
    if (!scored && !decided) continue;
    out.push({
      stageId: s.id,
      round: bare?.round ?? (await roundAsNamed(db, eventId, s.id, leagueOf(s.event), s.description)),
      gross: s.scoringBasis === "gross",
      toPutRight: bare?.scored === true,
      fromCards: !filedOnMatches(s.type, s.format),
      decided,
    });
  }
  return out;
}

/** A round whose course may still be chosen though it has scores (`round-course-put-right.ts`). Any course of the club may be. */
export interface RoundToPutRight {
  eventId: string;
  stageId: string;
  round: string;
  gross: boolean;
  /** What is wrong, in the one sentence Home, Rounds & formats and Score entry all say. */
  said: string;
}

const NOTHING_WRITTEN: Pick<CourseStandingFacts, "record" | "pars" | "rated"> = { record: null, pars: [], rated: false };

/**
 * MAY THIS ROUND'S COURSE STILL BE CHOSEN, or why not, in words. Null where there is no such round.
 *
 * The facts are read here and the answer is `courseStanding`'s, for the screens, the question and the press under its lock alike.
 */
export async function courseStillToChoose(stageId: string, db: LockDb = prisma): Promise<{ offered: RoundToPutRight } | { refused: string } | null> {
  const stage = await theRound(stageId, db);
  if (!stage) return null;
  const { event, eventId } = stage;
  const round = await roundAsNamed(db, eventId, stageId, leagueOf(event), stage.description);
  const gross = stage.scoringBasis === "gross";
  const answer = answerFor(stage);
  // A casual round has its own prompt, and gross match play needs no card.
  const asked = !isMatch(event.shape) && needsCourseData([stage]) && !eachMatchIsAsked(stage) && !(await everyMatchNamesItsCourse(stage, db));
  const scored = asked && (await enteredCardCount(eventId, stageId, db)) > 0;
  const facts = scored ? await factsOf(answer, eventId, stageId, db) : NOTHING_WRITTEN;
  switch (courseStanding({ at: answer.at, scored, ...facts })) {
    case "unscored":
      return { refused: nothingToPutRightRefusal(round) };
    case "own-card":
      return { refused: ownCardRefusal(round) };
    case "finished":
    case "priced":
      return { refused: alreadyChosenRefusal(round) };
    case "offered":
      return { offered: { eventId, stageId, round, gross, said: answer.at === "course" ? scoredBeforeItsCourse(round, gross) : scoredWithNoCourse(round, gross) } };
  }
}

/** On a card typed for the tournament only the record is asked: its strokes say nothing of a course, since a typed card has no tees. */
async function factsOf(answer: ReturnType<typeof answerFor>, eventId: string, stageId: string, db: LockDb): Promise<typeof NOTHING_WRITTEN> {
  if (answer.at === "course") return whatWasWrittenDown(eventId, stageId, answer.courseId, db);
  if (answer.at !== "typed-card") return NOTHING_WRITTEN;
  const froze = await db.roundHandicap.findMany({ where: { eventId, stageId, frozen: { not: null } }, select: { frozenAt: true } });
  return { ...NOTHING_WRITTEN, record: await newestLine(eventId, stageId, froze.map((r) => r.frozenAt), db) };
}

async function everyMatchNamesItsCourse(stage: TheRound, db: LockDb): Promise<boolean> {
  if (!filedOnMatches(stage.type, stage.format)) return false;
  const matches = await db.match.findMany({ where: { eventId: stage.eventId, stageId: stage.id }, select: { courseId: true } });
  return matches.length > 0 && matches.every((m) => onTheEvent(stage.event, m.courseId) !== null);
}

/** The newer line on the record since the round's first card (`courseStanding`), or null. */
async function newestLine(eventId: string, stageId: string, frozenAt: readonly (Date | null)[], db: LockDb): Promise<CourseStandingFacts["record"]> {
  const froze = frozenAt.flatMap((at) => (at ? [at.getTime()] : []));
  // A round cleared and played again froze again: what was written about its first scores says nothing about these.
  const since = froze.length > 0 ? { createdAt: { gt: new Date(Math.min(...froze)) } } : {};
  const line = await db.auditLog.findFirst({
    where: { eventId, matchId: stageId, action: { in: [ROUND_COURSE_CHOSEN, ROUND_SCORED_WITHOUT] }, ...since },
    orderBy: { createdAt: "desc" },
    select: { action: true },
  });
  return line ? (line.action === ROUND_COURSE_CHOSEN ? "chosen" : "without") : null;
}

/** The record and the figures of a round that reads a course, as `courseStanding` asks for them. */
async function whatWasWrittenDown(eventId: string, stageId: string, courseId: string, db: LockDb): Promise<Pick<CourseStandingFacts, "record" | "pars" | "rated">> {
  const rows = await db.roundHandicap.findMany({ where: { eventId, stageId, frozen: { not: null } }, select: { frozenAt: true, frozenPar: true, override: true } });
  return {
    record: await newestLine(eventId, stageId, rows.map((r) => r.frozenAt), db),
    pars: rows.filter((r) => r.override === null).map((r) => r.frozenPar),
    rated: (await db.tee.count({ where: { courseId, courseRating: { gt: 0 }, slopeRating: { gt: 0 } } })) > 0,
  };
}

/** The round, where its course may still be chosen (`courseStillToChoose`). Null for every other round. */
export async function roundToPutRight(stageId: string, db: LockDb = prisma): Promise<RoundToPutRight | null> {
  const answer = await courseStillToChoose(stageId, db);
  return answer && "offered" in answer ? answer.offered : null;
}

/**
 * THE TOURNAMENT'S COURSES ARE ABOUT TO CHANGE: every round scored with none has that written down first, once.
 *
 * Afterwards such a round may read a course nobody chose for it, and its rows would say no more than that. Called before the change by
 * each door that puts a course on a tournament or takes one off (`addVenue`, `setEventCourses`, `saveEvent`), on its transaction.
 * `moving` is the round being given its own course in the same press, or null.
 */
export async function noteRoundsScoredWithNoCourse(tx: LockDb, eventId: string, moving: string | null): Promise<void> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: THE_ROUND.event.select });
  if (!event || isMatch(event.shape)) return;
  // Where the tournament has a course or a card of its own, every round has an answer, and nothing is written.
  const { at } = courseAnswer({ match: null, round: null, event, venues: event.courses.map((c) => c.courseId) });
  if (at !== "none" && at !== "not-chosen") return;
  const stages = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: THE_ROUND });
  for (const stage of stages) {
    if (stage.id === moving) continue;
    const bare = await withNoCourse(stage, null, tx);
    if (!bare || (await enteredCardCount(eventId, stage.id, tx)) === 0) continue;
    const froze = await tx.roundHandicap.findMany({ where: { eventId, stageId: stage.id, frozen: { not: null } }, select: { frozenAt: true } });
    if ((await newestLine(eventId, stage.id, froze.map((r) => r.frozenAt), tx)) === "without") continue;
    await tx.auditLog.create({ data: { eventId, matchId: stage.id, actor: "system", action: ROUND_SCORED_WITHOUT, detail: scoredWithoutDetail(bare.round) } });
  }
}

/** A tournament as its screens have loaded it (`loadEventState`). With no `courses` read, each round below is asked for itself. */
interface LoadedTournament {
  event: { id: string; courseId: string | null; customPars: string; customStrokeIndex: string; courses?: readonly { course: { id: string } }[] };
  stages: readonly { id: string; courseId: string | null }[];
  roundsWithResults: ReadonlySet<string>;
}

/** What each round of a loaded tournament is scored on, and its answer (`courseAnswer`). */
function answersOf({ event, stages }: LoadedTournament): { id: string; at: CourseStandingFacts["at"] }[] {
  const venues = (event.courses ?? []).map((c) => c.course.id);
  return stages.map((s) => ({
    id: s.id,
    at: courseAnswer({ match: null, round: s.courseId !== null && venues.includes(s.courseId) ? s.courseId : null, event, venues }).at,
  }));
}

/**
 * May this round have a course to choose, off the tournament as its screen has loaded it? Only then is the round itself worth asking
 * (`roundWithNoCourse`), which reads it, the tournament and its courses again: Score entry asks on every draw, and nearly every round
 * has its card. With no `courses` loaded there is nothing to tell it by, so it may.
 */
export function mayHaveNoCourseChosen(loaded: LoadedTournament, stageId: string): boolean {
  return loaded.event.courses === undefined || answersOf(loaded).some((r) => r.id === stageId && r.at === "not-chosen");
}

/**
 * Every round of a tournament that can be put right, in playing order.
 *
 * ASKED ON HOME AND ON EVERY DRAW OF SCORE ENTRY, so from the tournament already loaded. A round with no course is asked for itself.
 * Those that read one are asked only where something says they were scored before it, and two reads say that for all of them: a figure
 * worked from no par, or the line written when the tournament's courses changed under them. On a card typed for the tournament only the
 * line says it.
 */
export async function roundsToPutRight(loaded: LoadedTournament): Promise<RoundToPutRight[]> {
  const { event, roundsWithResults } = loaded;
  const rounds = answersOf(loaded).filter((r) => roundsWithResults.has(r.id));
  const reading = rounds.filter((r) => r.at === "course").map((r) => r.id);
  const onACard = rounds.filter((r) => r.at === "course" || r.at === "typed-card").map((r) => r.id);
  const before = new Set<string>();
  if (onACard.length > 0) {
    const [figures, lines] = await Promise.all([
      reading.length === 0
        ? []
        : prisma.roundHandicap.findMany({
            where: { eventId: event.id, stageId: { in: reading }, frozen: { not: null }, frozenPar: 0, override: null },
            distinct: ["stageId"],
            select: { stageId: true },
          }),
      prisma.auditLog.findMany({ where: { eventId: event.id, matchId: { in: onACard }, action: ROUND_SCORED_WITHOUT }, select: { matchId: true } }),
    ]);
    for (const f of figures) before.add(f.stageId);
    for (const l of lines) if (l.matchId !== null) before.add(l.matchId);
  }
  const found: RoundToPutRight[] = [];
  for (const { id, at } of rounds) {
    if ((at === "course" || at === "typed-card") && !before.has(id)) continue;
    const round = await roundToPutRight(id);
    if (round) found.push(round);
  }
  return found;
}

/**
 * PUBLISHED, NOT YET SCORED, AND NO COURSE CHOSEN: its scores would be refused on the day, so Home says it before then. Publishing
 * stops on such a round, but a course added or taken away afterwards brings one back, and a tournament published before that was asked
 * may hold one already. Nothing is read where the tournament has a course, or every round names its own.
 */
export async function roundsStillToGetACourse(loaded: LoadedTournament): Promise<{ stageId: string; said: string; unscored: true }[]> {
  const { event, roundsWithResults } = loaded;
  const waiting = answersOf(loaded).filter((r) => r.at === "not-chosen" && !roundsWithResults.has(r.id));
  if (waiting.length === 0) return [];
  // The round's own line says the rest: what needs no card, and what each match answers for itself.
  const missing = (await roundsMissingCards(event.id)).filter((l) => l.unchosen && waiting.some((r) => r.id === l.stageId));
  return missing.map((l) => ({ stageId: l.stageId, said: scoresNeedACourse(l.label, "staff"), unscored: true }));
}

/** The round as its own tournament names it: "Round 2", "Week 3", or what it is called. */
async function roundAsNamed(db: LockDb, eventId: string, stageId: string, league: boolean, description: string): Promise<string> {
  const stages = await db.stage.findMany({ where: { eventId }, select: { id: true, type: true, position: true } });
  return roundOrWeekLabel(stages, stageId, league) || description.trim() || "This round";
}

/**
 * What is being stored. STROKES are scored off the course card: par, and the stroke index where the format gives strokes. A hole TAPPED
 * as won, and a result typed in, are taken as they are and need no card.
 */
export type ScoreComingIn = "strokes" | "holes";

/** A course as this question reads one. */
type CardedCourse = { id: string } & Parameters<typeof cardSourceOf>[0];

/**
 * THE COURSE A ROUND WOULD BE SCORED AT WITH NO CARD FOR ITS FORMAT, by name ("" where it has none), or null where there is nothing in
 * the way. `roundCardStatus` of the round alone, off rows already read: Score entry asks it of what it has loaded, and the doors below.
 *
 *   NOT a round that needs no card.
 *   NOT a tournament with no course at all: Score entry has its own words for that, and there is no course to name.
 *   NOT a casual round, which is told on Score entry and has no Event details to be sent to.
 */
export function courseWithNoCardFor(
  round: { type: string; format: string; scoringBasis: string; courseId: string | null },
  event: { shape: string; course: string; courseId: string | null; courseMode: string; customPars: string; customStrokeIndex: string },
  courses: readonly CardedCourse[],
): string | null {
  if (isMatch(event.shape) || !needsCourseData([round])) return null;
  const own = courses.find((c) => c.id === round.courseId) ?? null;
  const { at } = courseAnswer({ match: null, round: own?.id ?? null, event, venues: courses.map((c) => c.id) });
  if (at !== "course" && at !== "typed-card") return null;
  const roundVenue = own && cardSourceOf(own);
  const eventCard = eventCardOf({ ...event, courseRef: courses.find((c) => c.id === event.courseId) ?? null }, courses.map(cardSourceOf));
  const matchVenues = filedOnMatches(round.type, round.format) ? [null] : null;
  const status = roundCardStatus({ round, roundVenue, eventCard, matchVenues, unchosen: false, openCourse: courseModeOf(event.courseMode) === "open" });
  return status === "missing" ? ((roundVenue ?? eventCard)?.name ?? "") : null;
}

/**
 * THE FIRST CARD OF STROKES ON A ROUND WHOSE COURSE HAS NO CARD TO SCORE IT ON (the golf ruling of 24 Dec 2026, 3a), or null.
 *
 * The second half of the question above, "and a card": what a round needs of one is `roundCardStatus`, asked again where the score is
 * stored, because a course changed after publishing brings a round back to the same place. NOT a round that already holds a score: it
 * goes on taking them, as with no course chosen.
 *
 * A match that names a course is judged on that one, and the matches short of their card with it say whether scoring has begun. A file
 * (`matchId` null) speaks for the whole round, as publishing does.
 */
async function withNoCard(stage: TheRoundAndItsCards, matchId: string | null, db: LockDb): Promise<{ round: string; course: string } | null> {
  const { event, eventId, id: stageId } = stage;
  if (isMatch(event.shape) || !needsCourseData([stage])) return null;
  const attached = event.courses.map((c) => c.course);
  const itself = courseWithNoCardFor(stage, event, attached.concat(event.courseRef && !attached.some((c) => c.id === event.courseId) ? [event.courseRef] : []));
  let course: string | null = itself;
  let scored: boolean;
  if (filedOnMatches(stage.type, stage.format)) {
    const matches = await db.match.findMany({ where: { eventId, stageId }, select: { id: true, courseId: true } });
    const lacks = (m: { courseId: string | null }): string | null => {
      const own = attached.find((c) => c.id === m.courseId);
      return own ? (usableFor(stage)(cardSourceOf(own)) ? null : own.name) : itself;
    };
    const asked = matchId === null ? matches : matches.filter((m) => m.id === matchId);
    if (asked.length > 0) course = asked.map(lacks).find((name) => name !== null) ?? null;
    if (course === null) return null;
    // Whether scoring has begun is read only now: this is asked by every match card saved, and hardly any round is short of its card.
    const short = matches.filter((m) => matchId === null || lacks(m) !== null).map((m) => m.id);
    const scores = await db.match.findMany({
      where: { eventId, stageId, id: { in: short } },
      select: { id: true, holes: true, matchScorecards: { select: { strokes: true } } },
    });
    scored = (await playedOf(db, scores)).length > 0;
  } else {
    if (course === null) return null;
    scored = await aCardHasAStroke(eventId, stageId, db);
  }
  return scored ? null : { round: await roundAsNamed(db, eventId, stageId, leagueOf(event), stage.description), course };
}

/**
 * The sentence a score is refused with, or null. Asked by every writer of a score before its first write: no course chosen, whatever is
 * coming in, and no card its strokes can be scored on.
 */
export async function courseNotChosenRefusal(
  stageId: string,
  matchId: string | null,
  reader: CourselessReader,
  coming: ScoreComingIn,
  db: LockDb = prisma,
): Promise<string | null> {
  const stage = await theRoundAndItsCards(stageId, db);
  if (!stage) return null;
  const bare = await withNoCourse(stage, matchId, db);
  if (bare && bare.at === "not-chosen" && !bare.scored) return scoresNeedACourse(bare.round, reader);
  const cardless = coming === "strokes" ? await withNoCard(stage, matchId, db) : null;
  return cardless && scoresNeedACard(cardless.round, cardless.course, reader);
}
