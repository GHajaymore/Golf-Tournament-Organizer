import "server-only";
import { readingOf, readOffNoIndex, strokesOffNoIndex, TYPED, type RoundRead, type TournamentRead } from "./tournament-read";
import type { LockDb } from "./tournament-facts";

/**
 * HOW A TOURNAMENT'S RESULTS ARE KEPT WHEN THE CARD OF A COURSE IT WAS SCORED AT IS CORRECTED (20 Dec 2026).
 *
 * Asked of what each round READS (`readingOf`), never of the course being corrected. A club may have a course by name only: a
 * tournament there is scored on a card typed for itself, and the course's empty card was copied over it, so the results kept were the
 * ones that moved.
 */
export type Keeping =
  /** Its scored rounds are read off the course's old card, whole: that card becomes the tournament's own. */
  | { how: "copy"; card: { pars: string; strokeIndex: string } }
  /** They are read off the card typed on the tournament, because the course's is not a whole one: that card stays as it is. */
  | { how: "typed" }
  /** Nothing in it is read off a card, or not through this course. */
  | { how: "nothing" }
  | { how: "cannot"; why: "away" | "no-card" | "no-index" | "net-skins" };

const NOTHING: Keeping = { how: "nothing" };

/** The rounds whose results need no card and that have none: the only ones a side game can still tie to one (`gamesOffTheCard`). */
export const roundsWithNoCard = (t: TournamentRead): string[] =>
  t.rounds.filter((r) => r.scoredOffItsCard && !r.readsACard && readingOf(t, r, t.said).figures === "").map((r) => r.id);

/** The scored rounds read off a card with no stroke index whose own results are gross: the ones net skins alone can tie to a new card. */
export const grossRoundsOffNoIndex = (t: TournamentRead): string[] =>
  t.publishedWithoutAnIndex ? [] : t.rounds.filter((r) => r.scoredOffItsCard && !strokesOffNoIndex(t, r) && readOffNoIndex(t, r)).map((r) => r.id);

/** The card these rounds are read off, when it is this course's own or the one typed for it. */
function cardOf(t: TournamentRead, rounds: readonly RoundRead[], courseId: string, typedHere: (r: RoundRead) => boolean): Keeping {
  const read = rounds.map((r) => ({ r, reading: readingOf(t, r, t.said) }));
  const course = t.cards.get(courseId);
  if (course && read.some(({ reading }) => reading.from === courseId)) return { how: "copy", card: { pars: course.pars, strokeIndex: course.strokeIndex } };
  return read.some(({ r, reading }) => reading.from === TYPED && typedHere(r)) ? { how: "typed" } : NOTHING;
}

/**
 * A tournament of the club's. `away` is a round or a match played there by its own choice, which has nowhere to hold a card
 * (`canKeepHistory`). `games` are the side games worked off the card in the rounds that have none (`roundsWithNoCard`). `netSkins` are
 * the rounds of `grossRoundsOffNoIndex` with net skins on them, something to play for and somebody in it.
 *
 * A round that gives strokes, scored on this card while it had no stroke index, has no card to keep (golf ruling, 24 Dec 2026, thirteenth
 * sheet, 2): kept, the tournament holds a card it cannot be scored on, and one typed for it and a new course are both refused after
 * that. A gross round needs par only, so its old card is a real one, but net skins on it wait for the index: kept, they would be cut off
 * from the only card that can ever work them (its addendum, A2). Completed or not, and archived or not: nothing was published off that
 * card (fifteenth sheet, 1). Only a tournament that did publish off it, completed before the day, is kept as it is.
 */
export function howItIsKept(t: TournamentRead, courseId: string, away: boolean, games: ReadonlyMap<string, string[]>, netSkins: ReadonlySet<string>): Keeping {
  if (away) return { how: "cannot", why: "away" };
  const scored = t.rounds.filter((r) => r.scoredOffItsCard);
  const noCard = scored.some((r) => readingOf(t, r, t.said).figures === "" && (r.readsACard || (games.get(r.id) ?? []).length > 0));
  if (noCard) return { how: "cannot", why: "no-card" };
  const typedHere = () => t.said.courseId === courseId;
  const onIt = scored.filter((r) => cardOf(t, [r], courseId, typedHere).how !== "nothing");
  if (!t.publishedWithoutAnIndex && onIt.some((r) => strokesOffNoIndex(t, r))) return { how: "cannot", why: "no-index" };
  if (onIt.some((r) => netSkins.has(r.id))) return { how: "cannot", why: "net-skins" };
  return cardOf(t, scored, courseId, typedHere);
}

/** The rounds of a casual round's that hold a score, with a match that names this course as its own among them. */
const scoredIn = (t: TournamentRead, courseId: string) =>
  t.rounds.filter((r) => r.scoredOffItsCard || r.matches.some((m) => m.scored && m.courseId === courseId));

/**
 * A CASUAL ROUND. It names its course on the round, the match or itself, and has room for a card, so it can always be kept. A match read
 * off this course's own card beside a round on the typed one is not on the typed one, so that is not said of it.
 */
export function howACasualRoundIsKept(t: TournamentRead, courseId: string): Keeping {
  const named = (r: RoundRead) =>
    r.scoredOffItsCard && (r.courseId === courseId || t.said.courseId === courseId || r.matches.some((m) => m.courseId === courseId));
  return cardOf(t, scoredIn(t, courseId), courseId, named);
}

/** What the course holds before the correction. */
export interface OldCard {
  id: string;
  name: string;
  pars: string;
  yards: string;
  strokeIndex: string;
}

const copied = (keeping: Keeping, old: OldCard) =>
  keeping.how === "copy" ? { customPars: keeping.card.pars, customYards: old.yards, customStrokeIndex: keeping.card.strokeIndex } : {};

/**
 * The card it was scored on becomes the tournament's own, or stays it, and the link is cut with it: a course is read before a card of the
 * tournament's own, so a copy beside a live link changes nothing. A typed card is never written over: it IS the one these results are on.
 *
 * THE COURSE IS REMEMBERED (`fromCourseId`, P-COPY-CARD), so a copy of the tournament plays this course as it is today and not the card
 * kept here (`copied-course.ts`). Under a typed card too, once the course has a whole card of its own (`newIsWhole`): until then the card
 * typed is the only one there is, and the copy takes it as typed.
 */
export async function keepItsCard(tx: LockDb, t: TournamentRead, old: OldCard, keeping: Keeping, newIsWhole: boolean): Promise<void> {
  if (keeping.how !== "copy" && keeping.how !== "typed") return;
  const remembered = keeping.how === "copy" || newIsWhole ? { fromCourseId: old.id } : {};
  await tx.event.update({ where: { id: t.id }, data: { ...copied(keeping, old), ...remembered, courseId: null } });
}

/**
 * The same for a casual round, which nobody at the club is asked about. Every link that would answer before the card it was scored on is
 * cut: the round's, a match's, and the tournament's, whichever course that one names. A round nobody has scored in keeps its course and
 * plays the corrected card. The course's name is written down, since nothing else says where it was. What was paid is not touched.
 */
export async function keepACasualRoundsCard(tx: LockDb, t: TournamentRead, old: OldCard, keeping: Keeping): Promise<void> {
  if (keeping.how !== "copy" && keeping.how !== "typed") return;
  const scored = scoredIn(t, old.id).map((r) => r.id);
  await tx.event.update({
    where: { id: t.id },
    data: { ...copied(keeping, old), courseId: null, ...(t.said.course.trim() === "" ? { course: old.name } : {}) },
  });
  await tx.stage.updateMany({ where: { eventId: t.id, id: { in: scored }, courseId: old.id }, data: { courseId: null } });
  await tx.match.updateMany({ where: { eventId: t.id, stageId: { in: scored }, courseId: old.id }, data: { courseId: null, courseKept: false } });
}
