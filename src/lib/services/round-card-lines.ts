import "server-only";
import { playedOnBy } from "./courses";
import { prisma } from "../db";
import { hasUsableIndex, parseHoleArray } from "../courses";
import { asksItsMatches, roundCardStatus, type CardSource, type RoundCardStatus } from "../domain/round-card-status";
import { courseModeOf } from "../domain/venue";
import { filedOnMatches, isPlayingRound } from "../stage-types";
import { courseAnswer } from "./course-resolution";
import { roundLabel, roundKicker } from "../domain/round-label";
import type { LockDb } from "./tournament-facts";

/** One playing round's card, for Rounds & formats and for launch. */
export interface RoundCardLine {
  stageId: string;
  /** "Round 2", or the committee's own description when it gave one. */
  label: string;
  /** The course the card would come from, or "" when there is none. */
  course: string;
  status: RoundCardStatus;
  /** More than one course on the tournament, none of them its own, and this round names none (`RoundWithoutCard`). */
  unchosen: boolean;
}

/** A course's own card, as the question of whether a round can be scored on it reads it. */
export const cardSourceOf = (c: { name: string; pars: string; strokeIndex: string; source: string; verifiedAt: Date | null }): CardSource => ({
  name: c.name,
  hasCard: parseHoleArray(c.pars) !== null && parseHoleArray(c.strokeIndex) !== null,
  hasIndex: hasUsableIndex(c.strokeIndex),
  unchecked: c.source === "imported" && c.verifiedAt === null,
});

/** One round as a change not yet written would leave it: where it would be played, and what it would be scored as. */
export interface RoundMoved {
  stageId: string;
  /** Null: the tournament's own course. A course named here has been narrowed to the club's own by whoever asks. */
  courseId: string | null;
  format: string;
  scoringBasis: string;
}

/**
 * Every playing round's card status — see domain/round-card-status.ts.
 *
 * The facts are read the way score entry reads them — the round's own venue,
 * scoped to courses attached to THIS tournament; else the tournament's card,
 * its custom card or its sole venue — so launch cannot pass a round that entry
 * would then refuse, or refuse one entry would take.
 *
 * With `moved`, one round is read as it WOULD be. Writing a venue attaches its course to the tournament
 * (`writeRoundVenue`), so the course it would move to is read as one of the tournament's.
 *
 * With `db`, the rows are the caller's transaction's: a save that has written its courses asks what they leave each round with.
 */
export async function roundCardLines(eventId: string, moved?: RoundMoved, db: LockDb = prisma): Promise<RoundCardLine[]> {
  const [event, stored, venues] = await Promise.all([
    db.event.findUnique({
      where: { id: eventId },
      select: {
        course: true, courseId: true, courseMode: true, customPars: true, customStrokeIndex: true,
        courseRef: { select: { name: true, pars: true, strokeIndex: true, source: true, verifiedAt: true } },
      },
    }),
    db.stage.findMany({
      where: { eventId },
      select: { id: true, type: true, position: true, format: true, scoringBasis: true, description: true, courseId: true },
      orderBy: { position: "asc" },
    }),
    db.course.findMany({
      where: moved?.courseId ? { OR: [playedOnBy(eventId), { id: moved.courseId }] } : { ...playedOnBy(eventId) },
      select: { id: true, name: true, pars: true, strokeIndex: true, source: true, verifiedAt: true },
    }),
  ]);
  if (!event) return [];
  const stages = stored.map((s) =>
    moved && s.id === moved.stageId ? { ...s, courseId: moved.courseId, format: moved.format, scoringBasis: moved.scoringBasis } : s,
  );

  const venueById = new Map(venues.map((v) => [v.id, cardSourceOf(v)]));

  // The tournament's own answer, in the order `fromEvent` walks it: the course
  // it points at, then a card typed onto it, then its only venue.
  const ref = event.courseRef ? cardSourceOf(event.courseRef) : null;
  const custom: CardSource | null =
    parseHoleArray(event.customPars) && parseHoleArray(event.customStrokeIndex)
      ? { name: event.course, hasCard: true, hasIndex: hasUsableIndex(event.customStrokeIndex), unchecked: false }
      : null;
  const sole = venues.length === 1 ? cardSourceOf(venues[0]) : null;
  const eventCard = ref?.hasCard ? ref : custom ?? (sole?.hasCard ? sole : ref ?? sole);

  const openCourse = courseModeOf(event.courseMode) === "open";
  // A round naming a venue this tournament is not attached to names
  // nothing — the same scoping `roundCardFor` applies.
  const venueOf = (s: { courseId: string | null }) => (s.courseId ? venueById.get(s.courseId) ?? null : null);
  const rounds = stages.filter((s) => isPlayingRound(s.type));
  // Home, Score entry and every set-up screen ask this, and nearly every round has its card: the matches are read only for a round
  // whose answer they decide (`asksItsMatches`).
  const asked = rounds
    .filter((s) => filedOnMatches(s.type, s.format) && asksItsMatches({ round: s, roundVenue: venueOf(s), eventCard, openCourse }))
    .map((s) => s.id);
  const matches = asked.length === 0 ? [] : await db.match.findMany({ where: { eventId, stageId: { in: asked } }, select: { stageId: true, courseId: true } });
  return rounds.map((s) => {
    const roundVenue = venueOf(s);
    const unchosen = courseAnswer({ match: null, round: roundVenue ? s.courseId : null, event, venues: [...venueById.keys()] }).at === "not-chosen";
    const matchVenues = filedOnMatches(s.type, s.format)
      ? matches.filter((m) => m.stageId === s.id).map((m) => venueById.get(m.courseId ?? "") ?? null)
      : null;
    return {
      stageId: s.id,
      // A name, never the type's blurb every round is added with — `roundKicker`.
      label: roundKicker(s.description, roundLabel(stages, s.id)),
      course: (roundVenue ?? eventCard)?.name ?? "",
      status: roundCardStatus({ round: s, roundVenue, eventCard, matchVenues, unchosen, openCourse }),
      unchosen,
    };
  });
}

/** The rounds that stop a launch — see `missingCardsRefusal`. */
export async function roundsMissingCards(eventId: string): Promise<{ stageId: string; label: string; course: string; unchosen?: boolean }[]> {
  // `stageId` with the words, so the machine says WHICH round needs its card (J16).
  return (await roundCardLines(eventId)).filter((l) => l.status === "missing").map(({ stageId, label, course, unchosen }) => ({ stageId, label, course, ...(unchosen ? { unchosen } : {}) }));
}
