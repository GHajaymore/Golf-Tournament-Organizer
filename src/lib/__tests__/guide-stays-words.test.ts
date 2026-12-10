import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * `src/lib/guide/**` stays WORDS PLUS PURE LOOKUPS (QA ruling on #1710, 10 Dec 2026, finding F-1710-a).
 *
 * `qa:changed` counts every file under `src/lib/guide/` as words, so a change there runs no browser round.
 * That is safe only while the folder cannot do anything: no data, no action, no money, no door. Today it is
 * the redesign guide's text plus `redesign/index.ts` (the registry and `guideFor`, a pure function). This
 * guard refuses whatever would make it more, so the words tier cannot silently come to cover logic.
 *
 * What is there on main, and so what is allowed: `import type` of guide shapes and `guide-steps`,
 * `SCREEN_KEYS` from `domain/console-merges`, `tableInClubWords` from `domain/golf-terms`, imports of its own
 * files, `export const` objects and string arrays, and the one `export function guideFor`.
 * Everything else is listed below by what it would let the folder do.
 */

const ROOT = join(process.cwd(), "src", "lib", "guide");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** Module specifiers a guide file may import (type-only or not): its own files and these two pure domain files. */
const ALLOWED_RUNTIME = [/^\.\/[\w-]+$/, /^@\/lib\/guide\/redesign$/, /^@\/lib\/domain\/console-merges$/, /^@\/lib\/domain\/golf-terms$/, /^@\/lib\/domain\/launch-words$/];
/** Imported only as a TYPE (erased at run time), so nothing of the module runs. */
const ALLOWED_TYPE_ONLY = [/^@\/lib\/guide-steps$/];

interface Import {
  spec: string;
  typeOnly: boolean;
}

/** Every `import … from "x"`, `import "x"` and `export … from "x"` in already comment-free source. */
function importsOf(src: string): Import[] {
  const found: Import[] = [];
  const re = /\b(import|export)\s+(type\s+)?(?:[\w*${}\s,]*?\s+from\s+)?["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    found.push({ spec: m[3], typeOnly: !!m[2] });
  }
  return found;
}

/** What a guide file is refused, by the thing it would let the folder do. */
const FORBIDDEN: [string, RegExp][] = [
  ["a dynamic import() or require()", /\b(?:import|require)\s*\(/],
  ["a network call (fetch, XMLHttpRequest, WebSocket)", /\b(?:fetch|XMLHttpRequest|WebSocket)\b/],
  ["a clock (Date, Date.now, performance.now)", /\b(?:Date|performance\.now)\b/],
  ["the environment (process.env, import.meta)", /\bprocess\s*\.\s*(?:env|cwd|exit)\b|\bimport\.meta\b/],
  ["a random or timed thing (Math.random, setTimeout, setInterval)", /\bMath\.random\b|\bset(?:Timeout|Interval|Immediate)\b/],
  ["async work (async, await, Promise)", /\basync\b|\bawait\b|\bPromise\b/],
  ["a react hook or component state (useState, useEffect, useRef, useMemo, useCallback, useContext, use…)", /\buse[A-Z]\w*\s*\(/],
  ["the browser (window, document, localStorage, sessionStorage, navigator, cookies)", /\b(?:window|document|localStorage|sessionStorage|navigator)\s*\./],
  ["a database or file read (prisma, db, node:fs)", /\bprisma\b|\bdb\s*\.|\bnode:fs\b|\breadFileSync\b/],
  ["a throw or a side effect at load (throw, console)", /\bthrow\b|\bconsole\s*\./],
  ["a class or a mutable binding at module level (class, let, var)", /^(?:export\s+)?(?:class|let|var)\s/m],
];

/** Forbidden module paths, named so a failure says what the import would bring in. */
const FORBIDDEN_IMPORTS: [string, RegExp][] = [
  ["prisma or the database", /(?:^|\/)(?:db|prisma)(?:\/|$)|@prisma\/client/],
  ["a service", /(?:^|\/)services(?:\/|$)/],
  ["a server action", /(?:^|\/)actions?(?:\/|$)/],
  ["next/*", /^next(?:\/|$)/],
  ["react", /^react(?:\/|-dom|$)/],
  ["a component", /(?:^|\/)components?(?:\/|$)/],
];

/** The code with the inside of every string emptied: the guide's PROSE may say "Date" or "throw"; its code may not. */
function codeOnly(src: string): string {
  return src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (s) => s[0] + s[0]);
}

function problems(file: string, raw: string): string[] {
  const bad: string[] = [];
  // Directives and import paths ARE strings, so they are read from the raw source; every other shape from the code.
  if (/^\s*["']use (?:server|client)["']/m.test(raw)) bad.push(`${file}: holds a "use server" or "use client" directive`);
  const src = codeOnly(raw);
  const imports = importsOf(raw);
  for (const imp of imports) {
    for (const [what, re] of FORBIDDEN_IMPORTS) if (re.test(imp.spec)) bad.push(`${file}: imports ${what} ("${imp.spec}")`);
    const runtimeOk = ALLOWED_RUNTIME.some((re) => re.test(imp.spec));
    const typeOk = imp.typeOnly && ALLOWED_TYPE_ONLY.some((re) => re.test(imp.spec));
    if (!runtimeOk && !typeOk) bad.push(`${file}: imports "${imp.spec}"${imp.typeOnly ? "" : " at run time"}, which is not on the guide's list`);
  }
  for (const [what, re] of FORBIDDEN) if (re.test(src)) bad.push(`${file}: holds ${what}`);
  // Only these export shapes: a const, a function, an interface, a type. No default, no re-export of a value.
  for (const m of src.matchAll(/^export\s+(?!const\b|function\b|interface\b|type\b)(\w+)/gm)) bad.push(`${file}: exports a "${m[1]}", not a const, function, interface or type`);
  return bad;
}

const FILES = walk(ROOT).sort();
const rel = (p: string) => relative(process.cwd(), p).replace(/\\/g, "/");

describe("src/lib/guide stays words plus pure lookups", () => {
  it("CONTROL: the sweep read the folder, found the registry and guideFor, and one variant per screen", () => {
    expect(FILES.length).toBeGreaterThan(0);
    const names = FILES.map(rel);
    expect(names).toContain("src/lib/guide/redesign/index.ts");
    const index = readSource(...rel(join(ROOT, "redesign", "index.ts")).split("/"));
    expect(index).toMatch(/export function guideFor\(/);
    expect(index).toMatch(/export const REDESIGN_GUIDE\b/);
    expect(index).toMatch(/export interface GuideVariant\b/);
    // A variant file holds an exported GuideVariant (or null) and nothing else.
    const variants = FILES.filter((f) => !/index\.ts$/.test(f));
    expect(variants.length).toBeGreaterThan(0);
    for (const f of variants) expect(readSource(...rel(f).split("/")), rel(f)).toMatch(/export const \w+_GUIDE\b/);
    // The importer sees real imports (a sweep that finds none is blind).
    expect(importsOf(index).map((i) => i.spec)).toEqual(expect.arrayContaining(["@/lib/domain/console-merges", "@/lib/domain/golf-terms", "./home"]));
  });

  it("CONTROL: the sweep refuses each forbidden shape when planted", () => {
    const planted: string[] = [
      'import { prisma } from "@/lib/db";',
      'import { x } from "@/lib/services/thing";',
      'import { y } from "@/app/actions/thing";',
      'import { z } from "next/navigation";',
      'import { useState } from "react";',
      'import { w } from "@/lib/domain/other";',
      'import { GUIDE_STEPS } from "@/lib/guide-steps";',
      '"use server";',
      '"use client";',
      "const a = await fetch(u);",
      "const b = new Date();",
      "const c = process.env.X;",
      "export default 1;",
      "let n = 1;",
    ];
    for (const line of planted) expect(problems("planted.ts", line).length, line).toBeGreaterThan(0);
    // And what is there today is accepted.
    for (const line of ['import type { GuideSection } from "@/lib/guide-steps";', 'import { SCREEN_KEYS } from "@/lib/domain/console-merges";', 'import { HOME_GUIDE } from "./home";', "export const A = { sections: [] };"]) {
      expect(problems("ok.ts", line), line).toEqual([]);
    }
  });

  it.each(FILES.map(rel))("%s is words and pure lookups only", (file) => {
    const src = readSource(...file.split("/"));
    expect(problems(file, src)).toEqual([]);
  });
});
