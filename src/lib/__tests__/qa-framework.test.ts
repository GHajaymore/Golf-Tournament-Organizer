import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { readSource, readVerbatim } from "./source";
// Plain JavaScript on purpose: the framework runs on a bare runner, before anything is installed.
import { ABROAD, CRAWL_PARTS, SCENARIOS, SCREEN_SPECS, TIER_RULES, TIERS, WALK, findingsSaid, isSharedE2eRig, layersFor, partFile, partsFor, roundPlan, targetedSpecs, tierOf } from "../../../scripts/qa/layers.mjs";
import { ALWAYS_ON, AREAS, FULL_ONLY, manifestProblems, outsideImporters } from "../../../scripts/qa/specs-by-area.mjs";
import { BASELINE, VERDICTS, applyBreak, typeCheckVerdict } from "../../../scripts/qa/breaks.mjs";

/**
 * THE TESTING FRAMEWORK IS HELD TO THE FILES ON DISK.
 *
 * `scripts/qa/layers.mjs` is the one list of what a round of testing is, which
 * tournaments it plays, and how much testing a changed file asks for. A list
 * like that goes stale in the direction nobody notices: a spec is renamed and
 * the layer that named it runs nothing; a scenario is added and never listed,
 * so no round plays it; the scoring engine is moved and its line under "core"
 * points at nothing, so a change to it is graded as "function in one area".
 * Each of those leaves every round green.
 *
 * So the list is compared with the repository here, on every push. Ajay,
 * 2026-10-13: "Keep it updated whenever we add any functionality and changes
 * in the app." This is the part of that which a machine can hold us to.
 */
const root = process.cwd();
const at = (p: string) => join(root, p);

describe("a round names things that exist", () => {
  it("CONTROL: the lists are found at all", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(11);
    expect(layersFor(1).length).toBeGreaterThanOrEqual(12);
    expect(SCREEN_SPECS.length).toBeGreaterThan(4);
  });

  it("every spec a layer names is a file", () => {
    for (const round of [1, 2, 3]) {
      for (const layer of layersFor(round)) {
        for (const spec of layer.specs ?? []) expect(existsSync(at(spec)), `${layer.key} names ${spec}, which is not there`).toBe(true);
      }
    }
    for (const spec of [...SCREEN_SPECS, ...WALK]) expect(existsSync(at(spec)), spec).toBe(true);
  });

  it("every scenario on disk is played, and every scenario played is on disk", () => {
    const onDisk = readdirSync(at("e2e/scenarios")).filter((f) => f.endsWith(".spec.ts")).map((f) => `e2e/scenarios/${f}`).sort();
    const listed = SCENARIOS.map((s: { file: string }) => s.file).sort();
    expect(listed, "a tournament in e2e/scenarios that no round plays, or one a round names that is gone").toEqual(onDisk);
  });

  it("every scenario runs the phases its own file has, and reads its own notes for trouble", () => {
    for (const s of SCENARIOS as Array<{ key: string; file: string; phases: string[]; flags: string }>) {
      const source = readSource(s.file);
      for (const phase of s.phases) {
        // Its phases are its own letter and a number (some files count them in a loop, so only the first is spelled out).
        expect(phase.startsWith(s.key.toUpperCase()), `${s.key} lists a phase called ${phase}`).toBe(true);
      }
      expect(s.phases.length, `${s.key} plays no phases`).toBeGreaterThan(1);
      // And the file itself starts where the list does.
      expect(source.includes(`"${s.phases[0]}"`), `${s.file} does not know a phase called ${s.phases[0]}`).toBe(true);
      // The flags are a pattern a phase's notes are read with: it has to compile, and it has to
      // include the three every scenario shares — a thrown page, a sideways scroll, a 5xx.
      expect(() => new RegExp(s.flags)).not.toThrow();
      expect(new RegExp(s.flags).test("page errors: 2")).toBe(true);
      expect(new RegExp(s.flags).test("sideways=14")).toBe(true);
      expect(new RegExp(s.flags).test("[500 → /entry")).toBe(true);
      expect(new RegExp(s.flags).test("page errors: 0, sideways=0")).toBe(false);
    }
  });

  it("the standing suite leaves the scenarios out unless a round asks for them", () => {
    const config = readSource("playwright.config.ts");
    expect(config).toMatch(/testIgnore:\s*process\.env\.E2E_SCENARIOS === "1" \? \[\] : \["\*\*\/scenarios\/\*\*"\]/);
  });

  it("every switch a layer sets is one the suite reads", () => {
    const readers = ["playwright.config.ts", "e2e/coverage.ts", "scripts/seed-club.mjs", "e2e/everything.spec.ts", "e2e/every-control.spec.ts", "e2e/every-action-vs-a-stranger.spec.ts"].map((f) => readSource(f)).join("\n");
    for (const round of [1, 2, 3]) {
      for (const layer of layersFor(round)) {
        for (const name of Object.keys(layer.env ?? {})) expect(readers.includes(`process.env.${name}`), `${layer.key} sets ${name}, which nothing reads`).toBe(true);
      }
    }
  });

  it("three rounds visit every country the framework names, and the seeded club can be put in each", () => {
    const seed = readSource("scripts/seed-club.mjs");
    const visited = new Set<string>();
    for (const trio of ABROAD as Array<Array<{ club: string }>>) for (const place of trio) visited.add(place.club);
    for (const club of visited) expect(seed).toMatch(new RegExp(`\\b${club}: \\{ city:`));
    expect(ABROAD.length).toBe(3);
    // And the round number really does change which are visited.
    const keys = (n: number) => layersFor(n).map((l: { key: string }) => l.key).filter((k: string) => k.startsWith("abroad-")).join(",");
    expect(new Set([keys(1), keys(2), keys(3)]).size).toBe(3);
    expect(keys(4)).toBe(keys(1));
  });
});

describe("the parts of a round add up to the round", () => {
  it("every layer is run by at least one part, and no part runs a layer that is not there", () => {
    for (const round of [1, 2, 3]) {
      const layers = layersFor(round).map((l: { key: string }) => l.key);
      const parts = partsFor(round) as Array<{ id: string; layer: string; args: string }>;
      expect([...new Set(parts.map((p) => p.layer))].sort()).toEqual([...layers].sort());
      expect(new Set(parts.map((p) => p.id)).size, "two parts share a name").toBe(parts.length);
    }
  });

  it("a layer cut by screen size is cut into all of its sizes, and by shard into all of its shards", () => {
    const parts = partsFor(1) as Array<{ id: string; layer: string; args: string }>;
    for (const layer of layersFor(1) as Array<{ key: string; kind?: string; specs: string[]; projects: string[] }>) {
      // Only a layer that runs every spec is cut; a scenario and a plain command are a part each.
      if (layer.kind === "scenarios" || layer.kind === "command" || layer.specs.length) continue;
      const sizes = layer.projects.length ? layer.projects : ["phone", "small-phone", "desktop"];
      const mine = parts.filter((p) => p.layer === layer.key);
      for (const size of sizes) {
        const forSize = mine.filter((p) => p.args.includes(`--projects=${size}`) && !p.args.includes(`--projects=${size}-`));
        expect(forSize.length, `${layer.key} has no part for ${size}`).toBeGreaterThan(0);
        // A share of the console crawl is a part of its own, beside the shards: `--crawl=2/4`.
        const crawlOf = (p: { args: string }) => (p.args.match(/--crawl=(\d+)\/(\d+)/) ?? []).slice(1).map(Number);
        const crawling = forSize.filter((p) => (crawlOf(p)[0] ?? 0) > 0);
        const rest = forSize.filter((p) => !crawling.includes(p));
        const shards = rest.map((p) => (p.args.match(/--shard=(\d+)\/(\d+)/) ?? []).slice(1).map(Number));
        if (shards.some((s) => s.length)) {
          const of = shards[0][1];
          expect(shards.map((s) => s[0]).sort()).toEqual(Array.from({ length: of }, (_, i) => i + 1));
          expect(shards.every((s) => s[1] === of)).toBe(true);
        }
        if (crawling.length) {
          // Every share is there once, they agree how many there are, and each runs nothing but the crawl...
          const of = crawlOf(crawling[0])[1];
          expect(of, `${layer.key} ${size}`).toBe(CRAWL_PARTS);
          expect(crawling.map((p) => crawlOf(p)[0]).sort()).toEqual(Array.from({ length: of }, (_, i) => i + 1));
          expect(crawling.every((p) => crawlOf(p)[1] === of && !p.args.includes("--shard="))).toBe(true);
          // ...and every other part of that size leaves the crawl to them, or it would be run twice — or, with
          // the flag forgotten on one shard, by a part that takes an hour again.
          expect(rest.length).toBeGreaterThan(0);
          expect(rest.every((p) => p.args.includes(`--crawl=0/${of}`)), `${layer.key} ${size}: a part beside the crawl's does not skip it`).toBe(true);
        } else {
          expect(rest.some((p) => p.args.includes("--crawl=")), `${layer.key} ${size} skips a crawl nobody runs`).toBe(false);
        }
      }
    }
  });

  it("a layer that runs a list of specs is one part, or every share of it once", () => {
    // Chrome as installed, an iPad, an Android tablet, Safari: each was one machine for
    // twenty to thirty minutes, and is cut by `--shard` (SHARDS in layers.mjs). A share
    // left out is a third of an iPad nobody looked at, under a round that reads clean.
    const parts = partsFor(1) as Array<{ id: string; layer: string; args: string }>;
    let cut = 0;
    for (const layer of layersFor(1) as Array<{ key: string; kind?: string; specs: string[] }>) {
      if (layer.kind === "scenarios" || layer.kind === "command" || layer.specs.length === 0) continue;
      const mine = parts.filter((p) => p.layer === layer.key);
      const shards = mine.map((p) => (p.args.match(/--shard=(\d+)\/(\d+)/) ?? []).slice(1).map(Number));
      if (mine.length === 1) {
        expect(mine[0].args, `${layer.key} is one part and is told to run a share of itself`).toBe(`--only=${layer.key}`);
        continue;
      }
      cut += 1;
      const of = shards[0][1];
      expect(of, layer.key).toBe(mine.length);
      expect(shards.map((s) => s[0]).sort((a, b) => a - b), layer.key).toEqual(Array.from({ length: of }, (_, i) => i + 1));
      expect(shards.every((s) => s[1] === of), layer.key).toBe(true);
      expect(mine.every((p) => p.args.startsWith(`--only=${layer.key} --shard=`)), layer.key).toBe(true);
    }
    // CONTROL: some layer of this kind really is cut, or the check above looked at nothing.
    expect(cut).toBeGreaterThanOrEqual(3);
  });

  it("every scenario is a part", () => {
    const parts = partsFor(1) as Array<{ id: string; args: string }>;
    for (const s of SCENARIOS as Array<{ key: string }>) {
      expect(parts.filter((p) => p.args === `--only=scenarios --scenario=${s.key}`).length, `scenario ${s.key}`).toBe(1);
    }
  });
});

/**
 * WHAT A PART FOUND CAN BE READ AFTERWARDS (2026-10-21). The three shares of the text-box crawl each
 * failed on GitHub, and only one share's findings were read: each share's log was
 * `.qa/rounds/<tag>/text-boxes.log` — one name for three files — and the verdict carried one line per
 * failed share and none of what it found.
 */
describe("what a part found can be read afterwards", () => {
  it("no two parts of a round name their own files alike", () => {
    for (const round of [1, 2, 3]) {
      const parts = partsFor(round) as Array<{ id: string; layer: string }>;
      const names = parts.map((p) => partFile(p.layer, p.id));
      expect(new Set(names).size, "two parts write a log of the same name").toBe(parts.length);
      // CONTROL: the three shares of the text-box crawl are three parts, named three ways.
      const text = parts.filter((p) => p.layer === "text-boxes").map((p) => partFile(p.layer, p.id));
      expect(text.length).toBe(3);
      expect(new Set(text).size).toBe(3);
    }
    // A round run on one machine names no part, and its files are the layer's, as they always were.
    expect(partFile("text-boxes", "")).toBe("text-boxes");
  });

  it("the round writes its log, what it keeps, and a part's summary under the part's name", () => {
    const round = readSource("scripts/qa/round.mjs");
    const merge = readSource("scripts/qa/merge.mjs");
    // Every log a layer writes goes through `partFile`; none is named by the layer alone.
    expect(round).not.toMatch(/join\(OUT, `\$\{layer\.key\}\.log`\)/);
    expect(round.match(/join\(OUT, `\$\{partFile\(layer\.key, PART\)\}\.log`\)/g)?.length, "the command and the browser layers").toBe(2);
    expect(round).toMatch(/cpSync\(layer\.keeps, join\(OUT, `\$\{partFile\(layer\.key, PART\)\}-kept`\)/);
    expect(merge).toMatch(/const own = onlyAPart && first\.id \? `-\$\{first\.id\}` : ""/);
    expect(merge).toMatch(/`summary\$\{own\}\.md`/);
    // And each machine's folder is handed on as an artifact named for that machine's part.
    const workflow = readVerbatim(".github/workflows/round.yml");
    expect(workflow).toMatch(/name: part-\$\{\{ matrix\.part\.id \}\}\r?\n\s+path: \|\r?\n\s+\.qa\/rounds\/\$\{\{ needs\.plan\.outputs\.tag \}\}\//);
  });

  it("a layer whose spec writes a ledger keeps the folder that spec writes", () => {
    const text = (layersFor(1) as Array<{ key: string; keeps?: string; specs: string[] }>).find((l) => l.key === "text-boxes");
    expect(text?.keeps, "the text-box crawl's ledger is not kept with its part").toBe(".e2e/every-text-box");
    const spec = readSource("e2e/every-text-box.spec.ts");
    const [dir, sub] = text!.keeps!.split("/");
    expect(spec).toContain(`join(process.cwd(), "${dir}", "${sub}")`);
    // A kept folder is one the repository does not track, or a round would commit a ledger.
    expect(readVerbatim(".gitignore")).toMatch(new RegExp(`^/${dir.replace(".", "\\.")}\\s*$`, "m"));
  });

  it("every finding a share prints reaches the verdict, and nothing else that it prints does", () => {
    const log = [
      "[every-text-box] control: swallowed press → silent; refusal far above → refused out of view; server 500 → error page",
      "[every-text-box] share 3/3: 27 boxes found (drawn on 67 rows), 21 tried, 159 tries: {}; 2 findings; 17 min",
      "[every-text-box]   skipped · /stages · Find a course — allowance: it looks things up elsewhere",
      "[every-text-box]   locked on every tournament, never saved · /stages · Round name",
      "[every-text-box]   REFUSED OUT OF VIEW · champs /prizes · \"Amount for Best gross\" (figure) ← bad: letters \"-1\" · 223px",
      "[every-text-box]   LOST · captains /registration · \"Home club\" (words) ← good · a row was added without it",
      "  1) [desktop] › e2e/every-text-box.spec.ts:980:3 › every text box, share 3 of 3",
    ].join("\r\n");
    expect(findingsSaid(log)).toEqual([
      "REFUSED OUT OF VIEW · champs /prizes · \"Amount for Best gross\" (figure) ← bad: letters \"-1\" · 223px",
      "LOST · captains /registration · \"Home club\" (words) ← good · a row was added without it",
    ]);
    // The spec prints them that way, and the verdict lists each one beside the share that failed.
    expect(readSource("e2e/every-text-box.spec.ts")).toContain("console.log(tally.findings.map((f) => `[every-text-box]   ${f}`).join(\"\\n\"));");
    expect(readSource("scripts/qa/round.mjs")).toMatch(/details: findingsSaid\(text\)/);
    expect(readSource("scripts/qa/merge.mjs")).toMatch(/for \(const d of r\.details\) findings\.push\(`\$\{r\.key\}: \$\{d\}`\)/);
  });
});

describe("how much testing a changed file asks for", () => {
  it("grades by what a file is, with the safe answer for a file nothing names", () => {
    expect(tierOf("docs/testing.md")).toBe("words");
    expect(tierOf("src/lib/guide-steps.ts")).toBe("words");
    expect(tierOf("src/lib/guide/redesign/index.ts")).toBe("words");
    expect(tierOf("src/app/page.tsx")).toBe("landing");
    expect(tierOf("src/lib/landing/home-styles.ts")).toBe("landing");
    expect(tierOf("e2e/members.spec.ts")).toBe("tests");
    expect(tierOf("src/lib/__tests__/matrix.test.ts")).toBe("tests");
    expect(tierOf("src/components/RosterClient.tsx")).toBe("function");
    expect(tierOf("src/lib/domain/handicap-label.ts")).toBe("function");
    // What every screen stands on, and the arithmetic.
    expect(tierOf("prisma/schema.prisma")).toBe("core");
    expect(tierOf("prisma/migrations/20260101000000_x/migration.sql")).toBe("core");
    expect(tierOf("src/app/globals.css")).toBe("core");
    expect(tierOf("src/lib/domain/stroke.ts")).toBe("core");
    expect(tierOf("src/lib/domain/money.ts")).toBe("core");
    expect(tierOf("src/lib/auth.ts")).toBe("core");
    // Which side is in a round and when it began (scoreWrite, the Best Ball allowance's start): it said ONE round.
    expect(tierOf("src/lib/services/side-in-round.ts")).toBe("core");
    // Who plays whom: regrouping moves players between groups.
    expect(tierOf("src/lib/services/regroup.ts")).toBe("core");
    expect(tierOf("package.json")).toBe("core");
    // A test beside the code it tests is a test, even in a core folder.
    expect(tierOf("src/lib/domain/__tests__/stroke.test.ts")).toBe("tests");
    // Nothing names these: core, which is the safe mistake.
    expect(tierOf("some-new-top-level-file.ts")).toBe("core");
    expect(tierOf("infra/anything.tf")).toBe("core");
    // Windows separators are the same path.
    expect(tierOf("src\\lib\\domain\\stroke.ts")).toBe("core");
  });

  it("the mutation configs are tooling, with the app's own configs as the control", () => {
    expect(tierOf("vitest.mutation.config.ts")).toBe("tests");
    expect(tierOf("stryker.config.mjs")).toBe("tests");
    expect(tierOf("vitest.config.ts")).toBe("tests");
    expect(tierOf("next.config.mjs")).toBe("core");
  });

  it("the shared e2e fixture earns a round, and the expenses service is money (three rounds)", () => {
    for (const path of ["e2e/fixture.mjs", "e2e/cup-fixture.mjs", "e2e/global-setup.ts"]) {
      expect(isSharedE2eRig(path), path).toBe(true);
      expect(roundPlan([path]).rounds, path).toBe(1);
    }
    // Controls: a spec and a data file ask none.
    expect(isSharedE2eRig("e2e/members.spec.ts")).toBe(false);
    expect(isSharedE2eRig("e2e/quarantine.json")).toBe(false);
    const money = roundPlan(["src/lib/services/expenses.ts"]);
    expect([money.tier, money.rounds, money.countries]).toEqual(["core", 3, "all"]);
    expect(money.arithmetic).toEqual(["src/lib/services/expenses.ts"]);
    for (const path of ["src/lib/domain/contests.ts", "src/lib/services/points-standings.ts"]) {
      const plan = roundPlan([path]);
      expect([plan.tier, plan.rounds, plan.arithmetic], path).toEqual(["core", 3, [path]]);
    }
    // Control: the contests ACTION is a press, not arithmetic, and stays function.
    expect(tierOf("src/app/actions/contests.ts")).toBe("function");
    // Controls: an unnamed service stays function (one round), and auth stays core with one.
    expect(tierOf("src/lib/services/roster.ts")).toBe("function");
    expect(roundPlan(["src/lib/auth.ts"]).rounds).toBe(1);
  });

  it("a developer-only diagnostic is tooling, so it needs no round", () => {
    expect(tierOf("scripts/prisma-client-check.mjs")).toBe("tests");
    expect(tierOf("scripts/prisma-client-check.mjs")).not.toBe("function");
    expect(tierOf("scripts/mutation.mjs")).toBe("tests");
    // Its neighbours in the same list stay where they are.
    expect(tierOf("scripts/seed-club.mjs")).toBe("tests");
    // A script the app runs is still function, not tooling.
    expect(tierOf("scripts/build-checked.mjs")).not.toBe("tests");
  });

  it("every file named as core, by its own name, is there — a rename cannot quietly demote it", () => {
    const gone: string[] = [];
    for (const [tier, patterns] of TIER_RULES as Array<[string, string[]]>) {
      for (const pattern of patterns) {
        if (pattern.endsWith("/") || pattern.includes("*")) {
          const dir = pattern.includes("*") ? pattern.slice(0, pattern.lastIndexOf("/") + 1) : pattern;
          if (!existsSync(at(dir))) gone.push(`${tier}: ${pattern}`);
        } else if (!existsSync(at(pattern))) gone.push(`${tier}: ${pattern}`);
      }
    }
    expect(gone, "TIER_RULES names a path that is not in the repository").toEqual([]);
  });

  it("every tier a rule can give says what it needs", () => {
    for (const [tier] of TIER_RULES as Array<[string, string[]]>) {
      expect((TIERS as Record<string, { needs: string }>)[tier]?.needs, tier).toBeTruthy();
    }
    // More risk never asks for less.
    expect(TIERS.core.rank).toBeGreaterThan(TIERS.function.rank);
    expect(TIERS.function.rank).toBeGreaterThan(TIERS.landing.rank);
    expect(TIERS.landing.rank).toBeGreaterThan(TIERS.tests.rank);
  });

  it("the guide to all this names the commands that exist", () => {
    const guide = readVerbatim("docs/testing.md");
    const scripts = JSON.parse(readVerbatim("package.json")).scripts as Record<string, string>;
    for (const name of ["qa:changed", "qa:round", "qa:status"]) {
      expect(scripts[name], `package.json has no ${name}`).toBeTruthy();
      expect(existsSync(at(scripts[name].replace("node ", ""))), `${name} runs a file that is not there`).toBe(true);
      expect(guide).toContain(`npm run ${name}`);
    }
    expect(existsSync(at(".github/workflows/round.yml"))).toBe(true);
  });
});

/**
 * THE LIST OF ACTIONS NOTHING PERFORMS IS THERE, AND IS ABOUT THIS APP.
 *
 * `merge.mjs` fails a round when an action arrives that no screen test calls and
 * the list does not already admit to. From the day that was written to
 * 2026-10-13 the list did not exist, the check was skipped without a word, and
 * three documents said it ran. So the file is held here, on every push:
 * present, and every name on it an action the app still exports — a list that
 * names what was deleted or renamed is a list nobody is keeping.
 */
describe("the list of actions no screen test performs", () => {
  const path = "scripts/qa/reach-baseline.json";
  const list = () => JSON.parse(readVerbatim(path)) as { measuredOn: string; neverCalled: Record<string, string[]> };

  it("exists, and says what it was measured on", () => {
    expect(existsSync(at(path)), `${path} is missing: no round can check for an action nothing performs`).toBe(true);
    expect(list().measuredOn.length).toBeGreaterThan(10);
    expect(Object.keys(list().neverCalled).length).toBeGreaterThan(0);
  });

  it("names only actions the app still exports", () => {
    const gone: string[] = [];
    for (const [listed, names] of Object.entries(list().neverCalled)) {
      // As a round on GitHub names it: `app/actions/x.ts`, which is `src/app/actions/x.ts` here.
      const file = existsSync(at(listed)) ? listed : `src/${listed}`;
      if (!existsSync(at(file))) {
        gone.push(`${listed} (the file)`);
        continue;
      }
      const source = readSource(file);
      for (const name of names) {
        if (!source.includes(`export async function ${name}(`) && !source.includes(`export const ${name} =`)) gone.push(`${file}: ${name}`);
      }
    }
    expect(gone, "the list names actions that are no longer there — take them off").toEqual([]);
  });

  it("holds no name twice, and no file with nothing in it", () => {
    for (const [file, names] of Object.entries(list().neverCalled)) {
      expect(names.length, `${file} is listed with nothing under it`).toBeGreaterThan(0);
      expect(new Set(names).size, `${file} lists a name twice`).toBe(names.length);
    }
  });

  it("is what the round's verdict reads, and a missing one is a finding there", () => {
    const merge = readSource("scripts/qa/merge.mjs");
    expect(merge).toContain(`join("scripts", "qa", "reach-baseline.json")`);
    expect(merge).toContain("baselineMissing");
  });
});

/**
 * PROVING A TEST BY BREAKING THE APP (`scripts/qa/breaks.mjs`, `breaks.yml`).
 *
 * The one thing this tool must never do is report a break as tried when it was
 * not. A replace that silently matched nothing leaves every test green, which
 * reads exactly like "the tests cannot catch this" — the result that gets a
 * good test weakened. It happened three times in one day by hand (CLAUDE.md,
 * "A `node -e` string replace on a checked-out file usually does nothing").
 */
describe("a deliberate break is applied exactly, or is said not to have been", () => {
  const one = { what: "w", file: "f.ts", from: "return a + b;", to: "return a - b;" };

  it("changes the one line it names and nothing else", () => {
    const out = applyBreak("const x = 1;\n  return a + b;\nconst y = 2;\n", one);
    expect(out.text).toBe("const x = 1;\n  return a - b;\nconst y = 2;\n");
    expect(out.seen).toBe(1);
  });

  it("keeps a checked-out file's line endings, and finds a line written with \\n across them", () => {
    const twoLines = { ...one, from: "const x = 1;\n  return a + b;", to: "const x = 1;\n  return a - b;" };
    const out = applyBreak("const x = 1;\r\n  return a + b;\r\nconst y = 2;\r\n", twoLines);
    expect(out.text).toBe("const x = 1;\r\n  return a - b;\r\nconst y = 2;\r\n");
  });

  it("refuses a line that is not there, and one that is there twice", () => {
    expect(applyBreak("nothing like it\n", one)).toEqual({ text: null, seen: 0 });
    expect(applyBreak("return a + b;\nreturn a + b;\n", one)).toEqual({ text: null, seen: 2 });
  });

  it("takes the nth of several when the list says which", () => {
    const text = "return a + b;\nother\nreturn a + b;\n";
    expect(applyBreak(text, { ...one, nth: 2 }).text).toBe("return a + b;\nother\nreturn a - b;\n");
    expect(applyBreak(text, { ...one, nth: 1 }).text).toBe("return a - b;\nother\nreturn a + b;\n");
    expect(applyBreak(text, { ...one, nth: 3 }).text).toBeNull();
  });

  it("makes every edit of a break that needs more than one, or none of them", () => {
    const both = { ...one, also: [{ from: "const y = 2;", to: "const y = 3;" }] };
    expect(applyBreak("const x = 1;\r\nreturn a + b;\r\nconst y = 2;\r\n", both).text).toBe("const x = 1;\r\nreturn a - b;\r\nconst y = 3;\r\n");
    // The second edit missing is the whole break not applied — not half of it reported as a break.
    expect(applyBreak("return a + b;\nconst z = 2;\n", both)).toEqual({ text: null, seen: 0 });
    expect(applyBreak("const y = 2;\n", both)).toEqual({ text: null, seen: 0 });
  });

  it("only a test going red counts as caught, and the three ways of proving nothing have their own words", () => {
    expect(VERDICTS).toEqual(["CAUGHT", "NOT CAUGHT", "NOT APPLIED", "DOES NOT COMPILE", "DID NOT RUN"]);
    const script = readSource("scripts/qa/breaks.mjs");
    // The job is green on CAUGHT and on nothing else.
    expect(script).toContain('process.exit(result.verdict === "CAUGHT" ? 0 : 1);');
    // A browser run that never ran a test is not a failure of a test.
    expect(script).toMatch(/if \(!ran\) \{\s*result\.verdict = "DID NOT RUN";/);
    // The same for a machine that takes several, and its verdict: breaks-in-batches.test.ts.
    expect(script).toContain('results.every((r) => r.verdict === "CAUGHT") ? 0 : 1;');
  });

  it("a type checker that ran out of memory is the machine, never a break that does not compile", () => {
    // 2026-12-13: two good breaks of seven were called DOES NOT COMPILE with no type error beside them.
    expect(typeCheckVerdict("src/a.ts(3,1): error TS2322: Type 'x' is not assignable.\n")).toEqual({
      verdict: "DOES NOT COMPILE",
      detail: "src/a.ts(3,1): error TS2322: Type 'x' is not assignable.",
    });
    const died = typeCheckVerdict("\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n 1: 0xb0\n");
    expect(died.verdict).toBe("DID NOT RUN");
    expect(died.detail).toContain("heap limit");
    expect(typeCheckVerdict("").verdict).toBe("DID NOT RUN");
    expect(readVerbatim(".github/workflows/breaks.yml")).toMatch(/^ {2}NODE_OPTIONS: --max-old-space-size=6144$/m);
  });

  it("no break counts as caught unless the same tests pass with nothing broken", () => {
    // The first browser list this tool was given: the fix under test was wrong, the test failed
    // on its own, and a break that undid the fix came back CAUGHT. A test that is already red
    // catches everything.
    expect(BASELINE).toEqual(["PASSES UNBROKEN", "FAILS UNBROKEN"]);
    const script = readSource("scripts/qa/breaks.mjs");
    expect(script).toContain('const sound = base?.verdict === "PASSES UNBROKEN";');
    expect(script).toContain('const caught = sound ? results.filter((r) => r.verdict === "CAUGHT").length : 0;');
    expect(script).toContain("ok: sound && total > 0 && caught === total && missing === 0 && problems.length === 0");
    const flow = readVerbatim(".github/workflows/breaks.yml");
    expect(flow).toContain("node scripts/qa/breaks.mjs --baseline qa-breaks.json");
    expect(flow).toContain("needs: [plan, baseline, break]");
  });

  it("the workflow runs every batch of the list, and the every-push checks leave its branches alone", () => {
    const flow = readVerbatim(".github/workflows/breaks.yml");
    expect(flow).toContain('branches: ["breaks/**"]');
    expect(flow).toContain("node scripts/qa/breaks.mjs --plan qa-breaks.json");
    expect(flow).toContain("batch: ${{ fromJson(needs.plan.outputs.batches) }}");
    expect(flow).toContain("node scripts/qa/breaks.mjs --run-batch=${{ matrix.batch.batch }} qa-breaks.json");
    // The verdict counts BREAKS against the list, never jobs.
    expect(flow).toContain('echo "count=$(node scripts/qa/breaks.mjs --plan --count qa-breaks.json)"');
    expect(flow).toContain("node scripts/qa/breaks.mjs --verdict results qa-breaks.json --expect=${{ needs.plan.outputs.count }}");
    expect(flow).toContain("fail-fast: false");
    // ci.yml's push trigger names `main` alone, so a breaks (or round) branch never runs it.
    const ci = readVerbatim(".github/workflows/ci.yml");
    const pushBranches = ci.match(/\bpush:\s*\n\s*branches:\s*(\[[^\]]*\])/)?.[1];
    expect(pushBranches, "ci.yml's push trigger lists no branches").toBe('["main"]');
  });
});

/**
 * THE TARGETED-ROUND MANIFEST IS HELD TO THE DISK (scripts/qa/specs-by-area.mjs, 2026-11-01).
 *
 * A targeted round runs an area's specs instead of every spec, so a spec the manifest forgets is a
 * spec a targeted round never runs — quietly. Every spec on disk must be in an area, in ALWAYS_ON or
 * in FULL_ONLY; every path and spec it names must exist; and an area whose specs read days, times or
 * zones must visit all six countries. `manifestProblems` is pure, so the controls hand it a fault.
 */
describe("the targeted-round manifest is held to the files on disk", () => {
  const manifest = { areas: AREAS, alwaysOn: ALWAYS_ON, fullOnly: FULL_ONLY };
  const specsOnDisk = () => readdirSync(at("e2e")).filter((f) => f.endsWith(".spec.ts")).map((f) => `e2e/${f}`);
  const exists = (p: string) => existsSync(at(p));
  const source = (p: string) => readSource(p);

  it("is sound: every spec placed, every path and spec there, every date-reading area all six countries", () => {
    expect(Object.keys(AREAS).length).toBeGreaterThanOrEqual(8);
    expect(specsOnDisk().length).toBeGreaterThan(100);
    expect(manifestProblems(manifest, specsOnDisk(), exists, source)).toEqual([]);
  });

  it("CONTROL: it fails when a spec is missing — from the manifest, or from the disk", () => {
    // A spec on disk that nothing places (taken out of FULL_ONLY)…
    const forgotten = FULL_ONLY[0];
    const without = { ...manifest, fullOnly: FULL_ONLY.slice(1) };
    expect(manifestProblems(without, specsOnDisk(), exists, source).join("\n")).toContain(`${forgotten} is in no area`);
    // …and a spec an area lists that is not on disk (renamed or deleted).
    const gone = { ...manifest, areas: { ...AREAS, bracket: { ...AREAS.bracket, specs: [...AREAS.bracket.specs, "e2e/zz-renamed-away.spec.ts"] } } };
    expect(manifestProblems(gone, specsOnDisk(), exists, source).join("\n")).toContain("e2e/zz-renamed-away.spec.ts, which is not there");
    // …and an area path that is gone.
    const moved = { ...manifest, areas: { ...AREAS, guide: { ...AREAS.guide, paths: ["src/components/ZzMovedAway.tsx"] } } };
    expect(manifestProblems(moved, specsOnDisk(), exists, source).join("\n")).toContain("ZzMovedAway.tsx, which is not there");
  });

  /** Every source file in src/ (not tests) and who imports it — `from "…"` and `import("…")`, `@/` and relative. */
  function importGraph() {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(at(dir))) {
        const path = `${dir}/${name}`;
        if (statSync(at(path)).isDirectory()) {
          if (name !== "__tests__") walk(path);
        } else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.test\./.test(name)) files.push(path);
      }
    };
    walk("src");
    const known = new Set(files);
    const resolve = (from: string, spec: string) => {
      let base: string;
      if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
      else if (spec.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(from), spec));
      else return null;
      return [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}/index.ts`, `${base}/index.tsx`].find((c) => known.has(c)) ?? null;
    };
    const importers = new Map<string, Set<string>>();
    for (const f of files) {
      for (const m of readVerbatim(f).matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
        const target = resolve(f, m[1]);
        if (!target) continue;
        if (!importers.has(target)) importers.set(target, new Set());
        importers.get(target)!.add(f);
      }
    }
    return { files, importers };
  }

  it("every file an area lists is imported by nothing outside that area — swept over the WHOLE manifest", () => {
    const { files, importers } = importGraph();
    // CONTROL that the graph is real: a file known to be shared is seen with its importers.
    expect([...(importers.get("src/components/BracketClient.tsx") ?? [])]).toContain("src/app/(app)/leaderboard/default-board.tsx");
    expect(outsideImporters(AREAS, files, importers)).toEqual([]);
  });

  it("CONTROL: an import from outside an area is found", () => {
    const { files, importers } = importGraph();
    const withShared = { ...AREAS, bracket: { ...AREAS.bracket, paths: [...AREAS.bracket.paths, "src/components/BracketClient.tsx"] } };
    expect(outsideImporters(withShared, files, importers).join("\n")).toContain("bracket: src/components/BracketClient.tsx ← src/app/(app)/leaderboard/default-board.tsx");
    // And on a graph made by hand: one importer outside, one inside.
    const fake = new Map([["src/x/a.ts", new Set(["src/x/b.ts", "src/y/c.ts"])]]);
    expect(outsideImporters({ zz: { paths: ["src/x/"] } }, ["src/x/a.ts", "src/x/b.ts", "src/y/c.ts"], fake)).toEqual(["zz: src/x/a.ts ← src/y/c.ts"]);
  });

  it("CONTROL: an area whose spec reads dates but says it does not is refused", () => {
    const wrong = { ...manifest, areas: { ...AREAS, rounds: { ...AREAS.rounds, dateSensitive: false } } };
    expect(manifestProblems(wrong, specsOnDisk(), exists, source).join("\n")).toMatch(/rounds-and-formats\.spec\.ts, which reads days/);
  });

  it("every area's scenarios are scenarios, and its source paths are function in one area — never core", () => {
    const keys = SCENARIOS.map((s: { key: string }) => s.key);
    for (const [key, a] of Object.entries(AREAS) as Array<[string, { paths: string[]; scenarios: string[] }]>) {
      for (const s of a.scenarios) expect(keys, `${key} plays scenario ${s}`).toContain(s);
      for (const p of a.paths) expect(tierOf(p.endsWith("/") ? `${p}x.tsx` : p), `${key}: ${p}`).toBe("function");
    }
  });

  it("a targeted round's parts run the area's specs and the always-on set, at every size the full round does", () => {
    const parts = partsFor(1, { schedule: "pr", target: "bracket", crawl: true }) as Array<{ id: string; layer: string; args: string }>;
    const layers = layersFor(1, { schedule: "pr", target: "bracket" }) as Array<{ key: string; specs: string[]; targeted?: string }>;
    const suite = layers.find((l) => l.key === "suite")!;
    expect(suite.specs).toEqual(targetedSpecs("bracket"));
    for (const s of [...AREAS.bracket.specs, ...ALWAYS_ON]) expect(suite.specs).toContain(s);
    // Every size of every whole-suite layer is a part; the crawl keeps its shares.
    for (const size of ["phone", "small-phone", "desktop"]) expect(parts.some((p) => p.layer === "suite" && p.args.includes(`--projects=${size}`))).toBe(true);
    expect(parts.filter((p) => /--crawl=[1-9]/.test(p.args)).length).toBe(CRAWL_PARTS);
    expect(parts.filter((p) => p.layer === "text-boxes").length).toBe(3);
    // The scenarios are the area's own.
    expect(parts.filter((p) => p.layer === "scenarios").map((p) => p.id)).toEqual(["scenario-e"]);
    // The layers that run a fixed list are kept as they are in a full pr round.
    const full = layersFor(1, { schedule: "pr" }) as Array<{ key: string; specs: string[] }>;
    for (const key of ["elsewhere", "us-club", "safari", "text-boxes"]) expect(layers.find((l) => l.key === key)?.specs, key).toEqual(full.find((l) => l.key === key)?.specs);
  });
});

describe("B170: a tests-only change asks a round only for the shared e2e rig", () => {
  it("the shared rig earns ONE full round, three countries, no nightly", () => {
    for (const path of ["e2e/overflow.ts", "e2e/console/event.ts", "e2e/scenarios/b-better-ball.spec.ts", "playwright.config.ts"]) {
      expect(isSharedE2eRig(path), path).toBe(true);
      const plan = roundPlan([path]);
      expect(plan.rounds, path).toBe(1);
      expect(plan.tier, path).toBe("tests");
    }
    const plan = roundPlan(["e2e/overflow.ts"]);
    expect(plan.countries).toBe("trio");
    expect(plan.nightly).toBe(false);
    expect(plan.target).toBeNull();
    expect(plan.fullBecause).toContain("e2e/overflow.ts");
  });

  it("CONTROLS: a spec, a unit test, the workflows, scripts/qa, JSON and docs ask no round", () => {
    for (const path of ["e2e/members.spec.ts", "src/lib/__tests__/matrix.test.ts", ".github/workflows/ci.yml", "scripts/qa/deploy-gate.mjs", "e2e/quarantine.json", "docs/testing.md"]) {
      expect(isSharedE2eRig(path), path).toBe(false);
      expect(roundPlan([path]).rounds, path).toBe(0);
    }
  });

  it("mixed: a rig file with words is one round; with a function file the function plan stands", () => {
    expect(roundPlan(["e2e/overflow.ts", "docs/testing.md"]).rounds).toBe(1);
    const mixed = roundPlan(["e2e/overflow.ts", "src/components/SectionFold.tsx"]);
    expect(mixed.tier).toBe("function");
    expect(mixed.rounds).toBe(1);
    expect(mixed.nightly).toBe(true);
    expect(mixed.target).toBeNull();
  });
});
