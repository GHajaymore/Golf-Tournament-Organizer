// Course presets for the scorecard generator. In production these would live in
// a Courses table; for the pilot they are a static catalog of realistic layouts.

import type { StoredCourse } from "./services/course-resolution";
import { lookupFormat } from "./formats";
import { needsStrokeIndex } from "./domain/card-trust";

export interface CoursePreset {
  name: string;
  city: string;
  address: string;
  /** Par per hole, 18 entries (front nine 0-8, back nine 9-17). */
  pars: number[];
  /** Yardage per hole, 18 entries. */
  yards: number[];
  /** Stroke index per hole, 18 entries — 1 = hardest hole, 18 = easiest. Drives the "toughest N holes" tiebreakers. */
  strokeIndex: number[];
}


/**
 * A course we know nothing about.
 *
 * Empty arrays rather than plausible ones, deliberately: every consumer of
 * pars or stroke index can tell "unknown" from "a par 72", and the ones that
 * need real data — net scoring, toughest-N tiebreaks — refuse instead of
 * inventing an answer.
 */
export const UNKNOWN_COURSE: CoursePreset = {
  name: "",
  city: "",
  address: "",
  pars: [],
  yards: [],
  strokeIndex: [],
};

/** The subset of Event fields needed to resolve real course data. */
export interface EventCourseFields {
  /**
   * The club course this tournament points at, when the caller loaded it.
   *
   * OPTIONAL on purpose. Adding it to a query is what switches that screen
   * from resolving by name to resolving by id, so the migration is one select
   * at a time rather than one commit that moves every card at once. A caller
   * that has not been changed passes nothing and behaves exactly as before.
   *
   * It wins over the name below because it is what the organizer actually
   * picked; the name is a label kept beside it. If its card will not parse,
   * resolution falls through to the old path rather than returning nothing —
   * a broken row must not take a working card away.
   */
  courseRef?: StoredCourse | null;
  /** The tournament's venues — see `soleVenueCourse` in course-resolution. */
  courses?: { course: StoredCourse }[];
  course: string;
  city: string;
  customPars: string;
  customYards: string;
  customStrokeIndex: string;
}

/**
 * A stored hole array, at either length a golf course comes in.
 *
 * This required exactly EIGHTEEN, and it is the only decoder for every stored
 * card in the app. The writers deliberately emit nine for a nine-hole course —
 * `course-directory.ts` says so: "the import writes the card at its own length
 * rather than padding it" — so every nine-holer decoded to null and read back
 * as having no card at all.
 *
 * What a club saw: they add their home course from the directory, and the app
 * says "The directory has no usable card for this course" about a card the
 * database is holding. Worse on the live-API path, where the nine WAS written
 * to `Course.pars`: the import reported success and then `clubCourses` said
 * `hasCard: false`, `resolveCourse` returned UNKNOWN_COURSE, and score entry
 * showed the set-up-your-course prompt instead of the scorecard. The club was
 * locked out of scoring on a course it had correctly stored.
 *
 * Measured before changing: 54 courses in the catalogue hold a good nine-hole
 * card that no reader could use. CLAUDE.md's rule for exactly this — a guard
 * that refuses a real golf course is worse than no guard.
 *
 * Nine or eighteen, and nothing else. A ten- or seventeen-element array is not
 * a shorter course, it is a broken row, and this still refuses it.
 */
export function parseHoleArray(json: string): number[] | null {
  try {
    const arr = JSON.parse(json);
    if (!Array.isArray(arr) || !arr.every((n) => typeof n === "number")) return null;
    return arr.length === 9 || arr.length === 18 ? arr : null;
  } catch {
    return null;
  }
}

/**
 * A stored stroke index that can allocate a stroke: it parses as a card AND is not the all-zero placeholder a directory
 * import stores when the source had pars and no index (`needsStrokeIndex` is THE answer, `domain/card-trust.ts`).
 */
export function hasUsableIndex(strokeIndexJson: string): boolean {
  const parsed = parseHoleArray(strokeIndexJson);
  return parsed !== null && !needsStrokeIndex(parsed);
}

/**
 * THE answer to "is this a card": par AND stroke index, each a list of 9 or 18. `hasCourseData` (the gate) and
 * `resolveCourse` (the reader) both ask it, so the gate can never say "card" for one the reader will not return.
 */
function storedCard(parsJson: string, strokeIndexJson: string): { pars: number[]; strokeIndex: number[] } | null {
  const pars = parseHoleArray(parsJson);
  const strokeIndex = parseHoleArray(strokeIndexJson);
  return pars && strokeIndex ? { pars, strokeIndex } : null;
}

/** Is this a card the scoring reads? Par alone is not one. For a caller that needs the answer and not the figures. */
export function isWholeCard(parsJson: string, strokeIndexJson: string): boolean {
  return storedCard(parsJson, strokeIndexJson) !== null;
}

/**
 * IS THE TOURNAMENT'S OWN TYPED CARD KEPT when its course is saved like this? The one answer: the save asks it (`detailsAnswer`), and
 * Event setup asks it to know what the club holds once a press is stored or its answer is lost, so the next press says what it saw.
 *
 * A typed course only given another name keeps its card: that is the same card with its name put right. Any other move drops it,
 * because a card belongs to the course it was typed for. A course that did not move keeps it.
 */
export function typedCardIsKept(
  said: { course: string; courseId: string | null; customPars: string; customStrokeIndex: string },
  asked: { course: string; courseId: string | null; open: boolean },
): boolean {
  if (said.course === asked.course && said.courseId === asked.courseId) return true;
  return said.courseId === null && asked.courseId === null && !asked.open && isWholeCard(said.customPars, said.customStrokeIndex) && asked.course.trim() !== "";
}

/**
 * True once real course data backs this event — either a known preset name,
 * or a custom course the organizer has saved (pars/yards/stroke index all
 * present). False for a blank or unrecognized course name, which is when
 * scoring math would otherwise silently run against fake demo-course data.
 */
export function hasCourseData(
  event: Pick<
    EventCourseFields,
    "course" | "customPars" | "customYards" | "customStrokeIndex" | "courseRef"
  >,
): boolean {
  /**
   * The picked course counts, and had to be added here deliberately.
   *
   * This gates score entry. Since saveEvent clears the event's own card when
   * the venue changes, a club that picks a course from their library has a
   * courseId and NO custom card — so without this line the answer is "no
   * course data" and the entry screen blocks a tournament whose venue is
   * perfectly well known.
   */
  // A card is par AND stroke index, the same two `resolveCourse` asks (C2, F-1463-1): par alone is not a card, or
  // entry would open on a course that resolves to UNKNOWN_COURSE and score par 0 / index 18.
  if (event.courseRef && storedCard(event.courseRef.pars, event.courseRef.strokeIndex)) return true;
  // Par and stroke index; yardage is optional — see `yardsFor`.
  return !!storedCard(event.customPars, event.customStrokeIndex);
}

/**
 * A card's yardage, or none. Nothing scores off yardage, so a card with every
 * par and stroke index and no yards is a card (CLAUDE.md, "Course cards"); an
 * empty array is how every reader already spells "no distances".
 */
function yardsFor(json: string, holes: number): number[] {
  const yards = parseHoleArray(json);
  return yards && yards.length === holes ? yards : [];
}

/** The parts of a round that decide whether course data is required. */
export interface ScoringShape {
  /** Golf format for the round — see src/lib/formats.ts. */
  format: string;
  /** gross | net | both | stableford */
  scoringBasis: string;
}

/**
 * Whether this tournament's scoring actually needs par and stroke index.
 *
 * Not every tournament is played somewhere. Community and society match-play
 * leagues run over a season with no fixed venue at all: opponents arrange
 * their own match, at whatever course suits them, any time before the
 * deadline. Demanding a course from those organizers is asking for something
 * that will never exist.
 *
 * What the maths genuinely requires:
 *   - **Gross match play** — nothing. "Who won this hole" needs no par,
 *     no yardage and no stroke index.
 *   - **Net match play** — stroke index, to allocate handicap strokes.
 *   - **Stroke play and Stableford** — par, for scores against it.
 *
 * So the requirement follows the scoring, not the calendar.
 */
export function needsCourseData(stages: ScoringShape[]): boolean {
  if (stages.length === 0) return false;
  return stages.some((s) => {
    const f = lookupFormat(s.format);
    // An unrecognized format is assumed to score against par. findFormat's
    // fallback would resolve it to Match Play and wrongly answer "no course
    // needed" — the unsafe direction for a format we know nothing about.
    if (!f) return true;
    // Match play is the only family that can be scored on nothing at all, and
    // only gross: "who won this hole" needs no par. Everything else — stroke,
    // Stableford, skins, and every team format, all of which aggregate real
    // scores — needs par. Read off the format's family rather than its name,
    // because "Four-Ball" is match play and says so nowhere in its title.
    if (f.family !== "match") return true;
    return s.scoringBasis !== "gross"; // net/both match play needs stroke index
  });
}

/**
 * Resolve the real course backing this event — a known preset, or the
 * organizer's saved custom course. Falls back to the default demo preset
 * only as a last resort so existing scoring math never crashes; callers
 * that need to know whether that fallback is fake data should check
 * `hasCourseData` first.
 */
export function resolveCourse(event: EventCourseFields): CoursePreset {
  // The id the organizer picked, before the name they picked it by.
  if (event.courseRef) {
    const card = storedCard(event.courseRef.pars, event.courseRef.strokeIndex);
    if (card) {
      const { pars, strokeIndex } = card;
      return {
        name: event.courseRef.name,
        city: event.courseRef.city,
        address: "",
        pars,
        yards: yardsFor(event.courseRef.yards, pars.length),
        strokeIndex,
      };
    }
  }
  const own = storedCard(event.customPars, event.customStrokeIndex);
  if (own) {
    const { pars, strokeIndex } = own;
    return {
      name: event.course || "Custom course",
      city: event.city,
      address: "",
      pars,
      yards: yardsFor(event.customYards, pars.length),
      strokeIndex,
    };
  }
  // The tournament's only venue, when it names no card of its own — the same
  // last step `fromEvent` takes, for the reason written on `soleVenueCourse`.
  // Spelt out rather than imported: course-resolution already imports this
  // file, and a runtime cycle between the two is not worth one line.
  const venue = event.courses?.length === 1 ? event.courses[0].course : null;
  if (venue) {
    const vPars = parseHoleArray(venue.pars);
    const vIndex = parseHoleArray(venue.strokeIndex);
    if (vPars && vIndex) {
      return {
        name: venue.name,
        city: venue.city,
        address: "",
        pars: vPars,
        yards: yardsFor(venue.yards, vPars.length),
        strokeIndex: vIndex,
      };
    }
  }
  // Unknown rather than a stand-in. Falling back to a bundled course meant
  // scoring a real tournament against a fictional card and never saying so.
  return { ...UNKNOWN_COURSE, name: event.course, city: event.city };
}
