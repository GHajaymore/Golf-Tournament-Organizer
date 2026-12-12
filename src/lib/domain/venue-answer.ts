/**
 * WHAT THE VENUE PROMPT SENDS (S1, 12 Dec 2026).
 *
 * "Where was this played?" lets the person pick a set of tees the club already has. The prompt held the pick in
 * its state and never sent it: `nameMatchVenue` was handed `tee` (typed figures) and `nine`, and no `teeId`, so a
 * set other than the club's default was dropped and the match was priced off the default set's slope and rating
 * (wrong strokes, and the screen still looked answered).
 *
 * One function builds the answer, so the pick travels with it and a test can hold that. A set the club already
 * has wins over anything typed (the typed block is hidden while one is chosen): `teeId` set means no `tee`.
 */

export interface VenueAnswerIn {
  /** The club's course the person tapped or typed to an exact match; absent for a course nobody has entered. */
  courseId?: string;
  /** The course is in the library with no card yet, so the typed card is sent beside its id. */
  needsCard: boolean;
  typed: string;
  city: string;
  address: string;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  /** The set picked from the course's own tees; "" is "another set", whose figures are `tee`. */
  teeId: string;
  /** The typed set, already read and checked; ignored when `teeId` is set. */
  tee?: { name: string; courseRating: number; slopeRating: number; par: number };
  nine: "full" | "front" | "back";
}

export interface VenueAnswerOut {
  courseId?: string;
  newCourse?: { name: string; city: string; address: string; pars: number[]; yards: number[]; strokeIndex: number[] };
  tee?: { name: string; courseRating: number; slopeRating: number; par: number };
  teeId?: string;
  nine: string;
}

export function venueAnswer(a: VenueAnswerIn): VenueAnswerOut {
  return {
    courseId: a.courseId,
    // Sent alongside a courseId only when that course has no card: the row exists and only its card is missing.
    newCourse:
      a.courseId && !a.needsCard
        ? undefined
        : { name: a.typed, city: a.city, address: a.address, pars: a.pars, yards: a.yards, strokeIndex: a.strokeIndex },
    // The set picked wins; the typed figures travel only when nothing was picked.
    teeId: a.teeId || undefined,
    tee: a.teeId ? undefined : a.tee,
    nine: a.nine,
  };
}
