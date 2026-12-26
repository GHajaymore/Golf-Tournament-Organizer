import { describe, it, expect, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { readSource, readVerbatim } from "./source";
// Plain JavaScript on purpose: the ratchet runs on a bare runner (scripts/mutation.mjs).
import { EXTRA_RUN_MINUTES, MAX_ASKED_AGAIN, abortOf, abortsIn, abortsLine, askOnceMore, crashedOf, extraRunLimitMs, notAskedAgain, withoutCrashes } from "../../../scripts/qa/mutation-crashes.mjs";
import { MUTATION_PARTS, countsOf, readPartLine, unansweredOf } from "../../../scripts/qa/mutation-ratchet.mjs";
import { limitsFor } from "../../../scripts/qa/layers.mjs";

/**
 * A MUTANT WHOSE TEST PROCESS DIED IS ASKED ONCE MORE, AND NEVER COUNTED WITHOUT AN ANSWER (25 Dec 2026).
 *
 * Prisma's engine takes a test process down at least once every night (17 times in seven nights of main). Stryker tries
 * the mutant a second time by itself; twice in seven nights both tries died, and the night was red on it. The net is one
 * extra run, for the lost mutants only. What a net can quietly do wrong is held here: count a mutant that has no
 * answer, ask a slow one again until it passes, run over and over, or hide how often the processes die.
 */
type Mutant = { id: string; status: string; statusReason?: string; mutatorName: string; replacement: string; location: { start: { line: number; column: number }; end: { line: number; column: number } } };
type Report = { schemaVersion: string; files: Record<string, { source: string; mutants: Mutant[] }> };

const TEAM = "src/lib/domain/team.ts";
/** Stryker's own words for a mutant whose two tries both died (run 51733260550, `stroke.ts` 248), the pid apart. */
const died = (pid: number) =>
  `Test runner crashed. Tried twice to restart it without any luck. Last time the error message was: Error: Child process [pid ${pid}] exited unexpectedly with exit code null (SIGABRT). Last part of stdout and stderr was:\n\t\n\tthread '<unnamed>' panicked at query-engine/query-engine-node-api/src/engine.rs:76:45:\n\t\n\t            Failed to deserialize constructor options.\n\t`;
/** The warning in Stryker's log, coloured as it is there. */
const warned = (pid: number) => `\u001b[33m22:19:28 (3264) WARN ChildProcessProxy\u001b[39m Child process [pid ${pid}] exited unexpectedly with exit code null (SIGABRT). Last part of stdout and stderr was:\n\t\n`;

const mutant = (line: number, status: string, statusReason?: string, replacement = "false"): Mutant => ({
  id: String(line),
  status,
  statusReason,
  mutatorName: "ConditionalExpression",
  replacement,
  location: { start: { line, column: 9 }, end: { line, column: 28 } },
});
const reportOf = (...mutants: Mutant[]): Report => ({ schemaVersion: "1", files: { [TEAM]: { source: "x", mutants } } });
const statuses = (report: Report) => Object.fromEntries((report.files[TEAM]?.mutants ?? []).map((m) => [m.location.start.line, m.status]));

/** One killed, one lost, one plain timeout, one that survived. */
const NIGHT = () => reportOf(mutant(10, "Killed"), mutant(20, "RuntimeError", died(39020)), mutant(30, "Timeout"), mutant(40, "Survived"));
/** `askOnceMore` with an extra run that answers `second`, and how often and with what it was started. */
function ask(first: Report, second: Report | { why: string }, over: { minutes?: number; limit?: number; saved?: Report | null } = {}) {
  const started: Report[] = [];
  const run = (saved: Report) => {
    started.push(saved);
    return "why" in second ? second : { report: second, saved: second };
  };
  const out = askOnceMore({ first, saved: over.saved === undefined ? first : over.saved, pieces: [TEAM], minutes: over.minutes ?? 57, limit: over.limit ?? 115, run });
  return { report: out.report as Report, saved: out.saved as Report | null, ran: out.ran as boolean, lines: out.lines as string[], started };
}

describe("the extra run, for the mutants that lost their test process", () => {
  it("asks the lost one again and counts the answer it gets, beside the first run's own answers", () => {
    const night = ask(NIGHT(), reportOf(mutant(10, "Killed"), mutant(20, "Survived"), mutant(30, "Timeout"), mutant(40, "Survived")));
    expect(night.started).toHaveLength(1);
    expect(statuses(night.report)).toEqual({ 10: "Killed", 20: "Survived", 30: "Timeout", 40: "Survived" });
    expect(unansweredOf(night.report, [TEAM])).toEqual({});
    expect(countsOf(night.report, [TEAM])).toEqual({ [TEAM]: [1, 3] });
    // What the extra run saved is right as it is, so the file on disk is left alone.
    expect(night.saved).toBeNull();
    // CONTROL: without it the piece has no count at all.
    expect(countsOf(NIGHT(), [TEAM])).toEqual({});
  });

  it("starts from the saved results with ONLY the lost ones taken out: a plain timeout is not tried again", () => {
    const first = NIGHT();
    const { started } = ask(first, first);
    expect(statuses(started[0])).toEqual({ 10: "Killed", 30: "Timeout", 40: "Survived" });
    expect(started[0].schemaVersion).toBe("1");
    // One that was never reached is another fault, and is not this run's to ask.
    expect(statuses(withoutCrashes(reportOf(mutant(10, "Pending"), mutant(20, "RuntimeError"))))).toEqual({ 10: "Pending" });
    // The report given is not changed in place.
    expect(first.files[TEAM].mutants).toHaveLength(4);
  });

  it("a mutant still without an answer stays without one, and is not asked a third time", () => {
    for (const second of [NIGHT(), reportOf(mutant(10, "Killed"), mutant(30, "Timeout"), mutant(40, "Survived"))]) {
      const night = ask(NIGHT(), second);
      expect(night.started).toHaveLength(1);
      expect(unansweredOf(night.report, [TEAM])).toEqual({ [TEAM]: { RuntimeError: 1 } });
      expect(countsOf(night.report, [TEAM])).toEqual({});
    }
  });

  it("the first answer is the night's for every mutant nobody asked about, and what answered otherwise is not saved", () => {
    // Stryker tries one again by itself when other tests reach it than the time before: here the slow one is killed.
    const night = ask(NIGHT(), reportOf(mutant(10, "RuntimeError", died(5)), mutant(20, "Killed"), mutant(30, "Killed"), mutant(40, "Survived")));
    expect(statuses(night.report)).toEqual({ 10: "Killed", 20: "Killed", 30: "Timeout", 40: "Survived" });
    expect(statuses(night.saved as Report)).toEqual({ 20: "Killed", 40: "Survived" });
    expect(night.lines.join("\n")).toContain("2 other mutant(s) were answered differently by the extra run");
  });

  it("a stopped loop and a slow one are both Timeout, and are not the same answer", () => {
    const loop = "Hit limit reached (501/500)";
    const night = ask(reportOf(mutant(20, "RuntimeError", died(1)), mutant(30, "Timeout")), reportOf(mutant(20, "Killed"), mutant(30, "Timeout", loop)));
    expect(countsOf(night.report, [TEAM])).toEqual({ [TEAM]: [1, 1] });
    expect(night.saved, "the stopped loop was kept as if it were the slow one's answer").not.toBeNull();
    expect(statuses(night.saved as Report)).toEqual({ 20: "Killed" });
  });

  it("two changes in one place are two mutants: the one that was lost gets its own answer", () => {
    const first = reportOf(mutant(20, "Killed", undefined, "true"), mutant(20, "RuntimeError", died(1), "false"));
    const second = reportOf(mutant(20, "Killed", undefined, "true"), mutant(20, "Survived", undefined, "false"));
    expect(ask(first, second).report.files[TEAM].mutants.map((m) => [m.replacement, m.status])).toEqual([["true", "Killed"], ["false", "Survived"]]);
  });

  it("no lost mutant, no extra run", () => {
    const night = ask(reportOf(mutant(10, "Killed"), mutant(30, "Timeout")), NIGHT());
    expect(night).toMatchObject({ started: [], ran: false, lines: [], saved: null });
  });

  it("more than three lost is a finding: none of them is asked again", () => {
    const lost = (n: number) => reportOf(mutant(10, "Killed"), ...Array.from({ length: n }, (_, i) => mutant(20 + i, "RuntimeError", died(i + 1))));
    expect(MAX_ASKED_AGAIN).toBe(3);
    expect(ask(lost(3), lost(3)).started, "CONTROL").toHaveLength(1);
    const four = ask(lost(4), lost(0));
    expect(four.started).toHaveLength(0);
    expect(unansweredOf(four.report, [TEAM])).toEqual({ [TEAM]: { RuntimeError: 4 } });
    expect(four.lines.join("\n")).toContain("Not asked again: 4 were lost");
  });

  it("an extra run that does not finish leaves the first run's answers, and its results for the next night", () => {
    const first = NIGHT();
    const night = ask(first, { why: "stopped after 56 min" });
    expect(statuses(night.report)).toEqual(statuses(first));
    expect(unansweredOf(night.report, [TEAM])).toEqual({ [TEAM]: { RuntimeError: 1 } });
    expect(night.saved).toEqual(first);
    expect(night.lines.join("\n")).toContain("that run did not finish: stopped after 56 min");
  });

  it("without saved results nothing is asked: it would be the whole part over again", () => {
    expect(ask(NIGHT(), NIGHT(), { saved: null })).toMatchObject({ started: [], ran: false });
  });

  it("only this part's mutants are its own", () => {
    expect(crashedOf(NIGHT(), [TEAM]).map((m) => m.place)).toEqual([`${TEAM} 20:9-20:28 ConditionalExpression to "false"`]);
    expect(crashedOf(NIGHT(), ["src/lib/domain/skins.ts"])).toEqual([]);
  });
});

describe("the time an extra run has", () => {
  /** As long as round.mjs lets a mutation part run. */
  const limitOf = (name: string) => limitsFor({ id: `mutation-${name}`, layer: "mutation" }).stepMinutes - 5;

  it("the longest part measured (57 minutes) leaves room for one, in every part", () => {
    for (const p of MUTATION_PARTS as { name: string }[]) expect(notAskedAgain(1, 57, limitOf(p.name)), p.name).toBeNull();
    expect(readSource("scripts/qa/round.mjs")).toContain("limitsFor({ id: PART, layer: layer.key }).stepMinutes - 5");
  });

  it("a part with too little time left does not start one, and one that was started is stopped before the part is", () => {
    expect(notAskedAgain(1, 115 - EXTRA_RUN_MINUTES, 115)).toBeNull();
    expect(notAskedAgain(1, 115 - EXTRA_RUN_MINUTES + 0.1, 115)).toContain("leaves less than the 40");
    // Killed by round.mjs, the part would print no count at all, and the verdict would call that the machine's.
    for (const minutes of [12.5, 57, 75]) expect(minutes + extraRunLimitMs(minutes, 115) / 60_000).toBeLessThan(115);
    expect(extraRunLimitMs(75, 115) / 60_000).toBeGreaterThanOrEqual(35);
  });
});

describe("what the part's log says of the processes that died", () => {
  it("every one is counted once, also when Stryker's second try hid it", () => {
    // The words are printed again under the lost mutant, and one process may be warned of twice.
    const log = `${warned(3692)}INFO something else\n${warned(39020)}${warned(39020)}[RuntimeError] ConditionalExpression\n${died(39020)}\nWARN ChildProcessProxy Child process [pid 7] exited unexpectedly with exit code 9 (without signal). Stdout and stderr were empty.\nWARN ChildProcessProxy Child process [pid 8] ran out of memory. Stdout and stderr are logged on debug level.\n`;
    expect(abortsIn(log)).toEqual([{ pid: "3692", how: "SIGABRT" }, { pid: "39020", how: "SIGABRT" }, { pid: "7", how: "exit code 9" }, { pid: "8", how: "ran out of memory" }]);
    expect(abortsLine("first run", abortsIn(log))).toBe("  Test processes that died, first run: 4 (SIGABRT pid 3692, SIGABRT pid 39020, exit code 9 pid 7, ran out of memory pid 8)");
  });

  it("none is said as none, and no log is not said as none", () => {
    expect(abortsLine("first run", abortsIn("INFO DryRunExecutor Initial test run succeeded."))).toBe("  Test processes that died, first run: 0");
    expect(abortsLine("last run", null)).toContain("not counted");
  });

  it("a lost mutant's abort is one line, and never a finding of its own", () => {
    expect(abortOf(died(39020))).toBe("SIGABRT, pid 39020, panicked at query-engine/query-engine-node-api/src/engine.rs:76:45: Failed to deserialize constructor options.");
    expect(abortOf("Error: something\n✗ else")).toBe("Error: something ✗ else");
    expect(abortOf(undefined)).toBe("no reason was given");
    // round.mjs reads every line that begins with ✗ as a finding: these are said beside the piece's own.
    for (const second of [NIGHT(), { why: "✗ Stryker exited 1" }]) for (const l of ask(NIGHT(), second).lines) expect(l).not.toMatch(/^\s*✗|\n/);
  });
});

/**
 * The scripts themselves, run in a folder of their own with a stand-in for `npx stryker`: it writes the report it is
 * told to and notes what it was started with. So the flag, the files and the exit are the real ones, and no mutant is.
 */
describe("mutation-part.mjs, run with a stand-in for Stryker", () => {
  const ROOT = resolve(__dirname, "../../..");
  const made: string[] = [];
  afterAll(() => {
    for (const dir of made) rmSync(dir, { recursive: true, force: true });
  });

  const STAND_IN = `
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const saved = "reports/stryker-incremental.json";
const told = JSON.parse(readFileSync("told.json", "utf8"));
const started = existsSync("started.json") ? JSON.parse(readFileSync("started.json", "utf8")) : [];
const now = told[started.length] ?? { code: 9 };
started.push({ args: process.argv.slice(2), saved: existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")) : null });
writeFileSync("started.json", JSON.stringify(started));
console.log(now.log ?? "");
if (now.code) process.exit(now.code);
mkdirSync("reports/mutation", { recursive: true });
writeFileSync("reports/mutation/mutation.json", JSON.stringify(now.report));
writeFileSync(saved, JSON.stringify(now.report));
`;
  type Told = { report?: Report; log?: string; code?: number };

  function part(told: Told[], lastNight: Report) {
    const dir = mkdtempSync(join(tmpdir(), "zz-mutation-part-"));
    made.push(dir);
    cpSync(join(ROOT, "scripts"), join(dir, "scripts"), { recursive: true });
    cpSync(join(ROOT, "stryker.config.mjs"), join(dir, "stryker.config.mjs"));
    mkdirSync(join(dir, "reports"));
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "reports", "stryker-incremental.json"), JSON.stringify(lastNight));
    writeFileSync(join(dir, "told.json"), JSON.stringify(told));
    writeFileSync(join(dir, "stand-in.mjs"), STAND_IN);
    writeFileSync(join(dir, "bin", "npx"), `#!/bin/sh\nexec "${process.execPath}" stand-in.mjs "$@"\n`);
    chmodSync(join(dir, "bin", "npx"), 0o755);
    writeFileSync(join(dir, "bin", "npx.cmd"), `@"${process.execPath}" stand-in.mjs %*\r\n`);
    const r = spawnSync(process.execPath, ["scripts/qa/mutation-part.mjs", "--concurrency", "4", "--part=team"], { cwd: dir, encoding: "utf8", timeout: 60_000, env: { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH ?? ""}` } });
    const json = (...at: string[]) => JSON.parse(readFileSync(join(dir, ...at), "utf8"));
    const lines = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split(/\r?\n/).filter((l) => l.trim());
    return {
      status: r.status,
      first: (r.stdout ?? "").split(/\r?\n/)[0],
      out: lines.join("\n"),
      findings: lines.filter((l) => l.trim().startsWith("✗")),
      started: json("started.json") as { args: string[]; saved: Report }[],
      saved: json("reports", "stryker-incremental.json") as Report,
      firstLog: existsSync(join(dir, "reports", "mutation", "stryker-first-run.log")),
    };
  }
  const LOST = "✗ src/lib/domain/team.ts: 1 mutant(s) ended with no answer (RuntimeError 1)";

  it("a lost mutant that gets its answer: the part is green, counts it, and the next night starts from it", { timeout: 60_000 }, () => {
    const answered = reportOf(mutant(10, "Killed"), mutant(20, "Survived"), mutant(30, "Timeout"), mutant(40, "Survived"));
    const run = part([{ report: NIGHT(), log: warned(3692) + warned(39020) }, { report: answered, log: "quiet" }], NIGHT());
    expect(run.findings, run.out).toEqual([]);
    expect(run.status, run.out).toBe(0);
    // The first line is the one round.mjs hands to the verdict.
    expect(readPartLine(run.first)).toMatchObject({ name: "team", counts: { [TEAM]: [1, 3] } });
    expect(run.started).toHaveLength(2);
    // Last night's slow one IS tried again by the first run, and by the first run only.
    expect(statuses(run.started[0].saved)).toEqual({ 10: "Killed", 40: "Survived" });
    expect(statuses(run.started[1].saved)).toEqual({ 10: "Killed", 30: "Timeout", 40: "Survived" });
    // The same files, and a flag of ours is not handed on to Stryker.
    expect(run.started[1].args).toEqual(run.started[0].args);
    expect(run.started[0].args).toEqual(["stryker", "run", "--concurrency", "4", "--mutate", TEAM]);
    expect(statuses(run.saved)).toEqual(statuses(answered));
    expect(run.out).toContain("Test processes that died, first run: 2 (SIGABRT pid 3692, SIGABRT pid 39020)");
    expect(run.out).toMatch(/Test processes that died, extra run \([\d.]+ min\): 0/);
    expect(run.firstLog, "the log that says what it died of is kept").toBe(true);
  });

  it("one that is lost again is RED, with one finding, after one extra run", { timeout: 60_000 }, () => {
    const run = part([{ report: NIGHT(), log: warned(1) }, { report: NIGHT(), log: warned(2) }, { report: reportOf(mutant(20, "Killed")) }], NIGHT());
    expect(run.status, run.out).toBe(1);
    expect(run.findings).toEqual([LOST]);
    expect(run.started).toHaveLength(2);
    expect(readPartLine(run.first)?.counts).toEqual({});
  });

  it("an extra run that breaks off is RED too, and the first run's results are kept", { timeout: 60_000 }, () => {
    const run = part([{ report: NIGHT(), log: warned(1) }, { code: 1, log: "✗ broken" }], NIGHT());
    expect(run.status, run.out).toBe(1);
    expect(run.findings).toEqual([LOST]);
    expect(run.out).toContain("that run did not finish");
    expect(statuses(run.saved)).toEqual(statuses(NIGHT()));
  });

  it("a night on which Stryker hid the death is one run, green, and says how many died", { timeout: 60_000 }, () => {
    const whole = reportOf(mutant(10, "Killed"), mutant(30, "Timeout"));
    const run = part([{ report: whole, log: warned(77) }], whole);
    expect(run.status, run.out).toBe(0);
    expect(run.started).toHaveLength(1);
    expect(run.out).toContain("Test processes that died, first run: 1 (SIGABRT pid 77)");
    expect(run.firstLog).toBe(false);
  });

  it("a part refuses the extra run's flag for its first run: last night's slow ones must be tried again", () => {
    const r = spawnSync(process.execPath, ["scripts/qa/mutation-part.mjs", "--report-only", "--part=team", "--keep-timeouts"], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--keep-timeouts is for its own extra run/);
  });

  it("the night keeps the results after the part has ended, whatever it ended with", () => {
    const round = readVerbatim(".github/workflows/round.yml").replace(/\r\n/g, "\n");
    const run = round.indexOf("run: node scripts/qa/round.mjs");
    const keep = round.indexOf("- name: Keep this night's mutation results\n        if: always() &&");
    expect(run).toBeGreaterThan(-1);
    expect(keep).toBeGreaterThan(run);
  });
});
