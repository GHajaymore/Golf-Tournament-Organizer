import { ladiesTeeOn, teeIsForWomen } from "./handicap";

/**
 * WHICH TEES A COURSE IS PLAYED FROM, ONCE THE CLUB HAS SAID (RD-04; Golf Pro's ruling GP-2, 8 Dec 2026).
 *
 * A course handicap is worked from the tees PLAYED (Rules of Handicapping, Rule 6.1), and a club names its
 * competition tees once, as a standing condition. So the answer is stored per COURSE (`Course.standingTeeId`), and
 * this file is the ONE rule for reading it: the set, while it is still on that course and rated; otherwise "ask",
 * with the reason. Never a guess from the last event, and never the first set on the card.
 *
 * The men's (or open) set only. The women's line is the ladies' set the card already gives (`ladiesTeeOn`, the rung a
 * woman's handicap already goes through): shown here, never stored. Nothing in this file prices anybody: `teeIdFor`
 * stays the one resolver, and an event holds its own set from the moment it is made.
 */

export interface StandardTee {
  id: string;
  courseId: string;
  name: string;
  /** Whose card the set is rated for: any | men | women. */
  gender?: string | null;
  courseRating: number;
  slopeRating: number;
}

/** A course as the rule reads it: its stored answer, and every set on its card. */
export interface CourseStanding<T extends StandardTee = StandardTee> {
  id: string;
  standingTeeId: string | null;
  tees: readonly T[];
}

export type WhyAsk =
  /** Nobody has said, or the set they named was deleted (deleting it clears the answer). */
  | "not-said"
  /** The stored set is not one of this course's. */
  | "not-here"
  | "unrated"
  | "women-only";

export type StandardTees<T extends StandardTee = StandardTee> =
  | { state: "set"; tee: T; women: T | null }
  | { state: "ask"; why: WhyAsk; said: string; women: T | null };

/** A set with a Course Rating and a Slope: without both, no Course Handicap can be worked from it. */
export function isRatedSet(t: Pick<StandardTee, "courseRating" | "slopeRating">): boolean {
  return t.courseRating > 0 && t.slopeRating > 0;
}

/** Why this set may not be a course's standing one, or null. The ONE list of reasons: the read and the save both ask it. */
function whyNot(course: CourseStanding, teeId: string): Exclude<WhyAsk, "not-said"> | null {
  const tee = course.tees.find((t) => t.id === teeId);
  if (!tee || tee.courseId !== course.id) return "not-here";
  if (teeIsForWomen(tee.gender)) return "women-only";
  return isRatedSet(tee) ? null : "unrated";
}

const CHOOSE = "Choose the tees.";

/** Each reason in words, with what to do next. */
function saidFor(why: WhyAsk, name: string): string {
  switch (why) {
    case "not-said":
      return "Which tees do your men play from?";
    case "not-here":
      return `${name ? `The ${name} tees` : "Those tees"} are no longer on this course. ${CHOOSE}`;
    case "unrated":
      return `The ${name} tees have no course rating and slope, so no handicap can be worked from them. ${CHOOSE}`;
    case "women-only":
      return `The ${name} tees are rated for women only. The women's tees come from the card. ${CHOOSE}`;
  }
}

/** The women's set the card gives on this course, or null where it rates none for women. Shown, never stored. */
export function womensTeesOn<T extends StandardTee>(course: Pick<CourseStanding<T>, "id" | "tees">): T | null {
  const id = ladiesTeeOn(course.tees.map((t) => [t.id, t] as const), course.id);
  return course.tees.find((t) => t.id === id) ?? null;
}

/** The club's standing tees for a course: the set, or "ask" and why. */
export function standardTeesFor<T extends StandardTee>(course: CourseStanding<T>): StandardTees<T> {
  const women = womensTeesOn(course);
  const id = course.standingTeeId;
  if (!id) return { state: "ask", why: "not-said", said: saidFor("not-said", ""), women };
  const why = whyNot(course, id);
  const tee = course.tees.find((t) => t.id === id);
  if (why || !tee) return { state: "ask", why: why ?? "not-here", said: saidFor(why ?? "not-here", tee?.name ?? ""), women };
  return { state: "set", tee, women };
}

/** The sets a club may choose from, in the order the card gives them. None is chosen for it. */
export function standingChoices<T extends StandardTee>(course: Pick<CourseStanding<T>, "id" | "tees">): T[] {
  const asked = { ...course, standingTeeId: null };
  return course.tees.filter((t) => whyNot(asked, t.id) === null);
}

/** Why a chosen set is refused, in words, or null. Asked again on the server: the list on the screen is no proof. */
export function standingTeeRefusal(course: CourseStanding, teeId: string): string | null {
  const why = whyNot(course, teeId);
  return why ? saidFor(why, course.tees.find((t) => t.id === teeId)?.name ?? "") : null;
}

/** The women's line, as a secretary reads it. */
export function womensLine(women: Pick<StandardTee, "name" | "courseRating" | "slopeRating"> | null): string {
  if (!women) return "Women: the same tees, as this card has none rated for women";
  return `Women: ${women.name}, the ladies' tees on this card${isRatedSet(women) ? "" : " (not rated yet)"}`;
}
