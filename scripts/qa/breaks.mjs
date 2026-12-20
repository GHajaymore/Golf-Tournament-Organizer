/**
 * PROVE A TEST BY BREAKING THE APP — one break at a time, each on its own.
 *
 * A test is only worth its green if the app, broken, turns it red. "Break it,
 * watch the test fail, put it back" is asked of every change (CLAUDE.md), and
 * for a browser test it takes a build per break. Done one after another on the
 * machine the app is written on, eighteen breaks took eighty-five minutes and
 * held the working tree the whole time (2026-10-13; Ajay: "are you doing the
 * things right way? you have 4 roles to make it efficient"). So a list of
 * breaks is a file, and `.github/workflows/breaks.yml` runs it on GitHub, a few
 * breaks to a machine (see SEVERAL BREAKS ON ONE MACHINE, below).
 *
 *     node scripts/qa/breaks.mjs --check qa-breaks.json         would every break apply? (changes nothing)
 *     node scripts/qa/breaks.mjs --plan qa-breaks.json          the list in batches, as a matrix for the workflow
 *     node scripts/qa/breaks.mjs --baseline qa-breaks.json      run every test the list names with NOTHING broken
 *     node scripts/qa/breaks.mjs --run=3 qa-breaks.json         apply break 3, run its tests, say what happened
 *     node scripts/qa/breaks.mjs --run-batch=2 qa-breaks.json   the same for every break of batch 2, one after another (GitHub only)
 *     node scripts/qa/breaks.mjs --verdict <directory> qa-breaks.json --expect=<n>     add the results up, against the list
 *
 * THE LIST is a JSON array. Each break:
 *
 *     { "what":  "T4 one set for everyone still lets a flight differ",   what is broken, in words
 *       "file":  "src/lib/domain/handicap.ts",
 *       "from":  "  if (policy === \"one\") return defaultTeeId ?? \"\";",  found EXACTLY once, or `nth`
 *       "to":    "  if (policy === \"never\") return defaultTeeId ?? \"\";",
 *       "spec":  "e2e/organizer-tees.spec.ts",    a browser test …    ("project", "grep" optional)
 *       "unit":  ["src/lib/__tests__/x.test.ts"], … or unit tests …
 *       "audit": ["src/lib/__tests__/y.audit.test.ts"] }   … or database tests. Any of the three; at least one.
 *
 * A break that has to change two places to put the old code back whole names
 * the rest in `"also": [{ "from": …, "to": … }]`, in the same file. Every edit
 * is made or the break is NOT APPLIED.
 *
 * A break is CAUGHT when a test it names fails. It is NOT CAUGHT when they all
 * pass, which is the result this exists to find: either the test cannot see
 * that fault, or the break changes nothing a person would notice — and which
 * of the two it is has to be worked out and written down, not assumed.
 *
 * THREE WAYS A BREAK PROVES NOTHING, each reported in its own words so that
 * none of them can be read as "caught":
 *
 *     NOT APPLIED       the line was not found exactly once. A replace that
 *                       silently did nothing leaves the tests green, which
 *                       reads exactly like "the test cannot catch this".
 *     DOES NOT COMPILE  the type checker refuses the break, so nothing ran.
 *     DID NOT RUN       a browser test's build or server failed, or a unit or database run stopped (no failed test named,
 *                       or every one a timeout or a database that could not be reached: the machine's red, not the break's). A break that
 *                       leaves a variable unused fails the build's lint: keep
 *                       the variable used (`x * 0`, `x && ""`).
 *
 * AND A FOURTH, WHICH IS THE WHOLE LIST PROVING NOTHING: the tests fail with
 * nothing broken. Every break is then "caught" by a test that was already red.
 * The first list this tool was given a browser test for did exactly that
 * (2026-10-13): the fix under test was wrong, the test failed on its own, and a
 * break that undid the fix came back CAUGHT. So `--baseline` runs every test
 * the list names on the commit as it stands, the workflow does it on a machine
 * beside the breaks, and the verdict counts no break as caught unless the
 * baseline passed.
 *
 * SEVERAL BREAKS ON ONE MACHINE (2026-12-18). Making the machine ready was over
 * half of every job, done again for each break. So a machine takes a few, one
 * after another: never two applied together. Before each, the code, the build
 * folders, the processes and the database are put back as a new machine has
 * them, and that is CHECKED: a break whose turn comes on a machine that is not
 * as it started is DID NOT RUN, never a result. One that hangs or stops the
 * tool is DID NOT RUN too, and the ones after it still have their turn. Every
 * break keeps its own name and its own line; the verdict counts breaks against
 * the list, not machines.
 *
 * Run by hand it puts the file back with `git checkout`, so the work must be
 * committed first, as CLAUDE.md asks before any mutation check.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const value = (name) => (flag(name) ?? "").split("=").slice(1).join("=");
const rest = args.filter((a) => !a.startsWith("--"));

/** The verdicts, and which of them mean the tests did their job. */
export const VERDICTS = ["CAUGHT", "NOT CAUGHT", "NOT APPLIED", "DOES NOT COMPILE", "DID NOT RUN"];
/** What the baseline says: the tests the list names, run with nothing broken. */
export const BASELINE = ["PASSES UNBROKEN", "FAILS UNBROKEN"];

/** Read a list and refuse one that could not prove anything. */
export function readBreaks(path) {
  const list = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${path} holds no breaks`);
  list.forEach((b, i) => {
    for (const key of ["what", "file", "from", "to"]) {
      if (typeof b[key] !== "string" || !b[key]) throw new Error(`break ${i + 1} has no "${key}"`);
    }
    if (b.from === b.to) throw new Error(`break ${i + 1} (${b.what}) changes nothing`);
    if (!b.spec && !(b.unit?.length || b.audit?.length)) throw new Error(`break ${i + 1} (${b.what}) names no test`);
  });
  return list;
}

/** Apply one break to a file's text: exactly once, or the `nth` of several. Null when it cannot be. */
export function applyBreak(text, b) {
  // A break may need MORE THAN ONE edit to put back the whole of the old code —
  // "mutate the whole before-state, not half of it" (CLAUDE.md). `also` holds
  // the rest, each found exactly once in what the edit before it left.
  if (Array.isArray(b.also) && b.also.length) {
    let out = applyBreak(text, { ...b, also: undefined });
    for (const more of b.also) {
      if (out.text === null) return out;
      out = applyBreak(out.text, more);
    }
    return out;
  }
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const flat = text.split(nl).join("\n");
  const pieces = flat.split(b.from);
  const seen = pieces.length - 1;
  if (b.nth ? seen < b.nth : seen !== 1) return { text: null, seen };
  const at = b.nth ? b.nth - 1 : 0;
  const out = pieces.map((piece, i) => (i < seen ? piece + (i === at ? b.to : b.from) : piece)).join("");
  return { text: out.split("\n").join(nl), seen };
}

/** Every command is started with this in its environment, so whatever it leaves running can be found and stopped. */
const RUN_MARK = `QA_BREAK_RUN=${process.pid}-${Date.now()}`;

/** Run a command and wait for it, for `ms` at most when a limit is given. */
export const sh = (command, env = {}, ms = 0) => {
  const [name, mark] = RUN_MARK.split("=");
  const r = spawnSync(command, {
    shell: true,
    encoding: "utf8",
    env: { ...process.env, ...env, [name]: mark },
    maxBuffer: 256 * 1024 * 1024,
    ...(ms > 0 ? { timeout: Math.ceil(ms), killSignal: "SIGKILL" } : {}),
  });
  return { status: r.status ?? 1, text: `${r.stdout ?? ""}${r.stderr ?? ""}`, timedOut: r.error?.code === "ETIMEDOUT" };
};

/**
 * Stop everything a command of this run left behind, and say how many would not stop. Killing a command stops its shell alone; the
 * app's server under Playwright is in a group of its own and would serve the NEXT break the last one's build. Linux only (`/proc`).
 */
export function stopLeftovers() {
  if (!existsSync("/proc/self/environ")) return 0;
  const left = () =>
    readdirSync("/proc").filter((pid) => {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return false;
      try {
        return readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(RUN_MARK);
      } catch {
        return false; // gone already, or not ours to read
      }
    });
  for (let i = 0; i < 20; i += 1) {
    const pids = left();
    if (pids.length === 0) return 0;
    for (const pid of pids) {
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {
        /* it ended by itself */
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  return left().length;
}

/** Thrown when a break's time is up. */
class TimedOut extends Error {}
const clean = (s) => s.replace(/\u001b\[[0-9;]*m/g, "");

/**
 * What a type check that failed says about the break. An `error TS` line is the checker REFUSING it; no such line is the checker
 * itself stopping (out of memory, 2026-12-13), which is the machine and says nothing about the break: DID NOT RUN, run it again.
 */
export function typeCheckVerdict(text) {
  const lines = text.split("\n");
  const refused = lines.find((l) => l.includes("error TS"));
  if (refused) return { verdict: "DOES NOT COMPILE", detail: refused.trim().slice(0, 220) };
  const why = lines.find((l) => /FATAL ERROR|heap|Killed/i.test(l)) ?? lines.filter((l) => l.trim()).pop() ?? "no output";
  return { verdict: "DID NOT RUN", detail: `the type checker stopped: ${why.trim()}`.slice(0, 220) };
}

/** A red that is the machine's: said anywhere in a failed test's error, it proves nothing about the break. */
const MACHINE = /Can't reach database server|ECONNREFUSED|\bP1001\b|\bP1003\b|too many clients|heap out of memory|Worker exited|timed out in \d+\s*ms|(?:Test|Hook) timed out/i;

/**
 * What a vitest run that went red says: each failed test WITH ITS REASON. vitest prints the FAIL lines of one error together and
 * the error under the last of them, so a test's reason is read from the first line that is not a FAIL line to the next FAIL line.
 * `stopped` is why the run is no result: no test was named (it crashed, ran out of memory, would not load), or every red is the
 * machine's (a database that could not be reached, a timeout), which says nothing about the break.
 */
export function redTests(text) {
  const lines = clean(text).split("\n");
  const isFail = (l) => /^\s*FAIL\s/.test(l);
  const red = lines.flatMap((line, i) => {
    const name = /FAIL\s+\S+\s*>\s*(.*)/.exec(line)?.[1];
    if (!name) return [];
    const after = lines.slice(i + 1);
    const start = after.findIndex((l) => !isFail(l));
    const rest = start < 0 ? [] : after.slice(start);
    const stop = rest.findIndex(isFail);
    const block = (stop < 0 ? rest : rest.slice(0, stop)).slice(0, 30);
    const why = block.find((l) => MACHINE.test(l)) ?? block.find((l) => l.trim()) ?? "";
    return [`${name.trim()}${why ? `: ${why.trim().slice(0, 160)}` : ""}`];
  });
  if (red.length === 0) return { red, stopped: `the tests stopped without naming one: ${(lines.filter((l) => l.trim()).pop() ?? "no output").trim()}`.slice(0, 220) };
  return { red, stopped: red.every((r) => MACHINE.test(r)) ? `the machine, not the break: ${red[0]}`.slice(0, 220) : "" };
}

/** Apply one break, run its tests, put the file back. `ms` is the most it may take, 0 for no limit. */
function run(index, listPath, ms = 0) {
  const list = readBreaks(listPath);
  const b = list[index - 1];
  if (!b) throw new Error(`there is no break ${index} in ${listPath} (it holds ${list.length})`);
  const result = { index, what: b.what, file: b.file, verdict: "", detail: "" };
  const began = Date.now();
  // Every command of this break shares the one limit.
  const ask = (command, env = {}) => {
    const r = ms > 0 && Date.now() - began >= ms ? { status: 1, text: "", timedOut: true } : sh(command, env, ms > 0 ? ms - (Date.now() - began) : 0);
    if (r.timedOut) throw new TimedOut(command);
    return r;
  };
  const before = readFileSync(b.file, "utf8");
  const applied = applyBreak(before, b);
  if (applied.text === null) {
    result.verdict = "NOT APPLIED";
    result.detail = `the line was found ${applied.seen} times in ${b.file}`;
    return result;
  }
  writeFileSync(b.file, applied.text);
  try {
    const tsc = ask("npx tsc --noEmit");
    result.typeCheckSeconds = Math.round((Date.now() - began) / 1000);
    if (tsc.status !== 0) {
      return { ...result, ...typeCheckVerdict(clean(tsc.text)) };
    }
    const failures = [];
    const commands = [];
    if (b.unit?.length) commands.push(`npx vitest run ${b.unit.join(" ")}`);
    if (b.audit?.length) commands.push(`npx vitest run --config vitest.audit.config.ts ${b.audit.join(" ")}`);
    for (const command of commands) {
      const r = ask(command);
      if (r.status === 0) continue;
    console.log(r.text);
      const { red, stopped } = redTests(r.text);
      if (stopped) return { ...result, verdict: "DID NOT RUN", detail: stopped };
      failures.push(...red);
    }
    if (b.spec && failures.length === 0) {
      // The Playwright config builds and serves the app itself (`webServer`), so this is the one build.
      const grep = b.grep ? ` -g "${b.grep}"` : "";
      const r = ask(`npx playwright test ${b.spec} --project=${b.project ?? "desktop"} --reporter=line${grep}`, {
        AUTH_SECRET: process.env.AUTH_SECRET ?? "breaks-signing-key-not-for-deployment",
      });
      const text = clean(r.text);
      const ran = /\b\d+ (passed|failed)\b/.test(text);
      if (!ran) {
        result.verdict = "DID NOT RUN";
        result.detail = (text.split("\n").find((l) => /Type error|Error:|Failed to compile|error TS|✖/.test(l)) ?? text.split("\n").filter(Boolean).pop() ?? "").trim().slice(0, 220);
        return result;
      }
      if (r.status !== 0 && /\b\d+ failed\b/.test(text)) {
        failures.push((text.split("\n").find((l) => /^\s+Error:/.test(l)) ?? "a browser test failed").trim());
      }
    }
    result.verdict = failures.length ? "CAUGHT" : "NOT CAUGHT";
    result.detail = [...new Set(failures)].slice(0, 3).join(" | ").slice(0, 400);
    return result;
  } catch (e) {
    if (!(e instanceof TimedOut)) throw e;
    // A type check killed half way may have left half a cache behind.
    rmSync("tsconfig.tsbuildinfo", { force: true });
    // Whatever went red before the time was up is not a result: the break was never tried in full.
    return { ...result, verdict: "DID NOT RUN", detail: `timed out after ${Math.round((Date.now() - began) / 1000)} seconds, in: ${e.message}`.slice(0, 220) };
  } finally {
    // First whatever is still running, which could write; then the file goes back.
    stopLeftovers();
    sh(`git checkout -- "${b.file}"`);
  }
}

/** The most breaks one machine takes: with only unit and database tests, and with a browser test among them (a build each). */
export const TESTS_PER_BATCH = 8;
export const SPECS_PER_BATCH = 3;
/** The most one break may take when others wait behind it, and the most a whole batch may, inside the job's 40 minutes. */
export const BREAK_MINUTES = 12;
export const BATCH_MINUTES = 35;
/** A spec file run whole that takes longer than this has a machine to itself, and all of the job's time, as it always had. */
const ALONE_SECONDS = 300;

/** What makes two breaks ONE trial: the same edit AND the same tests. The same edit under different tests is two. */
const trialOf = (b) =>
  JSON.stringify([b.file, b.from, b.to, b.nth ?? 0, b.also ?? [], b.spec ?? "", b.spec ? (b.project ?? "desktop") : "", b.spec ? (b.grep ?? "") : "", b.unit ?? [], b.audit ?? []]);

/**
 * Which breaks share a machine: in list order, at most TESTS_PER_BATCH, or SPECS_PER_BATCH once a browser test is among them.
 * A break that repeats an earlier one exactly is not run again: it is listed under that one (`same`) and reported with its result.
 * `seconds` is spec-durations.json's `projects`: how long each spec file takes.
 */
export function planBatches(list, seconds = {}) {
  const firstOf = new Map();
  const batches = [];
  let open = null;
  list.forEach((b, i) => {
    const entry = { index: i + 1, what: b.what, browser: Boolean(b.spec), same: [] };
    const earlier = firstOf.get(trialOf(b));
    if (earlier) {
      earlier.same.push({ index: entry.index, what: b.what });
      return;
    }
    firstOf.set(trialOf(b), entry);
    const whole = b.spec && !b.grep ? b.spec.split(" ").reduce((sum, file) => sum + (seconds[b.project ?? "desktop"]?.[file] ?? 0), 0) : 0;
    const alone = whole > ALONE_SECONDS;
    const most = entry.browser || open?.breaks.some((x) => x.browser) ? SPECS_PER_BATCH : TESTS_PER_BATCH;
    if (!open || alone || open.alone || open.breaks.length >= most) {
      open = { alone, breaks: [] };
      batches.push(open);
    }
    open.breaks.push(entry);
  });
  return batches.map(({ breaks }, i) => {
    const from = breaks[0].index;
    const to = breaks[breaks.length - 1].index;
    const title = `${from === to ? from : `${from}-${to}`} · ${breaks.map((b) => b.what).join("; ")}`;
    return { batch: i + 1, from, to, browser: breaks.some((b) => b.browser) ? "yes" : "", title: title.length > 100 ? `${title.slice(0, 99)}…` : title, breaks };
  });
}

/** The plan for a list on disk, with what is known of how long its specs take. */
function planFor(list) {
  const timings = "scripts/qa/spec-durations.json";
  return planBatches(list, existsSync(timings) ? (JSON.parse(readFileSync(timings, "utf8")).projects ?? {}) : {});
}

/** What `git status` says of the code before a break: "" when it is exactly as committed, else why nothing may be tried on it. */
export function treeProblem(status) {
  const lines = status.text.split("\n").filter((l) => l.trim());
  if (status.status !== 0) return `git could not say whether the code was put back: ${lines[0] ?? "no output"}`.slice(0, 220);
  return lines.length ? `the code was not as committed before its turn: ${lines.map((l) => l.trim()).slice(0, 3).join(", ")}`.slice(0, 220) : "";
}

/** The tables whose row counts differ from how the machine started: "" when none do. */
export function rowsProblem(before, after) {
  const moved = Object.keys({ ...before, ...after }).filter((t) => before[t] !== after[t]);
  return moved.length ? `the database was not as it started before its turn: ${moved.slice(0, 4).map((t) => `${t} ${before[t] ?? "none"} to ${after[t] ?? "none"}`).join(", ")}` : "";
}

const CI_DATABASE = "tourneyhq_ci";

/** A batch empties the folder of everything uncommitted and replaces the database, so it runs on GitHub's machine or not at all. */
export function batchRefusal(env) {
  if (env.GITHUB_ACTIONS !== "true") return "--run-batch runs on GitHub only: it deletes every uncommitted file and replaces the database. On a desk, use --run=<n>.";
  for (const name of ["DATABASE_URL", "PRISMA_DATABASE_URL"]) {
    let url = null;
    try {
      url = new URL(env[name] ?? "");
    } catch {
      /* said below */
    }
    if (!url || !["localhost", "127.0.0.1"].includes(url.hostname) || url.pathname !== `/${CI_DATABASE}` || url.searchParams.has("host")) {
      return `--run-batch replaces the database, and ${name} is not the runner's own ${CI_DATABASE} on localhost.`;
    }
  }
  return "";
}

async function onDatabase(name, ask) {
  const { PrismaClient } = await import("@prisma/client");
  const url = new URL(process.env.PRISMA_DATABASE_URL);
  url.pathname = `/${name}`;
  const db = new PrismaClient({ datasources: { db: { url: url.href } } });
  try {
    return await ask(db);
  } finally {
    await db.$disconnect();
  }
}

/** How many rows every table holds. */
const countRows = () =>
  onDatabase(CI_DATABASE, async (db) => {
    const tables = await db.$queryRawUnsafe("SELECT table_name::text AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'");
    if (tables.length === 0) throw new Error("the database holds no tables");
    const rows = await db.$queryRawUnsafe(tables.map(({ t }) => `SELECT '${t}'::text AS t, count(*)::int AS n FROM "${t}"`).join(" UNION ALL "));
    return Object.fromEntries(rows.map((r) => [r.t, r.n]));
  });

/**
 * The database a new machine starts with, kept as a copy and put back before every later break. Not cleaned: REPLACED. A spec's own
 * teardown clears its own rows; the sign-in attempts and other rows a broken app leaves would still be there for the next break.
 */
function freshDatabase() {
  const copy = `${CI_DATABASE}_fresh`;
  let start = null;
  return {
    async keep() {
      const rows = await countRows();
      await onDatabase("postgres", (db) => db.$executeRawUnsafe(`CREATE DATABASE "${copy}" TEMPLATE "${CI_DATABASE}"`));
      start = rows;
    },
    async putBack() {
      if (!start) return "the database could not be copied at the start, so it cannot be put back";
      await onDatabase("postgres", async (db) => {
        await db.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${CI_DATABASE}" WITH (FORCE)`);
        await db.$executeRawUnsafe(`CREATE DATABASE "${CI_DATABASE}" TEMPLATE "${copy}"`);
      });
      return rowsProblem(start, await countRows());
    },
  };
}

/** The folder as a new machine has it: only the installed packages, the results and the type checker's own cache stay. "" or why not. */
function putFolderBack() {
  for (const made of ["node_modules/.vite", "node_modules/.cache"]) rmSync(made, { recursive: true, force: true });
  // Its answer is read: an old build that would not go is ignored by git, so `git status` would never show it.
  const r = sh("git clean -fdxq -e /node_modules -e /.qa -e /tsconfig.tsbuildinfo");
  return r.status === 0 ? "" : `what the break before it left could not be deleted: ${r.text.trim()}`.slice(0, 220);
}

/**
 * Every break of a batch, one after another, and NONE of them lost: each is written down as exactly one of VERDICTS, whatever the
 * one before it did. `ready(turn)` puts the machine back and answers "" or why it could not; `runOne(index, ms)` tries one break.
 */
export async function runBatch(breaks, { ready, runOne, write, limitMs = BREAK_MINUTES * 60_000, batchMs = BATCH_MINUTES * 60_000, now = Date.now }) {
  const until = now() + batchMs;
  const results = [];
  for (const [turn, b] of breaks.entries()) {
    let result = { index: b.index, what: b.what, verdict: "DID NOT RUN", detail: "" };
    try {
      const why = now() >= until ? "the machine's time was used up before its turn" : await ready(turn);
      if (why) result.detail = why;
      else {
        const said = runOne(b.index, Math.max(1, Math.min(limitMs, until - now())));
        if (!VERDICTS.includes(said?.verdict)) throw new Error("it gave no verdict");
        result = { ...said, index: b.index, what: b.what };
      }
    } catch (e) {
      result = { index: b.index, what: b.what, verdict: "DID NOT RUN", detail: `the tool stopped: ${e?.message ?? e}`.slice(0, 220) };
    }
    const twins = b.same.map((t) => ({ ...result, ...t, detail: `same as break ${b.index}${result.detail ? `: ${result.detail}` : ""}` }));
    for (const r of [result, ...twins]) {
      write(r);
      results.push(r);
    }
  }
  return results;
}

/** One batch of a list, on this machine. Returns the exit code: 0 only when every break in it was caught. */
async function batch(number, listPath) {
  const refusal = batchRefusal(process.env);
  if (refusal) {
    console.error(refusal);
    return 2;
  }
  const list = readBreaks(listPath);
  const mine = planFor(list).find((b) => b.batch === number);
  if (!mine) throw new Error(`there is no batch ${number} in ${listPath}`);
  const several = mine.breaks.length > 1;
  const database = several && mine.breaks.some((b) => list[b.index - 1].spec || list[b.index - 1].audit?.length) ? freshDatabase() : null;
  const results = await runBatch(mine.breaks, {
    async ready(turn) {
      const running = stopLeftovers();
      if (running) return `${running} processes of the break before it would not stop`;
      const code = (turn > 0 && putFolderBack()) || treeProblem(sh("git status --porcelain --untracked-files=all"));
      if (code || !database) return code;
      return turn === 0 ? ((await database.keep()) ?? "") : database.putBack();
    },
    runOne(index, ms) {
      const began = Date.now();
      const result = run(index, listPath, ms);
      return { ...result, seconds: Math.round((Date.now() - began) / 1000) };
    },
    write(result) {
      mkdirSync(".qa/breaks", { recursive: true });
      writeFileSync(`.qa/breaks/${result.index}.json`, JSON.stringify(result, null, 1));
      const took = result.seconds === undefined ? "" : ` (${result.seconds} s, type check ${result.typeCheckSeconds ?? 0} s)`;
      const line = `${result.verdict.padEnd(17)} ${result.index} ${result.what}${result.detail ? ` — ${result.detail}` : ""}${took}`;
      console.log(line);
      if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`, { flag: "a" });
    },
    // A break with the machine to itself hides nothing behind it, so it has all of the time. --seconds only shortens, for the test of the limit.
    limitMs: Number(value("seconds")) * 1000 || (several ? BREAK_MINUTES : BATCH_MINUTES) * 60_000,
  });
  return results.length > 0 && results.every((r) => r.verdict === "CAUGHT") ? 0 : 1;
}

/** Every test the list names, once each, with nothing broken. They must all pass, or no break proves anything. */
function baseline(listPath) {
  const list = readBreaks(listPath);
  const result = { index: 0, what: "Nothing broken: every test the breaks name passes", file: "", verdict: "", detail: "" };
  const failures = [];
  const unit = [...new Set(list.flatMap((b) => b.unit ?? []))];
  const audit = [...new Set(list.flatMap((b) => b.audit ?? []))];
  const specs = [...new Map(list.filter((b) => b.spec).map((b) => [`${b.spec}|${b.project ?? "desktop"}|${b.grep ?? ""}`, b])).values()];
  if (unit.length) {
    const r = sh(`npx vitest run ${unit.join(" ")}`);
    if (r.status !== 0) failures.push(...redTests(r.text).red, "unit tests failed");
  }
  if (audit.length) {
    const r = sh(`npx vitest run --config vitest.audit.config.ts ${audit.join(" ")}`);
    if (r.status !== 0) failures.push(...redTests(r.text).red, "database tests failed");
  }
  for (const b of specs) {
    const grep = b.grep ? ` -g "${b.grep}"` : "";
    const r = sh(`npx playwright test ${b.spec} --project=${b.project ?? "desktop"} --reporter=line${grep}`, {
      AUTH_SECRET: process.env.AUTH_SECRET ?? "breaks-signing-key-not-for-deployment",
    });
    const text = clean(r.text);
    if (r.status !== 0 || !/\b\d+ passed\b/.test(text)) {
      failures.push(`${b.spec}: ${(text.split("\n").find((l) => /^\s+Error:/.test(l)) ?? text.split("\n").filter(Boolean).pop() ?? "did not pass").trim()}`);
    }
  }
  result.verdict = failures.length ? "FAILS UNBROKEN" : "PASSES UNBROKEN";
  result.detail = [...new Set(failures)].slice(0, 4).join(" | ").slice(0, 500);
  return result;
}

/**
 * Add the results up against the LIST: every break in it has one result under its own name, and every one is CAUGHT, or this is red.
 * A break nobody reported is named in the table as DID NOT RUN; it is never left out, and never made up for by another's second result.
 */
export function addUp(every, expected = 0, list = []) {
  // The baseline is result 0. Without it passing, no break below was caught by anything.
  const base = every.find((r) => r.index === 0) ?? null;
  const sound = base?.verdict === "PASSES UNBROKEN";
  const reported = every.filter((r) => r.index !== 0).sort((a, b) => a.index - b.index);
  const total = expected || list.length || reported.length;
  const problems = [];
  if (list.length && list.length !== total) problems.push(`the plan counted ${total} breaks and the list holds ${list.length}`);
  const results = [];
  for (const r of reported) {
    if (results.some((x) => x.index === r.index)) problems.push(`break ${r.index} was reported twice`);
    else if (!Number.isInteger(r.index) || r.index < 1 || r.index > total) problems.push(`a result came for break ${r.index}, which is not in the list`);
    else {
      if (list[r.index - 1] && list[r.index - 1].what !== r.what) problems.push(`break ${r.index} was reported under another name`);
      results.push(r);
    }
  }
  let missing = 0;
  const rows = [];
  for (let index = 1; index <= total; index += 1) {
    const r = results.find((x) => x.index === index);
    if (!r) missing += 1;
    rows.push(r ?? { index, what: list[index - 1]?.what ?? "(no name)", verdict: "DID NOT RUN", detail: "never reported: its machine stopped before its turn" });
  }
  const caught = sound ? results.filter((r) => r.verdict === "CAUGHT").length : 0;
  const summary = sound
    ? `${caught} of ${total} breaks caught${missing > 0 ? `; ${missing} never reported` : ""}${problems.length ? `; ${problems.join("; ")}` : ""}`
    : `NOTHING PROVEN: ${base ? `the tests fail with nothing broken (${base.detail})` : "the tests were never run with nothing broken"}, so a break "caught" below was caught by a test that was already red`;
  return { ok: sound && total > 0 && caught === total && missing === 0 && problems.length === 0, summary, rows };
}

function verdict(dir, listPath) {
  const files = existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith(".json")) : [];
  const every = files.map((f) => JSON.parse(readFileSync(join(dir, String(f)), "utf8")));
  const { ok, summary, rows } = addUp(every, Number(value("expect") || 0), listPath ? readBreaks(listPath) : []);
  const lines = ["| # | Break | Result | What the tests said |", "|---|---|---|---|"];
  for (const r of rows) lines.push(`| ${r.index} | ${r.what} | **${r.verdict}** | ${String(r.detail ?? "").replace(/\|/g, "/")} |`);
  const text = `## Proving the tests by breaking the app\n\n${summary}.\n\n${lines.join("\n")}\n\nA break that is NOT CAUGHT is either a fault the tests cannot see or a change nobody would notice. Which it is must be worked out and written down.\n`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, text, { flag: "a" });
  return ok ? 0 : 1;
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop());
if (isMain) {
  if (flag("plan")) {
    const list = readBreaks(rest[0]);
    if (flag("browser")) console.log(list.some((b) => b.spec) ? "yes" : "");
    else if (flag("count")) console.log(list.length);
    else {
      const short = (b, more = {}) => ({ index: b.index, what: b.what.slice(0, 90), ...more });
      console.log(JSON.stringify(planFor(list).map((p) => ({ ...p, breaks: p.breaks.flatMap((b) => [short(b), ...b.same.map((t) => short(t, { sameAs: b.index }))]) }))));
    }
  } else if (flag("check")) {
    // Before machines are spent on it: would every break apply? Changes nothing.
    const list = readBreaks(rest[0]);
    let bad = 0;
    list.forEach((b, i) => {
      const r = applyBreak(readFileSync(b.file, "utf8"), b);
      if (r.text === null) {
        bad += 1;
        console.log(`NOT APPLIED       ${i + 1} ${b.what} — the line was found ${r.seen} times in ${b.file}`);
      }
    });
    console.log(`${list.length} breaks; ${bad} would not apply`);
    process.exit(bad ? 1 : 0);
  } else if (flag("baseline")) {
    const result = baseline(rest[0]);
    mkdirSync(".qa/breaks", { recursive: true });
    writeFileSync(".qa/breaks/0.json", JSON.stringify(result, null, 1));
    console.log(`${result.verdict.padEnd(17)} ${result.what}${result.detail ? ` — ${result.detail}` : ""}`);
    process.exit(result.verdict === "PASSES UNBROKEN" ? 0 : 1);
  } else if (flag("run")) {
    const index = Number(value("run"));
    const result = run(index, rest[0]);
    mkdirSync(".qa/breaks", { recursive: true });
    writeFileSync(`.qa/breaks/${index}.json`, JSON.stringify(result, null, 1));
    console.log(`${result.verdict.padEnd(17)} ${result.what}${result.detail ? ` — ${result.detail}` : ""}`);
    // Green only when the tests did their job: a break the tests missed is a red line somebody reads.
    process.exit(result.verdict === "CAUGHT" ? 0 : 1);
  } else if (flag("run-batch")) {
    process.exit(await batch(Number(value("run-batch")), rest[0]));
  } else if (flag("verdict")) {
    process.exit(verdict(rest[0] ?? ".qa/breaks", rest[1]));
  } else {
    console.error("usage: node scripts/qa/breaks.mjs --check <list.json> | --plan <list.json> | --run=<n> <list.json> | --run-batch=<n> <list.json> | --verdict <directory> [<list.json>] [--expect=<n>]");
    process.exit(2);
  }
}
