import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource, readVerbatim, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { endsWithin } from "./ends-within";
import mutationConfig, { ENDS_FILE, EndsFirstSequencer } from "../../../vitest.mutation.config";
// Plain JavaScript on purpose: the ratchet runs on a bare runner (scripts/mutation.mjs).
import {
  ARITHMETIC_CORE,
  MUTATION_PARTS,
  SLACK_MUTANTS,
  countsOf,
  floorCount,
  headline,
  judgeParts,
  keepPieces,
  linesOfPiece,
  modulesOfScope,
  mutateArgOf,
  partLine,
  partsProblems,
  piecesOf,
  raisedBaseline,
  ratchetFalls,
  ratchetSlack,
  readPartLine,
  scoresOf,
  unansweredOf,
  withoutPlainTimeouts,
} from "../../../scripts/qa/mutation-ratchet.mjs";
import { MUTATED_MODULES } from "../../../stryker.config.mjs";
import { layersFor, partsFor } from "../../../scripts/qa/layers.mjs";

/**
 * THE MUTATION RATCHET CAN ONLY GO UP (backlog A7, 2026-10-31).
 *
 * A ratchet whose failure looks like its success is not a ratchet. These hold
 * the arithmetic of it without running Stryker: a score below its floor FAILS,
 * a module nobody measured FAILS, a module with no floor FAILS, and writing a
 * baseline never lowers one. And they hold the wiring: the nightly runs it,
 * a change's round does not, and every module it names has a floor.
 */
const report = (files: Record<string, string[]>) => ({
  files: Object.fromEntries(
    Object.entries(files).map(([f, statuses]) => [
      f,
      // "Loop" is a Timeout Stryker stopped by its hit limit; "Timeout" is one that only ran slowly.
      { mutants: statuses.map((status) => (status === "Loop" ? { status: "Timeout", statusReason: "Hit limit reached (11531701/11531700)" } : { status })) },
    ]),
  ),
});

describe("the score of a module", () => {
  it("is caught (killed, or an endless loop stopped) of all that could be; ignored and compile errors do not count", () => {
    const s = scoresOf(report({ "src/a.ts": ["Killed", "Killed", "Loop", "Survived", "NoCoverage", "Ignored", "CompileError"] }));
    expect(s["src/a.ts"]).toMatchObject({ score: 60, detected: 3, undetected: 2 });
  });

  it("a timeout that was only slow counts as NOT caught — it depends on the machine's load, and a ratchet must not", () => {
    // Measured 2026-10-31: three equivalent mutants in skins.ts were Timeout at concurrency 8 and
    // Survived in the run after it. Counted as caught, the floor moved with the load.
    const slow = scoresOf(report({ "src/a.ts": ["Killed", "Timeout"] }));
    const survived = scoresOf(report({ "src/a.ts": ["Killed", "Survived"] }));
    expect(slow["src/a.ts"].score).toBe(survived["src/a.ts"].score);
    expect(slow["src/a.ts"].score).toBe(50);
  });
});

describe("the last night's results (15 Dec 2026: G133 re-used all 2513, so new tests never met 649 and 654)", () => {
  it("a plain timeout is taken out so Stryker tests it again; a kill, a stopped loop and a survivor are kept", () => {
    const last = { schemaVersion: "1", files: { "src/a.ts": { language: "typescript", ...report({ "src/a.ts": ["Killed", "Loop", "Timeout", "Survived", "Timeout"] }).files["src/a.ts"] } } };
    const { report: out, dropped } = withoutPlainTimeouts(last);
    const next = out as typeof last;
    expect(dropped).toBe(2);
    expect(next.files["src/a.ts"].mutants.map((m) => m.status)).toEqual(["Killed", "Timeout", "Survived"]);
    expect(next.files["src/a.ts"].language).toBe("typescript");
    expect(next.schemaVersion).toBe("1");
    // The night's own file is not changed in place: the copy is what is written back.
    expect(last.files["src/a.ts"].mutants).toHaveLength(5);
  });

  // The night of 25 Dec 2026: one crash of 470, stored, and read back as its own answer when the check was run again.
  it.each(["RuntimeError", "Pending"])("one that ended with no answer (%s) is tried again, and what is the same every time is not", (status) => {
    const last = report({ "src/a.ts": ["Killed", status, "Ignored", "CompileError", "Survived"] });
    const { report: out, dropped } = withoutPlainTimeouts(last);
    expect(dropped).toBe(1);
    expect((out as typeof last).files["src/a.ts"].mutants.map((m) => m.status)).toEqual(["Killed", "Ignored", "CompileError", "Survived"]);
  });

  it("is what the nightly script does before Stryker starts", () => {
    const script = readSource("scripts", "mutation.mjs");
    expect(script.indexOf("withoutPlainTimeouts(")).toBeGreaterThan(-1);
    expect(script.indexOf("withoutPlainTimeouts(")).toBeLessThan(script.indexOf("const r = run()"));
  });
});

describe("the ratchet", () => {
  const floor = { "src/a.ts": 80, "src/b.ts": 50 };
  const scope = ["src/a.ts", "src/b.ts"];

  it("holds at the floor and above", () => {
    const at = scoresOf(report({ "src/a.ts": ["Killed", "Killed", "Killed", "Killed", "Survived"], "src/b.ts": ["Killed", "Killed"] }));
    expect(ratchetFalls(at, floor, scope)).toEqual([]);
  });

  it("FAILS when one module's score drops below its floor by more than one mutant, and names it", () => {
    // Floor 80% of five is four caught; two caught is two short.
    const dropped = scoresOf(report({ "src/a.ts": ["Killed", "Killed", "Survived", "Survived", "Survived"], "src/b.ts": ["Killed"] }));
    const falls = ratchetFalls(dropped, floor, scope);
    expect(falls.map((f) => f.file)).toEqual(["src/a.ts"]);
    expect(falls[0].why).toMatch(/40% is below its baseline of 80% — 2 of 5 caught, the floor asks 4/);
  });

  it("FAILS when a module in scope was not measured — a run that tested nothing is not a pass", () => {
    expect(ratchetFalls({}, floor, scope).map((f) => f.file)).toEqual(scope);
  });

  it("FAILS when a module in scope has no floor", () => {
    const s = scoresOf(report({ "src/c.ts": ["Killed"] }));
    expect(ratchetFalls(s, floor, ["src/c.ts"])[0].why).toMatch(/no baseline/);
  });

  it("asks only of the modules in scope: the nightly's narrower run is not failed by the rest of the foundation", () => {
    const s = scoresOf(report({ "src/a.ts": ["Killed"] }));
    expect(ratchetFalls(s, floor, ["src/a.ts"])).toEqual([]);
  });
});

describe("one mutant of slack per module, counted in mutants (2026-11-02)", () => {
  // The night that wrote this: stroke.ts, 271 mutants, floor 76.75% (208 caught), and the runner
  // caught 207 because one mutant only ran slowly there.
  const FILE = "src/lib/domain/stroke.ts";
  const floor = { [FILE]: 76.75 };
  const run = (caught: number, total = 271) =>
    scoresOf(report({ [FILE]: [...Array(caught).fill("Killed"), ...Array(total - caught).fill("Survived")] }));

  it("a floor is turned into the count of mutants it asks of this run's total", () => {
    expect(floorCount(76.75, 271)).toBe(208);
    expect(floorCount(76.38, 271)).toBe(207);
    expect(floorCount(100, 271)).toBe(271);
    expect(floorCount(0, 271)).toBe(0);
    expect(floorCount(80, 5)).toBe(4);
    expect(floorCount(100.01, 5)).toBe(6);
    expect(SLACK_MUTANTS).toBe(1);
  });

  it("CONTROL: at the floor, the ratchet holds and no slack is used", () => {
    expect(run(208)[FILE].score).toBe(76.75);
    expect(ratchetFalls(run(208), floor, [FILE])).toEqual([]);
    expect(ratchetSlack(run(208), floor, [FILE])).toEqual([]);
  });

  it("ONE mutant lost: it holds, and the module is named as on its slack — in the score line the verdict prints", () => {
    const s = run(207);
    expect(s[FILE].score).toBe(76.38);
    expect(ratchetFalls(s, floor, [FILE])).toEqual([]);
    const slack = ratchetSlack(s, floor, [FILE]);
    expect(slack).toEqual([{ file: FILE, detected: 207, need: 208, total: 271, score: 76.38, floor: 76.75 }]);
    expect(headline(s, [FILE], "arithmetic", slack)).toBe(
      "Mutation score (arithmetic): 76.38% — 207 of 271 mutants caught; stroke.ts 76.38%; ON ITS ONE MUTANT OF SLACK: stroke.ts (207 of 271 caught, floor 208)",
    );
  });

  it("TWO mutants lost: it FAILS, and the module is not counted as on its slack", () => {
    const s = run(206);
    const falls = ratchetFalls(s, floor, [FILE]);
    expect(falls.map((f) => f.file)).toEqual([FILE]);
    expect(falls[0].why).toMatch(/206 of 271 caught, the floor asks 208/);
    expect(ratchetSlack(s, floor, [FILE])).toEqual([]);
  });

  it("the slack is one MUTANT, not a percentage: on a small module one lost is a big drop and still holds; two fail", () => {
    const f = { "src/a.ts": 100 };
    const small = (caught: number) => scoresOf(report({ "src/a.ts": [...Array(caught).fill("Killed"), ...Array(4 - caught).fill("Survived")] }));
    expect(ratchetFalls(small(3), f, ["src/a.ts"])).toEqual([]);
    expect(ratchetSlack(small(3), f, ["src/a.ts"]).map((x) => x.file)).toEqual(["src/a.ts"]);
    expect(ratchetFalls(small(2), f, ["src/a.ts"]).map((x) => x.file)).toEqual(["src/a.ts"]);
  });

  it("scripts/mutation.mjs puts the slack in the first line it prints, and never as a ✗ finding", () => {
    const src = readVerbatim("scripts/mutation.mjs");
    expect(src).toContain("headline(scores, inScope, scope, slack)");
    expect(src).toMatch(/ratchetSlack\(scores, baselineFile\.modules/);
    expect(src).not.toMatch(/✗[^\n]*of its slack/);
  });
});

describe("writing a baseline", () => {
  it("raises a floor to a higher score, and never lowers one", () => {
    const s = scoresOf(report({ "src/a.ts": ["Killed", "Survived"], "src/b.ts": ["Killed", "Killed"] }));
    const { modules, kept } = raisedBaseline({ "src/a.ts": 80, "src/b.ts": 50, "src/z.ts": 70 }, s, ["src/a.ts", "src/b.ts"]);
    expect(modules).toEqual({ "src/a.ts": 80, "src/b.ts": 100, "src/z.ts": 70 });
    expect(kept).toEqual([{ file: "src/a.ts", score: 50, floor: 80 }]);
  });

  it("refuses a scope the report does not hold", () => {
    expect(raisedBaseline({}, {}, ["src/a.ts"]).missing).toEqual(["src/a.ts"]);
  });
});

describe("the arithmetic core, and the nightly that runs it", () => {
  const baseline = JSON.parse(readFileSync(join(process.cwd(), "mutation-baseline.json"), "utf8")).modules as Record<string, number>;

  it("every module in it exists, is in stryker.config.mjs, and has a floor", () => {
    for (const file of ARITHMETIC_CORE) {
      expect(existsSync(join(process.cwd(), file)), file).toBe(true);
      expect(MUTATED_MODULES, file).toContain(file);
      expect(typeof baseline[file], `${file} has no floor in mutation-baseline.json`).toBe("number");
    }
    // Every module the full run mutates has a floor too, so `npm run mutation -- --ratchet` can hold.
    for (const file of MUTATED_MODULES) expect(typeof baseline[file], file).toBe("number");
    expect(modulesOfScope("all", MUTATED_MODULES)).toBe(MUTATED_MODULES);
    expect(() => modulesOfScope("arithmatic", MUTATED_MODULES)).toThrow();
  });

  it("holds the handicap, the allowance, stroke allocation and the skins split", () => {
    for (const f of ["handicap.ts", "round-allowance.ts", "stroke.ts", "team.ts", "money.ts", "skins-pot.ts"]) {
      expect(ARITHMETIC_CORE.some((m: string) => m.endsWith(`/${f}`)), f).toBe(true);
    }
  });

  it("runs in the nightly, with the ratchet on, and in no change's round", () => {
    const nightly = (layersFor(1, { schedule: "nightly", countries: "all" }) as Array<{ key: string; command?: string; when: string[] }>).find((l) => l.key === "mutation");
    expect(nightly?.when).toEqual(["nightly"]);
    expect(nightly?.command).toContain("scripts/mutation.mjs --scope=arithmetic --ratchet --quiet");
    const pr = (layersFor(1, { schedule: "pr", countries: "all" }) as Array<{ key: string }>).map((l) => l.key);
    expect(pr).not.toContain("mutation");
    // The night keeps Stryker's incremental file, one for each part, and the verdict prints the score.
    const round = readVerbatim(".github/workflows/round.yml").replace(/\r\n/g, "\n");
    expect(round.match(/path: reports\/stryker-incremental\.json/g), "taken and kept").toHaveLength(2);
    expect(round.match(/key: stryker-part-\$\{\{ matrix\.part\.id \}\}-\$\{\{ github\.run_id \}\}/g), "each under the part's own name").toHaveLength(2);
    // Its own last file first; the one file the whole night kept before the cut only when it has none.
    expect(round).toContain("restore-keys: |\n            stryker-part-${{ matrix.part.id }}-\n            stryker-incremental-\n");
    // One report artifact for each part: under one name, `overwrite` keeps whichever finished last.
    expect(round).toMatch(/name: report-\$\{\{ matrix\.part\.id \}\}\n\s+path: reports\/mutation\//);
    expect(readVerbatim("scripts/qa/merge.mjs")).toContain("**Mutation score:**");
  });

  it("the score line is the one the verdict reads, and says the scope", () => {
    const s = scoresOf(report({ "src/lib/domain/money.ts": ["Killed", "Survived"] }));
    expect(headline(s, ["src/lib/domain/money.ts"], "arithmetic")).toBe("Mutation score (arithmetic): 50.00% — 1 of 2 mutants caught; money.ts 50%");
  });
});

/**
 * THE NIGHT'S PARTS (23 Dec 2026). The core is broken on several machines and judged once. What can go wrong
 * with that is quiet: a module in no part is a module nobody breaks, a module in two is counted twice, a share
 * judged on its own is not judged on the module's floor, and a part that did not report leaves a good-looking
 * score for the rest. Each of those is held here; what the verdict does with them is run in
 * `pipeline-speed-behaviour.test.ts`, and where the cuts fall in the real files is
 * `the-mutation-parts-are-cut-between-functions.test.ts`.
 */
describe("the night's parts", () => {
  type Part = { name: string; holds: string[] };
  const A = "src/a.ts";
  const B = "src/b.ts";
  const cuts: Record<string, string[]> = { [A]: ["second"] };
  const source = ["export function first() {", "  return 1;", "}", "", "/** The second. */", "export function second() {", "  return 2;", "}", ""].join("\n");
  /** A mutant of one line. */
  const at = (line: number, status: string) => ({ status, location: { start: { line, column: 3 }, end: { line, column: 9 } } });
  const told = (counts: Record<string, number[]>, name = "p") => partLine(name, counts, 12.5);

  it("every piece of the core is in exactly one part", () => {
    expect(partsProblems()).toEqual([]);
    // By another route than partsProblems takes: the files the parts name are the core, no more and no fewer.
    const named = (MUTATION_PARTS as Part[]).flatMap((p) => p.holds);
    expect(new Set(named).size, "a piece is named twice").toBe(named.length);
    expect([...new Set(named.map((p) => p.split("#")[0]))].sort()).toEqual([...ARITHMETIC_CORE].sort());
  });

  it("a module left out of every part, or in two, or in no core, is said by name", () => {
    const whole: Part[] = [{ name: "one", holds: [`${A}#1`, B] }, { name: "two", holds: [`${A}#2`] }];
    expect(partsProblems(whole, [A, B], cuts), "CONTROL").toEqual([]);
    expect(partsProblems([whole[0]], [A, B], cuts)).toEqual([`${A}#2 is in no part, so nothing would break it`]);
    expect(partsProblems([...whole, { name: "three", holds: [B] }], [A, B], cuts)).toEqual([`${B} is in 2 parts, so it would be counted 2 times`]);
    // A cut module named whole is not its shares: both are missing, and the whole is nobody's piece.
    expect(partsProblems([{ name: "one", holds: [A, B] }], [A, B], cuts)).toHaveLength(3);
  });

  it("the nightly makes one machine for each part, told which part it is", () => {
    const mine = (partsFor(1, { schedule: "nightly", countries: "all" }) as { id: string; layer: string; args: string }[]).filter((p) => p.layer === "mutation");
    expect(mine.map((p) => p.args).sort()).toEqual((MUTATION_PARTS as Part[]).map((p) => `--only=mutation --mutation-part=${p.name}`).sort());
    expect(mine.map((p) => p.id).sort()).toEqual((MUTATION_PARTS as Part[]).map((p) => `mutation-${p.name}`).sort());
    // Each part finds its last night's file by its id and what follows it, so no id may begin another's.
    for (const a of mine) for (const b of mine) if (a !== b) expect(b.id.startsWith(`${a.id}-`), `${a.id} would take the memory of ${b.id}`).toBe(false);
    // round.mjs hands the name on to the script that breaks one part; without one it runs the whole core, judged.
    expect(readSource("scripts/qa/round.mjs")).toContain("layer.partCommand && MUTATION_PART ? `${layer.partCommand} --part=${MUTATION_PART}` : layer.command");
    const layer = (layersFor(1, { schedule: "nightly", countries: "all" }) as Array<{ key: string; partCommand?: string }>).find((l) => l.key === "mutation");
    expect(layer?.partCommand).toBe("node scripts/qa/mutation-part.mjs --concurrency 4");
  });

  it("a share is the lines from its function to the next cut, and the shares meet", () => {
    expect(piecesOf(A, cuts)).toEqual([`${A}#1`, `${A}#2`]);
    expect(piecesOf(B, cuts)).toEqual([B]);
    expect(linesOfPiece(`${A}#1`, source, cuts)).toEqual({ start: 1, end: 5 });
    expect(linesOfPiece(`${A}#2`, source, cuts)).toEqual({ start: 6, end: 9 });
    expect(linesOfPiece(B, "", cuts)).toBeNull();
    expect(mutateArgOf([`${A}#2`, B], () => source, cuts)).toBe(`${A}:6-9,${B}`);
    // The same on a Windows checkout.
    expect(linesOfPiece(`${A}#2`, source.replace(/\n/g, "\r\n"), cuts)).toEqual({ start: 6, end: 9 });
  });

  it("a cut that is not there once, or out of order, stops the part: a share is never guessed at", () => {
    expect(() => linesOfPiece(`${A}#1`, source.replace("second()", "renamed()"), cuts)).toThrow(/found 0 times/);
    expect(() => linesOfPiece(`${A}#1`, `${source}\n${source}`, cuts)).toThrow(/found 2 times/);
    expect(() => linesOfPiece(`${A}#2`, source, { [A]: ["second", "first"] })).toThrow(/not in the order of the file/);
    expect(() => linesOfPiece(`${A}#3`, source, cuts)).toThrow(/2 share/);
  });

  it("a part starts from its own pieces of the last night's file: the whole night's old results never count as its own", () => {
    const night = { schemaVersion: "1", testFiles: { "a.test.ts": { tests: [] } }, files: { [A]: { source, mutants: [at(2, "Killed"), at(7, "Survived"), at(7, "Killed")] }, [B]: { source: "x", mutants: [at(1, "Killed")] } } };
    const mine = keepPieces(night, [`${A}#2`], cuts) as typeof night;
    expect(Object.keys(mine.files)).toEqual([A]);
    expect(mine.files[A].mutants.map((m) => m.status)).toEqual(["Survived", "Killed"]);
    // Which test caught what is kept whole, so Stryker can still tell what changed.
    expect(mine.testFiles).toEqual(night.testFiles);
    expect(Object.keys((keepPieces(night, [B], cuts) as typeof night).files)).toEqual([B]);
    // An old file whose copy of the source has no such cut: nothing of it is carried, so all of it is tried again.
    const older = { ...night, files: { [A]: { source: "export const x = 1;", mutants: [at(1, "Killed")] } } };
    expect((keepPieces(older, [`${A}#2`], cuts) as typeof night).files).toEqual({});
    // And the script does it, before Stryker starts.
    // (mutation.mjs, which it then runs, takes out the plain timeouts itself: held above.)
    const script = readSource("scripts/qa/mutation-part.mjs");
    const kept = script.indexOf("keepPieces(JSON.parse(readFileSync(INCREMENTAL, \"utf8\")), part.holds)");
    expect(kept).toBeGreaterThan(-1);
    expect(kept).toBeLessThan(script.indexOf('join("scripts", "mutation.mjs")'));
    // Its own files and lines, and no `--ratchet`: a part holds nothing to a floor.
    expect(script).toContain('[join("scripts", "mutation.mjs"), "--quiet", ...passThrough, "--mutate", files]');
  });

  it("the pieces' counts are the module's, and a piece with no mutant measured is absent, not a perfect score", () => {
    const night = { files: { [A]: { source, mutants: [at(2, "Killed"), at(3, "Timeout"), at(7, "Survived"), at(7, "Killed"), at(8, "Killed")] } } };
    expect(countsOf(night, piecesOf(A, cuts), process.cwd(), cuts)).toEqual({ [`${A}#1`]: [1, 1], [`${A}#2`]: [2, 1] });
    const whole = scoresOf(night)[A];
    expect([whole.detected, whole.undetected]).toEqual([3, 2]);
    expect(countsOf({ files: { [A]: { source, mutants: [at(2, "Killed")] } } }, [`${A}#2`], process.cwd(), cuts)).toEqual({});
    expect(readSource("scripts/qa/mutation-part.mjs")).toContain("process.exit(empty.length || Object.keys(unanswered).length ? 1 : 0)");
  });

  it.each(["RuntimeError", "CompileError", "Ignored", "Pending"])("a mutant that ended with no answer (%s) leaves its piece uncounted, so the night cannot read clean without it", (status) => {
    const night = { files: { [A]: { source, mutants: [at(2, "Killed"), at(7, "Survived"), at(7, "Killed"), at(8, status)] } } };
    expect(unansweredOf(night, piecesOf(A, cuts), cuts)).toEqual({ [`${A}#2`]: { [status]: 1 } });
    const counts = countsOf(night, piecesOf(A, cuts), process.cwd(), cuts);
    expect(counts, "only the piece it is in").toEqual({ [`${A}#1`]: [1, 0] });
    // And the verdict says the module was not measured, never a score on what was left.
    const judged = judgeParts([partLine("p", counts)], { [A]: 0 }, [A], cuts);
    expect(judged.unmeasured).toEqual([A]);
    expect(judged.line).toBeNull();
    // CONTROL: with every mutant answered, slowly or not at all by a test, nothing is unanswered and both pieces count.
    const whole = { files: { [A]: { source, mutants: [at(2, "Killed"), at(7, "Survived"), at(7, "Timeout"), at(8, "NoCoverage")] } } };
    expect(unansweredOf(whole, piecesOf(A, cuts), cuts)).toEqual({});
    expect(countsOf(whole, piecesOf(A, cuts), process.cwd(), cuts)).toEqual({ [`${A}#1`]: [1, 0], [`${A}#2`]: [0, 3] });
  });

  it("a part's first line carries its counts, and any other line carries none", () => {
    const line = told({ [`${A}#1`]: [40, 10] }, "allowance-1");
    expect(line).toMatch(/^Mutation part allowance-1 \(12\.5 min\): 40 of 50 mutants caught/);
    expect(readPartLine(line)).toEqual({ name: "allowance-1", minutes: 12.5, counts: { [`${A}#1`]: [40, 10] } });
    expect(readPartLine(partLine("x", { [B]: [1, 0] }))?.minutes).toBeNull();
    for (const bad of [undefined, "", "✗ Stryker exited 1", "[round] stopped after 115 minutes", line.slice(0, -3), told({ [B]: [0, 0] }), told({ [B]: [-1, 5] }), told({ [B]: [5] })]) {
      expect(readPartLine(bad), String(bad)).toBeNull();
    }
  });

  it("a module is held to its floor on its WHOLE count: one floor and one mutant of slack, not one for each share", () => {
    const floors = { [A]: 80, [B]: 50 };
    const night = (one: number[], two: number[]) => judgeParts([told({ [`${A}#1`]: one, [B]: [5, 5] }), told({ [`${A}#2`]: two })], floors, [A, B], cuts);
    // 80% of ten is eight. A share at 60% is made up by one at 100%, as it always was on one machine.
    expect(night([3, 2], [5, 0])).toMatchObject({ falls: [], held: 2, unmeasured: [] });
    expect(night([3, 2], [5, 0]).line).toBe("Mutation score (arithmetic): 65.00% — 13 of 20 mutants caught; a.ts 80%, b.ts 50% (2 parts, the longest 12.5 min)");
    // Seven: on its slack, named in the one line, and held.
    expect(night([3, 2], [4, 1]).falls).toEqual([]);
    expect(night([3, 2], [4, 1]).line).toContain("ON ITS ONE MUTANT OF SLACK: a.ts (7 of 10 caught, floor 8)");
    // Six: each share is only one short of its own 80%, and the module is two short. It falls, once.
    expect(night([3, 2], [3, 2]).falls.map((f) => f.file)).toEqual([A]);
    expect(night([3, 2], [3, 2]).falls[0].why).toMatch(/6 of 10 caught, the floor asks 8, and a module has 1 mutant of slack/);
  });

  it("the parts together are judged exactly as one machine is: the same falls and the same words", () => {
    const floors = { [A]: 80, [B]: 50 };
    for (const statuses of [["Killed", "Killed", "Killed", "Survived", "Killed"], ["Killed", "Survived", "Timeout", "Survived", "Killed"]]) {
      const lines = [2, 3, 7, 7, 8];
      const night = { files: { [A]: { source, mutants: statuses.map((s, i) => at(lines[i], s)) }, [B]: { source: "x", mutants: [at(1, "Killed"), at(1, "Survived")] } } };
      const scores = scoresOf(night);
      const asOne = { falls: ratchetFalls(scores, floors, [A, B]), line: headline(scores, [A, B], "arithmetic", ratchetSlack(scores, floors, [A, B])) };
      const inParts = judgeParts([[`${A}#1`], [`${A}#2`, B]].map((p) => told(countsOf(night, p, process.cwd(), cuts))), floors, [A, B], cuts);
      expect(inParts.falls).toEqual(asOne.falls);
      expect(inParts.line).toBe(`${asOne.line} (2 parts, the longest 12.5 min)`);
    }
  });

  it("a module whose every piece was not counted, once each, has no verdict: it is not held, not fallen, and named", () => {
    const floors = { [A]: 80, [B]: 50 };
    const one = told({ [`${A}#1`]: [5, 0], [B]: [5, 5] });
    const two = told({ [`${A}#2`]: [5, 0] });
    expect(judgeParts([one, two], floors, [A, B], cuts).unmeasured, "CONTROL").toEqual([]);
    const short = judgeParts([one], floors, [A, B], cuts);
    expect(short).toMatchObject({ unmeasured: [A], held: 1, falls: [] });
    expect(short.line).toContain("; NOT MEASURED WHOLE: a.ts");
    expect(short.line, "the share that came is not given as the module's score").not.toMatch(/a\.ts \d/);
    expect(judgeParts([one, two, two], floors, [A, B], cuts).unmeasured, "counted twice").toEqual([A]);
    expect(judgeParts([one, "✗ Stryker exited 1"], floors, [A, B], cuts).unmeasured).toEqual([A]);
    expect(judgeParts([], floors, [A, B], cuts)).toEqual({ line: null, falls: [], held: 0, unmeasured: [A, B] });
  });

  it("the script refuses a part that is not one, and a part that would write a floor or choose its own files", () => {
    // --report-only: were a refusal lost, this would still run no Stryker.
    const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/qa/mutation-part.mjs", "--report-only", ...args], { cwd: process.cwd(), encoding: "utf8", timeout: 60_000 });
    for (const [args, why] of [
      [["--part=nobody"], /there is no part "nobody"/],
      [[], /there is no part ""/],
      [["--part=team", "--write-baseline"], /holds no floor/],
      [["--part=team", "--ratchet"], /holds no floor/],
      [["--part=team", "--mutate", B], /takes no --mutate/],
    ] as [string[], RegExp][]) {
      const r = run(...args);
      expect(r.status, args.join(" ")).toBe(1);
      expect(r.stderr, args.join(" ")).toMatch(why);
    }
  });
});

/**
 * AN ENDLESS LOOP IS CAUGHT AT A DEADLINE, AND THE DEADLINE RUNS FIRST (2026-11-09).
 *
 * The nightly G24-1 (main 308c1322) failed `money.ts` at 87 of 101 against a floor of 95, measured
 * by hand at 95: eight mutants of the lists `settle` builds before its loop make the loop endless,
 * Stryker's hit limit never stops them (it counts only passes over the mutated line), and the
 * ratchet counts the plain timeout as not caught, where Stryker's own table counts it as caught.
 * `endsWithin` fails such a call at a deadline, and `EndsFirstSequencer` runs the files that use it
 * before any other file can walk into the loop without one.
 */
describe("a call that must end", () => {
  // vitest 3+ sorts on the project's config (groupOrder, isolate), so the stand-in carries them.
  type Spec = { moduleId: string; project: { name: string; config: { sequence: { groupOrder: number }; isolate: boolean } } };
  const spec = (moduleId: string): Spec => ({ moduleId, project: { name: "", config: { sequence: { groupOrder: 0 }, isolate: true } } });
  // A vitest with no history of the files: BaseSequencer then keeps them in the order given.
  const ctx = { config: { root: process.cwd() }, cache: { getFileTestResults: () => undefined, getFileStats: () => undefined } };
  const sequencer = new EndsFirstSequencer(ctx as never);

  it("a deadline stops a loop that would not end, and lets a call that ends return", () => {
    const t0 = Date.now();
    // Bounded at five seconds, so a helper that lost its deadline fails here rather than hanging.
    const spin = () => {
      while (Date.now() - t0 < 5000) {
        /* spin */
      }
      return "ended on its own";
    };
    expect(() => endsWithin(spin, 50)).toThrow(/timed out/);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(endsWithin(() => 42)).toBe(42);
  });

  it("the mutation run sorts the *.ends.test.ts files first, and keeps every other file where vitest put it", async () => {
    const files = ["src/b.test.ts", "src/z/settle.ends.test.ts", "src/a.test.ts", "C:\\w\\src\\pot.ends.test.ts", "src/c.ends.test.tsx.bak"].map(spec);
    const sorted = (await sequencer.sort(files as never)) as unknown as Spec[];
    expect(sorted.map((s) => s.moduleId)).toEqual(["src/z/settle.ends.test.ts", "C:\\w\\src\\pot.ends.test.ts", "src/b.test.ts", "src/a.test.ts", "src/c.ends.test.tsx.bak"]);
  });

  it("is the sequencer of the config Stryker runs", () => {
    expect(mutationConfig.test?.sequence?.sequencer).toBe(EndsFirstSequencer);
    expect(readSource("stryker.config.mjs")).toContain('configFile: "vitest.mutation.config.ts"');
  });

  it("the config loads the way vitest loads it — bundled to CommonJS — so Stryker can start at all", async () => {
    // A static import of `vitest/node` (ESM only) passes every test that imports the config as a
    // module, and stops vite bundling it: Stryker's first run of this on 9 Nov died before its dry run.
    const { loadConfigFromFile } = await import("vite");
    const loaded = await loadConfigFromFile({ command: "serve", mode: "test" }, join(process.cwd(), "vitest.mutation.config.ts"));
    expect((loaded?.config as typeof mutationConfig | undefined)?.test?.sequence?.sequencer?.name).toBe("EndsFirstSequencer");
  }, 30000);

  it("a test that holds a call to a deadline is named *.ends.test.ts, and every such file holds its calls to one", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const tests: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.test\.tsx?$/.test(e.name)) tests.push(rel);
      }
    };
    walk("src");
    const self = "src/lib/__tests__/mutation-ratchet.test.ts";
    const usesDeadline = tests.filter((f) => f !== self && /\bendsWithin\(/.test(readSource(f)));
    // The control: the sweep sees the file this was written for.
    expect(usesDeadline).toContain("src/lib/domain/__tests__/money-settle.ends.test.ts");
    for (const f of usesDeadline) expect(f, `${f} uses endsWithin, so it must be named *.ends.test.ts to run first`).toMatch(ENDS_FILE);
    for (const f of tests.filter((t) => ENDS_FILE.test(t))) expect(usesDeadline, `${f} is named *.ends.test.ts and holds nothing to a deadline`).toContain(f);
  });
});
