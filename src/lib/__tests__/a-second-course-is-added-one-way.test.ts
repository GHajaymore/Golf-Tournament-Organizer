import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { chosenEventTee } from "@/lib/domain/venue";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A SECOND COURSE PUT ON A TOURNAMENT MUST NOT TAKE THE FIRST ONE AWAY FROM ITS OTHER ROUNDS (19 Dec 2026).
 *
 * `roundsKeepTheOnlyCourse` (services/round-venue.ts) writes the only venue on every round that names none before another is
 * linked. A new door that links a course without it brings the fault back with nothing on screen, so every place that writes an
 * `EventCourse` is named here with why it is safe. `a-round-keeps-its-course-when-another-moves.audit.test.ts` presses them.
 */
const WRITERS: Record<string, { times: number; why: string }> = {
  "src/lib/services/round-venue.ts": { times: 1, why: "addVenue: asks first, for a round that moves and a match that names its course" },
  "src/app/actions/courses.ts": { times: 1, why: "setEventCourses: the whole list at once, asked before any course comes off" },
  "src/app/actions/match-setup.ts": { times: 1, why: "a match being made: the tournament is new and has one course" },
  "src/app/actions/tournament.ts": { times: 3, why: "a new tournament, a copy of one, and the tournament's OWN course, which its rounds follow" },
};

const LINKS = /\beventCourse\s*\.\s*(?:create|createMany|createManyAndReturn|upsert)\s*\(|\bcourses\s*:\s*\{\s*(?:create|createMany|connectOrCreate)\s*:/g;
const links = (source: string) => [...source.matchAll(LINKS)].length;

/** Every place a source reads the tournament's tees as stored, whoever put them there. */
const storedSet = (source: string) => source.match(/\.\s*defaultTeeId\b|\[["']defaultTeeId["']\]|\{[^{}=:;()]*\bdefaultTeeId\b[^{}=;()]*\}\s*=/g) ?? [];

function sources(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
    const at = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "__tests__" ? [] : sources(at);
    return /\.tsx?$/.test(e.name) ? [at] : [];
  });
}

describe("every place that puts a course on a tournament", () => {
  it("is one of the places named here", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = Object.fromEntries(sources("src").map((f) => [f, links(readSource(f))] as const).filter(([, n]) => n > 0));
    expect(found).toEqual(Object.fromEntries(Object.entries(WRITERS).map(([f, w]) => [f, w.times])));
  });

  it("CONTROL: the search sees each way of writing one", () => {
    expect(links("await tx.eventCourse.upsert({})")).toBe(1);
    expect(links("prisma.eventCourse.createMany({ data })")).toBe(1);
    expect(links("data: { courses: { create: [{ courseId }] } }")).toBe(1);
    expect(links("prisma.eventCourse.findMany({})")).toBe(0);
  });

  /** The app keeps a set when a second course comes (`keepTheSetInUse`); a person chooses one. Written without saying which, a kept set would pass for a choice. */
  it("every write of a tournament's tees says whether somebody chose them", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const writes = sources("src").flatMap((f) => [...readSource(f).matchAll(/data:\s*\{\s*defaultTeeId\b[^}]*\}/g)].map((m) => [f, m[0].includes("defaultTeeKept:")]));
    expect(writes.sort()).toEqual([
      ["src/app/actions/courses.ts", true],
      ["src/lib/services/round-venue.ts", true],
    ]);
    expect(chosenEventTee({ defaultTeeId: "white", defaultTeeKept: true })).toBeNull();
    expect(chosenEventTee({ defaultTeeId: "white", defaultTeeKept: false })).toBe("white");
    expect(chosenEventTee({ defaultTeeId: null, defaultTeeKept: false })).toBeNull();
  });

  /**
   * A set the app KEPT is played off, and no screen shows it as the one somebody chose (QA, 19 Dec). Event details (the tees' mark and
   * both tees pickers) and Rounds & formats show a choice, so the tournament's tees reach them through `chosenEventTee` alone.
   * Score entry reads both, the set for strokes and the choice for whether the tees are settled, so it is held by its own line.
   */
  it("no screen that shows the tournament's tees as chosen reads the set as it is stored", () => {
    const screens = { "src/app/(app)/event/page.tsx": 3, "src/app/(app)/stages/page.tsx": 1 };
    for (const [file, times] of Object.entries(screens)) {
      const source = readSource(file);
      expect(storedSet(source), `${file}: ask chosenEventTee`).toEqual([]);
      expect(source.split("chosenEventTee(").length - 1, file).toBe(times);
    }
    const entry = readSource("src/app/(app)/entry/page.tsx");
    expect(entry.slice(entry.indexOf("venueSettled:")).split("})(),")[0]).toContain("=== chosenEventTee(state.event)");

    expect(storedSet("defaultTeeId={e.defaultTeeId}"), "CONTROL: a picker given the stored set").toHaveLength(1);
    expect(storedSet('markOf("tees", status, e?.defaultTeeId ?? "", null)'), "CONTROL: a mark given it").toHaveLength(1);
    expect(storedSet("const { defaultTeeId } = e;"), "CONTROL: taken out of the row by name").toHaveLength(1);
    expect(storedSet("defaultTeeId={chosenEventTee(e)} defaultTeeId: chosenEventTee(e),"), "CONTROL: a prop of that name is no reading").toEqual([]);
  });

  it("the rounds are asked before the course is linked, at both doors to a tournament that exists", () => {
    const venue = readSource("src/lib/services/round-venue.ts");
    const add = venue.slice(venue.indexOf("export async function addVenue("));
    expect(add.indexOf("roundsKeepTheOnlyCourse(")).toBeGreaterThan(-1);
    expect(add.indexOf("eventCourse.upsert(")).toBeGreaterThan(add.indexOf("roundsKeepTheOnlyCourse("));

    const courses = readSource("src/app/actions/courses.ts");
    const list = courses.slice(courses.indexOf("export async function setEventCourses("), courses.indexOf("export async function setStageCourse("));
    const asked = list.indexOf("roundsKeepTheOnlyCourse(");
    expect(asked).toBeGreaterThan(-1);
    for (const write of ["eventCourse.deleteMany(", "eventCourse.upsert(", "stage.updateMany("]) {
      expect(list.indexOf(write), write).toBeGreaterThan(asked);
    }
  });
});
