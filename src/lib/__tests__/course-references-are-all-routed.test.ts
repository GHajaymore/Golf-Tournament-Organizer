import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COURSE_REFERENCES } from "../services/course-played";
import { readSource } from "./source";

/**
 * A NEW COLUMN THAT POINTS AT A COURSE MUST BE ASKED ABOUT BEFORE A CARD IS EDITED.
 *
 * `playedOnCourse` answers "which played rounds and matches are scored on this
 * card" and is only as good as its list of routes. This reads the schema for
 * every column that references `Course` and compares it, both ways, with
 * `COURSE_REFERENCES`: a new column fails here until somebody says whether it
 * scores a result (and adds its query) or never does (and says why).
 */

const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");

/** "Model.column" for every relation field whose type is Course, from the schema text. */
function courseColumns(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    for (const line of m[2].split("\n")) {
      const rel = line.match(/^\s*\w+\s+Course\??\s+@relation\([^)]*fields:\s*\[(\w+)\]/);
      if (rel) out.push(`${m[1]}.${rel[1]}`);
    }
  }
  return out.sort();
}

describe("every column that references a Course is routed", () => {
  const found = courseColumns(schema);

  it("finds the columns it knows of — the control", () => {
    expect(found).toContain("Event.courseId");
    expect(found).toContain("Match.courseId");
    expect(found.length).toBeGreaterThanOrEqual(6);
  });

  it("has an answer for each column in the schema", () => {
    const missing = found.filter((c) => !(c in COURSE_REFERENCES));
    expect(missing, `add ${missing.join(", ")} to COURSE_REFERENCES and, if it scores a result, to playedOnCourse`).toEqual([]);
  });

  it("lists nothing the schema no longer has", () => {
    expect(Object.keys(COURSE_REFERENCES).filter((c) => !found.includes(c))).toEqual([]);
  });

  it("queries every column it says scores a result", () => {
    const src = readSource("src/lib/services/course-played.ts");
    const queried: Record<string, RegExp> = {
      "Event.courseId": /db\.event\.findMany\(\{\s*where: \{ courseId,/,
      "EventCourse.courseId": /courses: \{ some: \{ courseId \} \}/,
      "Stage.courseId": /db\.stage\.findMany\(\{\s*where: \{ courseId,/,
      "Match.courseId": /db\.match\.findMany\(\{\s*where: \{ courseId,/,
    };
    for (const [col, ref] of Object.entries(COURSE_REFERENCES)) {
      if (ref.route === null) continue;
      expect(queried[col], `${col} has a route but no query pattern here`).toBeDefined();
      expect(src, `${col} is routed but playedOnCourse does not query it`).toMatch(queried[col]);
    }
  });

  it("is what the edit and the directory's card both ask", () => {
    // Both doors ask it through the one question (`settlePlayedCards`), which is where it is asked.
    const doors = readSource("src/app/actions/courses.ts");
    const asked = readSource("src/lib/services/corrected-card.ts");
    expect(asked).toContain("playedOnCourse(");
    expect(doors.match(/await settlePlayedCards\(/g)).toHaveLength(2);
    for (const src of [doors, asked]) expect(src).not.toMatch(/event\.findMany\(\{\s*where: \{ courseId, organizationId, customPars/);
  });
});
