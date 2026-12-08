#!/usr/bin/env node
/**
 * THE LEDGER OF THE ORGANIZER'S GUIDE AND THE PLAYER'S HELP (Ajay, 8 Dec 2026: "I do not want to loose
 * any contents or steps").
 *
 *   node scripts/guide-help-ledger.mjs          report: what the source holds that the ledger does not, and
 *                                               what the ledger holds that the source has lost (writes nothing)
 *   node scripts/guide-help-ledger.mjs --add    append every NEW entry to the ledger (never removes, never edits)
 *
 * It reads `src/lib/guide-steps.ts` and `src/lib/player-help.ts` with plain file reads (transpiled in memory
 * with the TypeScript compiler, their two imports stubbed) and writes only
 * `src/lib/__tests__/fixtures/guide-help-ledger.json`. The guard that reads the ledger is
 * `src/lib/__tests__/guide-and-help-are-whole.test.ts`; `entriesFrom` below is the ONE place an entry's
 * key is decided, and the test imports it.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const LEDGER_PATH = "src/lib/__tests__/fixtures/guide-help-ledger.json";

/** Markup and tokens away, lower case, one space: what a person would read. */
export function plain(s) {
  return String(s)
    .replace(/\[\[(.+?)\]\]/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The first `n` words: a reword further in does not change the key; a deleted or replaced opening does. */
export function lead(s, n) {
  return plain(s).split(" ").slice(0, n).join(" ");
}

const COUNTED = ["p", "tip", "warn", "where", "table", "h"];

/**
 * Every entry the guide and the help hold, as `{ k, t, n? }` — k the key, t the words to show a human,
 * n a count that may not fall. Keys: a section by its id, a step or list item by its section and opening
 * words, a recipe by its title, a recipe step by its recipe and opening words, a question by its words;
 * a help topic by its id and each line by its topic and opening words. Paragraphs, tips, warnings,
 * "where" lines, tables and headings carry no id, so each section keeps a COUNT of them that may not fall.
 */
export function entriesFrom(sections, topics) {
  const out = [];
  const seen = new Map();
  const push = (k, t, n) => {
    const c = (seen.get(k) ?? 0) + 1;
    seen.set(k, c);
    out.push({ k: c === 1 ? k : `${k}#${c}`, t: String(t).replace(/\s+/g, " ").slice(0, 110), ...(n === undefined ? {} : { n }) });
  };
  for (const s of sections) {
    const g = `guide:${s.id}`;
    push(g, `${s.part} - ${s.title}`);
    const counts = Object.fromEntries(COUNTED.map((c) => [c, 0]));
    for (const b of s.blocks) {
      if (COUNTED.includes(b.kind)) counts[b.kind] += 1;
      if (b.kind === "steps" || b.kind === "list") {
        for (const it of b.items) push(`${g}:${b.kind}:${lead(it, 8)}`, plain(it));
      } else if (b.kind === "recipes") {
        for (const r of b.items) {
          push(`${g}:recipe:${plain(r.title)}`, r.title);
          for (const st of r.steps) push(`${g}:recipe:${plain(r.title)}:${lead(st, 8)}`, plain(st));
        }
      } else if (b.kind === "faq") {
        for (const f of b.items) push(`${g}:faq:${plain(f.q)}`, f.q);
      }
    }
    for (const c of COUNTED) if (counts[c] > 0) push(`${g}:count:${c}`, `${c} blocks in ${s.title}`, counts[c]);
  }
  for (const t of topics) {
    const h = `help:${t.id}`;
    push(h, t.question);
    for (const line of t.steps) push(`${h}:${lead(line, 6)}`, plain(line));
  }
  return out;
}

/** Entries the ledger holds that the current entries do not (a count that has fallen is missing too). */
export function missingFrom(ledger, current) {
  const have = new Map(current.map((e) => [e.k, e]));
  return ledger.filter((e) => {
    const c = have.get(e.k);
    if (!c) return true;
    return e.n !== undefined && (c.n ?? 0) < e.n;
  });
}

/** Entries the source holds that the ledger does not (a count that has grown is new too). */
export function newIn(ledger, current) {
  const had = new Map(ledger.map((e) => [e.k, e]));
  return current.filter((e) => {
    const l = had.get(e.k);
    return !l || (e.n !== undefined && e.n > (l.n ?? 0));
  });
}

/** Read the two source files from `root` and return their data. Plain reads; nothing written. */
export function loadSources(root) {
  const require = createRequire(join(root, "package.json"));
  const ts = require("typescript");
  const run = (file, stubs) => {
    const src = readFileSync(join(root, file), "utf8");
    const js = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const mod = { exports: {} };
    new Function("exports", "require", "module", js)(mod.exports, (name) => stubs[name] ?? {}, mod);
    return mod.exports;
  };
  const golf = { tableInClubWords: (v) => v };
  const guide = run("src/lib/guide-steps.ts", {
    "./domain/golf-terms": golf,
    "./domain/lifecycle-track": { LIFECYCLE_STEPPER_ON: false },
  });
  const help = run("src/lib/player-help.ts", { "./domain/golf-terms": golf });
  return { sections: guide.GUIDE_STEPS, topics: help.PLAYER_HELP_TOPICS };
}

export function readLedger(root) {
  try {
    return JSON.parse(readFileSync(join(root, LEDGER_PATH), "utf8"));
  } catch {
    return [];
  }
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const { sections, topics } = loadSources(root);
  const current = entriesFrom(sections, topics);
  const ledger = readLedger(root);
  const fresh = newIn(ledger, current);
  const lost = missingFrom(ledger, current);
  if (process.argv.includes("--add")) {
    const have = new Map(ledger.map((e) => [e.k, e]));
    const merged = ledger.map((e) => e);
    for (const e of fresh) {
      const i = merged.findIndex((m) => m.k === e.k);
      if (i >= 0) merged[i] = { ...merged[i], n: e.n }; // a count only ever rises
      else merged.push(e);
    }
    mkdirSync(dirname(join(root, LEDGER_PATH)), { recursive: true });
    writeFileSync(join(root, LEDGER_PATH), JSON.stringify(merged, null, 1) + "\n");
    console.log(`ledger: ${have.size} -> ${merged.length} entries (${fresh.length} added or raised)`);
    if (lost.length) console.log(`${lost.length} ledger entries are NOT in the source (not removed): retire them in guide-help-retired.json`);
    return;
  }
  console.log(`source ${current.length} entries, ledger ${ledger.length}; new ${fresh.length}, lost ${lost.length}`);
  for (const e of fresh) console.log(`  new:  ${e.k}`);
  for (const e of lost) console.log(`  LOST: ${e.k}`);
  if (fresh.length) console.log("run: node scripts/guide-help-ledger.mjs --add");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
