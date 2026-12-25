#!/usr/bin/env node
/**
 * ONE OF THE NIGHT'S MUTATION PARTS (23 Dec 2026): break its pieces of the arithmetic core, COUNT, judge nothing.
 *
 *     node scripts/qa/mutation-part.mjs --part=team --concurrency 4
 *     node scripts/qa/mutation-part.mjs --part=team --report-only      count the last run's report, run nothing
 *
 * Which pieces a part holds, and why they are cut as they are, is `MUTATION_PARTS` in `mutation-ratchet.mjs`.
 * This does four things around `scripts/mutation.mjs`, which still runs Stryker:
 *
 *   before   takes out of last night's incremental file everything that is not this part's (`keepPieces`): the
 *            file may be the whole night's, and Stryker would report another part's old results as this one's.
 *            (mutation.mjs then takes out the plain timeouts and the crashes, so they are tried again.)
 *   run      `mutation.mjs --quiet --mutate <this part's files and lines>`, with no `--ratchet`: the floors are
 *            asked once, by the round's verdict, on each module's whole count (`judgeParts`, called by merge.mjs)
 *   again    when a mutant lost its test process twice (Prisma's engine, SIGABRT) and so has no answer, runs
 *            Stryker ONCE more for those mutants only (`askOnceMore` in mutation-crashes.mjs, with its limits)
 *   after    prints the part's counts as its FIRST line, which is the one round.mjs hands on to the verdict,
 *            and how many test processes died, every night
 *
 * Exits badly, and says so on a ✗ line, when there is no such part, when the list of parts does not hold every
 * piece of the core once, when Stryker stopped, when a piece had no mutant measured, or when a mutant ended
 * with no answer (`unansweredOf`).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { limitsFor } from "./layers.mjs";
import { abortsIn, abortsLine, askOnceMore, extraRunLimitMs } from "./mutation-crashes.mjs";
import { MUTATION_PARTS, countsOf, keepPieces, mutateArgOf, partLine, partsProblems, unansweredOf } from "./mutation-ratchet.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPORT = join(root, "reports", "mutation", "mutation.json");
const INCREMENTAL = join(root, "reports", "stryker-incremental.json");
const LOG = join(root, "reports", "mutation", "stryker.log");
/** The first run's log, kept beside the extra run's: it is the one that says what the process died of. */
const FIRST_LOG = join(root, "reports", "mutation", "stryker-first-run.log");

const args = process.argv.slice(2);
const name = args.find((a) => a.startsWith("--part="))?.slice("--part=".length) ?? "";
const reportOnly = args.includes("--report-only");
/** Handed on to Stryker as they are (`--concurrency 4`). */
const passThrough = args.filter((a) => !a.startsWith("--part=") && a !== "--report-only");
const part = MUTATION_PARTS.find((p) => p.name === name);

const refusals = partsProblems();
if (!part) refusals.push(`there is no part "${name}": ${MUTATION_PARTS.map((p) => p.name).join(", ")}`);
if (passThrough.some((a) => /^--(mutate|scope|ratchet|write-baseline)\b/.test(a))) refusals.push("a part names its own files and holds no floor: it takes no --mutate, --scope, --ratchet or --write-baseline");
if (passThrough.includes("--keep-timeouts")) refusals.push("a part tries last night's plain timeouts again: --keep-timeouts is for its own extra run");
if (!part || refusals.length) {
  for (const r of refusals) console.error(`✗ ${r}`);
  process.exit(1);
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const minutesSince = (t0) => Math.round((Date.now() - t0) / 6000) / 10;
/** Every test process that died in the run this log is of, or null when there is no log. */
const abortsOf = (path) => (existsSync(path) ? abortsIn(readFileSync(path, "utf8")) : null);

let minutes = null;
let said = "";
/** Starts Stryker again on the results saved now, for at most this many milliseconds. Null when nothing was run. */
let startAgain = null;
if (!reportOnly) {
  const files = mutateArgOf(part.holds, (file) => readFileSync(join(root, file), "utf8"));
  if (existsSync(INCREMENTAL)) writeFileSync(INCREMENTAL, JSON.stringify(keepPieces(JSON.parse(readFileSync(INCREMENTAL, "utf8")), part.holds)));
  const command = [join("scripts", "mutation.mjs"), "--quiet", ...passThrough, "--mutate", files];
  const stryker = (args, timeout) => spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, killSignal: "SIGKILL" });
  const t0 = Date.now();
  const res = stryker(command);
  minutes = minutesSince(t0);
  said = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  if (res.status !== 0) {
    console.error(said || `✗ mutation.mjs did not start: ${res.error?.message ?? "no reason given"}`);
    console.error(abortsLine("first run", abortsOf(LOG)));
    process.exit(res.status ?? 1);
  }
  startAgain = (ms) => stryker([...command, "--keep-timeouts"], ms);
}
if (!existsSync(REPORT)) {
  console.error("✗ no report at reports/mutation/mutation.json, so nothing to count");
  process.exit(1);
}

let report = readJson(REPORT);
const night = [abortsLine(reportOnly ? "last run" : "first run", abortsOf(LOG))];
if (startAgain) {
  // As long as round.mjs gives this part: it stops it five minutes before the workflow's step would.
  const limit = limitsFor({ id: `mutation-${part.name}`, layer: "mutation" }).stepMinutes - 5;
  const t0 = Date.now();
  const again = askOnceMore({
    first: report,
    saved: existsSync(INCREMENTAL) ? readJson(INCREMENTAL) : null,
    pieces: part.holds,
    minutes,
    limit,
    run: (saved) => {
      if (existsSync(LOG)) copyFileSync(LOG, FIRST_LOG);
      writeFileSync(INCREMENTAL, JSON.stringify(saved));
      const res = startAgain(extraRunLimitMs(minutes, limit));
      if (res.status !== 0) {
        const words = `${res.stdout ?? ""}${res.stderr ?? ""}`.replace(/✗/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
        return { why: res.error?.code === "ETIMEDOUT" ? `stopped after ${minutesSince(t0)} min` : words || (res.error?.message ?? `exit ${res.status}`) };
      }
      try {
        return { report: readJson(REPORT), saved: readJson(INCREMENTAL) };
      } catch (e) {
        return { why: `its results could not be read (${e.message})` };
      }
    },
  });
  report = again.report;
  // The next night starts from this file: round.yml keeps it, whatever this part ends with.
  if (again.saved) writeFileSync(INCREMENTAL, JSON.stringify(again.saved));
  night.push(...again.lines);
  if (again.ran) {
    // The artifact holds what was counted, not the extra run's own report (its .html is still that one's).
    writeFileSync(REPORT, JSON.stringify(report));
    const extra = minutesSince(t0);
    night.push(abortsLine(`extra run (${extra} min)`, abortsOf(LOG)));
    minutes = Math.round((minutes + extra) * 10) / 10;
  }
}
const counts = countsOf(report, part.holds, root);
const unanswered = unansweredOf(report, part.holds);
console.log(partLine(part.name, counts, minutes));
for (const [piece, [d, u]] of Object.entries(counts)) console.log(`  ${piece}   ${d} caught, ${u} not`);
for (const l of night) console.log(l);
const empty = part.holds.filter((piece) => !counts[piece] && !unanswered[piece]);
for (const piece of empty) console.error(`✗ ${piece}: no mutant of it was measured`);
for (const [piece, how] of Object.entries(unanswered)) {
  const n = Object.values(how).reduce((sum, k) => sum + k, 0);
  console.error(`✗ ${piece}: ${n} mutant(s) ended with no answer (${Object.entries(how).map(([status, k]) => `${status} ${k}`).join(", ")})`);
}
// The per-module list mutation.mjs prints, for whoever opens this part's log. Its scores are of this part's
// pieces only, so a share of a module can stand under that module's floor here and mean nothing by it.
if (said) console.log(`\n${said}`);
process.exit(empty.length || Object.keys(unanswered).length ? 1 : 0);
