import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHICH OF TWO LEVEL PLAYERS HAS THE LOWER HANDICAP IS ASKED ONE WAY (ruling 9, 14 Dec 2026): `domain/lower-index.ts`. It was
 * asked twice, of two figures: the board compared rounded Course Handicaps and the cut compared the index, so two players level
 * on the board were parted at the cut.
 *
 * Refused here: a table of match points ranked on anything but `lowerIndexAfter`, a second place that scores the step, and a
 * list put in order by taking one handicap from another, outside the few named below, which divide a field and break no tie.
 */
const ROOT = join(process.cwd(), "src");
const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((n) => {
    const p = `${dir}/${n}`;
    if (n === "__tests__") return [];
    return statSync(join(ROOT, p)).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });

/** One handicap taken from another, or compared with it, on the same property of two rows: a list in handicap order. */
const IN_ORDER = /\b([\w.]+)\.(handicap|handicapIndex|courseHandicap|index|frozenIndex)\b\)?\s*(-|<=?|>=?)\s*\(?(?!\1\.)[\w.]+\.\2\b/;
/** A list in handicap order that is no tie: the field divided, or a list for a person to read. */
const DIVIDES: Record<string, string> = {
  "lib/domain/grouping.ts": "the field divided into flights, on the figure the division was given",
  "lib/services/teams.ts": "balanced sides, dealt out in order",
};

describe("which of two level players has the lower handicap index", () => {
  it("is worked out in one file, and a list is put in handicap order only where a field is divided", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const tree = ["app", "components", "lib"].flatMap(files).map((path) => ({ path, text: readSource("src", path) }));
    const naming = (re: RegExp) => tree.filter((f) => re.test(f.text)).map((f) => f.path).sort();

    expect(naming(IN_ORDER).filter((p) => !DIVIDES[p])).toEqual([]);
    for (const p of Object.keys(DIVIDES)) expect(naming(IN_ORDER), `${p} no longer does: ${DIVIDES[p]}`).toContain(p);
    // The step is scored in the one ranking, and the rule made in the one file.
    expect(naming(/case "lower-handicap"/)).toEqual(["lib/domain/standings.ts"]);
    expect(naming(/function (lowerIndexAfter|lowerIndexFirst|entryIndex)\b/)).toEqual(["lib/domain/lower-index.ts"]);
    // Where the figure is worked out for a table, and nowhere else: the loaded event, and the cut.
    expect(naming(/\blowerIndexAfter\((?!rounds\b|\s*rounds:)/)).toEqual(["lib/services/regroup.ts", "lib/services/tournament.ts"]);
  });

  it("CONTROL: the sweep sees a second copy, and not a player's own two figures", () => {
    for (const copy of ["(a, b) => a.handicap - b.handicap", "x.player.handicap - y.player.handicap", "a.handicapIndex < b.handicapIndex", "(p.index) - (q.index)"])
      expect(IN_ORDER.test(copy), copy).toBe(true);
    for (const fine of ["p.handicap - p.handicap", "row.handicap - strokes", "a.seed - b.seed"]) expect(IN_ORDER.test(fine), fine).toBe(false);
  });

  it("every table of match points is ranked on it: the board, the week sheet, the cut and the finalist put back", () => {
    const chained = (path: string) => readSource("src", path).split("chainRoundStandings(").slice(1).map((after) => after.slice(0, 700));
    const calls = ["lib/services/tournament.ts", "lib/services/week-view.ts", "lib/services/regroup.ts"].flatMap((path) =>
      chained(path).map((call) => ({ path, call })),
    );
    // The definition, and the three who ask it.
    expect(calls.length).toBe(4);
    for (const { path, call } of calls) expect(call, path).toMatch(/lowerIndex/);
    const service = readSource("src", "lib/services/tournament.ts");
    expect(service.match(/computeStandings\(/g)!.length).toBe(5);
    expect(service).toMatch(/handicap: lowerIndex\(p\.id, stage\)/);
    expect(service).toMatch(/computeStandings\(onTheTableAfter\(stage, tableField\),/);
    expect(service).toMatch(/const gp = onTheTableAfter\(stage,/);
  });

  it("the step has one name, on the tie list and in the line under a table", async () => {
    const { tiebreakerLabel, tiebreakerHelp } = await import("@/lib/domain/types");
    expect(tiebreakerLabel("lower-handicap")).toBe("Lower handicap index");
    expect(tiebreakerHelp("lower-handicap")).toMatch(/^The lower handicap index, to one decimal, is listed first\. A player with no index goes by the strokes you gave him/);
    expect(readSource("src", "lib/domain/tie-words.ts")).toContain('"lower-handicap": "lower handicap index"');
  });
});
