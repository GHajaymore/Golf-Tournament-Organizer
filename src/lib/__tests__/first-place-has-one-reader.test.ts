import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { readSource } from "./source";

/**
 * WHO WON A PLAY-OFF IS READ IN ONE PLACE (ruling 1, 14 Dec 2026).
 *
 * The honours board was once a second place to say who had won, and no other screen heard of it: the same report named two
 * winners of a flight. So the stored fact (`Event.firstPlacePlayoffs`) has one reader, where the overall's table is made,
 * and one writer, the press in the Make results final box; everybody else reads the places. A screen that went to the
 * column itself, or settled a second time, would be a second opinion, and is red here the day it is written.
 */
const ROOT = "src";
const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__") return [];
    return statSync(path).isDirectory() ? filesUnder(path) : /\.tsx?$/.test(name) ? [path.split(sep).join("/")] : [];
  });
const files = filesUnder(ROOT).map((path) => ({ path, src: readSource(path) }));
const holding = (what: RegExp) => files.filter((f) => what.test(f.src)).map((f) => f.path).sort();

describe("a first place settled by a play-off", () => {
  it("the column is read where the table is made and written by its one press", () => {
    expect(holding(/\bfirstPlacePlayoffs\b/)).toEqual([
      "src/app/actions/first-place.ts",
      // Says why a copied event does not carry it.
      "src/lib/services/clone.ts",
      "src/lib/services/tournament.ts",
    ]);
  });

  it("the rule is asked once, by the table", () => {
    expect(holding(/\bsettleFirstPlaces(<[^>]*>)?\(/)).toEqual(["src/lib/domain/first-place.ts", "src/lib/services/tournament.ts"]);
    expect(holding(/\breadPlayoffs\(/)).toEqual(["src/app/actions/first-place.ts", "src/lib/domain/first-place.ts", "src/lib/services/tournament.ts"]);
    const table = readSource("src/lib/services/tournament.ts");
    expect(table.match(/\bsettleFirstPlaces</g), "once, whatever number of tables ask for it").toHaveLength(1);
    expect(table.match(/\breadPlayoffs\(/g)).toHaveLength(1);
  });

  it("its writer asks the completed lock before it writes, and takes the prizes back in the same write", () => {
    const press = readSource("src/app/actions/first-place.ts");
    const write = press.indexOf("firstPlacePlayoffs: storePlayoffs(");
    expect(write).toBeGreaterThan(0);
    expect(press.slice(0, write).match(/refuseScoreWriteIfCompleted\(/g), "before the lock, and again under it").toHaveLength(2);
    expect(press.indexOf("takeBackPrizesOf(tx")).toBeGreaterThan(write);
  });

  it("the honours board names nobody itself in a stroke or points event: the '… won' presses are a match table's", () => {
    const honours = readSource("src/lib/services/honours.ts");
    expect(honours).toMatch(/if \(!state\.isStroke \|\| hasKnockoutStage\(state\.stages\)\) return suggestion;/);
    expect(honours).toMatch(/return asResultsSay\(/);
  });

  it("CONTROL: the sweep reads the files it is about, and sees a reader that went to the column itself", () => {
    expect(files.length).toBeGreaterThan(400);
    expect(/\bfirstPlacePlayoffs\b/.test("const who = JSON.parse(event.firstPlacePlayoffs)[0].winner;")).toBe(true);
  });
});
