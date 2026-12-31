import { describe, it, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
// Plain JavaScript on purpose: the pipeline runs on a bare runner.
import { partsFor } from "../../../scripts/qa/layers.mjs";
import { ARITHMETIC_CORE, MUTATION_PARTS, floorCount, partLine, piecesOf } from "../../../scripts/qa/mutation-ratchet.mjs";
import { readVerbatim } from "./source";

/**
 * THE TWO NEW GUARANTEES, RUN (2026-11-12), not read as text:
 *
 *  - the round's verdict (scripts/qa/merge.mjs) is only CLEAN when the database suite's own job said
 *    `success`; a missing result is not a pass, a cancelled job is the machine's (INCOMPLETE, re-run) and a
 *    failed or skipped one is NOT CLEAN;
 *  - the mutation ratchet's parts are added up and judged once in that verdict: a module two under its floor is a
 *    finding, and a night with a part that did not report, or reported no count, is INCOMPLETE and never clean
 *    (23 Dec 2026);
 *  - a planned part whose machine stopped before its tests began makes the round INCOMPLETE, which the waiter re-runs a
 *    set number of times; a layer left out on purpose, and a part whose tests began and failed, do not (24 Dec 2026);
 *  - a CI shard (scripts/ci/check-prebuilt.mjs) refuses a bundle that is missing or of another commit.
 */
const ROOT = resolve(__dirname, "../../..");
const TAGS: string[] = [];

function merge(tagSuffix: string, audit: string | null, extra: string[] = ["--expect-parts"]) {
  const tag = `zz-pipeline-speed-${tagSuffix}`;
  TAGS.push(tag);
  const args = ["scripts/qa/merge.mjs", tag, "--schedule=pr", "--round=1", "--countries=trio", ...extra];
  if (audit !== null) args.push(`--audit=${audit}`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
  const file = join(ROOT, ".qa", "rounds", tag, "verdict.json");
  const verdict = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")).verdict as string) : "";
  return { status: r.status, verdict, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

afterAll(() => {
  for (const tag of TAGS) rmSync(join(ROOT, ".qa", "rounds", tag), { recursive: true, force: true });
});

describe("the round's verdict binds to the database suite's result", () => {
  it("a failed or skipped suite is NOT CLEAN", () => {
    for (const result of ["failure", "skipped"]) {
      const r = merge(`audit-${result}`, result);
      expect(r.verdict, `audit ${result}: ${r.out.slice(0, 300)}`).toBe("NOT CLEAN");
      expect(r.status).not.toBe(0);
    }
  });

  it("an absent result is NOT CLEAN in a real round, not a pass", () => {
    const r = merge("audit-absent", null);
    expect(r.verdict).toBe("NOT CLEAN");
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("database suite");
  });

  it("a cancelled suite (a lost runner) is INCOMPLETE, so the waiter re-runs it, and is not NOT CLEAN", () => {
    const r = merge("audit-cancelled", "cancelled");
    expect(r.verdict).toBe("INCOMPLETE — re-run");
  });

  it("control: a round whose suite said success is not marked down for it", () => {
    const r = merge("audit-success", "success");
    expect(r.out).not.toContain("database suite: its job");
    expect(r.out).not.toContain("no result was given");
  });
});

/**
 * A nightly whose every part is in and clean, written as the parts write themselves: the core's modules are exactly
 * at their floors in mutation-baseline.json. Each test takes one thing away.
 */
describe("the parts of a night, in the round's verdict", () => {
  const PLAN = { schedule: "nightly", countries: "all", crawl: true, target: null };
  const PER_PIECE = 200;
  const floors = JSON.parse(readFileSync(join(ROOT, "mutation-baseline.json"), "utf8")).modules as Record<string, number>;
  const planned = partsFor(1, { schedule: "nightly", countries: "all" }) as { id: string; layer: string }[];
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  /** What each piece caught, its module exactly at its floor on the whole count, less `under` of `fallen`. */
  function counts(fallen = "", under = 0): Record<string, [number, number]> {
    const out: Record<string, [number, number]> = {};
    for (const file of ARITHMETIC_CORE as string[]) {
      const pieces = piecesOf(file) as string[];
      let left = floorCount(floors[file], PER_PIECE * pieces.length) - (file === fallen ? under : 0);
      for (const piece of pieces) {
        const here = Math.min(PER_PIECE, left);
        out[piece] = [here, PER_PIECE - here];
        left -= here;
      }
    }
    return out;
  }

  type Night = { fallen?: string; under?: number; lost?: string; says?: string; status?: object; leftOut?: string };
  function night(suffix: string, { fallen, under, lost, says, status, leftOut }: Night = {}) {
    const dir = mkdtempSync(join(tmpdir(), "zz-mutation-night-"));
    dirs.push(dir);
    const all = counts(fallen, under);
    const files: string[] = [];
    for (const p of planned) {
      const holds = (MUTATION_PARTS as { name: string; holds: string[] }[]).find((m) => p.id === `mutation-${m.name}`)?.holds;
      if (p.id === lost && says === undefined) {
        if (status) writeFileSync(join(dir, "job-status.json"), JSON.stringify({ id: p.id, ...status }));
        continue;
      }
      const line = holds ? partLine(p.id.slice("mutation-".length), Object.fromEntries(holds.map((piece) => [piece, all[piece]])), 40) : "";
      const said = p.id === lost ? [says] : line ? [line] : [];
      const layer = p.id === leftOut ? { key: p.layer, ran: false, why: "left out of this run" } : { key: p.layer, ran: true, exit: 0, passed: 1, failed: 0, failures: [], flaky: 0, didNotRun: 0, hydration: 0, said, empty: false, minutes: 40, unit: "checks", partial: p.id };
      const file = join(dir, `${p.id}.json`);
      writeFileSync(file, JSON.stringify({ tag: "zz", id: p.id, round: 1, plan: PLAN, commit: "zz", app: "zz", build: "zz", minutes: 40, partial: true, layers: [layer], reach: null }));
      files.push(file);
    }
    const tag = `zz-mutation-night-${suffix}`;
    TAGS.push(tag);
    const r = spawnSync(process.execPath, ["scripts/qa/merge.mjs", tag, ...files, "--expect-parts", "--audit=success", `--statuses=${dir}`, "--round=1", "--schedule=nightly", "--countries=all"], { cwd: ROOT, encoding: "utf8" });
    const at = (name: string) => readFileSync(join(ROOT, ".qa", "rounds", tag, name), "utf8");
    const v = JSON.parse(at("verdict.json")) as { verdict: string; findings: string[]; infrastructure: string[]; notRun: string[]; retro: { mutation: string | null } };
    return { status: r.status, ...v, score: at("summary.md").split("\n").filter((l) => l.startsWith("**Mutation score:**")) };
  }
  const TEAM = "src/lib/domain/team.ts";
  const CUT = "src/lib/round-allowance.ts";

  it("CONTROL: with every part in and every module at its floor, the night is clean and prints ONE score line", () => {
    const n = night("all");
    expect([n.verdict, n.status, n.findings, n.infrastructure]).toEqual(["CLEAN", 0, [], []]);
    expect(n.score).toHaveLength(1);
    expect(n.score[0]).toContain("Held to `mutation-baseline.json`: no module fell");
    // The line the retro keeps is the same one: the whole core's, with every module in it.
    expect(n.retro.mutation).toMatch(/^Mutation score \(arithmetic\): /);
    for (const file of ARITHMETIC_CORE as string[]) expect(n.retro.mutation).toContain(`${file.split("/").pop()} `);
    expect(n.retro.mutation).not.toContain("SLACK");
  });

  it("one mutant under a floor holds and is named in that line; two is NOT CLEAN, one finding for the module", () => {
    for (const file of [TEAM, CUT]) {
      const name = file.split("/").pop();
      const one = night(`slack-${name}`, { fallen: file, under: 1 });
      expect([one.verdict, one.findings], file).toEqual(["CLEAN", []]);
      expect(one.score[0]).toContain(`ON ITS ONE MUTANT OF SLACK: ${name} (`);
      const two = night(`fell-${name}`, { fallen: file, under: 2 });
      expect([two.verdict, two.status], file).toEqual(["NOT CLEAN", 1]);
      expect(two.findings, "judged once, on the whole count").toHaveLength(1);
      expect(two.findings[0].startsWith(`mutation: ${file}: `), two.findings[0]).toBe(true);
      expect(two.findings[0]).toContain(" below its baseline of");
      expect(two.score[0]).toContain("1 module(s) fell — see Findings");
    }
  });

  it("a part that did not report makes the night INCOMPLETE, whether or not the machine is known to be why", () => {
    const ran = { setup: "success", build: "success", browser: "skipped", run: "success" };
    for (const [suffix, status] of [["lost", undefined], ["ran", ran]] as [string, object | undefined][]) {
      const n = night(`absent-${suffix}`, { lost: "mutation-team", status });
      expect([n.verdict, n.status], suffix).toEqual(["INCOMPLETE — re-run", 4]);
      expect(n.infrastructure.some((i) => i.startsWith("mutation: ") && i.includes(TEAM)), suffix).toBe(true);
      expect(n.score[0]).toContain("NOT MEASURED WHOLE: team.ts");
    }
  });

  it("one share of a module missing leaves the whole module without a verdict", () => {
    const n = night("share", { lost: "mutation-allowance-2" });
    expect(n.verdict).toBe("INCOMPLETE — re-run");
    expect(n.infrastructure.some((i) => i.startsWith("mutation: ") && i.includes(CUT))).toBe(true);
    expect(n.score[0]).toContain("NOT MEASURED WHOLE: round-allowance.ts");
  });

  const JAPAN = "proof-jp-ja-JP";
  /** What "Say what ran" wrote for that part on 24 Dec 2026: its image refused at "Initialize containers", every step after it skipped. */
  const REFUSED = { setup: "skipped", build: "skipped", browser: "skipped", run: "skipped" };

  it("a planned part refused its image is the machine's: INCOMPLETE, and the waiter re-runs it, at most twice", () => {
    expect(planned.map((p) => p.id), "CONTROL: that part is planned").toContain(JAPAN);
    const n = night("refused", { lost: JAPAN, status: REFUSED });
    expect([n.verdict, n.status, n.findings, n.notRun]).toEqual(["INCOMPLETE — re-run", 4, [], []]);
    expect(n.infrastructure).toEqual([expect.stringMatching(new RegExp(`^part ${JAPAN}: did not run — its machine stopped before its tests began`))]);
    // The waiter's own words, read: the verdict it re-runs, and the attempts after which it stops.
    const waiter = readVerbatim(".github/workflows/round-waiter.yml");
    const reruns = /^\s+([A-Z]+)\*\)\s*$/m.exec(waiter)?.[1];
    expect(reruns).toBe("INCOMPLETE");
    expect(n.verdict.startsWith(reruns!)).toBe(true);
    const below = Number(/if: .*conclusion == 'failure'\)? && github\.event\.workflow_run\.run_attempt < (\d+)\s*$/m.exec(waiter)?.[1]);
    expect([1, 2, 3, 4].filter((attempt) => attempt < below), "the attempts it re-runs after").toEqual([1, 2]);
  });

  it("a layer left out on purpose is CLEAN, BUT NOT ALL OVER, and is not re-run", () => {
    const n = night("left-out", { leftOut: JAPAN });
    expect([n.verdict, n.status, n.findings, n.infrastructure]).toEqual(["CLEAN, BUT NOT ALL OVER", 3, [], []]);
    expect(n.notRun).toEqual([`${JAPAN}: left out of this run`]);
  });

  it("a part whose tests began and failed with no result is for a person, never re-run until it passes", () => {
    const n = night("broke", { lost: JAPAN, status: { setup: "success", build: "success", browser: "success", run: "failure" } });
    expect([n.verdict, n.status, n.infrastructure]).toEqual(["CLEAN, BUT NOT ALL OVER", 3, []]);
    expect(n.notRun).toContain(`part ${JAPAN} never reported: its tests began, failed, and wrote no result`);
  });

  it("a part that ended well and gave no count cannot read as clean", () => {
    const n = night("silent", { lost: "mutation-team", says: "[round] stopped after 115 minutes" });
    expect([n.verdict, n.status]).toEqual(["INCOMPLETE — re-run", 4]);
    expect(n.infrastructure).toHaveLength(1);
    expect(n.infrastructure[0]).toContain(TEAM);
  });
});

describe("a shard refuses a bundle that is not this run's", () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  function check(files: Record<string, string>, sha: string | undefined) {
    const dir = mkdtempSync(join(tmpdir(), "zz-prebuilt-"));
    dirs.push(dir);
    mkdirSync(join(dir, "dist"));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, "dist", name), text);
    const env: NodeJS.ProcessEnv = { ...process.env, NEXT_DIST_DIR: join(dir, "dist") };
    delete env.GITHUB_SHA;
    if (sha) env.GITHUB_SHA = sha;
    const r = spawnSync(process.execPath, [join(ROOT, "scripts/ci/check-prebuilt.mjs")], { cwd: dir, encoding: "utf8", env });
    return { status: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
  }

  it("accepts the bundle of this commit (control)", () => {
    expect(check({ BUILD_ID: "abc", BUILT_FROM: "sha-one\n" }, "sha-one").status).toBe(0);
  });

  it("exits 1 on a bundle of another commit", () => {
    const r = check({ BUILD_ID: "abc", BUILT_FROM: "sha-old\n" }, "sha-new");
    expect(r.status).toBe(1);
    expect(r.out).toContain("sha-old");
  });

  it("exits 1 when BUILD_ID is missing (nothing was downloaded)", () => {
    const r = check({ BUILT_FROM: "sha-one\n" }, "sha-one");
    expect(r.status).toBe(1);
    expect(r.out, "it must refuse by name, not crash later reading the file").toContain("BUILD_ID is missing");
  });

  it("exits 1 when the build carries no stamp, or the run has no commit", () => {
    expect(check({ BUILD_ID: "abc" }, "sha-one").status).toBe(1);
    expect(check({ BUILD_ID: "abc", BUILT_FROM: "sha-one\n" }, undefined).status).toBe(1);
  });
});
