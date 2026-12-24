/**
 * THE MUTATION RATCHET'S ARITHMETIC — pure, so a test can hold it without
 * running Stryker (`src/lib/__tests__/mutation-ratchet.test.ts`).
 *
 * `scripts/mutation.mjs` runs Stryker and hands its report here. Three
 * questions, each answered once:
 *
 *   scoresOf        the score of each module in a Stryker JSON report
 *   ratchetFalls    which modules in scope are below their baseline (or not
 *                   measured, or have none) — the ratchet FAILS on any
 *   raisedBaseline  the baseline after a run: each module at the HIGHER of its
 *                   old floor and its new score. It never lowers a floor; a
 *                   lower score is said and the old floor kept.
 *
 * THE ARITHMETIC CORE (2026-10-31, backlog A7). The full set in
 * `stryker.config.mjs` is hours on one machine. The nightly round mutates the
 * modules where a wrong stroke or a wrong cent is invisible on most fixtures —
 * the reason money and handicap changes keep three rounds
 * (`ARITHMETIC_KEEPS_THREE_ROUNDS` in `layers.mjs`):
 *
 *   handicap.ts         Course and Playing Handicap, rounded once (Rule 6.1, 6.2)
 *   round-handicap.ts   which figure a round prices off (frozen, committee, member)
 *   round-allowance.ts  the allowance a round plays at (Appendix C)
 *   stroke.ts           strokes by stroke index (Rule 6.2, Appendix E)
 *   team.ts             a side's strokes and a match's strokes off the low
 *   money.ts            the split to the cent, the pot, the settle-up
 *   skins.ts            who won which skin, and the carries
 *   skins-pot.ts        the skins split, and the night's purse
 *
 * `gameNets` (services/expenses.ts) is the SINK every side game's money passes
 * through, and it reads the database: the unit suite cannot reach it, so a
 * mutant of it would only ever be "no coverage". Its arithmetic is these
 * modules (`splitExactly`, `skinsPot`, `derivedNets`); the sink itself is held
 * by the audit suite (`vitest.audit.config.ts`) against real rows.
 */
import { relative, join, sep } from "node:path";

export const ARITHMETIC_CORE = [
  "src/lib/domain/handicap.ts",
  "src/lib/domain/round-handicap.ts",
  "src/lib/round-allowance.ts",
  "src/lib/domain/stroke.ts",
  "src/lib/domain/team.ts",
  "src/lib/domain/money.ts",
  "src/lib/domain/skins.ts",
  "src/lib/domain/skins-pot.ts",
  // Who holds which place in a knockout, and who has none (the ruling on a flight of one, 24 Dec 2026).
  "src/lib/domain/bracket.ts",
];

/** The scopes a run can be asked for. "all" is every module in stryker.config.mjs. */
export function modulesOfScope(scope, all) {
  if (scope === "arithmetic") return ARITHMETIC_CORE;
  if (scope === "all") return all;
  throw new Error(`unknown mutation scope "${scope}" — arithmetic or all`);
}

/**
 * WHAT COUNTS AS CAUGHT — and why a plain timeout does not (measured 2026-10-31).
 *
 * Stryker reports a mutant TIMEOUT for two different things. One is a loop the
 * mutant made endless: Stryker counts the hits and stops it ("Hit limit
 * reached"), the same on every machine. That is caught. The other is the
 * covering tests simply taking longer than the timeout — and that depends on
 * the machine and its load. Three equivalent mutants in `skins.ts` (a
 * condition no card with a number on every hole can tell apart) were TIMEOUT
 * in a full run at concurrency 8 and SURVIVED in the incremental run after it:
 * 96.77% one night, 91.94% the next, with nothing changed. A ratchet that
 * moves on the machine's load fails for no reason, and is soon ignored.
 *
 * So a timeout is caught only when Stryker stopped a loop; any other timeout
 * counts as not caught, the same as a survivor. That can only make the score
 * LOWER than the truth, never higher, and it is the same on every machine.
 * `timeoutMS` in stryker.config.mjs is long enough that a mutant whose tests
 * merely run slowly finishes and is judged on its assertions.
 */
const caught = (m) => m.status === "Killed" || (m.status === "Timeout" && /hit limit/i.test(m.statusReason ?? ""));
const notCaught = (m) => m.status === "Survived" || m.status === "NoCoverage" || (m.status === "Timeout" && !caught(m));

/**
 * A PLAIN TIMEOUT IS NEVER CARRIED TO THE NEXT NIGHT (15 Dec 2026).
 *
 * Stryker's incremental file re-uses a result whose code and covering tests look unchanged, and it
 * treats a Timeout like a kill: it keeps it. The ratchet does not (above): a plain timeout is NOT
 * caught. So a test written to catch one is never run against it. Nightly G133 (15 Dec) said
 * "2513 of 2513 mutant result(s) are reused", and skins-pot.ts stayed at 264 of 267 on the very
 * night its new tests should have caught 649 and 654. Taking these out of the file before Stryker
 * starts makes it test them again; every other result is still re-used.
 * @returns {{ report: unknown, dropped: number }} a copy without them, and how many went
 */
export function withoutPlainTimeouts(incremental) {
  let dropped = 0;
  const files = {};
  for (const [file, entry] of Object.entries(incremental?.files ?? {})) {
    const mutants = (entry.mutants ?? []).filter((m) => {
      const plain = m.status === "Timeout" && !caught(m);
      if (plain) dropped += 1;
      return !plain;
    });
    files[file] = { ...entry, mutants };
  }
  return { report: { ...incremental, files }, dropped };
}

/**
 * Score per module, from a Stryker JSON report (mutation-testing-report-schema). Paths as the repo spells them.
 * @returns {Record<string, { score: number, detected: number, undetected: number, survivors: unknown[] }>}
 */
export function scoresOf(report, root = process.cwd()) {
  /** @type {Record<string, { score: number, detected: number, undetected: number, survivors: unknown[] }>} */
  const out = {};
  for (const [file, data] of Object.entries(report.files ?? {})) {
    const rel = (relative(root, join(root, file)) || file).split(sep).join("/");
    let detected = 0;
    let undetected = 0;
    const survivors = [];
    for (const m of data.mutants ?? []) {
      if (caught(m)) detected += 1;
      else if (notCaught(m)) {
        undetected += 1;
        survivors.push(m);
      }
    }
    const total = detected + undetected;
    out[rel] = {
      score: total === 0 ? 100 : Math.round((detected / total) * 10000) / 100,
      detected,
      undetected,
      survivors,
    };
  }
  return out;
}

/**
 * ONE MUTANT OF SLACK PER MODULE (2026-11-02).
 *
 * The nightly of 2 Nov held production on `stroke.ts` at 207 of 271 caught against a floor of
 * 208: one mutant (`NUMBER_WORDS = {}`) killed on the build machine timed out on the slower
 * runner, and a plain timeout counts as not caught (above). A floor written at exactly the figure
 * one machine measured is one slow mutant away from failing on another.
 *
 * So a module may sit ONE caught mutant below its floor and the ratchet holds — and that is said,
 * by name, in the score line the verdict prints (`headline`), so slack in use is never silent. Two
 * below fails. The slack is a COUNT of mutants, not a percentage: the floor is turned into the
 * number of mutants it asks of this run's total (`floorCount`), and the comparison is of counts.
 */
export const SLACK_MUTANTS = 1;

/** A percentage as the report rounds it (two places), so a floor compares with a score exactly as written. */
const pct = (detected, total) => (total === 0 ? 100 : Math.round((detected / total) * 10000) / 100);

/**
 * The fewest caught mutants, of `total`, whose score reaches `floor` — the floor as a count.
 * `total + 1` when no count can reach it (a floor above 100).
 */
export function floorCount(floor, total) {
  for (let k = 0; k <= total; k += 1) if (pct(k, total) >= floor) return k;
  return total + 1;
}

/** Below its floor by more than the slack: the module the ratchet fails on. */
function measuredAgainstFloor(now, floor) {
  const total = now.detected + now.undetected;
  const need = floorCount(floor, total);
  return { total, need, short: need - now.detected };
}

/** Every module in scope that is below its floor by more than the slack, unmeasured, or without a floor. Empty means the ratchet held. */
export function ratchetFalls(scores, baseline, inScope) {
  const falls = [];
  for (const file of inScope) {
    const floor = baseline[file];
    const now = scores[file];
    if (typeof floor !== "number") falls.push({ file, why: `mutated and has no baseline — add it with --write-baseline` });
    else if (!now) falls.push({ file, why: `in the baseline at ${floor}% and not measured in this run` });
    else {
      const { total, need, short } = measuredAgainstFloor(now, floor);
      if (short > SLACK_MUTANTS) {
        falls.push({
          file,
          why: `${now.score}% is below its baseline of ${floor}% — ${now.detected} of ${total} caught, the floor asks ${need}, and a module has ${SLACK_MUTANTS} mutant of slack`,
          score: now.score,
          floor,
        });
      }
    }
  }
  return falls;
}

/** The modules in scope below their floor but within the slack: the ratchet held on them, and says so. */
export function ratchetSlack(scores, baseline, inScope) {
  const slack = [];
  for (const file of inScope) {
    const floor = baseline[file];
    const now = scores[file];
    if (typeof floor !== "number" || !now) continue;
    const { total, need, short } = measuredAgainstFloor(now, floor);
    if (short > 0 && short <= SLACK_MUTANTS) slack.push({ file, detected: now.detected, need, total, score: now.score, floor });
  }
  return slack;
}

/**
 * The baseline after a run of `inScope`: a floor rises to the new score, and
 * never falls. `kept` lists the modules that scored lower than their floor —
 * a baseline is not lowered by this script, ever; that is a hand edit, in a
 * commit that says why.
 */
export function raisedBaseline(baseline, scores, inScope) {
  const modules = { ...baseline };
  const kept = [];
  const missing = [];
  for (const file of inScope) {
    const now = scores[file];
    if (!now) {
      missing.push(file);
      continue;
    }
    const floor = baseline[file];
    if (typeof floor === "number" && now.score < floor) kept.push({ file, score: now.score, floor });
    else modules[file] = now.score;
  }
  return { modules, kept, missing };
}

/**
 * One line the round's verdict reads (round.mjs keeps a command layer's first line).
 * `slack` (from `ratchetSlack`) is named at its end, so a module living on its one mutant of
 * slack is in the verdict and not only in a log.
 */
export function headline(scores, inScope, scope, slack = []) {
  let d = 0;
  let u = 0;
  for (const file of inScope) {
    if (!scores[file]) continue;
    d += scores[file].detected;
    u += scores[file].undetected;
  }
  const pct = ((d / Math.max(1, d + u)) * 100).toFixed(2);
  const per = inScope
    .filter((f) => scores[f])
    .map((f) => `${f.split("/").pop()} ${scores[f].score}%`)
    .join(", ");
  const used = slack.length
    ? `; ON ITS ONE MUTANT OF SLACK: ${slack.map((s) => `${s.file.split("/").pop()} (${s.detected} of ${s.total} caught, floor ${s.need})`).join(", ")}`
    : "";
  return `Mutation score (${scope}): ${pct}% — ${d} of ${d + u} mutants caught; ${per}${used}`;
}
