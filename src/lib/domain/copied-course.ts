/**
 * WHICH CARD A COPY OF A TOURNAMENT PLAYS (P-COPY-CARD, the Golf Product Lead's ruling of 22 Dec 2026). The one rule, read by
 * `cloneEvent` for what it writes, by the Copy last event card for what it says before the press, and by the copy's Event details
 * and its home (`eventNext`) for what they ask.
 *
 * A copy is a new competition, set on the course as the club has it NOW (Committee Procedures 5A). So:
 *   - a card KEPT on the source ("Keep those results as they were", or a completed one's under Re-score) never travels: the copy points at the
 *     course it was kept from (`Event.fromCourseId`, by id, never by name) and holds no card of its own, so a correction made after
 *     the copy and before it is played reaches it too;
 *   - that course no longer in the club's courses: the copy has NO course and NO card, keeps the course's name as text only, and
 *     launch is held for a course (the existing missing-card stop). It never re-attaches to a course of the same name;
 *   - a card TYPED for the tournament (nothing remembered) comes across as typed: there is no course to follow.
 */

/** What a copy reads of its source. */
export interface SourceCourse {
  /** The venue's name as text. */
  course: string;
  courseId: string | null;
  /** The club course its own card was kept from, or "". */
  fromCourseId: string;
  customPars: string;
  customStrokeIndex: string;
}

/** The course `fromCourseId` names, as the club has it today; null when it is no longer in the club's courses. */
export interface CourseToday {
  id: string;
  name: string;
  pars: string;
  strokeIndex: string;
}

export type CopiedCourse =
  /** Nothing kept: the course and any card typed for the tournament come across as they are. */
  | { how: "as-it-is" }
  /** The copy plays this course's card as it is today. `older`: the source was played on a card the course has since replaced. */
  | { how: "today"; courseId: string; older: boolean; courseName: string }
  /** The course it was kept from is gone: no course, no card, the name as text, and the memory carried so the copy can ask. */
  | { how: "gone"; courseName: string; fromCourseId: string };

/** REQUIRED both: the source as read, and its remembered course as the club has it today (null: gone, or nothing remembered). */
export function copiedCourse(source: SourceCourse, today: CourseToday | null): CopiedCourse {
  if (!source.fromCourseId) return { how: "as-it-is" };
  // Pointed at a course again since the card was kept: that course is read before any card of the tournament's own.
  if (source.courseId) return { how: "today", courseId: source.courseId, older: false, courseName: today?.name ?? source.course };
  if (today && today.id === source.fromCourseId) {
    const older = source.customPars !== today.pars || source.customStrokeIndex !== today.strokeIndex;
    return { how: "today", courseId: today.id, older: older && source.customPars.trim() !== "", courseName: today.name };
  }
  return { how: "gone", courseName: source.course.trim(), fromCourseId: source.fromCourseId };
}

const NO_CARD = { customPars: "", customYards: "", customStrokeIndex: "" } as const;

/** What the copy is written with, over the fields carried from the source (`CLONED_EVENT_FIELDS`). */
export function copiedCourseFields(c: CopiedCourse): { courseId?: string | null; customPars?: ""; customYards?: ""; customStrokeIndex?: ""; fromCourseId?: string } {
  if (c.how === "as-it-is") return {};
  if (c.how === "today") return { courseId: c.courseId, ...NO_CARD, fromCourseId: "" };
  return { courseId: null, ...NO_CARD, fromCourseId: c.fromCourseId };
}

/** The ruling's words (sections 1 and 2). */
export const COPY_WORDS = {
  /** The Copy last event card's sentence: "cards" beside a course reads as the course card. */
  neverIts: "Never its players, score cards, results, money or links.",
  olderCard: (source: string, course: string) => `${source} was played on an older card of ${course}. The copy plays the card ${course} has today.`,
  gone: (course: string) => `${course || "Its course"} is no longer in your courses, so the copy will have no course. Choose one on Event details before you publish.`,
  /** The copy's Event details, its home's Now stop and its one job, while it has no course. */
  lastPlayedAt: (course: string) => `Last played at ${course || "a course"}, which is no longer in your courses. Choose its course.`,
  /**
   * The row's own Copy press (`CopyThisEvent`), said BEFORE the press: trust is owed before it, not after (UI/UX Lead, 28 Dec 2026).
   * That the entry window and the rounds move with the day is the empty-day hint's to say, so it is not said twice.
   */
  takes: "Copies the settings, rounds, courses and side games. Never the players, scores, money or access codes.",
  /** The one button on the copy's home while it has no course. */
  chooseCourse: "Choose its course",
} as const;

/** The line under the Copy card's sentence for this source, or "" when the copy plays what the source played (the CONTROL). */
export function copyCourseNote(sourceName: string, c: CopiedCourse): string {
  if (c.how === "today" && c.older) return COPY_WORDS.olderCard(sourceName.trim() || "That tournament", c.courseName);
  if (c.how === "gone") return COPY_WORDS.gone(c.courseName);
  return "";
}

/**
 * THE COURSE A TOURNAMENT STILL NEEDS, when the one it remembers is gone: its name (possibly ""), or null. Asked of a tournament with
 * no course and no card of its own whose remembered course is no longer in the club's courses — a copy made after the course was
 * removed. REQUIRED, both read by `courseGoneForMany`: `stillThere`, whether `fromCourseId` names a course of the club today;
 * `linked`, whether the tournament has been given a course of the club's courses since (Courses, `setEventCourses`).
 */
export function courseGoneFrom(
  event: { courseId: string | null; fromCourseId: string; course: string; customPars: string },
  asked: { stillThere: boolean; linked: boolean },
): string | null {
  if (!asksAfterItsCourse(event) || asked.stillThere || asked.linked) return null;
  return event.course.trim();
}

/** Whether a tournament's remembered course needs asking after at all: it remembers one, and has no course and no card of its own. */
export function asksAfterItsCourse(event: { courseId: string | null; fromCourseId: string; customPars: string }): boolean {
  return !!event.fromCourseId && !event.courseId && event.customPars.trim() === "";
}
