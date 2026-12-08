#!/usr/bin/env node
/**
 * THE LEDGER OF THE ORGANIZER'S GUIDE, THE PLAYER'S HELP AND THE FRONT DOOR'S ANSWERS (Ajay, 8 Dec 2026:
 * "I do not want to loose any contents or steps").
 *
 *   node scripts/guide-help-ledger.mjs          report: what the source holds that the ledger does not, and
 *                                               what the ledger holds that the source has lost (writes nothing)
 *   node scripts/guide-help-ledger.mjs --add    append every NEW entry to the ledger (never removes; a word
 *                                               count only ever rises)
 *
 * It reads `src/lib/guide-steps.ts`, `src/lib/guide/redesign/*.ts`, `src/lib/player-help.ts` and
 * `src/lib/landing/faq.tsx` (the /faq answers) with plain file reads (the TypeScript ones transpiled in memory,
 * their imports stubbed) and writes only `src/lib/__tests__/fixtures/guide-help-ledger.json`. The guard that
 * reads the ledger is `src/lib/__tests__/guide-and-help-are-whole.test.ts`; `entriesFrom` below is the ONE place
 * an entry's key is decided, and the test imports it.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const LEDGER_PATH = "src/lib/__tests__/fixtures/guide-help-ledger.json";
/** A kept entry must still hold at least this share of the words it had: a step cannot lose all but its opening. */
export const WORD_FLOOR = 0.5;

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

export function words(s) {
  const p = plain(s);
  return p ? p.split(" ").length : 0;
}

/**
 * Every entry of some guide sections and help topics, as `{ k, t, w, rep? }` — k the key, t the words to show a
 * human, w the word count of the whole text (it may not fall below WORD_FLOOR of itself), rep on a redesign
 * variant's section the ids of the sections it replaces. Keys: a section by its id; a heading, paragraph, tip,
 * warning, "where" line, step, list item, table row, recipe, recipe step and question by its section, kind and
 * opening words; a help topic by its id and each line by topic and opening words.
 */
export function entriesFrom(sections, topics, prefix = "guide", replaces = []) {
  const out = [];
  const seen = new Map();
  const push = (k, t, full, extra = {}) => {
    const c = (seen.get(k) ?? 0) + 1;
    seen.set(k, c);
    out.push({ k: c === 1 ? k : `${k}#${c}`, t: String(t).replace(/\s+/g, " ").slice(0, 110), w: words(full ?? t), ...extra });
  };
  for (const s of sections) {
    const g = `${prefix}:${s.id}`;
    push(g, `${s.part} - ${s.title}`, s.title, prefix === "guide" ? {} : { rep: replaces });
    for (const b of s.blocks) {
      if (b.kind === "steps" || b.kind === "list") {
        for (const it of b.items) push(`${g}:${b.kind}:${lead(it, 8)}`, plain(it), it);
      } else if (b.kind === "recipes") {
        for (const r of b.items) {
          push(`${g}:recipe:${plain(r.title)}`, r.title, `${r.title} ${r.for}`);
          for (const st of r.steps) push(`${g}:recipe:${plain(r.title)}:${lead(st, 8)}`, plain(st), st);
        }
      } else if (b.kind === "faq") {
        for (const f of b.items) {
          push(`${g}:faq:${plain(f.q)}`, f.q);
          push(`${g}:faq:${plain(f.q)}:answer`, plain(f.a), f.a);
        }
      } else if (b.kind === "table") {
        for (const row of b.rows) push(`${g}:table:${lead(row.join(" "), 8)}`, plain(row.join(" | ")), row.join(" "));
      } else {
        // p, h, where, tip, warn: keyed by the first words, held to its length
        push(`${g}:${b.kind}:${lead(b.text, 8)}`, plain(b.text), b.text);
      }
    }
  }
  for (const t of topics) {
    const h = `help:${t.id}`;
    push(h, t.question);
    for (const line of t.steps) push(`${h}:${lead(line, 6)}`, plain(line), line);
  }
  return out;
}

/**
 * The /faq answers, from src/lib/landing/faq.tsx read as TEXT (the answers are JSX that needs the whole app to
 * render): each question by its id, and its answer by the id with the word count of the text it draws.
 */
export function faqEntries(source) {
  let src = source;
  const out = [];
  src = src.replace(/\r\n/g, "\n");
  const re = /\n\s+id: "([^"]+)",\n\s+q: "((?:[^"\\]|\\.)*)",/g;
  const hits = [...src.matchAll(re)];
  hits.forEach((m, i) => {
    const from = m.index + m[0].length;
    let to = i + 1 < hits.length ? hits[i + 1].index : src.length;
    const groupEnd = src.indexOf("\n  },\n  {", from);
    if (groupEnd !== -1 && groupEnd < to) to = groupEnd;
    const body = src.slice(from, to).replace(/^\s*\/\/.*$/gm, "");
    const texts = [...body.matchAll(/>([^<>]+)</g)].map((x) => x[1].replace(/\{[^}]*\}/g, " ")).join(" ");
    const strings = [...body.matchAll(/"((?:[^"\\]|\\.)+)"/g)].map((x) => x[1]).join(" ");
    const text = `${texts} ${strings}`.replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();
    out.push({ k: `faq:${m[1]}`, t: m[2], w: words(m[2]) });
    out.push({ k: `faq:${m[1]}:answer`, t: lead(text, 14), w: words(text) });
  });
  return out;
}

const mergeInto = (byKey, list) => {
  for (const e of list) {
    const had = byKey.get(e.k);
    if (!had) byKey.set(e.k, { ...e });
    else had.w = Math.max(had.w ?? 0, e.w ?? 0);
  }
};

/** Every entry, from the loaded sources: the guide in both switch states, the variants, the help, the FAQ. */
export function allEntries({ guides, topics, variants, faqSource }) {
  const byKey = new Map();
  guides.forEach((g, i) => mergeInto(byKey, entriesFrom(g, i === 0 ? topics : [])));
  for (const v of variants) mergeInto(byKey, entriesFrom(v.sections, [], `redesign:${v.screen}`, v.replaces));
  if (faqSource) mergeInto(byKey, faqEntries(faqSource));
  return [...byKey.values()];
}

const stripDup = (k) => k.replace(/#\d+$/, "");

/** An entry is held when the source has its key and enough of its words. */
const holds = (e, c) => !!c && (e.w === undefined || (c.w ?? 0) >= Math.floor(e.w * WORD_FLOOR));

/**
 * Entries the ledger holds that the current entries do not (or hold too few words of).
 *
 * A step of today's guide that a redesign variant carries is KEPT, but only when the variant's copy is itself in
 * the ledger (a copy nobody recorded proves nothing) AND the variant replaces that same section.
 */
export function missingFrom(ledger, current) {
  const have = new Map(current.map((e) => [e.k, e]));
  const inLedger = new Set(ledger.map((e) => e.k));
  const replacing = new Map(); // screen -> ids of the sections its variant replaces
  for (const e of current) {
    const p = stripDup(e.k).split(":");
    if (p[0] === "redesign" && p.length === 3 && e.rep) replacing.set(p[1], e.rep);
  }
  const carried = (e) => {
    if (!e.k.startsWith("guide:")) return false;
    const p = stripDup(e.k).split(":");
    const sid = p[1];
    const rest = p.slice(2).join(":");
    return current.some((c) => {
      if (!c.k.startsWith("redesign:") || !inLedger.has(c.k)) return false;
      const q = stripDup(c.k).split(":");
      if (!(replacing.get(q[1]) ?? []).includes(sid)) return false;
      const same = p.length === 2 ? q.length === 3 && q[2] === sid : q.length > 3 && q.slice(3).join(":") === rest;
      return same && holds(e, c);
    });
  };
  return ledger.filter((e) => !holds(e, have.get(e.k)) && !carried(e));
}

/** Entries the source holds that the ledger does not. */
export function newIn(ledger, current) {
  const had = new Set(ledger.map((e) => e.k));
  return current.filter((e) => !had.has(e.k));
}

/** Read the sources from `root` and return their data. Plain reads; nothing written. */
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
  // The guide is read in BOTH states of LIFECYCLE_STEPPER_ON, so the ledger holds both wordings and the
  // script and the test see the same thing whichever way the switch is set.
  const guides = [false, true].map(
    (on) =>
      run("src/lib/guide-steps.ts", {
        "./domain/golf-terms": golf,
        "./domain/lifecycle-track": { LIFECYCLE_STEPPER_ON: on },
      }).GUIDE_STEPS,
  );
  const help = run("src/lib/player-help.ts", { "./domain/golf-terms": golf });
  // The redesign variants: every src/lib/guide/redesign/<screen>.ts except the registry.
  const dir = "src/lib/guide/redesign";
  const variants = [];
  for (const f of readdirSync(join(root, dir)).filter((n) => n.endsWith(".ts") && n !== "index.ts").sort()) {
    const mod = run(`${dir}/${f}`, {});
    for (const v of Object.values(mod)) if (v && typeof v === "object" && Array.isArray(v.sections)) variants.push(v);
  }
  const faqSource = readFileSync(join(root, "src/lib/landing/faq.tsx"), "utf8");
  return { guides, topics: help.PLAYER_HELP_TOPICS, variants, faqSource };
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
  const current = allEntries(loadSources(root));
  const ledger = readLedger(root);
  const fresh = newIn(ledger, current);
  const lost = missingFrom(ledger, current);
  if (process.argv.includes("--add")) {
    const merged = ledger.map((e) => ({ ...e }));
    const now = new Map(current.map((e) => [e.k, e]));
    for (const e of merged) {
      const c = now.get(e.k);
      if (c && (c.w ?? 0) > (e.w ?? 0)) e.w = c.w; // a word count only ever rises
    }
    merged.push(...fresh);
    mkdirSync(dirname(join(root, LEDGER_PATH)), { recursive: true });
    writeFileSync(join(root, LEDGER_PATH), JSON.stringify(merged) .replace(/\},\{/g, "},\n{").replace(/^\[/, "[\n").replace(/\]$/, "\n]") + "\n");
    console.log(`ledger: ${ledger.length} -> ${merged.length} entries (${fresh.length} added)`);
    if (lost.length) console.log(`${lost.length} ledger entries are NOT in the source (not removed): retire them in guide-help-retired.json`);
    return;
  }
  console.log(`source ${current.length} entries, ledger ${ledger.length}; new ${fresh.length}, lost ${lost.length}`);
  for (const e of fresh) console.log(`  new:  ${e.k}`);
  for (const e of lost) console.log(`  LOST: ${e.k}`);
  if (fresh.length) console.log("run: node scripts/guide-help-ledger.mjs --add");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
