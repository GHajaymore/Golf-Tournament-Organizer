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
 * It reads `src/lib/guide-steps.ts`, `src/lib/guide/redesign/*.ts` and `src/lib/player-help.ts` with plain file
 * reads (transpiled in memory, their imports stubbed), RENDERS every answer of `src/lib/landing/faq.tsx` with React
 * (the real module and what it imports, in both launch states), and writes only
 * `src/lib/__tests__/fixtures/guide-help-ledger.json`. An answer is keyed by its content (`answerKey`). The guard that
 * reads the ledger is `src/lib/__tests__/guide-and-help-are-whole.test.ts`; `entriesFrom` below is the ONE place
 * an entry's key is decided, and the test imports it.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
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
 * An answer's content fingerprint: the letters and digits of the whole text, in order. Punctuation, case and
 * spacing do not count; any change to a word does.
 */
export function fingerprint(s) {
  return createHash("sha1").update(plain(s).replace(/[^\p{L}\p{N}]+/gu, "")).digest("hex").slice(0, 10);
}

/**
 * An ANSWER is keyed by its opening words AND the fingerprint of all of it (QA gate 2 on #1555: a word count let
 * an answer be replaced by any other words of half its length). So a changed answer is the old key LOST and a new
 * key NEW: a reword is declared, in guide-help-retired.json with `to` naming the new key, or it fails.
 */
export function answerKey(base, text) {
  return `${base}:answer:${lead(text, 8)} ~${fingerprint(text)}`;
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
          push(answerKey(`${g}:faq:${plain(f.q)}`, f.a), plain(f.a), f.a);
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

/** What a person reads in rendered markup: tags out, entities decoded, punctuation kept on its word. */
export function markupText(html) {
  return String(html)
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+([,.;:!?)])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The /faq entries from its RENDERED answers (`items`: `{ id, q, answers }`, `answers` the text each answer draws
 * in every context `renderFaq` renders it in): each question by its id, each distinct answer by `answerKey`. An
 * answer built from a function call (`faqWords(launch).tryFree`, `retentionNotice("free")`) is held by what it
 * says, in every launch state, so emptying the function or the call is a loss.
 */
export function faqEntries(items) {
  const out = [];
  for (const it of items) {
    out.push({ k: `faq:${it.id}`, t: it.q, w: words(it.q) });
    const byKey = new Map();
    for (const text of it.answers) byKey.set(answerKey(`faq:${it.id}`, text), text);
    for (const [k, text] of byKey) out.push({ k, t: lead(text, 14), w: words(text) });
  }
  return out;
}

/**
 * The contexts each /faq answer is rendered in: both states of the go-live switch, and with and without the
 * contact address (`several-clubs` reads it). Prices are the US edition's with no overrides.
 */
export const FAQ_CONTEXTS = ["held", "live"].flatMap((launch) =>
  [null, "ledger@example.invalid"].map((email) => ({ launch, email })),
);

/**
 * Render every /faq answer with React, from the real `src/lib/landing/faq.tsx` and everything it imports
 * (transpiled in memory; `@/` resolved to `src/`; packages from node_modules). Returns `{ id, q, answers }`.
 */
/** Transpile in memory and require from disk: `@/` is `src/`, packages come from node_modules; `stubs` (by spec) win. */
function makeLoader(root, stubs = {}) {
  const require = createRequire(join(root, "package.json"));
  const ts = require("typescript");
  const cache = new Map();
  const resolveFile = (spec, fromDir) => {
    const base = spec.startsWith("@/") ? join(root, "src", spec.slice(2)) : resolve(fromDir, spec);
    for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
      if (/\.(ts|tsx)$/.test(c) && existsSync(c)) return c;
    }
    throw new Error(`guide-help-ledger: cannot resolve ${spec} from ${fromDir}`);
  };
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    cache.set(file, mod);
    const req = (name) =>
      name in stubs ? stubs[name] : name.startsWith("@/") || name.startsWith(".") ? load(resolveFile(name, dirname(file))) : require(name);
    new Function("exports", "require", "module", js)(mod.exports, req, mod);
    return mod.exports;
  };
  const at = (p) => load(join(root, p));
  return { require, at };
}

export function renderFaq(root) {
  const { require, at } = makeLoader(root);
  const { FAQ } = at("src/lib/landing/faq.tsx");
  const { landingPrices } = at("src/lib/landing/pricing.ts");
  const { editionFor } = at("src/lib/landing/edition.ts");
  const { parsePricingOverrides } = at("src/lib/plans.ts");
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const prices = landingPrices(editionFor("US"), parsePricingOverrides(undefined));
  return FAQ.flatMap((g) =>
    g.items.map((item) => ({
      id: item.id,
      q: item.q,
      answers: FAQ_CONTEXTS.map((c) =>
        markupText(renderToStaticMarkup(React.createElement(React.Fragment, null, item.a({ prices, ...c })))),
      ),
    })),
  );
}

const mergeInto = (byKey, list) => {
  for (const e of list) {
    const had = byKey.get(e.k);
    if (!had) byKey.set(e.k, { ...e });
    else had.w = Math.max(had.w ?? 0, e.w ?? 0);
  }
};

/** Every entry, from the loaded sources: the guide in both switch states, the variants, the help, the FAQ. */
export function allEntries({ guides, topics, variants, faq }) {
  const byKey = new Map();
  guides.forEach((g, i) => mergeInto(byKey, entriesFrom(g, i === 0 ? topics : [])));
  for (const v of variants) mergeInto(byKey, entriesFrom(v.sections, [], `redesign:${v.screen}`, v.replaces));
  if (faq) mergeInto(byKey, faqEntries(faq));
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
  // Every file is read from disk with what it imports (makeLoader); only the two switches below are stubbed.
  const golf = { tableInClubWords: (v) => v };
  const stubsFor = (on) => ({ "./domain/golf-terms": golf, "./domain/lifecycle-track": { LIFECYCLE_STEPPER_ON: on } });
  // The guide is read in BOTH states of LIFECYCLE_STEPPER_ON, so the ledger holds both wordings and the
  // script and the test see the same thing whichever way the switch is set.
  // The owners' demo-club part moved out of the guide to the owner console (owner-guide.ts); it is still held.
  const guides = [false, true].map((on) => {
    const l = makeLoader(root, stubsFor(on));
    return [...l.at("src/lib/guide-steps.ts").GUIDE_STEPS, l.at("src/lib/owner-guide.ts").OWNER_DEMO_GUIDE];
  });
  const loader = makeLoader(root, stubsFor(true));
  const help = loader.at("src/lib/player-help.ts");
  // The redesign variants: every src/lib/guide/redesign/<screen>.ts except the registry.
  const dir = "src/lib/guide/redesign";
  const variants = [];
  for (const f of readdirSync(join(root, dir)).filter((n) => n.endsWith(".ts") && n !== "index.ts").sort()) {
    const mod = loader.at(`${dir}/${f}`);
    for (const v of Object.values(mod)) if (v && typeof v === "object" && Array.isArray(v.sections)) variants.push(v);
  }
  return { guides, topics: help.PLAYER_HELP_TOPICS, variants, faq: renderFaq(root) };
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
    const n = (p) => merged.filter((e) => e.k.startsWith(p)).length;
    if (fresh.length)
      console.log(
        `now set the EXACT counts in src/lib/__tests__/guide-and-help-are-whole.test.ts, in the same commit: ` +
          `guide ${n("guide:")}, help ${n("help:")}, redesign ${n("redesign:")}, faq ${n("faq:")}`,
      );
    if (lost.length) console.log(`${lost.length} ledger entries are NOT in the source (not removed): retire them in guide-help-retired.json`);
    return;
  }
  console.log(`source ${current.length} entries, ledger ${ledger.length}; new ${fresh.length}, lost ${lost.length}`);
  for (const e of fresh) console.log(`  new:  ${e.k}`);
  for (const e of lost) console.log(`  LOST: ${e.k}`);
  if (fresh.length) console.log("run: node scripts/guide-help-ledger.mjs --add");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
