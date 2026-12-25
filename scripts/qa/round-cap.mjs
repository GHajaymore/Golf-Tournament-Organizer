/**
 * HOW MANY PARTS OF A ROUND MAY RUN AT ONCE — asked by round.yml's plan job, every round.
 *
 *     node scripts/qa/round-cap.mjs            # prints `cap=<n>` and `reason=<words>` (and writes them to $GITHUB_OUTPUT)
 *
 * Ajay approved 2026-10-31 (docs/release-strategy.md, step 9): the account runs about forty jobs at
 * once (GitHub Pro). A round must never starve a CI run or the deploy job (19 Oct: the deploy sat an hour
 * behind two rounds). Changed 12 Dec 2026 (Ajay: "keep the 3 rounds but you can increase the GitHub testing
 * machines", then "optimize it", then "other checks must never wait behind three rounds"):
 *
 *     SHARED = 40 − 14 reserved = 26 machines, shared by every ROUND in flight together
 *     cap    = clamp(floor(26 / rounds in flight, counting this one), at least 6, at most 20)
 *
 * The fourteen reserved are for what must never wait behind a round: ONE PR's CI run (13 jobs at once: unit,
 * build, eleven e2e shards) and the deploy job (1). The real-rows job and the WebKit door run beside them for part of
 * the time and are NOT in the thirteen, so at its peak one CI run leaves the reserve nothing spare (QA, 25 Dec 2026). Twelve until 25 Dec 2026, when the phone's and the desktop's e2e
 * shards went from three to four each; the least went from 7 to 6 with it, so that four rounds together still fit
 * (4 x 6 = 24 of 26).
 *
 * WHY ROUNDS AND NOT JOBS. Until 12 Dec the cap was 40 − (jobs running) − 11, floored at 6. A cap is decided ONCE,
 * when a round starts, and holds for the round's whole life. Round 48888709230 (11 Dec 22:24Z) planned beside 33
 * CI jobs, got 6, and ran at 6 for two hours while 20 or more of the 40 stood idle from 23:30Z: the CI jobs it
 * had counted ended within minutes, the cap did not. The number of ROUNDS in flight changes slowly, so it is the
 * thing a once-only decision can be made on.
 *
 * WHAT COUNTS AS A ROUND IN FLIGHT: a run of Round (round.yml), Nightly round (nightly.yml) or Weekly round
 * (weekly.yml) whose status is in_progress, queued, pending or waiting; this run included. (The nightly and the
 * weekly call round.yml, so they plan with this same script and are rounds like any other.)
 *
 * THREE PUSHED IN THE SAME SECOND. round/<name>-1, -2, -3 on ONE commit are a set, and their plan jobs start
 * together: each would look before its sisters were registered, see one, and take everything. So the refs
 * `round/*` that point at THIS commit are listed (they exist before any run does); while fewer runs on this
 * commit than refs are registered, wait (5 s at a time, 30 s at most) and ask again. A stale ref (a round pushed on
 * this commit last week) can only cost the 30 seconds: after them, the runs that exist are the count.
 *
 * WHEN A LATER ROUND STARTS BESIDE ONE THAT ALREADY TOOK MORE: it gets the share for the rounds there are now
 * (13 of two, 8 of three, at least 6), and the account is a little over until the first one's parts end: the
 * first holds up to 20 and the second 13, 33 of the 26, so for that stretch a CI run's last jobs wait for a part to
 * finish (a part ends about every minute at that load). Parts above the free machines only queue; none is lost.
 *
 * WHY 20 AT MOST. From a simulation on measured part minutes (a PR round of 42 parts, longest first, the 4 to 6
 * minutes of plan and build before the first part): a lone round finishes in 55 min at 15, 46 at 20, 40 at 24, 32
 * at 29 (list order costs up to 10 minutes more). More than 29 gains nothing. 20 is where a second round
 * arriving beside a lone one overcommits the account by 5 and not 14 (15 would overcommit by none and give a lone
 * round nothing over its old 57). Three together at 9 each: about 86 minutes, the 2,160 machine-minutes of
 * three rounds on 27 machines, with the 11 left free for other checks. The figures are in the pull request. All of this
 * paragraph was worked out on 12 Dec for 29 shared machines, and has not been worked out again for the 26 of today.
 *
 * ANY ERROR (no token, no `gh`, the API refusing or rate-limited): the fallback is 8, a third of 26, so that
 * three rounds that all fell back still fit; it says so.
 */
import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ACCOUNT_JOBS = 40;
export const RESERVED = 14;
/** The machines every round in flight shares. */
export const SHARED = ACCOUNT_JOBS - RESERVED;
export const CAP_MIN = 6;
export const CAP_MAX = 20;
/** A third of the shared machines: three rounds that all hit an error still fit within them. */
export const CAP_FALLBACK = Math.floor(SHARED / 3);
/** The workflows whose runs are rounds. */
export const ROUND_WORKFLOWS = ["round.yml", "nightly.yml", "weekly.yml"];
const IN_FLIGHT = ["in_progress", "queued", "pending", "waiting"];
export const SETTLE_STEP_SECONDS = 5;
export const SETTLE_MAX_STEPS = 6;

/** The cap when `rounds` rounds (this one included) are in flight, or the fallback when that could not be counted. */
export function roundCap(rounds) {
  if (!Number.isInteger(rounds) || rounds < 1) return { cap: CAP_FALLBACK, reason: `the rounds in flight could not be counted, so the fixed ${CAP_FALLBACK}` };
  const raw = Math.floor(SHARED / rounds);
  const cap = Math.min(CAP_MAX, Math.max(CAP_MIN, raw));
  const bound = raw > CAP_MAX ? ` (held to the most, ${CAP_MAX})` : raw < CAP_MIN ? ` (held to the least, ${CAP_MIN})` : "";
  return { cap, reason: `${rounds} round(s) in flight together share ${SHARED} of the ${ACCOUNT_JOBS} machines (${RESERVED} stay free for CI and the deploy): ${SHARED} ÷ ${rounds} = ${raw}${bound}` };
}

const isRound = (run) => ROUND_WORKFLOWS.some((w) => String(run?.path ?? "").split("@")[0].endsWith(`/${w}`));

/** The runs of rounds in flight, each once. Throws on anything GitHub did not answer. */
function roundsInFlight(ask) {
  const seen = new Map();
  for (const status of IN_FLIGHT) {
    for (const run of ask(`repos/${ask.repo}/actions/runs?status=${status}&per_page=100`).workflow_runs ?? []) if (isRound(run)) seen.set(run.id, run);
  }
  return [...seen.values()];
}

/**
 * How many rounds are in flight, this one included: the rounds on OTHER commits, plus this commit's set (the
 * larger of the round/* refs pointing at it and the runs registered on it, once the refs' runs have had up to
 * 30 seconds to appear). `sleep(seconds)` is injected so a test need not wait.
 *
 * @param {string} repo
 * @param {{ sha?: string, runId?: string }} here
 * @param {(args: string[]) => { status: number | null, stdout: string, stderr: string }} [gh]
 * @param {(seconds: number) => unknown} [sleep]
 * @returns {number}
 */
export function countRounds(repo, { sha, runId }, gh = (args) => spawnSync("gh", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }), sleep = (s) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000)) {
  const ask = (path) => {
    const r = gh(["api", path]);
    if (r.status !== 0) throw new Error(`gh api ${path}: ${(r.stderr || r.stdout || "").trim().slice(0, 200)}`);
    return JSON.parse(r.stdout);
  };
  ask.repo = repo;
  let sisters = 0;
  if (sha) {
    const list = ask(`repos/${repo}/git/matching-refs/heads/round/`);
    sisters = (Array.isArray(list) ? list : []).filter((r) => r?.object?.sha === sha).length;
  }
  for (let waited = 0; ; waited += 1) {
    const runs = roundsInFlight(ask);
    const mine = new Set(runs.filter((r) => sha && r.head_sha === sha).map((r) => r.id));
    if (runId !== undefined && runId !== "") mine.add(Number(runId));
    const others = runs.filter((r) => !mine.has(r.id)).length;
    // This commit's rounds: never fewer than this run itself.
    const here = Math.max(mine.size, 1);
    if (here >= sisters || waited >= SETTLE_MAX_STEPS) return others + here;
    sleep(SETTLE_STEP_SECONDS);
  }
}

// Run as a script (not imported by a test).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY || "GHajaymore/Golf-Tournament-Organizer";
  let decided;
  try {
    decided = roundCap(countRounds(repo, { sha: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID }));
  } catch (e) {
    decided = { cap: CAP_FALLBACK, reason: `GitHub could not be asked which rounds are in flight (${e instanceof Error ? e.message : String(e)}), so the fixed ${CAP_FALLBACK}` };
  }
  const reason = decided.reason.replace(/\n/g, " ");
  console.log(`cap=${decided.cap}`);
  console.log(`reason=${reason}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `cap=${decided.cap}\ncapreason=${reason}\n`);
}
