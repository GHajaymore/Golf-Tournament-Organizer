import "server-only";
import { prisma } from "../db";
import { parseHoleArray } from "../courses";
import { resolveDistanceUnit, type DistanceUnit } from "../domain/distance-unit";
import { pickedCardNote, type PickedCardNote } from "../domain/picked-card";
import { clubDayInWords } from "../domain/club-clock";

/**
 * EVERY COURSE THIS TOURNAMENT MAY BE PLAYED ON — its linked venues AND its
 * own.
 *
 * Nine reads asked `{ events: { some: { eventId } } }`, which is the
 * `EventCourse` join alone. That is right for a tournament whose course was
 * linked, and every writer links one now — but `saveEvent` did not until
 * #356, so a tournament set up before that holds a course in
 * `Event.courseId` that no venue row names.
 *
 * For those, the join came back WITHOUT the course the tournament is actually
 * played on. The tee picker on Tournament details offered another venue's
 * sets; `teeForPlay`, scoping its fallback to `event.courseId`, found no tees
 * at that course at all and fell through to the first across every venue. A
 * round at one club priced off another's slope.
 *
 * FIXED IN THE READ RATHER THAN BY A BACKFILL, deliberately. A migration
 * would have to write to every event in the database, including the ones
 * holding real people, to repair something the reader can simply answer
 * correctly — and a read that is right needs no one to remember to run it.
 *
 * `defaultFor` is `Event.courseId`'s back-relation (the organization's home
 * course is `homeFor`, a different one), so this costs no extra query: it is
 * one `where`, and both halves are indexed joins.
 */
export const playedOnBy = (eventId: string) => ({
  OR: [{ events: { some: { eventId } } }, { defaultFor: { some: { id: eventId } } }],
});

/** The same question of several tournaments at once — a member's record across a season. */
export const playedOnByAny = (eventIds: string[]) => ({
  OR: [{ events: { some: { eventId: { in: eventIds } } } }, { defaultFor: { some: { id: { in: eventIds } } } }],
});

/*
 * AND THEN TWENTY-SIX MORE (2026-10-10). The note above says nine reads were
 * moved onto `playedOnBy`. Ten that scope a TEE and sixteen that scope a
 * COURSE were still asking the join alone — the three saves that check a
 * chosen tee among them, so on a tournament holding its course without a
 * venue row the picker offered tees every save then refused. All of them go
 * through here now, and `the-event-course-is-a-venue.audit.test.ts` sweeps the
 * tree for the narrow phrase so the next one cannot be written.
 */

/** A course as the UI needs it — hole arrays already decoded. */
export interface ClubCourse {
  id: string;
  name: string;
  city: string;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  /** Whether this tournament is allowed to be played on it. */
  inEvent: boolean;
  /** Whether a real card is stored, as opposed to the placeholder this
   *  service falls back to so a cardless course stays editable. */
  hasCard: boolean;
  /** manual | imported | preset — how the card got here. */
  source: string;
  /** Whether someone at the club has confirmed the card against the real one.
   *  An unconfirmed stroke index allocates shots to the wrong holes silently. */
  verified: boolean;
  /** Who confirmed it, for the organizer who asks "says who?". */
  verifiedBy: string;
  /** Where an imported card came from, so it can be re-checked. */
  sourceUrl: string;
  /** What its distances are in, resolved — see domain/distance-unit.ts. */
  distanceUnit: DistanceUnit;
  /** The sets of tees it is played from, with their ratings. */
  tees: ClubTee[];
  /**
   * What the course picker says about this card the moment it is chosen —
   * missing, incomplete, unchecked or checked long ago. See `picked-card.ts`.
   * Optional so a hand-built course (a test, a preset) need not invent one.
   */
  cardNote?: PickedCardNote | null;
}

/**
 * A set of tees as the library screen shows them.
 *
 * `rated` is carried rather than derived in the component so the two places
 * that decide what "rated" means — this and the scoring conversion — cannot
 * drift apart into showing one thing and scoring another.
 */
export interface ClubTee {
  id: string;
  /** Which course it belongs to, so `defaultTeeFor` can scope to it. */
  courseId: string;
  name: string;
  gender: string;
  courseRating: number;
  slopeRating: number;
  par: number;
  /** The set's OWN card (`Tee.pars`), null where it inherits the course's: what `cardParOf` reads first. */
  pars: number[] | null;
  /** The set's place in the course's order, so `defaultTeeFor` names the set the board prices (WA-3). */
  position: number;
  rated: boolean;
}

const DEFAULT_PARS = new Array(18).fill(4);
const DEFAULT_YARDS = new Array(18).fill(400);
const DEFAULT_SI = Array.from({ length: 18 }, (_, i) => i + 1);

/**
 * The club's whole course library, flagged with which ones this tournament
 * uses.
 *
 * One list rather than two, because the setup screen shows the library and
 * the selection together — an organizer picking venues wants to see what else
 * the club has on file, not just what's already chosen.
 */
export async function clubCourses(
  /**
   * One organization, or several.
   *
   * Several is for a CASUAL ROUND, which belongs to the person rather than to
   * any club — so scoping its course library to the event's own organization
   * returns a personal organization's courses, which is usually none. A club
   * secretary setting up a Sunday fourball at their own course found the
   * venue picker empty of it.
   *
   * `/match/new` has always read the person's memberships for exactly this,
   * and the two screens disagreeing about which courses exist is the split
   * worth avoiding. A golf course is a physical place, not club apparatus:
   * offering it is a convenience, not the club taking the round over.
   */
  organizationId: string | string[],
  /** The open event, or null when none is: no course is then flagged `inEvent` (the club's own Courses screen). */
  eventId: string | null,
): Promise<ClubCourse[]> {
  const [courses, links] = await Promise.all([
    prisma.course.findMany({
      where: {
        organizationId: Array.isArray(organizationId) ? { in: organizationId } : organizationId,
      },
      orderBy: { name: "asc" },
      include: {
        tees: { orderBy: [{ position: "asc" }, { name: "asc" }] },
        // The owning club's country, for a course that has not set its unit; and its zone and notation, for
        // the day its card was checked.
        organization: { select: { country: true, locale: true, timeZone: true } },
      },
    }),
    eventId === null
      ? Promise.resolve([] as { courseId: string }[])
      : prisma.eventCourse.findMany({ where: { eventId }, select: { courseId: true } }),
  ]);
  const selected = new Set(links.map((l) => l.courseId));

  return courses.map((c) => ({
    id: c.id,
    name: c.name,
    city: c.city,
    // Fall back rather than drop the row: a course with a corrupt card should
    // still be visible and editable, not vanish from the library.
    pars: parseHoleArray(c.pars) ?? DEFAULT_PARS,
    yards: parseHoleArray(c.yards) ?? DEFAULT_YARDS,
    strokeIndex: parseHoleArray(c.strokeIndex) ?? DEFAULT_SI,
    // Whether those numbers are the course's or this function's. The fallback
    // above keeps the row editable, and without this flag the screen cannot
    // tell the two apart — it printed "72" for a venue with no card at all,
    // which is a par nobody has played and exactly what removing the bundled
    // courses was meant to stop.
    hasCard: parseHoleArray(c.pars) !== null && parseHoleArray(c.strokeIndex) !== null,
    inEvent: selected.has(c.id),
    cardNote: pickedCardNote(c, undefined, (d) => clubDayInWords(c.organization.timeZone, c.organization.locale, d)),
    source: c.source,
    verified: c.verifiedAt !== null,
    verifiedBy: c.verifiedBy,
    sourceUrl: c.sourceUrl,
    distanceUnit: resolveDistanceUnit({ stored: c.distanceUnit, sourceUrl: c.sourceUrl, country: c.organization.country }),
    // Ratings are what turn a Handicap Index into the strokes a player
    // actually receives here, so they travel with the course rather than
    // living on a separate screen nobody finds.
    tees: c.tees.map((t) => ({
      id: t.id,
      courseId: t.courseId,
      name: t.name,
      gender: t.gender,
      courseRating: t.courseRating,
      slopeRating: t.slopeRating,
      par: t.par,
      pars: parseHoleArray(t.pars),
      position: t.position,
      rated: t.slopeRating > 0,
    })),
  }));
}

/** Just the venues this tournament may be played on, in name order. */
export async function eventCourses(eventId: string): Promise<ClubCourse[]> {
  const links = await prisma.eventCourse.findMany({
    where: { eventId },
    include: {
      course: {
        include: {
          tees: { orderBy: [{ position: "asc" }, { name: "asc" }] },
          organization: { select: { country: true, locale: true, timeZone: true } },
        },
      },
    },
  });
  return links
    .map((l) => ({
      id: l.course.id,
      name: l.course.name,
      city: l.course.city,
      source: l.course.source,
      verified: l.course.verifiedAt !== null,
      verifiedBy: l.course.verifiedBy,
      sourceUrl: l.course.sourceUrl,
      distanceUnit: resolveDistanceUnit({
        stored: l.course.distanceUnit,
        sourceUrl: l.course.sourceUrl,
        country: l.course.organization.country,
      }),
      pars: parseHoleArray(l.course.pars) ?? DEFAULT_PARS,
      hasCard:
        parseHoleArray(l.course.pars) !== null && parseHoleArray(l.course.strokeIndex) !== null,
      tees: l.course.tees.map((t) => ({
        id: t.id,
        courseId: t.courseId,
        name: t.name,
        gender: t.gender,
        courseRating: t.courseRating,
        slopeRating: t.slopeRating,
        par: t.par,
        pars: parseHoleArray(t.pars),
        position: t.position,
        rated: t.slopeRating > 0,
      })),
      yards: parseHoleArray(l.course.yards) ?? DEFAULT_YARDS,
      strokeIndex: parseHoleArray(l.course.strokeIndex) ?? DEFAULT_SI,
      inEvent: true,
      cardNote: pickedCardNote(l.course, undefined, (d) => clubDayInWords(l.course.organization.timeZone, l.course.organization.locale, d)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Whether this tournament rotates venues.
 *
 * The single-course case must stay invisible: one venue means every picker
 * stays hidden and nobody is asked a question with one possible answer.
 */
export async function isMultiCourse(eventId: string): Promise<boolean> {
  return (await prisma.eventCourse.count({ where: { eventId } })) > 1;
}
