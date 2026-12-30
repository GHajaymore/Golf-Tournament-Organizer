import { prisma } from "@/lib/db";

import { needsCourseData } from "@/lib/courses";
import { COMPLETED_ROUNDS } from "@/lib/domain/round-change";
import { isFinished } from "@/lib/domain/lifecycle-state";
import { roundKicker } from "@/lib/domain/round-label";
import { COURSE_REF, courseAnswer, matchPlayCard, roundCard } from "./course-resolution";
import { playedOnBy } from "./courses";
import { enteredCardCount, playedOf } from "./round-cards";
import type { LockDb } from "./tournament-facts";
import { tournamentRead, tournamentsRead } from "./tournament-read";

/**
 * WHICH PLAYED ROUNDS AND MATCHES ARE SCORED ON THIS COURSE CARD.
 *
 * ONE answer, asked by the edit warning and by "keep history" alike. It used
 * to be `Event.courseId` alone, so a round played on a course through any
 * other door was re-scored in silence when the card was edited: the scoring
 * walk is match -> round -> event (`courseForMatch`), then the event's own
 * course, its own card, and finally its only venue.
 *
 * The routes, one per column that points at a `Course` and decides a score
 * (`COURSE_REFERENCES` is the list; `course-references-are-all-routed.test.ts`
 * reads the schema and fails when a new column is not in it):
 *
 *   event   Event.courseId        the tournament's course
 *   venue   EventCourse.courseId  the tournament's ONLY venue, when it names no card
 *   round   Stage.courseId        a round played elsewhere (an away round, a rotation)
 *   match   Match.courseId        a match played at its own venue
 *
 * Only PLAYED counts: an event, round or match with nothing entered has no
 * history to protect and simply follows the corrected card.
 */
export type CourseRoute = "event" | "venue" | "round" | "match";

/**
 * Every column that references a Course, and what it means for a score.
 * A route is a way a played result is scored off the card; `null` is a
 * reference that never scores anything, with the reason.
 */
export const COURSE_REFERENCES: Record<string, { route: CourseRoute } | { route: null; why: string }> = {
  "Event.courseId": { route: "event" },
  "EventCourse.courseId": { route: "venue" },
  "Stage.courseId": { route: "round" },
  "Match.courseId": { route: "match" },
  "Organization.defaultCourseId": {
    route: null,
    why: "the course a NEW tournament starts with; copied onto an event, it scores nothing itself",
  },
  "Tee.courseId": {
    route: null,
    why: "a set of tees belongs to its course; the pars and stroke index scored come from the course's card, which is read through the routes above",
  },
};

export interface PlayedOnCourse {
  id: string;
  name: string;
  /** Cards (strokes or hole results) entered on the rounds and matches that use this course. */
  cards: number;
  routes: CourseRoute[];
}

/**
 * Whether the old card can be copied onto these results. Events carry a card
 * of their own (`customPars`), so the event and venue routes can be protected;
 * a Stage and a Match carry none, so their results cannot be kept on the old
 * card without changing where they are played.
 */
export const canKeepHistory = (e: PlayedOnCourse) => e.routes.every((r) => r === "event" || r === "venue");

/**
 * MAY THESE COURSES COME OFF THE TOURNAMENT, in words, or null (the review's B1, 13 Dec 2026).
 *
 * Unticking a course on the event put every round and match at it back on the tournament's own course. Where one had been
 * PLAYED its strokes and its league points moved to another card at once, and its stored result stayed as it was worked on
 * the old one. So a course something was played on stays, until its scores are cleared or the match is put right where it was
 * played (`moveMatchTo`, which works the result again). Nothing played there: it comes off as it always did.
 *
 * THE TOURNAMENT'S OWN COURSE STAYS TOO, played on or not (19 Dec 2026). A round that names no course is read through it first,
 * so unticked it was gone from the list and still scored on: 22 strokes given where the course left ticked gives 25. It is
 * chosen in one place (`saveEvent`, which takes its name, its city and the old card with it and asks the details lock), so this
 * names that place and writes nothing. Event details saves the new course before it sends the list, and so is never refused here.
 *
 * A COMPLETED TOURNAMENT IS NOT GIVEN ITS COURSE EITHER. One completed with no course, or with several and none chosen, has rounds
 * that name none; the list leaving it exactly one would have them all read from that card, and its final results with them. An
 * Organizer reopens it first.
 *
 * `keep` is every course left on the tournament. Asked on the transaction that takes them off, under the Event lock.
 */
export async function keepsItsCourse(eventId: string, keep: readonly string[], db: LockDb): Promise<string | null> {
  const gone = { not: null, notIn: [...keep] };
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { status: true, courseId: true, customPars: true, customStrokeIndex: true, courses: { select: { courseId: true } } },
  });
  const rounds = await db.stage.findMany({ where: { eventId }, select: { id: true, courseId: true, description: true, type: true, format: true, scoringBasis: true }, orderBy: { position: "asc" } });
  const matches = await db.match.findMany({
    where: { eventId, courseId: gone },
    select: { id: true, stageId: true, courseId: true, holes: true, matchScorecards: { select: { strokes: true } } },
  });
  const off = (id: string | null): id is string => id !== null && !keep.includes(id);
  // What a round that names no course is scored on: the tournament's course, or its only venue (the "venue" route above).
  const answer = event ? courseAnswer({ match: null, round: null, event, venues: event.courses.map((c) => c.courseId) }) : null;
  const followed = answer?.at === "course" ? answer.courseId : null;
  const atThem = rounds.flatMap((r) => (off(r.courseId ?? followed) ? [{ ...r, courseId: (r.courseId ?? followed)! }] : []));
  const own = event && off(event.courseId) ? event.courseId : null;
  if (event && isFinished(event.status) && (answer?.at === "none" || answer?.at === "not-chosen")) {
    const gains = courseAnswer({ match: null, round: null, event, venues: keep }).at === "course";
    if (gains && rounds.some((r) => (r.courseId === null || off(r.courseId)) && needsCourseData([r]))) return COMPLETED_ROUNDS;
  }
  if (atThem.length === 0 && matches.length === 0 && !own) return null;
  if (event && isFinished(event.status)) return COMPLETED_ROUNDS;

  const named = async (id: string) => (await db.course.findUnique({ where: { id }, select: { name: true } }))?.name ?? "that course";
  const label = (id: string) => {
    const r = rounds.find((x) => x.id === id);
    return roundKicker(r?.description, r?.type ?? "this round");
  };
  // What is SCORED on the round's card, not what is entered in the round: a match that names a course of its own is asked about below.
  const t = atThem.length > 0 ? await tournamentRead(db, eventId) : null;
  for (const r of atThem) {
    const read = t?.rounds.find((x) => x.id === r.id);
    if (!read?.scored) continue;
    const course = await named(r.courseId);
    const { name, closed } = read;
    const results = read.knockout ? `${name}'s results on the Bracket` : `${name}'s scores on Score entry`;
    // A finished round's scores cannot be cleared, so the way out starts by unticking it.
    if (closed) return `${name} was played at ${course}, and its ${read.knockout ? "results" : "scores"} are worked out from that card. Keep ${course} ticked. If it is the wrong course, untick “This round is finished” on ${name} first. Then clear ${results} and take ${course} off here.`;
    if (read.knockout) return `${name} was played at ${course}, and its results are worked out from that card. Keep ${course} ticked, or clear ${results} first.`;
    return `${label(r.id)} was played at ${course}, and its scores are worked out from that card. Keep ${course} ticked, or clear that round’s scores on Score entry first.`;
  }
  const [played] = await playedOf(db, matches);
  if (!played) {
    if (!own) return null;
    const home = await named(own);
    return `${home} is the tournament’s own course, and every round that names no other is scored on it. Keep ${home} ticked, or choose another course on Event details first.`;
  }
  const course = await named(played.courseId!);
  return `A match in ${label(played.stageId)} was played at ${course}, and its result is worked out from that card. Keep ${course} ticked, or change where that match was played on Score entry first.`;
}

/**
 * WHAT A ROUND IS SCORED ON (row N6, 27 Dec 2026; the design of ruling b on #1831): the pars and stroke index of its own card
 * (`roundCard`), and of every other card a match of it is played on (`matchPlayCard`), each narrowed to the holes played. The
 * same strokes on other pars or another stroke index are other points, another net score and another countback, so this is
 * part of what a prize stands on (`resultsUnderAwards`). Read before and after a course's card is corrected, it also says
 * whether the correction reached this round: a front nine is not moved by a par on the back, nor a round played away by the
 * home card. Lengths and names are left out, because nothing is scored off them.
 *
 * NO CARD AT ALL WHERE NOTHING IN THE ROUND IS ADDED UP AS IT IS READ (28 Dec 2026). A match is stored hole by hole: its result
 * stands as it was worked until somebody works it again, whatever the course's card says since. So a round holding matches only
 * answers "", before a correction and after it: a match that could not be worked just now, or that the committee scored
 * otherwise than from its cards, keeps its prize, and the prize goes back when the match itself moves (`workAgainOnTheNewCard`).
 * A stroke card or a side's card with a score in it is added up off the card every time, so that round is scored on the card.
 *
 * The venues are scoped to the tournament's own courses, as every scoring reader scopes them (`playedOnBy`). Asked by a save
 * that corrects a result and never by a screen, so no screen's reads are counted against it (`e2e/read-budgets.ts`).
 */
export async function scoringCardOf(eventId: string, stageId: string, db: LockDb = prisma): Promise<string> {
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { course: true, city: true, customPars: true, customYards: true, customStrokeIndex: true, ...COURSE_REF },
  });
  const round = await db.stage.findFirst({ where: { id: stageId, eventId }, select: { holes: true, nine: true, courseId: true } });
  if (!event || !round) return "";
  const [cards, sideCards] = await Promise.all([
    db.scorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
    db.teamScorecard.findMany({ where: { eventId, stageId }, select: { strokes: true } }),
  ]);
  if (![...cards, ...sideCards].some((c) => /\d/.test(c.strokes))) return "";
  const matches = await db.match.findMany({ where: { eventId, stageId }, orderBy: { id: "asc" }, select: { nine: true, courseId: true } });
  const ids = [...new Set([round.courseId, ...matches.map((m) => m.courseId)].flatMap((id) => (id ? [id] : [])))];
  const found = ids.length > 0 ? await db.course.findMany({ where: { id: { in: ids }, ...playedOnBy(eventId) } }) : [];
  const venues = new Map(found.map((c) => [c.id, c]));
  const at = (id: string | null) => venues.get(id ?? "") ?? null;
  const scored = ({ pars, strokeIndex }: { pars: number[]; strokeIndex: number[] }) => JSON.stringify([pars, strokeIndex]);
  const own = scored(roundCard(round, event, at(round.courseId)));
  const others = new Set(matches.map((m) => scored(matchPlayCard({ match: at(m.courseId), round: at(round.courseId) }, m, round, event))));
  others.delete(own);
  return [own, ...[...others].sort()].join(" ");
}

/** The rounds of a tournament with something entered in them, in playing order. */
export async function scoredRoundsOf(eventId: string): Promise<string[]> {
  const rounds = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true } });
  const scored: string[] = [];
  for (const { id } of rounds) if ((await enteredCardCount(eventId, id)) > 0) scored.push(id);
  return scored;
}

export async function playedOnCourse(
  courseId: string,
  organizationId: string,
  db: LockDb = prisma,
): Promise<PlayedOnCourse[]> {
  const found = new Map<string, { name: string; routes: Set<CourseRoute>; parts: number }>();
  const touch = (id: string, name: string, route: CourseRoute) => {
    const e = found.get(id) ?? { name, routes: new Set<CourseRoute>(), parts: 0 };
    e.routes.add(route);
    found.set(id, e);
    return e;
  };
  // Events whose whole-event card count stands for every round in them.
  const wholeEvent = new Set<string>();

  // event: the tournament's own course. Counted even when the event also holds a card of its own:
  // `resolveCourse` and `fromEvent` read the linked course FIRST, so that is the card it is scored on.
  const byEvent = await db.event.findMany({
    where: { courseId, organizationId },
    select: { id: true, name: true },
  });
  for (const e of byEvent) {
    touch(e.id, e.name, "event");
    wholeEvent.add(e.id);
  }

  // venue: no course and no card of its own, and this is the ONLY venue. A card is par AND stroke index: pars typed alone are none,
  // and that tournament is scored on this course (19 Dec 2026, it was left out here).
  const byVenue = await db.event.findMany({
    where: { organizationId, courseId: null, courses: { some: { courseId } } },
    select: { id: true, name: true, courseId: true, customPars: true, customStrokeIndex: true, courses: { select: { courseId: true } } },
  });
  for (const e of byVenue) {
    if (courseAnswer({ match: null, round: null, event: e, venues: e.courses.map((c) => c.courseId) }).at !== "course") continue;
    touch(e.id, e.name, "venue");
    wholeEvent.add(e.id);
  }

  // round: a Stage with this course. Played when something in it is scored off the ROUND's card: a match with a course of its own is
  // counted at that one, and a tie decided on the Bracket was read off no card at all.
  const stages = await db.stage.findMany({
    where: { courseId, event: { organizationId } },
    select: { id: true, eventId: true, event: { select: { name: true } } },
  });
  const countedStages = new Set<string>();
  const read = stages.length > 0 ? await tournamentsRead(db, { id: { in: [...new Set(stages.map((s) => s.eventId))] } }) : [];
  const offTheirCard = new Set(read.flatMap((t) => t.rounds.filter((r) => r.scoredOffItsCard).map((r) => r.id)));
  for (const s of stages) {
    if (!offTheirCard.has(s.id)) continue;
    countedStages.add(s.id);
    touch(s.eventId, s.event.name, "round").parts += await enteredCardCount(s.eventId, s.id, db);
  }

  // match: a Match with this course. Played as `playedOf` says it: a hole decided, a card, or a side's card filed under it.
  const matches = await db.match.findMany({
    where: { courseId, event: { organizationId } },
    select: {
      id: true,
      eventId: true,
      stageId: true,
      holes: true,
      event: { select: { name: true } },
      matchScorecards: { select: { strokes: true } },
    },
  });
  for (const m of await playedOf(db, matches)) {
    const e = touch(m.eventId, m.event.name, "match");
    // A round already counted holds this match's result.
    if (!countedStages.has(m.stageId)) e.parts += 1;
  }

  const out: PlayedOnCourse[] = [];
  for (const [id, e] of found) {
    const cards = wholeEvent.has(id) ? await enteredCardCount(id, undefined, db) : e.parts;
    if (cards === 0) continue;
    out.push({ id, name: e.name, cards, routes: [...e.routes].sort() });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
