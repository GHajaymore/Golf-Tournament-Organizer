import { prisma } from "@/lib/db";
import { enteredCardCount, hasAResult, hasAStroke } from "./round-cards";
import type { LockDb } from "./tournament-facts";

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

export async function playedOnCourse(
  courseId: string,
  organizationId: string,
  db: Pick<LockDb, "event" | "stage" | "match"> = prisma,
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

  // venue: no course and no card of its own, and this is the ONLY venue.
  const byVenue = await db.event.findMany({
    where: { organizationId, courseId: null, customPars: "", courses: { some: { courseId } } },
    select: { id: true, name: true, courses: { select: { courseId: true } } },
  });
  for (const e of byVenue) {
    if (e.courses.length !== 1) continue;
    touch(e.id, e.name, "venue");
    wholeEvent.add(e.id);
  }

  // round: a Stage with this course. Played when the round holds a card.
  const stages = await db.stage.findMany({
    where: { courseId, event: { organizationId } },
    select: { id: true, eventId: true, event: { select: { name: true } } },
  });
  const countedStages = new Set<string>();
  for (const s of stages) {
    const cards = await enteredCardCount(s.eventId, s.id);
    if (cards === 0) continue;
    countedStages.add(s.id);
    touch(s.eventId, s.event.name, "round").parts += cards;
  }

  // match: a Match with this course. Played when it holds a hole result or a card.
  const matches = await db.match.findMany({
    where: { courseId, event: { organizationId } },
    select: {
      eventId: true,
      stageId: true,
      holes: true,
      event: { select: { name: true } },
      matchScorecards: { select: { strokes: true } },
    },
  });
  for (const m of matches) {
    const played = hasAResult(m.holes) || m.matchScorecards.some((c) => hasAStroke(c.strokes));
    if (!played) continue;
    const e = touch(m.eventId, m.event.name, "match");
    // A round already counted holds this match's result.
    if (!countedStages.has(m.stageId)) e.parts += 1;
  }

  const out: PlayedOnCourse[] = [];
  for (const [id, e] of found) {
    const cards = wholeEvent.has(id) ? await enteredCardCount(id) : e.parts;
    if (cards === 0) continue;
    out.push({ id, name: e.name, cards, routes: [...e.routes].sort() });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
