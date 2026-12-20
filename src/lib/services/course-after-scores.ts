import "server-only";
import { isWholeCard, parseHoleArray } from "../courses";
import { matchResultStored } from "../domain/committee-figure";
import {
  TOURNAMENT_HAS_ITS_COURSES,
  TYPED_CARD_COMPLETED,
  TYPED_CARD_KEPT,
  casualRoundsToPlayHere,
  courseChangedLine,
  courseHasItsCard,
  courseRenamedLine,
  detailsClosedRound,
  detailsScored,
  detailsNeedsACard,
  flightHasOneSet,
  matchesPlayedHere,
  matchesToPlayHere,
  playersMatchClosedRound,
  removingClosedRound,
  removingCompleted,
  roundsCourseClosedRound,
  roundsKeptWords,
  roundsPlayedHere,
  roundsToPlayHere,
  THIS_MATCH,
  typedCardClosedRound,
  typedCardOnAnother,
  typedCardOnFinished,
  typedCardScored,
  type CardCorrector,
  type CourseAskedFor,
  type RoundInTheWay,
} from "../domain/course-after-scores-words";
import { isFinished, isLaunched } from "../domain/lifecycle-state";
import { movedCardRefusal } from "../domain/round-card-status";
import { expiryFrom } from "../domain/round-expiry";
import { roundKicker, roundOrWeekLabel } from "../domain/round-label";
import { courseModeOf, courseOfSets } from "../domain/venue";
import { isKnockoutRound, isPlayingRound } from "../stage-types";
import { isMatch } from "../tournament-shape";
import { courseStillToChoose } from "./course-not-chosen";
import { courseAnswer, type CourseAnswer } from "./course-resolution";
import { roundCardLines, type RoundCardLine } from "./round-card-lines";
import { hasAStroke } from "./round-cards";
import { leagueOf, type LockDb } from "./tournament-facts";

/**
 * WHAT HAPPENS WHEN A COURSE IS CHANGED, REPLACED OR DELETED AFTER SCORES EXIST (golf rulings of 20 Dec 2026).
 *
 * The one rule: A ROUND WITH SCORES STAYS ON THE COURSE AND CARD IT WAS SCORED ON. These doors used to change it without asking: a card
 * typed on Score entry, a round's course, the tournament's course and its ticked courses on Event details, a match's own course, a
 * flight's tees, and a course deleted from the club's list. Each now asks here, on its own transaction and AFTER the Event row is
 * locked, so a score saved while the Organizer was pressing is seen. The sentences are in `domain/course-after-scores-words.ts`.
 *
 * "Which card is this round read from" is worked out as the card's own readers do (`courseForRound`, `teesForRound`), before the change
 * and after it, and not judged by the name on the round: the only course of a tournament counts, and so does a round at a course with
 * no card, which is read from the tournament's.
 */

const COURSE = { select: { id: true, name: true, pars: true, strokeIndex: true, tees: { select: { id: true } } } } as const;

const TOURNAMENT = {
  id: true, name: true, organizationId: true, createdAt: true, status: true, shape: true, archivedAt: true, playKind: true, leaguePoints: true,
  attendanceMode: true, course: true, courseId: true, customPars: true, customStrokeIndex: true, courseMode: true, defaultTeeId: true,
  courseRef: COURSE,
  courses: { select: { courseId: true, course: COURSE } },
  stages: { orderBy: { position: "asc" }, select: { id: true, type: true, position: true, description: true, courseId: true, teeId: true, closedAt: true, course: COURSE } },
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
interface CourseSaid {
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

interface RoundRead {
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
  matches: MatchRead[];
}

export interface TournamentRead {
  id: string;
  name: string;
  organizationId: string;
  createdAt: Date;
  published: boolean;
  completed: boolean;
  archived: boolean;
  casual: boolean;
  /** Players choose the course, match by match. */
  open: boolean;
  said: CourseSaid;
  defaultTeeId: string | null;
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
      return {
        id: s.id,
        name: roundOrWeekLabel(e.stages, s.id, league) || s.description.trim() || "This round",
        listed: roundKicker(s.description, s.type),
        knockout,
        closed: s.closedAt !== null,
        playing: isPlayingRound(s.type),
        courseId: s.courseId,
        teeId: s.teeId,
        scored:
          (knockout && decided) ||
          e.scorecards.some((c) => c.stageId === s.id && hasAStroke(c.strokes)) ||
          sides.some((c) => !matches.some((m) => m.id === c.matchId)) ||
          matches.some((m) => m.scored && !ownCard(m.courseId)),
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
      archived: e.archivedAt !== null,
      casual: isMatch(e.shape),
      open: courseModeOf(e.courseMode) === "open",
      // The tournament's ROW, whole: `courseAnswer` is handed this, so a field it comes to read cannot be left behind here.
      said: { ...e, venues },
      defaultTeeId: e.defaultTeeId,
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
interface Reading {
  at: CourseAnswer["at"];
  /** The club's course whose card it is, "typed" for the card typed onto the tournament, or null for no card. */
  from: string | null;
  figures: string;
  teesAt: string | null;
}

const TYPED = "typed";

function readingOf(t: TournamentRead, round: Pick<RoundRead, "courseId" | "teeId">, said: CourseSaid): Reading {
  const stored = (id: string | null): StoredCard | null => {
    const card = id === null ? undefined : t.cards.get(id);
    return card && isWholeCard(card.pars, card.strokeIndex) ? card : null;
  };
  const named = round.courseId !== null && said.venues.includes(round.courseId) ? round.courseId : null;
  const typed = isWholeCard(said.customPars, said.customStrokeIndex) ? { id: TYPED, pars: said.customPars, strokeIndex: said.customStrokeIndex } : null;
  const only = said.venues.length === 1 ? stored(said.venues[0]) : null;
  const card = stored(named) ?? stored(said.courseId) ?? typed ?? only;
  const offered = t.sets.filter((s) => said.venues.includes(s.courseId) || s.courseId === said.courseId);
  return {
    at: courseAnswer({ match: null, round: named, event: said, venues: said.venues }).at,
    from: card?.id ?? null,
    figures: card ? `${card.pars}|${card.strokeIndex}` : "",
    teesAt: round.courseId ?? said.courseId ?? courseOfSets(offered, [round.teeId, t.defaultTeeId]),
  };
}

const sameReading = (a: Reading, b: Reading) => a.from === b.from && a.figures === b.figures && a.teesAt === b.teesAt;

/** Scored with no card, and this change would give it one. */
const gainsACard = (before: Reading, after: Reading) => before.figures === "" && after.figures !== "";

/**
 * A CLOSED ROUND SCORED WITH NO COURSE KEEPS ITS RESULTS: the first in playing order that these courses on the tournament would give a
 * card to, or null. One course ticked answers for every round that names none, and so does the only one left when others are unticked.
 * An open round is not asked about: it is given the card, and is still asked which course it was played on (ruling of 19 Dec 2026).
 *
 * `chosen` are the courses being put on it, which it may not have yet, each with the card it would then have.
 */
export function closedRoundGivenACard(t: TournamentRead, venues: readonly string[], chosen: readonly StoredCard[]): string | null {
  const then: TournamentRead = { ...t, cards: new Map([...t.cards, ...chosen.map((c) => [c.id, c] as const)]) };
  const given = t.rounds.find((r) => r.scored && r.closed && gainsACard(readingOf(t, r, t.said), readingOf(then, r, { ...t.said, venues })));
  return given?.name ?? null;
}

/**
 * THE ROUNDS STILL TO PLAY THAT ARE READ OFF THIS COURSE BY NAMING NONE. The course's card is being corrected and the results kept, so
 * the old card is copied onto the tournament: it is for the rounds scored on it, and these are played on the corrected one, as a round
 * that names the course is. None where players choose, or once the tournament is completed or in a lapsed club's archive.
 */
export function roundsToPlayOn(t: TournamentRead, courseId: string): string[] {
  if (t.completed || t.archived || t.open) return [];
  const toPlay = t.rounds.filter((r) => r.playing && !r.scored && !r.closed && r.courseId === null);
  return toPlay.filter((r) => readingOf(t, r, t.said).from === courseId).map((r) => r.id);
}

/**
 * IS A ROUND STILL TO PLAY LEFT WITH NO CARD by what this save has written? Launch's own question (`roundCardLines`), asked once
 * published of the rows before and after, on the save's transaction: a course with no card was put on the tournament whole, and the
 * round was read off another card or none. `before` is null where it is not asked: a draft is stopped by publishing, and a casual
 * round is told at score entry. The answer is a sentence, and the caller throws it (`CourseNotSaved`) so nothing it wrote is kept.
 */
export async function cardsBefore(db: LockDb, t: TournamentRead): Promise<RoundCardLine[] | null> {
  return t.published && !t.casual ? roundCardLines(t.id, undefined, db) : null;
}

export async function leftWithNoCard(db: LockDb, t: TournamentRead, before: readonly RoundCardLine[] | null, otherChanges: boolean): Promise<string | null> {
  if (before === null) return null;
  const toPlay = new Set(t.rounds.filter((r) => r.playing && !r.scored && !r.closed).map((r) => r.id));
  const line = (await roundCardLines(t.id, undefined, db)).find((l) => {
    // "" is no course at all, or several and none chosen. Neither is a course with no card: the round is asked for its own.
    if (l.status !== "missing" || l.course === "" || !toPlay.has(l.stageId)) return false;
    const was = before.find((b) => b.stageId === l.stageId);
    return was?.status !== "missing" || was.course !== l.course;
  });
  return line ? detailsNeedsACard(movedCardRefusal(line), otherChanges) : null;
}

/**
 * THE ROUND A REFUSAL NAMES, and what its way out depends on. The first in playing order of those that cause it; where one of them is
 * still asked which course it was played on, the first of those, because choosing it is the way out and clearing its scores is not.
 */
async function inTheWay(db: LockDb, t: TournamentRead, causes: readonly RoundRead[]): Promise<{ named: RoundRead; at: RoundInTheWay }> {
  let named = causes[0];
  let stillAsked = false;
  for (const round of causes) {
    const answer = await courseStillToChoose(round.id, db);
    if (!answer || !("offered" in answer)) continue;
    named = round;
    stillAsked = true;
    break;
  }
  const at = {
    round: named.name, knockout: named.knockout, closed: causes.some((r) => r.closed), count: causes.length, stillAsked, casual: t.casual, published: t.published,
  };
  return { named, at };
}

/* ---- The card typed on Score entry ---- */

const sameHoles = (a: string, b: string): boolean => {
  const [x, y] = [parseHoleArray(a), parseHoleArray(b)];
  return x !== null && y !== null && x.length === y.length && x.every((v, i) => v === y[i]);
};

export type TypedCardAnswer =
  | { refused: string }
  /** The club's course it is played at has this very card and name. There is nothing to write. */
  | { nothing: true }
  /** The card it has already: only its name, its city or its lengths are put right. `line` goes in Recent changes, or is null. */
  | { putRight: true; line: string | null }
  | { save: true };

/** May this card be typed onto the tournament? `stored` is the card as it would be written. */
export async function typedCardAnswer(
  db: LockDb,
  t: TournamentRead,
  typed: { name: string; pars: string; strokeIndex: string },
  who: CardCorrector,
): Promise<TypedCardAnswer> {
  const { said } = t;
  const hasTyped = isWholeCard(said.customPars, said.customStrokeIndex);
  const read = t.rounds.map((round) => ({ round, before: readingOf(t, round, said) }));
  const scoredOnIt = read.filter((r) => r.round.scored && r.before.from === TYPED).map((r) => r.round);

  // The pars and stroke index as they stand: a name, a city and lengths score nothing, so they are put right whatever is scored.
  if (said.courseId === null && sameHoles(typed.pars, said.customPars) && sameHoles(typed.strokeIndex, said.customStrokeIndex)) {
    const renamed = typed.name.trim() !== "" && typed.name !== said.course && scoredOnIt.length > 0;
    return { putRight: true, line: renamed ? courseRenamedLine(said.course, typed.name, true) : null };
  }
  if (t.completed) return { refused: TYPED_CARD_COMPLETED };

  const after: CourseSaid = { ...said, customPars: typed.pars, customStrokeIndex: typed.strokeIndex };
  const closed = read.find((r) => r.round.closed && r.round.scored && gainsACard(r.before, readingOf(t, r.round, after)));
  if (closed) return { refused: typedCardClosedRound(closed.round.name) };

  // A course of the club's answers before a typed card does, or would be pushed aside by one.
  const only = said.venues.length === 1 && !hasTyped ? said.venues[0] : null;
  const course = t.cards.get(said.courseId ?? only ?? "");
  if (course && isWholeCard(course.pars, course.strokeIndex)) {
    if (course.name === typed.name && sameHoles(typed.pars, course.pars) && sameHoles(typed.strokeIndex, course.strokeIndex)) return { nothing: true };
    return { refused: courseHasItsCard(course.name, who) };
  }
  if (said.courseId === null && said.venues.length > 1 && !hasTyped) return { refused: TOURNAMENT_HAS_ITS_COURSES };

  if (scoredOnIt.length > 0) {
    const { at } = await inTheWay(db, t, scoredOnIt);
    return { refused: typedCardScored(at, who === "assistant") };
  }
  return { save: true };
}

/* ---- One round's course ---- */

/** The course a round is played at, by name: its own, the tournament's, or the only one. Null where there is none. */
export function coursePlayedAt(t: TournamentRead, stageId: string): string | null {
  const round = t.rounds.find((r) => r.id === stageId);
  if (!round) return null;
  const { said } = t;
  const named = round.courseId !== null && said.venues.includes(round.courseId) ? round.courseId : null;
  const answer = courseAnswer({ match: null, round: named, event: said, venues: said.venues });
  if (answer.at === "course") return t.cards.get(answer.courseId)?.name ?? null;
  return answer.at === "typed-card" ? said.course.trim() || "the card typed by hand" : null;
}

/* ---- A match's own course ---- */

/** Who is naming it. A player cannot open a closed round, and only an Organizer edits the club's courses. */
export type CourseNamer = "organizer" | "assistant" | "player";

/**
 * MAY A MATCH BE GIVEN THIS COURSE, as far as every other round is concerned? Null, or the sentence. Its own round and its own cards
 * are asked about by the door.
 *
 * Naming a course puts it on the tournament's list, and the only course there answers for every round with none: a closed one is
 * refused. And where a card is TYPED for a course of the club's that has none (`typedOnto`: every tournament with that course, the
 * match's own first among them), whatever names that course is read off the typed card from then on: scores read off another card are
 * kept, and so is a finished round that had none. The match being pressed is not asked about: it is what the card is typed for.
 */
export function matchCourseRefusal(
  own: TournamentRead,
  course: StoredCard,
  matchId: string,
  who: CourseNamer,
  typedOnto: readonly TournamentRead[] | null,
): string | null {
  const closed = closedRoundGivenACard(own, own.said.venues.includes(course.id) ? own.said.venues : [...own.said.venues, course.id], [course]);
  if (closed) return who === "player" ? playersMatchClosedRound(closed) : roundsCourseClosedRound(THIS_MATCH, closed);
  const organizer = who === "organizer";
  for (const t of typedOnto ?? []) {
    const then: TournamentRead = { ...t, cards: new Map([...t.cards, [course.id, course]]) };
    const ours = t.id === own.id;
    for (const round of t.rounds) {
      // A round's own reading, and that of each scored match naming this course for itself.
      const read: (string | null)[] = round.scored ? [round.courseId] : [];
      if (round.matches.some((m) => m.scored && m.courseId === course.id && m.id !== matchId)) read.push(course.id);
      const name = ours ? round.name : t.casual || t.organizationId !== own.organizationId ? "A casual round" : `${round.listed} of ${t.name}`;
      for (const courseId of read) {
        const [before, after] = [readingOf(t, { ...round, courseId }, t.said), readingOf(then, { ...round, courseId }, t.said)];
        if (before.figures !== "" && !sameReading(before, after)) return typedCardOnAnother(name, course.name, organizer);
        if (gainsACard(before, after) && (round.closed || t.completed)) {
          if (!ours) return typedCardOnFinished(name, course.name, organizer);
          return who === "player" ? playersMatchClosedRound(round.name) : roundsCourseClosedRound(THIS_MATCH, round.name);
        }
      }
    }
  }
  return null;
}

/* ---- A flight's tees ---- */

/**
 * A FLIGHT HAS ONE SET OF TEES, and it is read only at its own course. Choosing one at a second course took the flight off its set at
 * the first, and every round there with it. Refused where a round is played at the first; another set at the same course is not a move.
 */
export function flightTeeRefusal(
  t: TournamentRead,
  flight: string,
  has: { name: string; courseId: string; course: string },
  asked: { name: string; courseId: string; course: string },
): string | null {
  if (has.courseId === asked.courseId) return null;
  const playedAt = (courseId: string) => t.rounds.filter((r) => r.playing && readingOf(t, r, t.said).teesAt === courseId).map((r) => r.name);
  if (playedAt(has.courseId).length === 0) return null;
  return flightHasOneSet(flight, { set: has.name, course: has.course }, { set: asked.name, course: asked.course }, playedAt(asked.courseId));
}

/* ---- A course deleted from the club's list ---- */

/**
 * WHAT STOPS A COURSE LEAVING THE CLUB'S LIST, over every tournament that uses it, or null. In the ruled order: what was scored there,
 * what would be given a card by its going, and then what is still to be played there.
 *
 * `organizationId` is the club's. A casual round is kept in the player's own name, and is counted and never named: it is private.
 */
export function deletionRefusal(tournaments: readonly TournamentRead[], courseId: string, organizationId: string, now: Date): string | null {
  const scored: { t: TournamentRead; round: RoundRead }[] = [];
  const toPlay: { t: TournamentRead; round: RoundRead }[] = [];
  const matchesScored: TournamentRead[] = [];
  const matchesToPlay: TournamentRead[] = [];
  let casualToPlay = 0;
  let changedByItsGoing: string | null = null;

  for (const t of tournaments) {
    const isPrivate = t.casual || t.organizationId !== organizationId;
    const stillOn = !t.completed && !t.archived;
    const left: CourseSaid = { ...t.said, courseId: t.said.courseId === courseId ? null : t.said.courseId, venues: t.said.venues.filter((id) => id !== courseId) };
    let casualHere = false;
    for (const round of t.rounds) {
      const before = readingOf(t, round, t.said);
      const isAt = round.courseId === courseId || before.from === courseId;
      const usesIt = isAt || before.teesAt === courseId;
      if (usesIt && round.scored) {
        scored.push({ t, round });
        continue;
      }
      const ofItsOwn = round.matches.filter((m) => m.courseId === courseId);
      for (const m of ofItsOwn) if (m.scored) matchesScored.push(t);
      if (round.scored && !changedByItsGoing && !isPrivate && (t.completed || round.closed) && gainsACard(before, readingOf(t, round, left))) {
        changedByItsGoing = t.completed ? removingCompleted(t.name) : removingClosedRound(round.listed, t.name);
      }
      if (!stillOn || round.closed) continue;
      if (isPrivate) {
        if (usesIt || ofItsOwn.some((m) => !m.scored)) casualHere = true;
        continue;
      }
      if (!t.published) continue;
      // Its tees alone are nobody's choice of a course while the round has none chosen.
      if ((isAt || (usesIt && before.at !== "not-chosen")) && round.playing && !round.scored) toPlay.push({ t, round });
      else for (const m of ofItsOwn) if (!m.scored) matchesToPlay.push(t);
    }
    // Nobody can say when a casual round is played. It lasts a day from when it was set up, so it stops this for a day and no longer.
    if (casualHere && now.getTime() < expiryFrom(t.createdAt).getTime()) casualToPlay += 1;
  }

  if (scored.length > 0) {
    const { t, round } = scored[0];
    const named = t.casual || t.organizationId !== organizationId ? null : { round: round.listed, tournament: t.name };
    return roundsPlayedHere(scored.length, named);
  }
  if (matchesScored.length > 0) {
    const [t] = matchesScored;
    if (matchesScored.length === 1 && (t.casual || t.organizationId !== organizationId)) return roundsPlayedHere(1, null);
    return matchesPlayedHere(matchesScored.length, t.name);
  }
  if (changedByItsGoing) return changedByItsGoing;
  if (toPlay.length > 0) {
    const { t, round } = toPlay[0];
    return roundsToPlayHere(toPlay.length, { round: round.listed, tournament: t.name, onlyCourse: t.said.venues.every((id) => id === courseId) });
  }
  if (matchesToPlay.length > 0) return matchesToPlayHere(matchesToPlay.length, { tournament: matchesToPlay[0].name, playersChoose: matchesToPlay[0].open });
  return casualToPlay > 0 ? casualRoundsToPlayHere(casualToPlay) : null;
}

/* ---- The tournament's course, on Event details ---- */

/** Event details is refused after its days were written: thrown, so the whole save is put back. Its message is what she is told. */
export class CourseNotSaved extends Error {}

export interface DetailsAsked {
  /** The club's course chosen, or null. */
  courseId: string | null;
  /** The name sent, "" where players choose. */
  course: string;
  open: boolean;
  /** A field other than the course, its city and its address was changed in the same press. */
  otherChanges: boolean;
}

export interface DetailsAnswer {
  /** The typed card goes with the course it was typed for. Kept when only its name is put right. */
  dropTheTypedCard: boolean;
  /** Each of these is given the course it was scored at, because the tournament's is moving. */
  keep: { stageIds: string[]; courseId: string } | null;
  said: string;
  line: { action: "course.renamed" | "course.changed"; detail: string } | null;
}

/**
 * THE TOURNAMENT'S COURSE IS SAVED: what it does to each round, or the sentence it is refused with.
 *
 * Saved where a round is still to play and every scored one can be kept where it is, by writing its course on it. A typed card belongs
 * to the tournament and no round can hold it, and with nothing left to play the save would move no round at all: both are refused.
 * `chosen` is the course being chosen, which the tournament may not have yet.
 */
export async function detailsAnswer(db: LockDb, t: TournamentRead, asked: DetailsAsked, chosen: StoredCard | null): Promise<{ refused: string } | DetailsAnswer> {
  const { said } = t;
  const onTheCards: TournamentRead = chosen && !t.cards.has(chosen.id) ? { ...t, cards: new Map([...t.cards, [chosen.id, chosen]]) } : t;
  const read = t.rounds.map((round) => ({ round, before: readingOf(t, round, said) }));
  const anyScore = t.rounds.some((r) => r.scored || r.matches.some((m) => m.scored));
  const onTheRecord = t.published || anyScore;

  const moved = said.course !== asked.course || said.courseId !== asked.courseId;
  const hasTyped = isWholeCard(said.customPars, said.customStrokeIndex);
  if (moved && said.courseId === null && asked.courseId === null && !asked.open && hasTyped && asked.course.trim() !== "") {
    const scored = read.some((r) => r.round.scored && r.before.from === TYPED);
    const line = onTheRecord ? ({ action: "course.renamed", detail: courseRenamedLine(said.course, asked.course, scored) } as const) : null;
    return { dropTheTypedCard: false, keep: null, said: scored ? "" : TYPED_CARD_KEPT, line };
  }

  const next: CourseSaid = {
    courseId: asked.courseId,
    course: asked.course,
    customPars: moved ? "" : said.customPars,
    customStrokeIndex: moved ? "" : said.customStrokeIndex,
    venues: asked.courseId !== null && !said.venues.includes(asked.courseId) ? [...said.venues, asked.courseId] : said.venues,
  };
  // A course taken off is asked about though the tournament's only other one would give the same card: nobody is left naming it.
  const takenOff = said.courseId !== null && asked.courseId === null ? said.courseId : null;
  const after = read.map((r) => ({ ...r, after: readingOf(onTheCards, r.round, next) }));
  const closed = after.find((r) => r.round.scored && r.round.closed && gainsACard(r.before, r.after));
  if (closed) return { refused: detailsClosedRound(closed.round.name, asked.otherChanges) };

  const moving = after.filter((r) => !sameReading(r.before, r.after) || (takenOff !== null && r.before.from === takenOff && r.round.courseId === null));
  const scored = moving.filter((r) => r.round.scored && r.before.from !== null);
  const toPlay = moving.filter((r) => r.round.playing && !r.round.scored && !r.round.closed);
  const line = changeLine(t, onTheCards, asked, next, onTheRecord);
  if (scored.length === 0) return { dropTheTypedCard: moved, keep: null, said: "", line };

  const followed = said.courseId ?? (said.venues.length === 1 ? said.venues[0] : null);
  const canStay = (r: (typeof scored)[number]) => r.round.courseId === null && r.before.from === followed && r.before.teesAt === followed;
  const cannotStay = scored.filter((r) => !canStay(r));
  if (asked.courseId !== null && followed !== null && toPlay.length > 0 && cannotStay.length === 0) {
    const name = (id: string) => onTheCards.cards.get(id)?.name ?? "";
    const words = roundsKeptWords(scored.map((r) => r.round.name), name(followed), toPlay.map((r) => r.round.name), name(asked.courseId));
    return {
      dropTheTypedCard: moved,
      keep: { stageIds: scored.map((r) => r.round.id), courseId: followed },
      said: words,
      line: line && { ...line, detail: `${line.detail} ${words}` },
    };
  }

  const causes = asked.courseId !== null && toPlay.length > 0 ? cannotStay : scored;
  const { named, at } = await inTheWay(db, t, causes.map((r) => r.round));
  const from = causes.find((r) => r.round.id === named.id)?.before.from ?? TYPED;
  const what: CourseAskedFor = asked.open
    ? "players-choose"
    : asked.courseId !== null
      ? null
      : asked.course.trim() === ""
        ? "cleared"
        : toPlay.length > 0
          ? "a-name-with-a-round-to-play"
          : null;
  return { refused: detailsScored(at, from === TYPED ? { typedFor: said.course.trim() } : { course: t.cards.get(from)?.name ?? "" }, what, asked.otherChanges) };
}

/** The line in Recent changes, where the course the tournament is played at really is another one. */
function changeLine(t: TournamentRead, withChosen: TournamentRead, asked: DetailsAsked, next: CourseSaid, onTheRecord: boolean): DetailsAnswer["line"] {
  if (!onTheRecord) return null;
  const courseOf = (said: CourseSaid): { id: string; name: string } => {
    const id = said.courseId ?? (said.course.trim() === "" && said.venues.length === 1 ? said.venues[0] : null);
    const name = id === null ? said.course.trim() : (withChosen.cards.get(id)?.name ?? said.course.trim());
    return { id: id ?? "", name };
  };
  const [from, to] = [courseOf(t.said), courseOf(next)];
  const playersChoose = asked.open && !t.open;
  if (!playersChoose && from.id === to.id && (from.id !== "" || from.name === to.name)) return null;
  return { action: "course.changed", detail: courseChangedLine(from.name, to.name, playersChoose) };
}
