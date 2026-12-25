import "server-only";
import { hasUsableIndex, isWholeCard, parseHoleArray, typedCardIsKept } from "../courses";
import {
  A_CARD_TYPED_BY_HAND,
  TOURNAMENT_HAS_ITS_COURSES,
  TYPED_CARD_COMPLETED,
  TYPED_CARD_KEPT,
  casualRoundsToPlayHere,
  courseChangedLine,
  courseHasItsCard,
  courseRenamedLine,
  detailsClosedRound,
  detailsScored,
  detailsSideGames,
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
import { atCourse } from "../domain/board-without-an-index";
import {
  cardStillNeededRefusal,
  otherRoundsSideGamesRefusal,
  playersMatchSideGamesRefusal,
  removingSideGamesRefusal,
  typedCardSideGamesRefusal,
  type CardDoor,
  type TakenFromCard,
} from "../domain/course-put-right";
import { movedCardRefusal } from "../domain/round-card-status";
import { expiryFrom } from "../domain/round-expiry";
import { courseStillToChoose } from "./course-not-chosen";
import { courseAnswer } from "./course-resolution";
import type { Session } from "../auth";
import { prisma } from "../db";
import { whatACardWouldChange } from "./games-off-the-card";
import { organizationAccessFor } from "./org-access";
import { cardSourceOf, roundCardLines, type RoundCardLine } from "./round-card-lines";
import type { LockDb } from "./tournament-facts";
import { TYPED, readingOf, sameReading, type CourseSaid, type Reading, type RoundRead, type StoredCard, type TournamentRead } from "./tournament-read";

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

/** Scored with no card, and this change would give it one. */
const gainsACard = (before: Reading, after: Reading) => before.figures === "" && after.figures !== "";

/**
 * A CLOSED ROUND SCORED WITH NO COURSE KEEPS ITS RESULTS: every one these courses on the tournament would give a card to, in playing
 * order. One course ticked answers for every round that names none, and so does the only one left when others are unticked. An open
 * round is not asked about: it is given the card, and is still asked which course it was played on (ruling of 19 Dec 2026). Which of
 * them the card would really change is `whatTheCardWouldChange`.
 *
 * `chosen` are the courses being put on it, which it may not have yet, each with the card it would then have.
 */
export function closedRoundsGivenACard(t: TournamentRead, venues: readonly string[], chosen: readonly StoredCard[]): RoundRead[] {
  const then: TournamentRead = { ...t, cards: new Map([...t.cards, ...chosen.map((c) => [c.id, c] as const)]) };
  return t.rounds.filter((r) => r.scored && r.closed && gainsACard(readingOf(t, r, t.said), readingOf(then, r, { ...t.said, venues })));
}

/**
 * THE FIRST OF THESE CLOSED ROUNDS THE CARD WOULD REALLY CHANGE, or null and the press is saved (`whatACardWouldChange` is the choice).
 * `games` is null where its results change. Where they stand, it is the side games whose money would.
 */
export async function whatTheCardWouldChange(db: LockDb, eventId: string, rounds: readonly RoundRead[]): Promise<{ round: RoundRead; games: string[] | null } | null> {
  if (rounds.length === 0) return null;
  const found = await whatACardWouldChange(db, eventId, rounds.map((round) => ({ stageId: round.id, results: round.readsACard, round })));
  return found && { round: found.round.round, games: found.games };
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

/** Its rounds somebody has still to play: no score in them, and not closed. */
const stillToPlay = (t: TournamentRead): ReadonlySet<string> => new Set(t.rounds.filter((r) => r.playing && !r.scored && !r.closed).map((r) => r.id));

export async function leftWithNoCard(db: LockDb, t: TournamentRead, before: readonly RoundCardLine[] | null, otherChanges: boolean): Promise<string | null> {
  if (before === null) return null;
  const toPlay = stillToPlay(t);
  const line = (await roundCardLines(t.id, undefined, db)).find((l) => {
    // "" is no course at all, or several and none chosen. Neither is a course with no card: the round is asked for its own.
    // The round ALONE (`itself`): a match standing at a course of its own is publishing's to stop, in words that name the match.
    if (l.itself !== "missing" || l.course === "" || !toPlay.has(l.stageId)) return false;
    const was = before.find((b) => b.stageId === l.stageId);
    return was?.itself !== "missing" || was.course !== l.course;
  });
  return line ? detailsNeedsACard(movedCardRefusal(line), otherChanges) : null;
}

/* ---- A course's card saved without its stroke index, or without its pars too ---- */

/** The half of a course's card that scores a round, as it is stored. */
interface ScoringHalf {
  pars: string;
  strokeIndex: string;
}

/** Does this save TAKE its pars or its stroke index from the card? As a round's own card is judged (`cardSourceOf`), so the two cannot differ. */
function takesFromTheCard(old: ScoringHalf, next: ScoringHalf): boolean {
  const [was, now] = [old, next].map(({ pars, strokeIndex }) => cardSourceOf({ name: "", source: "", verifiedAt: null, pars, strokeIndex }));
  return (was.hasCard && !now.hasCard) || (was.hasIndex && !now.hasIndex);
}

/** Which half of the card this save takes, for the sentence: its pars alone where the card held no stroke index, or holds it still. */
export function takenFromTheCard(old: ScoringHalf, next: ScoringHalf): TakenFromCard {
  const parsGone = parseHoleArray(old.pars) !== null && parseHoleArray(next.pars) === null;
  if (!parsGone) return "index";
  return hasUsableIndex(old.strokeIndex) && !hasUsableIndex(next.strokeIndex) ? "both" : "par";
}

/** A tournament with a round still to play, and each round's card as it was before the save. */
export interface ToPlayAsItWas {
  t: TournamentRead;
  before: readonly RoundCardLine[];
}

/**
 * A COURSE'S CARD LOSES NEITHER ITS PARS NOR ITS STROKE INDEX WHILE A PUBLISHED ROUND STILL TO BE PLAYED NEEDS THEM THERE (golf ruling,
 * 24 Dec 2026, batch b, 1). Such a round was scored on the tournament's other course: strokes on the wrong holes, and par 70 for 73.
 *
 * Launch's own question once more (`roundCardLines`, as `leftWithNoCard` asks it), before the card is written and after it: here is before,
 * and `cardStillNeeded` is after. Both on the save's transaction, once every tournament at the course is locked, so a Publish that landed
 * while she was typing is seen. `tournaments` are those, as read behind the locks; a casual round, a draft and a completed tournament are
 * not asked about. A save that takes nothing from the card, a rename or a corrected par, reads nothing here.
 */
export async function toPlayOnTheCard(db: LockDb, tournaments: readonly TournamentRead[], organizationId: string, old: ScoringHalf, next: ScoringHalf): Promise<ToPlayAsItWas[]> {
  if (!takesFromTheCard(old, next)) return [];
  const asked: ToPlayAsItWas[] = [];
  for (const t of tournaments) {
    if (t.organizationId !== organizationId || t.completed || stillToPlay(t).size === 0) continue;
    const before = await cardsBefore(db, t);
    if (before) asked.push({ t, before });
  }
  return asked;
}

/**
 * The card is written: which of those rounds has none now, in words, or null. A round that had none before is Publish's to stop, and not
 * this save's doing. The course is named as it was: a new name in the same press is not saved. The caller throws it (`CourseNotSaved`).
 */
export async function cardStillNeeded(db: LockDb, asked: readonly ToPlayAsItWas[], taken: TakenFromCard, door: CardDoor): Promise<string | null> {
  const bare: { round: string; tournament: string; course: string }[] = [];
  for (const { t, before } of asked) {
    const toPlay = stillToPlay(t);
    for (const line of await roundCardLines(t.id, undefined, db)) {
      const was = before.find((b) => b.stageId === line.stageId);
      // The round ALONE (`itself`), as above: a match standing at a course of its own is not the round's.
      if (line.itself === "missing" && was && was.itself !== "missing" && toPlay.has(line.stageId)) bare.push({ round: line.label, tournament: t.name, course: was.course });
    }
  }
  if (bare.length === 0) return null;
  const [first] = bare;
  return cardStillNeededRefusal({ ...first, course: atCourse(first.course), count: bare.length, taken, door });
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

/**
 * WHO IS TYPING A CARD, for the way out a refusal gives: the club's courses are changed by its own Commissioner or an Admin, and an
 * Organizer of this one tournament may be from outside the club. Asked before a transaction is opened, never inside one.
 */
export async function cardCorrectorIn(eventId: string, session: Session | null): Promise<CardCorrector> {
  if (session?.role !== "admin") return "assistant";
  const { organizationId } = await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { organizationId: true } });
  return (await organizationAccessFor(session.email, organizationId, session.role)).canEdit ? "may-edit" : "outside-the-club";
}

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
  const given = read.filter((r) => r.round.closed && r.round.scored && gainsACard(r.before, readingOf(t, r.round, after)));
  const changed = await whatTheCardWouldChange(db, t.id, given.map((r) => r.round));
  if (changed) return { refused: changed.games === null ? typedCardClosedRound(changed.round.name) : typedCardSideGamesRefusal(changed.round.name, changed.games) };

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
  return answer.at === "typed-card" ? said.course.trim() || A_CARD_TYPED_BY_HAND : null;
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
 *
 * A closed round of this tournament is in the way only where the card would change it (`whatTheCardWouldChange`). The others the card
 * is typed onto are asked as they were: their rounds are finished, and nobody at this desk can open them.
 */
export async function matchCourseRefusal(
  db: LockDb,
  own: TournamentRead,
  course: StoredCard,
  matchId: string,
  who: CourseNamer,
  typedOnto: readonly TournamentRead[] | null,
  corrector: CardCorrector,
): Promise<string | null> {
  const inTheWayOfIt = async (rounds: readonly RoundRead[]): Promise<string | null> => {
    const changed = await whatTheCardWouldChange(db, own.id, rounds);
    if (changed === null) return null;
    const { round, games } = changed;
    if (games === null) return who === "player" ? playersMatchClosedRound(round.name) : roundsCourseClosedRound(THIS_MATCH, round.name);
    return who === "player" ? playersMatchSideGamesRefusal(round.name, games) : otherRoundsSideGamesRefusal(round.name, THIS_MATCH, games);
  };
  const closed = closedRoundsGivenACard(own, own.said.venues.includes(course.id) ? own.said.venues : [...own.said.venues, course.id], [course]);
  const refused = await inTheWayOfIt(closed);
  if (refused) return refused;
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
        if (before.figures !== "" && !sameReading(before, after)) return typedCardOnAnother(name, course.name, corrector);
        if (gainsACard(before, after) && (round.closed || t.completed)) {
          if (!ours) return typedCardOnFinished(name, course.name, corrector);
          const changed = await inTheWayOfIt([round]);
          if (changed) return changed;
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

/** A finished round scored with no card, which the course's going would give one to. `games` are the side games it would move, or null: its results. */
interface GivenACardByItsGoing {
  t: TournamentRead;
  round: RoundRead;
  games: string[] | null;
}

/** What a tournament says its course is once this one has left the club's list. */
const without = (t: TournamentRead, courseId: string): CourseSaid => ({
  ...t.said,
  courseId: t.said.courseId === courseId ? null : t.said.courseId,
  venues: t.said.venues.filter((id) => id !== courseId),
});

const readFrom = (t: TournamentRead, round: RoundRead, courseId: string) => {
  const before = readingOf(t, round, t.said);
  const isAt = round.courseId === courseId || before.from === courseId;
  return { before, isAt, usesIt: isAt || before.teesAt === courseId };
};

/** The finished rounds of one tournament that its going would give a card to, in playing order. One read off the course itself is played there. */
function givenACardByItsGoing(t: TournamentRead, courseId: string, organizationId: string): RoundRead[] {
  if (t.casual || t.organizationId !== organizationId) return [];
  const left = without(t, courseId);
  return t.rounds.filter((round) => {
    const { before, usesIt } = readFrom(t, round, courseId);
    return round.scored && !usesIt && (t.completed || round.closed) && gainsACard(before, readingOf(t, round, left));
  });
}

/**
 * MAY THIS COURSE LEAVE THE CLUB'S LIST? Null, or why not (`deletionRefusal`), with the side games read of a finished round whose
 * results stand whatever the card is: with none worked off it, its going changes nothing and the course is removed.
 */
export async function mayBeDeleted(db: LockDb, tournaments: readonly TournamentRead[], courseId: string, organizationId: string, now: Date): Promise<string | null> {
  const changed: GivenACardByItsGoing[] = [];
  for (const t of tournaments) {
    const first = await whatTheCardWouldChange(db, t.id, givenACardByItsGoing(t, courseId, organizationId));
    if (first) changed.push({ t, ...first });
  }
  return deletionRefusal(tournaments, courseId, organizationId, now, changed.find((c) => c.games === null) ?? changed[0] ?? null);
}

/**
 * WHAT STOPS A COURSE LEAVING THE CLUB'S LIST, over every tournament that uses it, or null. In the ruled order: what was scored there,
 * what would be given a card by its going, and then what is still to be played there.
 *
 * `organizationId` is the club's. A casual round is kept in the player's own name, and is counted and never named: it is private.
 * `changed` is the round its going would change, where the side games were asked about (`mayBeDeleted`, its one caller), or null.
 */
function deletionRefusal(
  tournaments: readonly TournamentRead[],
  courseId: string,
  organizationId: string,
  now: Date,
  changed: GivenACardByItsGoing | null,
): string | null {
  const scored: { t: TournamentRead; round: RoundRead }[] = [];
  const toPlay: { t: TournamentRead; round: RoundRead }[] = [];
  const matchesScored: TournamentRead[] = [];
  const matchesToPlay: TournamentRead[] = [];
  let casualToPlay = 0;

  for (const t of tournaments) {
    const isPrivate = t.casual || t.organizationId !== organizationId;
    const stillOn = !t.completed && !t.archived;
    let casualHere = false;
    for (const round of t.rounds) {
      const { before, isAt, usesIt } = readFrom(t, round, courseId);
      if (usesIt && round.scored) {
        scored.push({ t, round });
        continue;
      }
      const ofItsOwn = round.matches.filter((m) => m.courseId === courseId);
      for (const m of ofItsOwn) if (m.scored) matchesScored.push(t);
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
  if (changed) {
    const { t, round, games } = changed;
    if (games !== null) return removingSideGamesRefusal(round.listed, t, games);
    return t.completed ? removingCompleted(t.name) : removingClosedRound(round.listed, t.name);
  }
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
  if (moved && typedCardIsKept(said, asked)) {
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
  const given = after.filter((r) => r.round.scored && r.round.closed && gainsACard(r.before, r.after));
  const changed = await whatTheCardWouldChange(db, t.id, given.map((r) => r.round));
  if (changed) {
    const { round, games } = changed;
    return { refused: games === null ? detailsClosedRound(round.name, asked.otherChanges) : detailsSideGames(round.name, games, asked.otherChanges) };
  }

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
