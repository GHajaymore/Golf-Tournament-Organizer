import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { readSource } from "./source";

/**
 * HOW A MATCH ENDED IS WORKED OUT IN ONE PLACE (F1, 25 Dec 2026).
 *
 * The settle-up and the Nassau board each made an ending of their own, from a concession alone, and the report read the match off
 * the Nassau's eighteen. So one match could be won on the settle-up and halved in the report. `domain/match-ending.ts` makes it
 * now, and these readers ask: a second place that built one would leave out an absence or a play-off, and the types cannot refuse
 * a literal that holds every field with the wrong answer in it.
 */
const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__") return [];
    return statSync(path).isDirectory() ? filesUnder(path) : /\.tsx?$/.test(name) ? [path.split(sep).join("/")] : [];
  });
const files = filesUnder("src").map((path) => ({ path, src: readSource(path) }));
const holding = (what: RegExp) => files.filter((f) => what.test(f.src)).map((f) => f.path).sort();
/** An ending being BUILT: a field of one given a value. A type gives it a type, and no other shape in the app has this field. */
const BUILT = /\blevelPlaysOn\s*:(?!\s*boolean\b)/;

describe("how a match ended", () => {
  it("is built where the rule is, and in the fixture the money fingerprint is taken from, and nowhere else", () => {
    expect(holding(BUILT)).toEqual(["src/lib/domain/match-ending.ts", "src/lib/domain/money-rules-version.ts"]);
  });

  it("the control: the question finds a literal, and does not take the type for one", () => {
    expect(BUILT.test("const ending = { concededBy: null, absent: false, levelPlaysOn: true, roundClosed: false };")).toBe(true);
    expect(BUILT.test("interface LegsEnding { levelPlaysOn: boolean; }")).toBe(false);
  });

  it("a Nassau is told how its match ended by the settle-up and by its board, both from there", () => {
    expect(holding(/\blegsEndingOf\(/)).toEqual(["src/lib/domain/match-ending.ts", "src/lib/services/expenses.ts", "src/lib/services/points-standings.ts"]);
  });

  it("the side game on the match is told it by the settle-up and by the report, and both ask one function who won", () => {
    expect(holding(/\bmatchEndingOf\(/)).toEqual(["src/lib/domain/match-ending.ts", "src/lib/services/event-report-sections.ts", "src/lib/services/expenses.ts"]);
    expect(holding(/\bmatchBetWinner\(/)).toEqual(["src/lib/domain/derived-games.ts", "src/lib/services/event-report-sections.ts", "src/lib/services/expenses.ts"]);
  });

  it("none of the three reads the concession for itself", () => {
    for (const path of ["src/lib/services/expenses.ts", "src/lib/services/points-standings.ts", "src/lib/services/event-report-sections.ts"]) {
      expect(readSource(path), path).not.toMatch(/\b(sideThatConceded|lostByAbsence|levelMatchPlaysOn)\(/);
    }
  });

  it("who won a play-off comes from the one reader of a final, and only the money of the match asks it", () => {
    expect(holding(/\bplayOffsOf\(/)).toEqual(["src/lib/services/event-report-sections.ts", "src/lib/services/expenses.ts", "src/lib/services/tournament.ts"]);
  });
});
