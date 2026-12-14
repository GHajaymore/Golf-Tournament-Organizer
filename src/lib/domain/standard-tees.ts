import { isRatedSet, ladiesTeeOn, teeIsForWomen } from "./handicap";

/**
 * WHICH TEES A COURSE IS PLAYED FROM, ONCE THE CLUB HAS SAID (RD-04; Golf Pro's ruling GP-2, 8 Dec 2026).
 *
 * A course handicap is worked from the tees PLAYED (Rules of Handicapping, Rule 6.1), and a club names its
 * competition tees once, as a standing condition. So the answer is stored per COURSE (`Course.standingTeeId`), and
 * this file is the ONE rule for reading it: the set, while it is still on that course and rated; otherwise "ask",
 * with the reason. Never a guess from the last event, and never the first set on the card.
 *
 * The men's (or open) set only. The women's line is the women's set the card already gives (`ladiesTeeOn`, the rung a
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

/** Why this set may not be a course's standing one, or null. The ONE list of reasons: the read and the save both ask it. */
function whyNot(course: Pick<CourseStanding, "id" | "tees">, teeId: string): Exclude<WhyAsk, "not-said"> | null {
  const tee = course.tees.find((t) => t.id === teeId);
  if (!tee || tee.courseId !== course.id) return "not-here";
  if (teeIsForWomen(tee.gender)) return "women-only";
  return isRatedSet(tee) ? null : "unrated";
}

const CHOOSE = "Choose the tees.";

/** Each reason in words, with what to do next. */
function saidFor(why: WhyAsk, name: string, women = true): string {
  switch (why) {
    case "not-said":
      // "Your men" only where the card rates a set for women: on any other card the one answer is everybody's.
      return women ? "Which tees do your men play from?" : "Which tees do you play from?";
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
  if (!id) return { state: "ask", why: "not-said", said: saidFor("not-said", "", women !== null), women };
  const why = whyNot(course, id);
  const tee = course.tees.find((t) => t.id === id);
  if (why || !tee) return { state: "ask", why: why ?? "not-here", said: saidFor(why ?? "not-here", tee?.name ?? ""), women };
  return { state: "set", tee, women };
}

/** What is asked of a club for this course as if it had said nothing yet: the question and why it must be asked. */
export function standardTeesAsked<T extends StandardTee>(course: Omit<CourseStanding<T>, "standingTeeId">): StandardTees<T> {
  return standardTeesFor({ ...course, standingTeeId: null });
}

/** The sets a club may choose from, in the order the card gives them. None is chosen for it. */
export function standingChoices<T extends StandardTee>(course: Pick<CourseStanding<T>, "id" | "tees">): T[] {
  return course.tees.filter((t) => whyNot(course, t.id) === null);
}

/** Why a chosen set is refused, in words, or null. Asked again on the server: the list on the screen is no proof. */
export function standingTeeRefusal(course: Pick<CourseStanding, "id" | "tees">, teeId: string): string | null {
  const why = whyNot(course, teeId);
  return why ? saidFor(why, course.tees.find((t) => t.id === teeId)?.name ?? "") : null;
}

/** The women's line, as a secretary reads it: which set, and how it was picked where the card rates more than one. */
export function womensLine(course: Pick<CourseStanding, "id" | "tees">): string {
  const women = womensTeesOn(course);
  if (!women) return "Women: the same tees, as this card has none rated for women";
  // A set nobody has rated is not one to play (`ladiesTeeOn`), so it is not counted as one to pick from.
  const sets = course.tees.filter((t) => t.courseId === course.id && teeIsForWomen(t.gender) && isRatedSet(t)).length;
  const which = sets > 1 ? `the lowest rated of the ${sets} women's sets on this card` : "the women's tees on this card";
  return `Women: ${women.name}, ${which}${isRatedSet(women) ? "" : " (not rated yet)"}`;
}

/**
 * WHO PLAYS WHAT, in words: "White for men, Red for women", or "White for everyone" (the Golf Product Lead, 14 Dec 2026).
 * The one function for it, so the create, Event details and Publish cannot say different things. The POLICY is asked
 * first: under one set for the whole field the women's set is never consulted (`teeIdFor`), so it is never named. A card
 * that rates one set for both, under one name, is that set for everyone.
 */
export function teesAnswer(policy: string, tee: Pick<StandardTee, "name">, women: Pick<StandardTee, "name"> | null): string {
  const same = !women || women.name.trim().toLowerCase() === tee.name.trim().toLowerCase();
  return policy === "one" || same ? `${tee.name} for everyone` : `${tee.name} for men, ${women.name} for women`;
}
