import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A SIDE IS PLACED ONCE: `TeamStanding.place`, decided by `teamStandings`, and `PairTotal.place` over several rounds,
 * decided by `pairTotals`.
 *
 * Six readers numbered the sides themselves with
 * `placesByValue(rows, (r) => teamPlaceValue(basis, r), …)`, the figure alone, no countback, so a team board shared a
 * place the individual board would have separated (`a-side-is-placed-by-countback.audit.test.ts`). The pairs' total kept
 * that numbering until 11 Dec 2026, when a level total went to the last round as a player's does. They print the row's
 * place now, and `teamPlaceValue` is gone.
 */
describe("a side's place", () => {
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
  const NUMBERED_HERE = /\bteamPlaceValue\(/g;

  it("CONTROL: the sweep recognises the reading it replaced", () => {
    const old = "const places = placeTexts(placesByValue(rows, (r) => teamPlaceValue(basis, r), (r) => r.played > 0));";
    expect(old.match(NUMBERED_HERE)?.length).toBe(1);
    expect("const places = placeTexts(rows.map((r) => r.place));".match(NUMBERED_HERE)).toBeNull();
  });

  it("and a Modified Stableford card's is decided by its board, not by its readers", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // `ModStablefordRow.place`, countback and all
    // (`a-points-board-is-placed-by-countback.audit.test.ts`). The three readers
    // numbered on points alone, while the board broke a tie on the lower gross.
    const POINTS_ONLY = /placesByValue\(\s*\w+,\s*\(r\) => r\.points,\s*\(r\) => r\.played > 0\)/;
    expect(POINTS_ONLY.test("placeTexts(placesByValue(rows, (r) => r.points, (r) => r.played > 0))"), "CONTROL").toBe(true);
    const strays = sources("src").filter((f) => POINTS_ONLY.test(readSource(f)));
    expect(strays, "print ModStablefordRow.place").toEqual([]);
  });

  it("is numbered by no reader: a figure alone never places a side", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const calls = sources("src").flatMap((f) => (readSource(f).match(NUMBERED_HERE) ?? []).map(() => f));
    expect(calls, "print TeamStanding.place or PairTotal.place").toEqual([]);
    // Both decide it with the one numbering every board uses.
    for (const f of ["src/lib/domain/pair-totals.ts", "src/lib/services/teams.ts"]) {
      expect(readSource(f), f).toMatch(/placesOnCountback\(/);
    }
    expect(readSource("src/components/TeamLeaderboard.tsx")).toMatch(/export function PairTotalsTable[\s\S]*placeTexts\(rows\.map\(\(r\) => r\.place\)\)/);
  });
});
