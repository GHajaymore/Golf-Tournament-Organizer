#!/usr/bin/env node
/**
 * ONE OF THE NIGHT'S MUTATION PARTS (23 Dec 2026): break its pieces of the arithmetic core, COUNT, judge nothing.
 *
 *     node scripts/qa/mutation-part.mjs --part=team --concurrency 4
 *     node scripts/qa/mutation-part.mjs --part=team --report-only      count the last run's report, run nothing
 *
 * Which pieces a part holds, and why they are cut as they are, is `MUTATION_PARTS` in `mutation-ratchet.mjs`.
 * This does three things around `scripts/mutation.mjs`, which still runs Stryker:
 *
 *   before   takes out of last night's incremental file everything that is not this part's (`keepPieces`): the
 *            file may be the whole night's, and Stryker would report another part's old results as this one's.
 *            (mutation.mjs then takes out the plain timeouts, as it always has, so they are tried again.)
 *   run      `mutation.mjs --quiet --mutate <this part's files and lines>`, with no `--ratchet`: the floors are
 *            asked once, by the round's verdict, on each module's whole count (`judgeParts`, called by merge.mjs)
 *   after    prints the part's counts as its FIRST line, which is the one round.mjs hands on to the verdict
 *
 * Exits badly, and says so on a ✗ line, when there is no such part, when the list of parts does not hold every
 * piece of the core once, when Stryker stopped, when a piece had no mutant measured, or when a mutant ended
 * with no answer (`unansweredOf`).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MUTATION_PARTS, countsOf, keepPieces, mutateArgOf, partLine, partsProblems, unansweredOf } from "./mutation-ratchet.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REPORT = join(root, "reports", "mutation", "mutation.json");
const INCREMENTAL = join(root, "reports", "stryker-incremental.json");

const args = process.argv.slice(2);
const name = args.find((a) => a.startsWith("--part="))?.slice("--part=".length) ?? "";
const reportOnly = args.includes("--report-only");
/** Handed on to Stryker as they are (`--concurrency 4`). */
const passThrough = args.filter((a) => !a.startsWith("--part=") && a !== "--report-only");
const part = MUTATION_PARTS.find((p) => p.name === name);

const refusals = partsProblems();
if (!part) refusals.push(`there is no part "${name}": ${MUTATION_PARTS.map((p) => p.name).join(", ")}`);
if (passThrough.some((a) => /^--(mutate|scope|ratchet|write-baseline)\b/.test(a))) refusals.push("a part names its own files and holds no floor: it takes no --mutate, --scope, --ratchet or --write-baseline");
if (!part || refusals.length) {
  for (const r of refusals) console.error(`✗ ${r}`);
  process.exit(1);
}

let minutes = null;
let said = "";
if (!reportOnly) {
  const files = mutateArgOf(part.holds, (file) => readFileSync(join(root, file), "utf8"));
  if (existsSync(INCREMENTAL)) writeFileSync(INCREMENTAL, JSON.stringify(keepPieces(JSON.parse(readFileSync(INCREMENTAL, "utf8")), part.holds)));
  const t0 = Date.now();
  const res = spawnSync(process.execPath, [join("scripts", "mutation.mjs"), "--quiet", ...passThrough, "--mutate", files], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  minutes = Math.round((Date.now() - t0) / 6000) / 10;
  said = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  if (res.status !== 0) {
    console.error(said || `✗ mutation.mjs did not start: ${res.error?.message ?? "no reason given"}`);
    process.exit(res.status ?? 1);
  }
}
if (!existsSync(REPORT)) {
  console.error("✗ no report at reports/mutation/mutation.json, so nothing to count");
  process.exit(1);
}

const report = JSON.parse(readFileSync(REPORT, "utf8"));
const counts = countsOf(report, part.holds, root);
const unanswered = unansweredOf(report, part.holds);
console.log(partLine(part.name, counts, minutes));
for (const [piece, [d, u]] of Object.entries(counts)) console.log(`  ${piece}   ${d} caught, ${u} not`);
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
