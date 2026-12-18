import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource, stripComments } from "./source";

/**
 * A FIXTURE THAT WRITES TEES AND A ROUND BY HAND LINKS THE COURSE TO ITS TOURNAMENT (9 Dec 2026).
 *
 * A tournament's tees are the tees of its VENUES (`playedOnBy`: an `EventCourse` row, or the event's own
 * `courseId`). Every writer in the app links a round's course before the round points at it
 * (`setStageCourse`, `createMatch`, `nameMatchVenue`). A spec that builds the rows itself and skips the link
 * leaves a round on a course whose tees no reader can see: every partner is priced off the bare index, and the
 * spec's worked figures meet a screen that is right for the rows it was given.
 *
 * It reached CI once: `round-code-foursomes-side-shots.spec.ts` (#1651, run 48204163642) built a net
 * foursomes on the Whites, 72.3/136, with no venue row. The Rules give the higher side 13
 * ((22.5655 + 28.3425) / 2 = 25.45 -> 25 against (9.4469 + 15.2239) / 2 = 12.34 -> 12); the card, seeing no
 * tees, priced (18.5 + 23.3) / 2 = 20.9 -> 21 against (7.6 + 12.4) / 2 = 10, and dealt 11. Three device
 * shards went red on "No shots on this hole" at S.I. 12, which read like the app being wrong.
 *
 * The rule this holds for every file in e2e/: one that creates Tee rows AND a Stage by hand also creates the
 * `EventCourse` row that makes the course the tournament's.
 */

const E2E = join(process.cwd(), "e2e");

const MAKES_TEES = /\.tee\s*\.\s*(?:create|createMany|upsert)\s*\(|\btees\s*:\s*\{\s*create\b/;
const MAKES_A_ROUND = /\.stage\s*\.\s*(?:create|createMany|upsert)\s*\(|\bstages\s*:\s*\{\s*create\b/;
const LINKS_A_VENUE = /\.eventCourse\s*\.\s*(?:create|createMany|upsert)\s*\(|\bevents\s*:\s*\{\s*create\b/;

/** Whether a fixture's source builds tees and a round by hand without making the course one of the tournament's. */
function teesNoTournamentOwns(src: string): boolean {
  const code = stripComments(src);
  return MAKES_TEES.test(code) && MAKES_A_ROUND.test(code) && !LINKS_A_VENUE.test(code);
}

function e2eFiles(): string[] {
  return readdirSync(E2E, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && /\.(ts|mts|js|mjs)$/.test(d.name))
    .map((d) => join(d.parentPath ?? (d as unknown as { path: string }).path, d.name));
}

const relative = (f: string) => f.slice(process.cwd().length + 1).split("\\").join("/");

describe("a fixture's hand-made tees belong to a venue of its tournament", () => {
  it("CONTROL: the shape that reached CI is seen, and a linked fixture is not", () => {
    const unlinked = `
      const course = await prisma.course.create({ data: {} });
      await prisma.tee.create({ data: { courseId: course.id, courseRating: 72.3, slopeRating: 136 } });
      const event = await prisma.event.create({ data: {} });
      const stage = await prisma.stage.create({ data: { eventId: event.id, courseId: course.id } });`;
    expect(teesNoTournamentOwns(unlinked)).toBe(true);
    expect(teesNoTournamentOwns(unlinked + `\nawait prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });`)).toBe(false);
    expect(teesNoTournamentOwns(unlinked + `\nawait rfPrisma.eventCourse.upsert({ where, update: {}, create });`)).toBe(false);
    // A link named only in a comment is not a link.
    expect(teesNoTournamentOwns(unlinked + `\n// prisma.eventCourse.create(...) is owed`)).toBe(true);
    // Tees without a hand-made round (an app flow makes the round, and links it) are not this rule's business.
    expect(teesNoTournamentOwns(`await prisma.tee.create({ data: {} });`)).toBe(false);
  });

  it("every file in e2e/ that writes tees and a round by hand links the course to the tournament", () => {
    const files = e2eFiles();
    expect(files.length, "no spec files were read — the sweep would pass on nothing").toBeGreaterThan(50);
    const offenders = files.map(relative).filter((f) => teesNoTournamentOwns(readSource(f)));
    expect(
      offenders,
      "create the EventCourse row before the round points at the course, as setStageCourse does — otherwise no tee is the tournament's and every side is priced off the bare index",
    ).toEqual([]);
  });

  it("the sweep reaches real fixtures: at least 5 files in e2e/ write tees and a round by hand", () => {
    const n = e2eFiles()
      .map(relative)
      .filter((f) => {
        const code = readSource(f);
        return MAKES_TEES.test(code) && MAKES_A_ROUND.test(code);
      }).length;
    expect(n).toBeGreaterThanOrEqual(5);
  });
});
