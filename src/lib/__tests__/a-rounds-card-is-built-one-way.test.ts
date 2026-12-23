import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A ROUND'S CARD IS BUILT ONE WAY: `roundCard(stage, event, venue)`.
 *
 * The round's venue, then the tournament's course, narrowed to the nine played.
 * Until 2026-10-14 nine readers wrote that chain out — six as
 * `cardForStage(courseForRound(venue, event) ?? resolveCourse(event), stage)`,
 * the event state's own resolver, the skins pot and the score-entry card in
 * other words — and five once handed the TOURNAMENT's course for a round played
 * away. This refuses the fallback written anywhere but the one function.
 *
 * Callers that want NO card where the round has no real course (score entry,
 * the round-code page, the handicap record) call `courseForRound` alone and do
 * not fall back; they are a different answer and are not refused.
 */
describe("a round's card", () => {
  function sources(dir: string, out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name === "__tests__" || e.name === "node_modules") continue;
        sources(rel, out);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
    }
    return out;
  }
  /** The fallback to the tournament's course, in any of the spellings it had. */
  const FALLBACK = /courseForRound\([^;]*\)\s*\?\?|\?\?\s*resolveCourse\(/;

  it("CONTROL: the sweep recognises the spellings it replaced, and not a caller that wants no card", () => {
    expect(FALLBACK.test("const course = cardForStage(courseForRound(roundVenue, event) ?? resolveCourse(event), stage);")).toBe(true);
    expect(FALLBACK.test("    const resolved = courseForRound(roundCourse, event) ?? course;")).toBe(true);
    expect(FALLBACK.test("  const card = applyNine(resolved ?? resolveCourse(state.event), cleanNine(stage?.nine), holes);")).toBe(true);
    expect(FALLBACK.test("      const roundCourse = courseForRound(stageCourse ?? soleVenue, state.event);")).toBe(false);
    expect(FALLBACK.test("  const card = roundCard(stage, event, roundVenue);")).toBe(false);
  });

  it("falls back to the tournament's course in one place only", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const strays = sources("src").filter((f) => !f.endsWith("services/course-resolution.ts") && FALLBACK.test(readSource(f)));
    expect(strays, "build a round's card with roundCard(stage, event, venue)").toEqual([]);
  });

  /**
   * AND THE TOURNAMENT IS HANDED OVER AS ITS ROW (F4, 13 Dec 2026). One reader copied its course fields out by hand and
   * left the list of venues behind, so net singles alone could not find the one course a tournament is played on.
   */
  const COPIED_OUT = /customStrokeIndex:\s*\w+\??\.customStrokeIndex/;
  /**
   * Lines that copy the fields and hand them to NO resolver: [file, the line's own words, why]. Each must still be found, on one
   * line of its file, or the entry is stale and fails; anything else the sweep finds is a stray.
   */
  const NOT_A_RESOLVER_INPUT: [file: string, line: string, reason: string][] = [
    [
      "src/app/actions/tournament.ts",
      "? { course: e.course, courseId: e.courseId, courseMode: e.courseMode, customPars: e.customPars, customStrokeIndex: e.customStrokeIndex }",
      "eventGuard: the WHERE of a write, the decisions as read, so a save landed in between is refused; no card is built from it",
    ],
  ];
  const linesOf = (f: string) => readSource(f).split(/\r?\n/);
  it("hands the tournament's row to the resolver, never its fields copied out", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(COPIED_OUT.test('    customStrokeIndex: event?.customStrokeIndex ?? "",'), "CONTROL: the copy it replaced").toBe(true);
    expect(COPIED_OUT.test("select: { customStrokeIndex: true }"), "CONTROL: a select is not a copy").toBe(false);
    for (const [file, line, reason] of NOT_A_RESOLVER_INPUT) {
      expect(reason.length, `${file}: an entry says why it is not a resolver input`).toBeGreaterThan(20);
      expect(COPIED_OUT.test(line), `CONTROL: ${file}'s entry is a line the sweep would find`).toBe(true);
      expect(linesOf(file).filter((l) => l.includes(line)), `CONTROL: ${file}'s entry is on exactly one line, or it is stale`).toHaveLength(1);
    }
    // Read across the whole file, as before, so a copy split over two lines is still found; a find is let off only when it lies
    // INSIDE a listed line's own words, so a second copy put on that same line is a stray too.
    const everyCopy = new RegExp(COPIED_OUT.source, "g");
    const strays = sources("src").flatMap((f) => {
      const text = readSource(f);
      const spans = NOT_A_RESOLVER_INPUT.filter(([file]) => file === f).flatMap(([, line]) => {
        const at = text.indexOf(line);
        return at === -1 ? [] : [[at, at + line.length]];
      });
      return [...text.matchAll(everyCopy)].flatMap((m) => {
        const at = m.index ?? 0;
        if (spans.some(([from, to]) => at >= from && at < to)) return [];
        const n = text.slice(0, at).split("\n").length;
        return [`${f}:${n}: ${text.split("\n")[n - 1].trim()}`];
      });
    });
    expect(strays, "build a round's card from the tournament's row; a line that is not a resolver input goes on NOT_A_RESOLVER_INPUT, with why").toEqual([]);
  });
});
