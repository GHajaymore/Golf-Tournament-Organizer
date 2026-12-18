import { describe, it, expect } from "vitest";
import { WHOLE_TREE_SWEEP_TIMEOUT } from "@/lib/__tests__/source";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource, stripComments } from "../../__tests__/source";

/**
 * Split out of `a-head-to-head-cycle-shares-the-place.test.ts` (2026-12-08): this half READS SOURCE TEXT and
 * cannot run in Stryker's sandbox (the instrumented `standings.ts` no longer holds `case "head-to-head"` as
 * written), so it sits in `CANNOT_RUN_IN_THE_SANDBOX`. The half that RUNS the rankings stays in the original
 * file and keeps killing mutants.
 *
 * ONE RULE, ONE PLACE: a ranking that applies the head-to-head step does it
 * through `level-places.ts`. The shape refused is a `case "head-to-head"` (the
 * step being applied) in a file that does not use the resolver — which is
 * exactly what `standings.ts` and `league-order.ts` each held before.
 */
describe("nobody applies head-to-head without the level-group resolver", () => {
  const SRC = join(process.cwd(), "src");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : files(path);
      return /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
  const appliesHeadToHead = (code: string) => /case\s+["']head-to-head["']\s*:/.test(code);
  const usesResolver = (code: string) => /from\s+["'](?:\.\/|@\/lib\/domain\/)level-places["']/.test(code);

  /**
   * And a numbered standings line prints the table's PLACE (`r.rank`), never
   * the row's position: the commentary draft numbered the top five `i + 1`,
   * so a shared 2nd read 2, 3, 4 to the model writing the line. `draft-facts.ts`
   * already read `r.rank`.
   */
  const numbersByPosition = (code: string) => /\$\{i \+ 1\}\. \$\{\w+\.player\.name/.test(code);
  it("a standings line is numbered by its place, not its position (with a control)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(numbersByPosition("`${i + 1}. ${r.player.name} ${r.stats.wins}`"), "CONTROL").toBe(true);
    const offenders = files(SRC).filter((path) => numbersByPosition(readSource(relative(process.cwd(), path))));
    expect(offenders).toEqual([]);
    // The drafted report's line is `matchPlayFactLine`, so the place is read where that is written.
    expect(readSource("src/lib/services/draft-facts.ts")).toContain("matchPlayFactLine(r, numbered)");
    expect(readSource("src/lib/domain/standings-facts.ts")).toContain("numbered ? `${r.rank}.`");
    // The commentary draft has no list of its own any more: it is given the message's.
    expect(readSource("src/app/actions/commentary.ts")).toContain("standingsToWriteFrom(state, 5)");
    expect(readSource("src/app/actions/commentary.ts"), "of the table that decides the event").toContain("const state = resultView(loaded);");
    expect(readSource("src/app/actions/commentary.ts")).not.toMatch(/state\.(?:overall|strokeStandings)\b/);
  });

  it("CONTROL: the sweep sees the old shape", () => {
    const old = stripComments(`
      import type { TiebreakerKey } from "./types";
      function compareOn(key: TiebreakerKey, a, b, h2h) {
        switch (key) {
          case "head-to-head":
            return -(h2h.get(a.clubId)?.get(b.clubId) ?? 0);
        }
      }`);
    expect(appliesHeadToHead(old) && !usesResolver(old)).toBe(true);
  });

  it("every file that applies the step uses the resolver", () => {
    const offenders = files(SRC)
      .map((path) => ({ path, code: readSource(relative(process.cwd(), path)) }))
      .filter(({ code }) => appliesHeadToHead(code) && !usesResolver(code))
      .map(({ path }) => path);
    expect(offenders).toEqual([]);
    // And the sweep is not passing on nothing: the two rankings are found.
    const appliers = files(SRC).filter((path) => appliesHeadToHead(readSource(relative(process.cwd(), path))));
    expect(appliers.length).toBeGreaterThanOrEqual(2);
  });
});
