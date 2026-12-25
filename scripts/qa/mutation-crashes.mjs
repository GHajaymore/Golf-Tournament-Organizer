/**
 * A MUTANT WHOSE TEST PROCESS DIED IS ASKED ONCE MORE, IN THE SAME NIGHT (25 Dec 2026, the QA Director's ruling).
 *
 * Some of the unit tests load Prisma's native engine, and now and then that engine takes the whole test process down
 * with it (SIGABRT, `engine.rs:76`). Counted in Stryker's own logs, it happened 17 times in seven nights of main, at
 * least once EVERY night, four of them clean ones. Stryker hides one: it starts the process again and tries the
 * mutant a second time. When both tries die, the mutant is left "RuntimeError", which is no answer at all, and the
 * night is red on a fault that is not about that mutant, nor about the app. Two nights of the seven ended that way:
 * `stroke.ts` 248 (run 51733260550) and `handicap.ts` 550 (run 51853030040).
 *
 * `mutation-part.mjs` runs Stryker, and hands its report to `askOnceMore` here. Everything in this file is pure, or
 * is given what it runs, so `a-crashed-mutant-is-asked-again.test.ts` holds it without Stryker.
 *
 * WHAT MUST NOT BE WEAKENED, and is held by those tests:
 *   - no answer is never an answer: a mutant still without one after the extra run is RED, as it always was;
 *   - only the mutants that crashed are asked again. A plain timeout keeps the answer it had: tried a second time in
 *     one night it would sooner or later pass on a quiet machine, and the count would move with the load;
 *   - at most ONE extra run, and none when more than MAX_ASKED_AGAIN mutants were lost: that many is a finding;
 *   - every process that died is counted and printed every night, also when Stryker's own second try hid it.
 */
import { caught, keepPieces } from "./mutation-ratchet.mjs";

/** More lost mutants than this in one part is something to read, not to ask again. */
export const MAX_ASKED_AGAIN = 3;

/**
 * What an extra run is allowed for, in minutes: the first run of the whole suite again (10 to 14 on the slowest
 * runners seen) and a mutant tried against the whole suite twice over (8 to 14 each). QA put it at about 35.
 */
export const EXTRA_RUN_MINUTES = 40;

/** What is left, at the end of the time a part has, for counting and saying so. */
const MINUTES_TO_FINISH = 2;

const plain = (text) => String(text ?? "").replace(/\u001b\[[0-9;]*m/g, "");
const pathOf = (file) => file.split("\\").join("/");

/** One mutant, by what it is and where it stands. Never by its id: that is only its turn in one run. */
const keyOf = (file, m) => {
  const { start, end } = m.location;
  return JSON.stringify([pathOf(file), start.line, start.column, end.line, end.column, m.mutatorName ?? "", m.replacement ?? ""]);
};

/** Every mutant of a report (or of the saved results, the same shape), by its key. */
function byKey(report) {
  const all = new Map();
  for (const [file, entry] of Object.entries(report?.files ?? {})) for (const m of entry.mutants ?? []) all.set(keyOf(file, m), m);
  return all;
}

/** A copy of a report without the mutants `gone(key, mutant)` says yes to. The report given is not changed. */
function without(report, gone) {
  const files = {};
  for (const [file, entry] of Object.entries(report?.files ?? {})) files[file] = { ...entry, mutants: (entry.mutants ?? []).filter((m) => !gone(keyOf(file, m), m)) };
  return { ...report, files };
}

/** What killed a test process, on one line, from the reason Stryker keeps with the mutant. */
export function abortOf(reason) {
  const text = plain(reason);
  const died = /Child process \[pid (\d+)\] exited unexpectedly with exit code (\S+) \(([^)]*)\)/.exec(text);
  if (!died) return text.replace(/\s+/g, " ").trim().slice(0, 200) || "no reason was given";
  const panic = /panicked at ([^\r\n]+?):?\s*[\r\n]\s*([^\r\n]+)/.exec(text);
  const how = died[3] === "without signal" ? `exit code ${died[2]}` : died[3];
  return `${how}, pid ${died[1]}${panic ? `, panicked at ${panic[1]}: ${panic[2].trim()}` : ""}`.slice(0, 300);
}

/**
 * The mutants of these pieces whose test process died and left them with no answer.
 * @returns {{ key: string, place: string, abort: string }[]}
 */
export function crashedOf(report, pieces, cuts) {
  /** @type {{ key: string, place: string, abort: string }[]} */
  const lost = [];
  for (const piece of pieces) {
    for (const [file, entry] of Object.entries(keepPieces(report, [piece], cuts).files)) {
      for (const m of entry.mutants) {
        if (m.status !== "RuntimeError") continue;
        const { start, end } = m.location;
        const change = `${m.mutatorName ?? "a change"} to ${JSON.stringify(m.replacement ?? "")}`;
        lost.push({ key: keyOf(file, m), place: `${pathOf(file)} ${start.line}:${start.column}-${end.line}:${end.column} ${change}`, abort: abortOf(m.statusReason) });
      }
    }
  }
  return lost;
}

/** The saved results without the mutants that crashed. Everything else stays, a plain timeout too. */
export const withoutCrashes = (saved) => without(saved, (_key, m) => m.status === "RuntimeError");

/**
 * Every test process that died in a run, from Stryker's own log: also the ones its second try hid. The words are
 * the warning's own ("WARN ChildProcessProxy Child process [pid 1] …"); the same words are printed again under a lost
 * mutant, without the logger's name, and one process may be warned of twice, so each is counted once by its pid.
 * @returns {{ pid: string, how: string }[]}
 */
export function abortsIn(log) {
  /** @type {Map<string, string>} */
  const died = new Map();
  for (const m of plain(log).matchAll(/ChildProcessProxy Child process \[pid (\d+)\] (?:exited unexpectedly with exit code (\S+) \(([^)]*)\)|(ran out of memory|has crashed))/g)) {
    if (!died.has(m[1])) died.set(m[1], m[4] ?? (m[3] === "without signal" ? `exit code ${m[2]}` : m[3]));
  }
  return [...died].map(([pid, how]) => ({ pid, how }));
}

/** The line a part's log carries every night. `aborts` is null when there was no log to count in. */
export function abortsLine(run, aborts) {
  const said = aborts === null ? "not counted, there is no Stryker log" : `${aborts.length}${aborts.length ? ` (${aborts.map((a) => `${a.how} pid ${a.pid}`).join(", ")})` : ""}`;
  return `  Test processes that died, ${run}: ${said}`;
}

/** Why the lost mutants are not asked again, or null when they are. `limit` is all the minutes the part has. */
export function notAskedAgain(lost, minutes, limit) {
  if (lost > MAX_ASKED_AGAIN) return `${lost} were lost, and more than ${MAX_ASKED_AGAIN} is a finding of its own`;
  // Cut off half way, the part would say nothing at all, and the verdict would read a machine's fault.
  if (minutes + EXTRA_RUN_MINUTES > limit) return `the first run took ${minutes} min and the part has ${limit}, which leaves less than the ${EXTRA_RUN_MINUTES} an extra run is allowed`;
  return null;
}

/** How long the extra run may take before it is stopped, so that the part still has time to say what it found. */
export const extraRunLimitMs = (minutes, limit) => Math.floor((limit - minutes - MINUTES_TO_FINISH) * 60_000);

/** The first run's report with the lost mutants' new answers in it, and nothing else of the second run. */
export function withAnswers(first, second, asked) {
  const answers = byKey(second);
  const files = {};
  for (const [file, entry] of Object.entries(first?.files ?? {})) {
    const mutants = (entry.mutants ?? []).map((m) => {
      const key = keyOf(file, m);
      const now = asked.has(key) ? answers.get(key) : undefined;
      return now ? { ...m, status: now.status, statusReason: now.statusReason } : m;
    });
    files[file] = { ...entry, mutants };
  }
  return { ...first, files };
}

/**
 * The mutants the second run gave another answer though nobody asked: Stryker tries a mutant again by itself when the
 * tests that reach it are not the same as the time before. The first answer is the night's.
 * @returns {Set<string>}
 */
export function answeredOtherwise(first, second, asked) {
  const before = byKey(first);
  /** @type {Set<string>} */
  const other = new Set();
  for (const [key, m] of byKey(second)) {
    const was = before.get(key);
    if (!asked.has(key) && (!was || was.status !== m.status || caught(was) !== caught(m))) other.add(key);
  }
  return other;
}

/**
 * The extra run, decided and read. `run(saved)` starts Stryker once more from these saved results, and answers with
 * its report and what it saved, or with `why` it did not finish. It is called once, or not at all.
 *
 * What comes back: the report to COUNT; the results to SAVE for the next night, or null when the ones on disk are
 * right as they are; and what to print. No line begins with ✗: a mutant still without an answer is said on the
 * piece's own ✗ line by `mutation-part.mjs`, exactly as if there had been no extra run.
 * @param {any} night
 */
export function askOnceMore({ first, saved, pieces, minutes, limit, run, cuts }) {
  const lost = crashedOf(first, pieces, cuts);
  const lines = lost.map((m) => `  Lost its test process twice: ${m.place}: ${m.abort}`);
  const asIs = (why) => ({ report: first, saved: null, ran: false, lines: [...lines, `  Not asked again: ${why}.`] });
  if (lost.length === 0) return { report: first, saved: null, ran: false, lines };
  if (!saved) return asIs("there are no saved results to start from, so every mutant would be tried again");
  const why = notAskedAgain(lost.length, minutes, limit);
  if (why) return asIs(why);

  const second = run(withoutCrashes(saved));
  if (!second.report || !second.saved) {
    // Its report is not read, whatever it holds. The first run's results go back, for the next night.
    return { report: first, saved, ran: true, lines: [...lines, `  Asked once more, and that run did not finish: ${second.why ?? "no reason was given"}. The first run's answers stand.`] };
  }
  const asked = new Set(lost.map((m) => m.key));
  const report = withAnswers(first, second.report, asked);
  const now = byKey(report);
  for (const m of lost) {
    const got = now.get(m.key);
    lines.push(`  Asked once more: ${m.place}: ${got?.status === "RuntimeError" ? `no answer again (${abortOf(got.statusReason)})` : got?.status}`);
  }
  const other = answeredOtherwise(first, second.report, asked);
  if (other.size === 0) return { report, saved: null, ran: true, lines };
  lines.push(`  ${other.size} other mutant(s) were answered differently by the extra run. The first answer is counted, and the next night asks them again.`);
  return { report, saved: without(second.saved, (key) => other.has(key)), ran: true, lines };
}
