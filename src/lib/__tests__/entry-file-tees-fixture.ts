import type { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { cardRefusal } from "@/lib/domain/scorecard-parse";

/**
 * THE FIXTURE OF THE ENTRY FILE'S TEE COLUMN AUDIT TESTS (E2, Golf Product Lead ruling of 22 Dec 2026). Not a test: a
 * club, its courses with rated sets, and tournaments under each tee policy, each with a secretary. Every row is marked
 * with the caller's `zz-` mark, names are invented, addresses are `@example.invalid`, and each test file's clean-up
 * removes them by that mark (clubs by `name: { startsWith }`, as `audit-guards.test.ts` asks of the file itself).
 *
 * The ratings are chosen so that a reader on the wrong set prints a different Course Handicap for a 12.0 index, not
 * merely a different name (worked by hand in the tests that read them).
 */

/** An ordinary par-72 card in hole order (no run of par 5s), so `cardRefusal` passes it. */
export const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5];
export const STROKE_INDEX = [7, 3, 15, 1, 11, 5, 17, 13, 9, 8, 4, 16, 2, 12, 6, 18, 14, 10];
export const YARDS = PARS.map((p) => (p === 3 ? 165 : p === 4 ? 385 : 515));

export interface SetOfTees {
  name: string;
  gender: string;
  courseRating: number;
  slopeRating: number;
  par: number;
}
export const WHITE: SetOfTees = { name: "White", gender: "any", courseRating: 71.0, slopeRating: 131, par: 72 };
export const YELLOW: SetOfTees = { name: "Yellow", gender: "any", courseRating: 68.0, slopeRating: 118, par: 72 };
/** The course's ladies' set: rated, and for women. */
export const RED: SetOfTees = { name: "Red", gender: "women", courseRating: 72.9, slopeRating: 127, par: 72 };
export const BLUE: SetOfTees = { name: "Blue", gender: "any", courseRating: 72.1, slopeRating: 133, par: 72 };

export interface Venue {
  id: string;
  /** Set name → its id. */
  tee: Record<string, string>;
}

/** A course on the club, with the sets named, refused here if the card would be refused anywhere else. */
export async function makeCourse(prisma: PrismaClient, orgId: string, name: string, sets: readonly SetOfTees[]): Promise<Venue> {
  const refused = cardRefusal(PARS, YARDS, STROKE_INDEX);
  if (refused) throw new Error(`the fixture's card is refused: ${refused}`);
  const course = await prisma.course.create({
    data: { organizationId: orgId, name, city: "", pars: JSON.stringify(PARS), yards: JSON.stringify(YARDS), strokeIndex: JSON.stringify(STROKE_INDEX) },
  });
  const tee: Record<string, string> = {};
  for (const [position, s] of sets.entries()) {
    tee[s.name] = (await prisma.tee.create({ data: { courseId: course.id, position, ...s } })).id;
  }
  return { id: course.id, tee };
}

export type StaffSession = { email: string; name: string; userId: string; accountId: string; eventId: string; role: string; viewRole: string };

export interface Tournament {
  id: string;
  /** The secretary of this tournament, as `getSession` answers for them. */
  secretary: StaffSession;
}

/**
 * A draft stroke tournament on the club. `courses` are linked as the tournament's courses, the first as the one it is
 * played at; none is a tournament whose course is only words ("Home"), with no tees anywhere.
 */
export async function makeTournament(
  prisma: PrismaClient,
  orgId: string,
  name: string,
  mark: string,
  opts: { courses: readonly Venue[]; teePolicy: string; defaultTeeId: string | null },
): Promise<Tournament> {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name,
      status: "draft",
      shape: "single",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: opts.courses.length ? `${mark} links` : "Home",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 40,
      registrationOpen: true,
      registrationApproval: "auto",
      registrationToken: randomBytes(6).toString("hex"),
      shareToken: randomBytes(10).toString("hex"),
      courseId: opts.courses[0]?.id ?? null,
      defaultTeeId: opts.defaultTeeId,
      teePolicy: opts.teePolicy,
    },
  });
  for (const c of opts.courses) await prisma.eventCourse.create({ data: { eventId: event.id, courseId: c.id } });
  const email = `${mark}-sec-${event.id.slice(-6)}@example.invalid`;
  await prisma.account.create({ data: { eventId: event.id, email, name: `${mark} secretary`, role: "admin" } });
  return { id: event.id, secretary: { email, name: `${mark} secretary`, eventId: event.id, role: "admin", viewRole: "admin", userId: "", accountId: "" } };
}

/**
 * Every sentence a server answer carries, wherever in it, with curly quotes read as straight ones. The ruling fixes
 * the WORDS on Check the list; how the preview's answer is shaped is the Principal Engineer's.
 */
export function wordsIn(value: unknown): string {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  return out.join("\n").replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
}

/** The ruling's words (section 2), straight-quoted. */
export const SAID = {
  ownLine: "The Tee column puts each player on the tees it names. A blank leaves them on the tees they would play anyway.",
  unknown: (name: string) => `No tees called "${name}" on this tournament's course. They play the tees they would anyway; set theirs on Entries.`,
  twoCourses: (name: string) => `Two of this tournament's courses have tees called "${name}". Set theirs on Entries after the import.`,
  duplicateKeeps: "Their tees stay as they are.",
  /** Proposed by the Principal Engineer, 24 Dec 2026 (A1); the Golf Product Lead has not ruled on it yet. */
  duplicateOnNone: "Already in the field, on no tees yet: set them in the Tees box.",
  policyOne:
    "This tournament plays one set of tees for everyone, so the Tee column moves nobody. Change who decides under Tees on Event details first, then import.",
  policyFlight:
    "This tournament plays each flight off its own tees, so the Tee column moves nobody. Set the flight's tees, or change who decides under Tees on Event details first.",
  noCourse: "No course with tees is chosen yet, so the Tee column moves nobody. Choose the course on Event details first, then import this file.",
} as const;
