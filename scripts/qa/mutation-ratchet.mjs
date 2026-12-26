/**
 * THE MUTATION RATCHET'S ARITHMETIC — pure, so a test can hold it without
 * running Stryker (`src/lib/__tests__/mutation-ratchet.test.ts`).
 *
 * `scripts/mutation.mjs` runs Stryker and hands its report here. Four
 * questions, each answered once:
 *
 *   scoresOf        the score of each module in a Stryker JSON report
 *   ratchetFalls    which modules in scope are below their baseline (or not
 *                   measured, or have none) — the ratchet FAILS on any
 *   judgeParts      the same three, for a night whose modules were broken on several
 *                   machines: the parts' counts added up, then judged once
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
export const caught = (m) => m.status === "Killed" || (m.status === "Timeout" && /hit limit/i.test(m.statusReason ?? ""));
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
 *
 * NOR IS A CRASH, for all this function is called (25 Dec 2026). A mutant whose test process died (RuntimeError), or that was never reached (Pending), has no
 * answer at all, and Stryker re-uses that too: the night of 25 Dec was started again and failed in the same place on the same
 * stored crash, while the mutant run afresh was judged like any other. An Ignored or CompileError one is the same every time.
 * @returns {{ report: unknown, dropped: number }} a copy without them, and how many went
 */
export function withoutPlainTimeouts(incremental) {
  let dropped = 0;
  const files = {};
  for (const [file, entry] of Object.entries(incremental?.files ?? {})) {
    const mutants = (entry.mutants ?? []).filter((m) => {
      const unsettled = (m.status === "Timeout" && !caught(m)) || m.status === "RuntimeError" || m.status === "Pending";
      if (unsettled) dropped += 1;
      return !unsettled;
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

/**
 * THE NIGHT'S PARTS (23 Dec 2026): the core is broken on seven machines at once, and judged in ONE place.
 *
 * It ran on one machine and was the last part of the round to finish by two to three hours (20 Dec: the
 * other parts ended at 11:02, this one at 13:04; 23 Dec: 10:55 and 13:39), with every other machine idle and
 * the deploy waiting. Now each part breaks its own PIECES of the core and only COUNTS. No part compares
 * anything with a floor: the verdict job adds the pieces of each module together and asks the same
 * `ratchetFalls`, `ratchetSlack` and `headline` a run on one machine asks (`judgeParts`). So a module has one
 * floor, one mutant of slack and one judgement, however many machines broke it.
 *
 * A PIECE is a whole module ("src/lib/domain/team.ts"), or one share of a module that is cut
 * ("src/lib/round-allowance.ts#2"). A cut is written as the NAME of an exported function at the top level
 * of the file, never as a line number: a line number is wrong the day after somebody edits the file, and
 * Stryker leaves out, without a word, a mutant that lies across the edge of the range it was given. A
 * function at the top level starts on a line nothing before it reaches, so nothing lies across one.
 *
 * WHY THESE SEVEN. Stryker's reports for the nights of 9 to 23 Dec say where the time goes, and it is not
 * the number of mutants: a mutant in code that runs as a file LOADS is tried against the whole unit suite,
 * and when nothing catches it that is 8 to 14 minutes of one core. All 37 plain timeouts of 23 Dec are of
 * that kind, and round-allowance.ts has 15 of them. Core-minutes for each part with nothing remembered, on
 * the slowest runner seen (a first run of 10.6 minutes): 139, 136, 183, 189, 168, 180, 182. Four at a time
 * and with the set-up and first run, that is 45 to 65 minutes a part. An eighth part would pay another 14
 * minutes of set-up to take a few minutes off the longest.
 * @type {Record<string, string[]>}
 */
export const MODULE_CUTS = {
  // 733 mutants, a third of all the time: the figures; what the round says of a side's figure; one player's figure.
  "src/lib/round-allowance.ts": ["teamAllowanceWords", "individualAllowanceFor"],
};

/** Which part of the night breaks which piece. Every piece of ARITHMETIC_CORE is in exactly one (`partsProblems`). */
export const MUTATION_PARTS = [
  { name: "allowance-1", holds: ["src/lib/round-allowance.ts#1"] },
  { name: "allowance-2", holds: ["src/lib/round-allowance.ts#2"] },
  { name: "allowance-3-money", holds: ["src/lib/round-allowance.ts#3", "src/lib/domain/money.ts"] },
  { name: "handicap", holds: ["src/lib/domain/handicap.ts"] },
  { name: "team", holds: ["src/lib/domain/team.ts"] },
  { name: "stroke", holds: ["src/lib/domain/stroke.ts", "src/lib/domain/round-handicap.ts"] },
  { name: "skins", holds: ["src/lib/domain/skins.ts", "src/lib/domain/skins-pot.ts"] },
];

const fileOf = (piece) => piece.split("#")[0];

/** The pieces a module is broken in: itself, or every share of it. */
export function piecesOf(file, cuts = MODULE_CUTS) {
  const at = cuts[file] ?? [];
  return at.length === 0 ? [file] : Array.from({ length: at.length + 1 }, (_, i) => `${file}#${i + 1}`);
}

/** What is wrong with a list of parts: a piece of the core in none of them, or in two, or one nobody asked for. Empty is right. */
export function partsProblems(parts = MUTATION_PARTS, core = ARITHMETIC_CORE, cuts = MODULE_CUTS) {
  const wanted = core.flatMap((file) => piecesOf(file, cuts));
  const held = parts.flatMap((p) => p.holds);
  const problems = [];
  for (const piece of wanted) {
    const times = held.filter((h) => h === piece).length;
    if (times === 0) problems.push(`${piece} is in no part, so nothing would break it`);
    if (times > 1) problems.push(`${piece} is in ${times} parts, so it would be counted ${times} times`);
  }
  for (const piece of new Set(held)) if (!wanted.includes(piece)) problems.push(`${piece} is in a part and is not a piece of the core`);
  return problems;
}

/**
 * The first and last line of a share in `source`, or null for a module that is not cut. Throws when a cut
 * is not found exactly once: a share guessed at would leave mutants untried.
 */
export function linesOfPiece(piece, source, cuts = MODULE_CUTS) {
  const [file, share] = piece.split("#");
  if (!share) return null;
  const lines = String(source).split(/\r?\n/);
  const starts = (cuts[file] ?? []).map((name) => {
    const found = lines.flatMap((l, i) => (new RegExp(`^export (?:async )?function ${name}\\b`).test(l) ? [i + 1] : []));
    if (found.length !== 1) throw new Error(`${file} is cut at "export function ${name}", found ${found.length} times — name another function in MODULE_CUTS (scripts/qa/mutation-ratchet.mjs)`);
    return found[0];
  });
  const edges = [1, ...starts, lines.length + 1];
  const k = Number(share);
  if (!(k >= 1 && k < edges.length)) throw new Error(`${piece}: ${file} has ${edges.length - 1} share(s)`);
  if (!(edges[k] > edges[k - 1])) throw new Error(`${piece} has no lines: the cuts of ${file} in MODULE_CUTS are not in the order of the file`);
  return { start: edges[k - 1], end: edges[k] - 1 };
}

/** The value of Stryker's `--mutate` for a part's pieces. `sourceOf(file)` is the file's text. */
export function mutateArgOf(pieces, sourceOf, cuts = MODULE_CUTS) {
  return pieces
    .map((piece) => {
      const lines = linesOfPiece(piece, piece.includes("#") ? sourceOf(fileOf(piece)) : "", cuts);
      return lines ? `${fileOf(piece)}:${lines.start}-${lines.end}` : piece;
    })
    .join(",");
}

/**
 * A Stryker report (or its incremental file, the same shape) with only these pieces' mutants in it.
 *
 * Needed before a part starts: Stryker carries every mutant it finds in the incremental file and is not
 * asked to try INTO the new report, so a part given the whole night's file (the first night, or another
 * part's) would report old results for modules it never broke. The lines are read in the report's own copy
 * of the source, because that is what its mutants' places are places in. A cut that copy does not have
 * drops the module: its mutants are tried again, never guessed at.
 */
export function keepPieces(report, pieces, cuts = MODULE_CUTS) {
  const files = {};
  for (const [name, entry] of Object.entries(report?.files ?? {})) {
    const file = name.split("\\").join("/");
    const mine = pieces.filter((p) => fileOf(p) === file);
    if (mine.length === 0) continue;
    let ranges;
    try {
      ranges = mine.map((p) => linesOfPiece(p, entry.source, cuts));
    } catch {
      continue;
    }
    const inside = (m) => ranges.some((r) => r === null || (m.location.start.line >= r.start && m.location.end.line <= r.end));
    files[name] = { ...entry, mutants: (entry.mutants ?? []).filter(inside) };
  }
  return { ...report, files };
}

/**
 * The mutants of each piece that ENDED WITH NO ANSWER, counted by status (RuntimeError, CompileError, Ignored, Pending):
 * neither caught nor not caught, so `scoresOf` leaves them out without a word, and a module could be judged on fewer
 * mutants than it has (QA, 23 Dec 2026). One whose test process died is asked once more first (`mutation-crashes.mjs`). A piece with none is absent.
 * @returns {Record<string, Record<string, number>>}
 */
export function unansweredOf(report, pieces, cuts = MODULE_CUTS) {
  /** @type {Record<string, Record<string, number>>} */
  const out = {};
  for (const piece of pieces) {
    for (const entry of Object.values(keepPieces(report, [piece], cuts).files)) {
      for (const m of entry.mutants) {
        if (caught(m) || notCaught(m)) continue;
        out[piece] ??= {};
        out[piece][m.status] = (out[piece][m.status] ?? 0) + 1;
      }
    }
  }
  return out;
}

/**
 * How many mutants of each piece were caught and not, by the same count `scoresOf` makes. A piece the report has no judged
 * mutant of is absent, and so is a piece with any that ended with no answer: the verdict then reads its module as not measured.
 * @returns {Record<string, number[]>}
 */
export function countsOf(report, pieces, root = process.cwd(), cuts = MODULE_CUTS) {
  /** @type {Record<string, number[]>} */
  const counts = {};
  const unanswered = unansweredOf(report, pieces, cuts);
  for (const piece of pieces) {
    if (unanswered[piece]) continue;
    const s = scoresOf(keepPieces(report, [piece], cuts), root)[fileOf(piece)];
    if (s && s.detected + s.undetected > 0) counts[piece] = [s.detected, s.undetected];
  }
  return counts;
}

/**
 * The first line a part prints: words for whoever opens its log, and the counts the verdict adds up.
 * @param {string} name
 * @param {Record<string, number[]>} counts
 * @param {number | null} [minutes]
 */
export function partLine(name, counts, minutes = null) {
  const caughtIn = Object.values(counts).reduce((n, [d]) => n + d, 0);
  const total = Object.values(counts).reduce((n, [d, u]) => n + d + u, 0);
  return `Mutation part ${name}${minutes === null ? "" : ` (${minutes} min)`}: ${caughtIn} of ${total} mutants caught, judged in the round's verdict; counts ${JSON.stringify(counts)}`;
}

/** `partLine`, read back; null for any other line, or counts that are not counts. */
export function readPartLine(line) {
  const m = /^Mutation part (\S+)(?: \(([\d.]+) min\))?: .*; counts (\{.*\})$/.exec(String(line ?? "").trim());
  if (!m) return null;
  let counts;
  try {
    counts = JSON.parse(m[3]);
  } catch {
    return null;
  }
  const isCount = (n) => Number.isInteger(n) && n >= 0;
  if (!Object.values(counts).every((c) => Array.isArray(c) && c.length === 2 && c.every(isCount) && c[0] + c[1] > 0)) return null;
  return { name: m[1], minutes: m[2] ? Number(m[2]) : null, counts };
}

/**
 * THE NIGHT, JUDGED ONCE: every part's line in, one score line and one list of falls out.
 *
 * A module is judged only when EVERY piece of it was counted, once. One that was not is `unmeasured`: not a
 * fall (nothing says the tests got weaker) and not a pass — the verdict is INCOMPLETE on it (merge.mjs).
 * @returns {{ line: string | null, falls: ReturnType<typeof ratchetFalls>, held: number, unmeasured: string[] }}
 */
export function judgeParts(lines, baseline, core = ARITHMETIC_CORE, cuts = MODULE_CUTS) {
  /** @type {Map<string, number[][]>} */
  const got = new Map();
  const parts = lines.map(readPartLine).filter((p) => p !== null);
  for (const p of parts) for (const [piece, c] of Object.entries(p.counts)) got.set(piece, [...(got.get(piece) ?? []), c]);
  /** @type {Record<string, { score: number, detected: number, undetected: number, survivors: unknown[] }>} */
  const scores = {};
  const unmeasured = [];
  for (const file of core) {
    const pieces = piecesOf(file, cuts).map((piece) => got.get(piece) ?? []);
    if (!pieces.every((times) => times.length === 1)) {
      unmeasured.push(file);
      continue;
    }
    const detected = pieces.reduce((n, [[d]]) => n + d, 0);
    const undetected = pieces.reduce((n, [[, u]]) => n + u, 0);
    scores[file] = { score: pct(detected, detected + undetected), detected, undetected, survivors: [] };
  }
  const measured = core.filter((file) => scores[file]);
  const falls = ratchetFalls(scores, baseline, measured);
  const longest = Math.max(0, ...parts.map((p) => p.minutes ?? 0));
  const line =
    measured.length === 0
      ? null
      : `${headline(scores, measured, "arithmetic", ratchetSlack(scores, baseline, measured))}${unmeasured.length ? `; NOT MEASURED WHOLE: ${unmeasured.map((f) => f.split("/").pop()).join(", ")}` : ""} (${parts.length} parts, the longest ${longest} min)`;
  return { line, falls, held: measured.length - falls.length, unmeasured };
}
