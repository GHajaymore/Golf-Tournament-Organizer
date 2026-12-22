import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { VERDICTS, addUp, batchRefusal, planBatches, redTests, rowsProblem, runBatch, sh, stopLeftovers, treeProblem } from "../../../scripts/qa/breaks.mjs";
import { readSource } from "./source";

/**
 * SEVERAL DELIBERATE BREAKS ON ONE MACHINE, AND NONE LOST (`scripts/qa/breaks.mjs`, 2026-12-18).
 *
 * A machine for every break spent over half its time being made ready, so a machine now takes a few. Ajay allowed it with one
 * condition: "no quality compromise though". What could be compromised, and what each part below holds:
 *
 *   a break dropped when the list is cut up          → planBatches: every one, once, in order
 *   one that hangs or crashes hiding those after it  → runBatch: each has exactly one verdict, whatever came before
 *   one "caught" by what the last one left behind    → a machine not as it started tries nothing (code, rows, processes)
 *   a break nobody reported passing unnoticed        → addUp: counted and named against the list, not against the jobs
 *   a red for the wrong reason read as CAUGHT        → redTests: the reason is kept, and a run that crashed, timed out or
 *                                                      could not reach its database is DID NOT RUN
 *   the put-back unplugged, every test still green   → the two lines that restore the database are pinned
 */
type Named = { index: number; what: string };
type Trial = Named & { browser: boolean; same: Named[] };
type Batch = { batch: number; from: number; to: number; browser: string; title: string; breaks: Trial[] };
type Result = Named & { verdict: string; detail: string };

const unit = (n: number, more: object = {}) => ({ what: `rule ${n}`, file: "src/a.ts", from: `line ${n}`, to: `broken ${n}`, unit: ["a.test.ts"], ...more });
const spec = (n: number, more: object = {}) => ({ what: `screen ${n}`, file: "src/a.ts", from: `line ${n}`, to: `broken ${n}`, spec: "e2e/a.spec.ts", grep: "one step", ...more });
const plan = (list: object[], seconds: object = {}) => planBatches(list, seconds) as Batch[];
const cut = (list: object[], seconds: object = {}) => plan(list, seconds).map((b) => b.breaks.map((t) => t.index));
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("a list is cut into batches, and every break is in exactly one", () => {
  it("at most eight of unit and database tests, in list order", () => {
    expect(cut(upTo(20).map((n) => unit(n)))).toEqual([upTo(8), [9, 10, 11, 12, 13, 14, 15, 16], [17, 18, 19, 20]]);
    expect(cut(upTo(9).map((n) => unit(n, { unit: undefined, audit: ["a.audit.test.ts"] }))).map((b) => b.length)).toEqual([8, 1]);
  });

  it("at most three once a browser test is among them, whichever kind came first", () => {
    expect(cut(upTo(7).map((n) => spec(n)))).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(cut([unit(1), unit(2), spec(3), unit(4)])).toEqual([[1, 2, 3], [4]]);
    expect(cut([unit(1), unit(2), unit(3), spec(4)])).toEqual([[1, 2, 3], [4]]);
    expect(cut([spec(1), unit(2), unit(3), unit(4)])).toEqual([[1, 2, 3], [4]]);
  });

  it("no mix of kinds loses, repeats or reorders one", () => {
    for (let shape = 0; shape < 1024; shape += 1) {
      const list = upTo(10).map((n) => ((shape >> (n - 1)) & 1 ? spec(n) : unit(n)));
      const batches = plan(list);
      expect(batches.flatMap((b) => b.breaks.map((t) => t.index)), `shape ${shape}`).toEqual(upTo(10));
      expect(batches.map((b) => b.batch)).toEqual(upTo(batches.length));
      for (const b of batches) expect(b.breaks.length).toBeLessThanOrEqual(b.browser ? 3 : 8);
    }
  });

  it("a spec file run whole that takes over five minutes has the machine to itself; one step of it does not", () => {
    const seconds = { desktop: { "e2e/long.spec.ts": 660 } };
    const long = { spec: "e2e/long.spec.ts", grep: undefined };
    expect(cut([spec(1), spec(2, long), spec(3)], seconds)).toEqual([[1], [2], [3]]);
    expect(cut([spec(1), spec(2, { ...long, grep: "one step" }), spec(3)], seconds)).toEqual([[1, 2, 3]]);
    expect(cut([spec(1), spec(2, { ...long, project: "phone" }), spec(3)], seconds)).toEqual([[1, 2, 3]]);
  });

  it("a job says which breaks it holds, in a name GitHub shows whole", () => {
    expect(plan([unit(1), unit(2)])[0]).toMatchObject({ batch: 1, from: 1, to: 2, browser: "", title: "1-2 · rule 1; rule 2" });
    expect(plan([spec(1)])[0]).toMatchObject({ browser: "yes", title: "1 · screen 1" });
    expect(plan(upTo(8).map((n) => unit(n, { what: "a long name for a break ".repeat(4) })))[0].title).toHaveLength(100);
  });

  it("the same edit under the same tests is one trial with two names; anything different is two", () => {
    const list = [unit(1), unit(2), { ...unit(1), what: "rule 1 again" }];
    expect(cut(list)).toEqual([[1, 2]]);
    expect(plan(list)[0].breaks[0].same).toEqual([{ index: 3, what: "rule 1 again" }]);
    const differing = [
      { unit: ["b.test.ts"] },
      { unit: ["a.test.ts", "b.test.ts"] },
      { audit: ["a.audit.test.ts"] },
      { spec: "e2e/a.spec.ts" },
      { file: "src/b.ts" },
      { to: "another break" },
      { nth: 2 },
      { also: [{ from: "x", to: "y" }] },
    ];
    for (const more of differing) expect(cut([unit(1), unit(1, more)]), JSON.stringify(more)).toEqual([[1, 2]]);
    expect(cut([spec(1), spec(1, { project: "phone" }), spec(1, { grep: "another step" })])).toEqual([[1, 2, 3]]);
    // Unnamed is desktop, so these two are one.
    expect(cut([spec(1), spec(1, { project: "desktop" })])).toEqual([[1]]);
  });
});

describe("every break of a batch gets its own verdict, whatever the one before it did", () => {
  const trials = (n: number): Trial[] => upTo(n).map((index) => ({ index, what: `break ${index}`, browser: false, same: [] }));
  const go = async (breaks: Trial[], more: object) => {
    const written: Result[] = [];
    const results = (await runBatch(breaks, {
      ready: async () => "",
      runOne: () => ({ verdict: "CAUGHT", detail: "a test failed" }),
      write: (r: Result) => written.push(r),
      ...more,
    })) as Result[];
    expect(written).toEqual(results);
    for (const r of results) expect(VERDICTS).toContain(r.verdict);
    return results;
  };
  const said = (results: Result[]) => results.map((r) => `${r.index} ${r.verdict}`);

  it("one that crashes the tool, or says nothing, is DID NOT RUN and the next is still tried", async () => {
    const results = await go(trials(4), {
      runOne(index: number) {
        if (index === 2) throw new Error("zz the disk is full");
        if (index === 3) return undefined;
        return { verdict: index === 4 ? "NOT CAUGHT" : "CAUGHT", detail: "" };
      },
    });
    expect(said(results)).toEqual(["1 CAUGHT", "2 DID NOT RUN", "3 DID NOT RUN", "4 NOT CAUGHT"]);
    expect(results[1].detail).toContain("zz the disk is full");
  });

  it("a machine that was not put back tries nothing more, and says why under each name", async () => {
    const tried: number[] = [];
    const results = await go(trials(4), {
      ready: async (turn: number) => (turn >= 2 ? "the code was not as committed before its turn: M src/b.ts" : ""),
      runOne: (index: number) => (tried.push(index), { verdict: "CAUGHT", detail: "" }),
    });
    expect(tried).toEqual([1, 2]);
    expect(said(results)).toEqual(["1 CAUGHT", "2 CAUGHT", "3 DID NOT RUN", "4 DID NOT RUN"]);
    expect(results[3]).toMatchObject({ what: "break 4", detail: "the code was not as committed before its turn: M src/b.ts" });
  });

  it("putting the machine back is asked before every break, and one that cannot be asked is DID NOT RUN", async () => {
    const turns: number[] = [];
    const results = await go(trials(3), {
      ready: async (turn: number) => {
        turns.push(turn);
        if (turn === 1) throw new Error("zz no database");
        return "";
      },
    });
    expect(turns).toEqual([0, 1, 2]);
    expect(said(results)).toEqual(["1 CAUGHT", "2 DID NOT RUN", "3 CAUGHT"]);
  });

  it("the time left is shared out, and a break with none left is DID NOT RUN, never skipped", async () => {
    let clock = 0;
    const limits: number[] = [];
    const results = await go(trials(4), {
      limitMs: 12,
      batchMs: 30,
      now: () => clock,
      runOne(_index: number, ms: number) {
        limits.push(ms);
        clock += 12;
        return { verdict: "CAUGHT", detail: "" };
      },
    });
    expect(limits).toEqual([12, 12, 6]);
    expect(said(results)).toEqual(["1 CAUGHT", "2 CAUGHT", "3 CAUGHT", "4 DID NOT RUN"]);
  });

  it("a repeat of a break is reported under its own name with the same result, caught or not", async () => {
    const [one, two] = trials(2);
    const results = await go([{ ...one, same: [{ index: 5, what: "break 1 by another name" }] }, two], {
      runOne: (index: number) => ({ verdict: index === 1 ? "NOT CAUGHT" : "CAUGHT", detail: "", file: "src/a.ts" }),
    });
    expect(said(results)).toEqual(["1 NOT CAUGHT", "5 NOT CAUGHT", "2 CAUGHT"]);
    expect(results[1]).toMatchObject({ what: "break 1 by another name", detail: "same as break 1" });
  });
});

describe("a machine counts as put back only when that was seen", () => {
  it("the code: nothing changed, nothing left lying about, and git able to say so", () => {
    expect(treeProblem({ status: 0, text: "" })).toBe("");
    expect(treeProblem({ status: 0, text: " M src/b.ts\n" })).toContain("M src/b.ts");
    expect(treeProblem({ status: 0, text: "?? src/left.test.ts\n" })).toContain("src/left.test.ts");
    expect(treeProblem({ status: 128, text: "" })).not.toBe("");
  });

  it("the database: every table holds as many rows as it did at the start", () => {
    expect(rowsProblem({ Event: 0, Tier: 3 }, { Event: 0, Tier: 3 })).toBe("");
    expect(rowsProblem({ Event: 0, Tier: 3 }, { Event: 1, Tier: 3 })).toContain("Event 0 to 1");
    expect(rowsProblem({ Event: 0, Tier: 3 }, { Event: 0 })).toContain("Tier 3 to none");
    expect(rowsProblem({ Event: 0 }, { Event: 0, Extra: 0 })).toContain("Extra none to 0");
  });

  it("is never tried on anybody's desk, or on a database that is not the runner's own", () => {
    const url = (host: string, name = "tourneyhq_ci", rest = "") => `postgresql://postgres:postgres@${host}:5432/${name}${rest}`;
    const runner = { GITHUB_ACTIONS: "true", DATABASE_URL: url("localhost"), PRISMA_DATABASE_URL: url("localhost") };
    expect(batchRefusal(runner)).toBe("");
    expect(batchRefusal({ ...runner, GITHUB_ACTIONS: undefined })).toContain("GitHub only");
    for (const wrong of [url("localhost", "tourneyhq_dev"), url("db.example.invalid"), url("localhost", "tourneyhq_ci", "?host=db.example.invalid"), "", undefined]) {
      expect(batchRefusal({ ...runner, DATABASE_URL: wrong }), String(wrong)).toContain("DATABASE_URL");
      expect(batchRefusal({ ...runner, PRISMA_DATABASE_URL: wrong }), String(wrong)).toContain("PRISMA_DATABASE_URL");
    }
  });
});

describe("a run that went red says why, and only a red that is the break's counts", () => {
  const reds = (text: string) => redTests(text) as { red: string[]; stopped: string };

  it("each failed test is kept WITH its reason", () => {
    const said = reds(" FAIL  src/lib/__tests__/a.test.ts > a rule > one thing\nAssertionError: expected 1 to be 2\n\n- Expected\n+ Received\n");
    expect(said.red).toEqual(["a rule > one thing: AssertionError: expected 1 to be 2"]);
    expect(said.stopped).toBe("");
  });

  it("two FAIL lines over one error both get it, and colours do not hide a name", () => {
    const said = reds("\u001b[31m FAIL \u001b[39m  a.test.ts > first\n FAIL  a.test.ts > second\n\nAssertionError: expected 1 to be 2\n\n FAIL  b.test.ts > third\nError: nope\n");
    expect(said.red).toEqual(["first: AssertionError: expected 1 to be 2", "second: AssertionError: expected 1 to be 2", "third: Error: nope"]);
    expect(said.stopped).toBe("");
  });

  it("a database that cannot be reached is the machine, wherever in the error it says so", () => {
    const said = reds(" FAIL  a.audit.test.ts > saves\nPrismaClientInitializationError:\nInvalid `prisma.organization.create()` invocation:\n\nCan't reach database server at `localhost:5432`\n");
    expect(said.stopped).toContain("the machine, not the break");
    expect(said.stopped).toContain("Can't reach database server");
    // The control: the same shape with a reason of the break's own is a red that counts.
    expect(reds(" FAIL  a.audit.test.ts > saves\nPrismaClientInitializationError:\nInvalid x invocation:\n\nExpected 2 rows\n").stopped).toBe("");
  });

  it("a test that timed out, or a worker that died, is the machine too", () => {
    expect(reds(" FAIL  a.test.ts > slow\nError: Test timed out in 5000ms.\n").stopped).toContain("the machine");
    expect(reds(" FAIL  a.test.ts > big\nError: Worker exited unexpectedly\n").stopped).toContain("the machine");
  });

  it("one real red among machine ones still counts", () => {
    const said = reds(" FAIL  a.test.ts > slow\nError: Test timed out in 5000ms.\n\n FAIL  a.test.ts > wrong\nAssertionError: expected 1 to be 2\n");
    expect(said.stopped).toBe("");
    expect(said.red).toHaveLength(2);
  });

  it("output that names no failed test is the run stopping, never a miss", () => {
    for (const text of ["", "Error: Cannot find module 'zz'\nRequire stack:\n- a.test.ts\n", " FAIL  a.test.ts [ a.test.ts ]\nError: failed to load\n"]) {
      const said = reds(text);
      expect(said.red, text).toEqual([]);
      expect(said.stopped, text).toContain("the tests stopped without naming one");
    }
    expect(reds("Error: Cannot find module 'zz'\n").stopped).toContain("Cannot find module");
  });
});

describe("the database is put back before every later break, and removing either line is seen", () => {
  const script = readSource("scripts", "qa", "breaks.mjs");

  it("the first break keeps a copy, every later one replaces the database from it", () => {
    expect(script).toContain('return turn === 0 ? ((await database.keep()) ?? "") : database.putBack();');
  });

  it("a batch with a browser or database test, and more than one break, has a database to put back", () => {
    expect(script).toContain("several && mine.breaks.some((b) => list[b.index - 1].spec || list[b.index - 1].audit?.length) ? freshDatabase() : null");
  });
});

describe("the verdict counts breaks against the list, not jobs", () => {
  const base = { index: 0, what: "Nothing broken", verdict: "PASSES UNBROKEN", detail: "" };
  const list = upTo(3).map((n) => unit(n));
  const caught = (index: number, what = `rule ${index}`) => ({ index, what, verdict: "CAUGHT", detail: "a test failed" });
  const all = [base, caught(3), caught(1), caught(2)];
  const add = (every: object[], expected = 3, of: object[] = list) => addUp(every, expected, of) as { ok: boolean; summary: string; rows: Result[] };

  it("is green only when every one was reported and caught, and the tests pass unbroken", () => {
    expect(add(all)).toMatchObject({ ok: true, summary: "3 of 3 breaks caught" });
    expect(add(all).rows.map((r) => r.index)).toEqual([1, 2, 3]);
    expect(add(all.slice(1)).ok).toBe(false);
    expect(add([{ ...base, verdict: "FAILS UNBROKEN" }, ...all.slice(1)]).summary).toContain("NOTHING PROVEN");
    expect(add([base], 0, []).ok).toBe(false);
  });

  it("any other verdict on one break is red", () => {
    for (const verdict of VERDICTS.filter((v) => v !== "CAUGHT")) {
      expect(add([base, caught(1), { ...caught(2), verdict }, caught(3)]), verdict).toMatchObject({ ok: false, summary: "2 of 3 breaks caught" });
    }
  });

  it("one that never reported is red, and is named", () => {
    const { ok, summary, rows } = add([base, caught(1), caught(3)]);
    expect(ok).toBe(false);
    expect(summary).toBe("2 of 3 breaks caught; 1 never reported");
    expect(rows[1]).toMatchObject({ index: 2, what: "rule 2", verdict: "DID NOT RUN" });
  });

  it("a second result for one break, one from outside the list, or one under another name never makes up the number", () => {
    expect(add([base, caught(1), caught(1), caught(3)])).toMatchObject({ ok: false, summary: "2 of 3 breaks caught; 1 never reported; break 1 was reported twice" });
    expect(add([...all, caught(1)]).ok).toBe(false);
    expect(add([base, caught(1), caught(2), caught(4)]).summary).toContain("break 4, which is not in the list");
    expect(add([base, caught(1), caught(2, "rule 9"), caught(3)]).ok).toBe(false);
  });

  it("a plan that counted a different number from the list is red", () => {
    expect(add(all.slice(0, 3), 2).ok).toBe(false);
    expect(add(all, 3, upTo(4).map((n) => unit(n))).ok).toBe(false);
  });
});

/** A process that is gone, or a dead one nobody has collected yet (a container has no one to). */
const running = (pid: string) => existsSync(`/proc/${pid}/cmdline`) && readFileSync(`/proc/${pid}/cmdline`, "utf8") !== "";

describe.runIf(process.platform === "linux")("on a real machine", () => {
  it("a command over its limit is stopped and said to be, and what it started in a group of its own goes too", () => {
    const dir = mkdtempSync(join(tmpdir(), "zz-breaks-"));
    try {
      const r = sh(`setsid sleep 300 & echo $! > ${dir}/pid; sleep 300`, {}, 1500);
      expect(r.timedOut).toBe(true);
      const pid = readFileSync(join(dir, "pid"), "utf8").trim();
      expect(running(pid), "the control: the stray one outlives the command that was killed").toBe(true);
      expect(stopLeftovers()).toBe(0);
      expect(running(pid)).toBe(false);
      expect(sh("exit 3", {}, 20_000)).toMatchObject({ status: 3, timedOut: false });
    } finally {
      stopLeftovers();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  /**
   * The tool itself, on a small repository of its own, with `npx` standing in for the type checker and the test runner (a "test"
   * is a shell script that says FAIL the way vitest does). One list holds every way a break can end, each where it would spoil
   * the next if it could.
   */
  it("a batch with a hang, a miss, one that does not apply and one that spoils the code reports all of them", () => {
    const dir = mkdtempSync(join(tmpdir(), "zz-breaks-"));
    const repo = join(dir, "repo");
    const put = (path: string, text: string) => writeFileSync(join(dir, path), text);
    try {
      mkdirSync(repo);
      mkdirSync(join(dir, "bin"));
      put("bin/npx", '#!/bin/sh\nif [ "$1" = tsc ]; then exit 0; fi\nexec sh "./$3"\n');
      chmodSync(join(dir, "bin/npx"), 0o755);
      put("repo/.gitignore", "/.qa\n/node_modules\n/built\n");
      put("repo/rule.txt", "one\ntwo\nthree\nfour\n");
      put("repo/notes.txt", "kept\n");
      const fails = (name: string) => `{ echo " FAIL  ${name}.sh > ${name}"; echo "AssertionError: zz ${name} went red"; exit 1; }`;
      // Catches break 1, and leaves a new file and a build folder behind it.
      put("repo/first.sh", `touch left.txt; mkdir -p built\ngrep -qx one rule.txt || ${fails("first")}\n`);
      // Says FAIL and then hangs, with a stray process: red before the time was up is still not a result.
      put("repo/hangs.sh", `grep -qx two rule.txt && exit 0\necho " FAIL  hangs.sh > hangs"\nsetsid sleep 300 &\necho $! > ${dir}/pid\nsleep 300\n`);
      // Cannot see break 3. It goes red for anything an EARLIER break left, which would read as "caught".
      put("repo/blind.sh", `if [ -e left.txt ] || [ -e built ] || ! grep -qx one rule.txt || ! grep -qx two rule.txt; then ${fails("blind")}; fi\n`);
      // Goes red the way a run does with no database: a red that is the machine's, never a catch.
      put("repo/machine.sh", `echo " FAIL  machine.sh > machine"\necho "PrismaClientInitializationError:"\necho "Can't reach database server at localhost:5432"\nexit 1\n`);
      // Catches break 6, and changes a file of the repository that nobody puts back.
      put("repo/spoils.sh", `grep -qx four rule.txt && exit 0\necho changed >> notes.txt\n${fails("spoils")}\n`);
      const broken = (what: string, from: string, test: string) => ({ what, file: "rule.txt", from, to: `not ${from}`, unit: [test] });
      const list = [
        broken("one is caught", "one", "first.sh"),
        broken("two hangs", "two", "hangs.sh"),
        broken("three is missed", "three", "blind.sh"),
        broken("nine is not there", "nine", "first.sh"),
        broken("five cannot reach its database", "three", "machine.sh"),
        broken("four spoils the code", "four", "spoils.sh"),
        { ...broken("one again, with another test", "one", "blind.sh") },
        { ...broken("one under a second name", "one", "first.sh") },
      ];
      put("list.json", JSON.stringify(list));
      const git = (...args: string[]) => expect(spawnSync("git", ["-c", "user.name=zz", "-c", "user.email=zz@example.invalid", ...args], { cwd: repo }).status, args.join(" ")).toBe(0);
      git("init", "-q");
      git("add", ".gitignore", ...readdirSync(repo).filter((f) => f !== ".git" && f !== ".gitignore"));
      git("commit", "-q", "-m", "zz");

      const tool = (...args: string[]) =>
        spawnSync(process.execPath, [resolve("scripts/qa/breaks.mjs"), ...args], {
          cwd: repo,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${join(dir, "bin")}:${process.env.PATH}`,
            GITHUB_ACTIONS: "true",
            GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
            DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/tourneyhq_ci",
            PRISMA_DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/tourneyhq_ci",
          },
        });
      const ran = tool("--run-batch=1", "--seconds=6", join(dir, "list.json"));
      const results = upTo(8).map((n) => JSON.parse(readFileSync(join(repo, `.qa/breaks/${n}.json`), "utf8")) as Result);
      expect(results.map((r) => `${r.what}: ${r.verdict}`), ran.stdout + ran.stderr).toEqual([
        "one is caught: CAUGHT",
        "two hangs: DID NOT RUN",
        "three is missed: NOT CAUGHT",
        "nine is not there: NOT APPLIED",
        "five cannot reach its database: DID NOT RUN",
        "four spoils the code: CAUGHT",
        "one again, with another test: DID NOT RUN",
        "one under a second name: CAUGHT",
      ]);
      expect(results[0].detail).toBe("first: AssertionError: zz first went red");
      expect(results[1].detail).toContain("timed out");
      expect(results[4].detail).toContain("Can't reach database server");
      expect(results[6].detail).toContain("notes.txt");
      expect(results[7].detail).toBe("same as break 1: first: AssertionError: zz first went red");
      expect(ran.status).toBe(1);
      expect(running(readFileSync(join(dir, "pid"), "utf8").trim())).toBe(false);
      for (const { what } of list) expect(readFileSync(join(dir, "summary.md"), "utf8")).toContain(what);

      // Added up against the list: red, by name. And the same with nothing but catches is green.
      const verdict = () => tool("--verdict", ".qa/breaks", join(dir, "list.json"), "--expect=8");
      put("repo/.qa/breaks/0.json", JSON.stringify({ index: 0, what: "Nothing broken", verdict: "PASSES UNBROKEN", detail: "" }));
      expect(verdict()).toMatchObject({ status: 1, stdout: expect.stringContaining("3 of 8 breaks caught") });
      for (const r of results) put(`repo/.qa/breaks/${r.index}.json`, JSON.stringify({ ...r, verdict: "CAUGHT" }));
      expect(verdict()).toMatchObject({ status: 0, stdout: expect.stringContaining("8 of 8 breaks caught") });
      rmSync(join(repo, ".qa/breaks/4.json"));
      expect(verdict()).toMatchObject({ status: 1, stdout: expect.stringContaining("nine is not there | **DID NOT RUN**") });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
