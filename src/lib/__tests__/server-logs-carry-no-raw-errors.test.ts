import { readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * NO SERVER LOG CARRIES A RAW ERROR (5 Dec 2026, from the #1409 gate finding).
 *
 * A caught error's message or object can embed what the database or a provider refused: an email, a phone number, a
 * code, a token. Logs are kept by third parties. So a server log call (`console.error|warn|info|log|debug|trace|dir|
 * table`, `console["x"]`, an alias of console, `process.stderr.write`, `logger.x`) never receives a caught error:
 * not bare, not `.message`, `.stack`, `.cause` or `.meta`, not `String(err)`, not a template holding one. The caught
 * name is whatever the file's `catch (x)` / `.catch((x) =>` says, not only e, err and error. It goes through `logFault`
 * (`src/lib/safe-log.ts`), whose own tag must be a static string.
 *
 * Scans server code: `src/lib/**`, `src/instrumentation.ts`, the middleware, and every file under `src/app` that is not
 * a client component (actions, route.ts, and the pages, layouts and other components, which are SERVER components
 * unless their first statement is "use client"), and the same kind of file under `src/components`. Not scanned, and why: a file that starts with "use client" runs in
 * the browser, where this rule is not about server logs (`src/app/error.tsx` is one). None of the server pages and
 * layouts logs a caught error today.
 */

const ROOT = path.resolve(__dirname, "../../..");

/** file (relative to the repository) -> why it may still log a raw error. Each entry must still be NEEDED. */
const ALLOWLIST: Record<string, string> = {
  "src/lib/services/push.ts": "until #1409 merges (#1404 and #1409 hold this file)",
};

const BASE_NAMES = ["err", "e", "error"];
const MEMBERS = "message|stack|cause|meta";

/** The index of the closing quote of the string or template literal that opens at `i` (a `${...}` is skipped as code). */
function skipQuoted(src: string, i: number): number {
  const q = src[i];
  let j = i + 1;
  while (j < src.length && src[j] !== q) {
    if (src[j] === "\\") j++;
    else if (q === "`" && src[j] === "$" && src[j + 1] === "{") j = skipBraces(src, j + 1);
    j++;
  }
  return j;
}

/** The index of the `}` closing the `{` at `i`. */
function skipBraces(src: string, i: number): number {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (c === '"' || c === "'" || c === "`") j = skipQuoted(src, j);
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return j;
  }
  return src.length;
}

/** The text between the parenthesis that opens at `start - 1` and its match. */
function argsFrom(src: string, start: number): string {
  let depth = 1;
  let j = start;
  for (; j < src.length && depth > 0; j++) {
    const c = src[j];
    if (c === '"' || c === "'" || c === "`") j = skipQuoted(src, j);
    else if (c === "(") depth++;
    else if (c === ")") depth--;
  }
  return src.slice(start, j - 1);
}

/** The first argument of an argument list. */
function firstArg(args: string): string {
  let depth = 0;
  for (let j = 0; j < args.length; j++) {
    const c = args[j];
    if (c === '"' || c === "'" || c === "`") j = skipQuoted(args, j);
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) return args.slice(0, j);
  }
  return args;
}

/** Every name this file binds to a caught thing: `catch (x)` and `.catch((x) =>`, with the base names. */
export function caughtNames(src: string): string[] {
  const names = new Set(BASE_NAMES);
  for (const m of src.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const m of src.matchAll(/\.catch\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  return [...names];
}

/** The argument list of every log call in `src`: console.x, console["x"], process.stderr.write, logger.x, an alias. */
export function logArgLists(src: string): string[] {
  const aliases = [
    ...src.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:console\b|process\s*\.\s*std(?:err|out)\s*\.\s*write)/g),
  ].map((m) => m[1].replace(/\$/g, "\\$"));
  const opener = [
    String.raw`console\s*\.\s*(?:error|warn|info|log|debug|trace|dir|table)`,
    String.raw`console\s*\[\s*["'\`][a-z]+["'\`]\s*\]`,
    String.raw`process\s*\.\s*std(?:err|out)\s*\.\s*write`,
    String.raw`\blogger\s*\.\s*[a-z]+`,
    ...aliases.map((a) => String.raw`(?<![\w$.])${a}`),
  ].join("|");
  const open = new RegExp(`(?:${opener})\\s*\\(`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = open.exec(src))) out.push(argsFrom(src, m.index + m[0].length));
  // `.catch(console.error)` hands the error to the console without a call to read.
  if (/\.catch\(\s*console\s*\./.test(src)) out.push("console passed as a catch handler: err");
  return out;
}

/** The first argument (the tag) of every `logFault(` call in `src`, not counting the declaration. */
export function logFaultTags(src: string): string[] {
  const out: string[] = [];
  const open = /(?<!function\s)(?<![\w$.])logFault\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(src))) out.push(firstArg(argsFrom(src, m.index + m[0].length)));
  return out;
}

/** A tag is a plain string with nothing computed in it. */
export function tagIsStatic(tag: string): boolean {
  return /^\s*(?:"[^"\\]*"|'[^'\\]*'|`[^`$\\]*`)\s*$/.test(tag);
}

/** Why an argument list carries a raw error, or null when it does not. */
export function rawErrorIn(args: string, names: string[] = BASE_NAMES): string | null {
  const any = names.map((n) => n.replace(/\$/g, "\\$")).join("|");
  if (new RegExp(`\\.(?:${MEMBERS})\\b`).test(args)) return "`.message`, `.stack`, `.cause` or `.meta`";
  if (new RegExp(`String\\(\\s*(?:${any})\\b`).test(args)) return "`String(err)`";
  if (new RegExp(`\\$\\{\\s*(?:${any})\\b`).test(args)) return "a template holding the error";
  // Bare identifier: take the strings and templates out first, so words inside a message are not read as code.
  let bare = "";
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === '"' || c === "'" || c === "`") i = skipQuoted(args, i);
    else bare += c;
  }
  if (new RegExp(`(?<![\\w$.])(?:${any})(?![\\w$.])`).test(bare)) return "a bare error identifier";
  return null;
}

function walk(dir: string, into: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, into);
    else if (/\.tsx?$/.test(name)) into.push(full);
  }
  return into;
}

/** True when the file's first statement is the "use client" directive (comments already stripped by readSource). */
export function isClientComponent(src: string): boolean {
  return /^\s*(["'])use client\1/.test(src);
}

function serverFiles(): string[] {
  const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
  const files = walk(path.join(ROOT, "src/lib")).map(rel);
  for (const dir of ["src/app", "src/components"]) {
    if (!existsSync(path.join(ROOT, dir))) continue;
    for (const f of walk(path.join(ROOT, dir)).map(rel)) {
      if (!isClientComponent(readSource(f))) files.push(f);
    }
  }
  for (const m of ["src/middleware.ts", "middleware.ts", "src/instrumentation.ts"]) {
    if (existsSync(path.join(ROOT, m))) files.push(m);
  }
  return files;
}

/** Every refusal in one source text. */
export function offencesIn(file: string, src: string): string[] {
  const names = caughtNames(src);
  const found: string[] = [];
  for (const args of logArgLists(src)) {
    const why = rawErrorIn(args, names);
    if (why) found.push(`${file}: log call with ${why}: ${args.replace(/\s+/g, " ").slice(0, 100)}`);
  }
  for (const tag of logFaultTags(src)) {
    if (!tagIsStatic(tag)) found.push(`${file}: logFault tag is not a static string: ${tag.replace(/\s+/g, " ").slice(0, 100)}`);
  }
  return found;
}

function offences(file: string): string[] {
  return offencesIn(file, readSource(file));
}

describe("server logs carry no raw errors", () => {
  /** A fixture line per hole; each must be caught. */
  const MUST_BE_CAUGHT: Record<string, string> = {
    "bare err": `try { a(); } catch (err) { console.error(err); }`,
    "bare e after a message": `try { a(); } catch (e) { console.error("x failed", e); }`,
    "a warning": `try { a(); } catch (error) { console.warn("x", error); }`,
    ".message in a template": `try { a(); } catch (e) { console.error(\`x: \${e.message}\`); }`,
    "e instanceof Error": `try { a(); } catch (e) { console.error("x", e instanceof Error ? "a" : "b", e); }`,
    "String(err)": `try { a(); } catch (err) { console.info("x", String(err)); }`,
    "a template of the error": `try { a(); } catch (error) { console.log(\`code \${error}\`); }`,
    "H1 another catch name": `try { a(); } catch (ex) { console.error("x", ex); }`,
    "H1 a .catch parameter": `p.catch((reason) => console.error("x", reason));`,
    "H1 a template of another name": `try { a(); } catch (boom) { console.error(\`x \${boom}\`); }`,
    "H1 String(another name)": `try { a(); } catch (cause) { console.error(String(cause)); }`,
    "H2 .stack": `try { a(); } catch (boom) { console.error("x", boom.stack); }`,
    "H2 .cause": `try { a(); } catch (boom) { console.error("x", boom.cause); }`,
    "H2 .meta": `try { a(); } catch (boom) { console.error("x", boom.meta); }`,
    "H3 console.debug": `try { a(); } catch (err) { console.debug("x", err); }`,
    "H3 console.trace": `try { a(); } catch (err) { console.trace("x", err); }`,
    "H3 console.dir": `try { a(); } catch (err) { console.dir(err); }`,
    "H3 console.table": `try { a(); } catch (err) { console.table(err); }`,
    "H3 console bracket": `try { a(); } catch (err) { console["error"]("x", err); }`,
    "H3 an alias": `const say = console.error; try { a(); } catch (err) { say("x", err); }`,
    "H3 a logger": `try { a(); } catch (err) { logger.error("x", err); }`,
    "H3 stderr": `try { a(); } catch (err) { process.stderr.write(String(err)); }`,
    "H3 handler": `p.catch(console.error);`,
    "H4 a tag with .message": `try { a(); } catch (e) { logFault(\`x \${e.message}\`, e); }`,
    "H4 a computed tag": `try { a(); } catch (e) { logFault("x " + name, e); }`,
    "H4 a tag template": `try { a(); } catch (e) { logFault(\`x \${kind}\`, e); }`,
  };

  it("CONTROL: a page or layout is scanned unless it starts with use client", () => {
    const serverPage = `export default async function Page() { try { a(); } catch (err) { console.error("x", err); } return null; }`;
    expect(isClientComponent(serverPage)).toBe(false);
    expect(offencesIn("src/app/x/page.tsx", serverPage)).not.toEqual([]);
    expect(isClientComponent(`"use client";\n` + serverPage)).toBe(true);
    expect(isClientComponent(`'use client'\n` + serverPage)).toBe(true);
    expect(isClientComponent(`import x from "y";\n"use client";`)).toBe(false);
  });
  it("CONTROL: scans the server components in src/components and not the client ones", () => {
    const files = serverFiles();
    const components = files.filter((f) => f.startsWith("src/components/"));
    expect(components.length).toBeGreaterThan(50);
    for (const f of components) expect(isClientComponent(readSource(f)), f).toBe(false);
    const clientOnes = walk(path.join(ROOT, "src/components"))
      .map((f) => path.relative(ROOT, f).split(path.sep).join("/"))
      .filter((f) => isClientComponent(readSource(f)));
    expect(clientOnes.length).toBeGreaterThan(0);
    for (const f of clientOnes) expect(files).not.toContain(f);
  });
  it("scans the server pages and layouts under src/app", () => {
    const files = serverFiles();
    expect(files.some((f) => f.startsWith("src/app/") && /\/(page|layout)\.tsx$/.test(f))).toBe(true);
    expect(files).not.toContain("src/app/error.tsx");
  });

  const MUST_PASS: Record<string, string> = {
    "words e and err in a message": `console.error("[rate-limit] sweep failed (the e and err words are fine)");`,
    "a masked email and a kind": "console.error(`[x] ${maskEmail(to)} ${kind}`);",
    "a plain warning": `console.warn("[email] not sent: the demo club sends nothing.");`,
    "logFault with a static tag": `try { a(); } catch (e) { logFault("x: failed", e, { eventId: id }); }`,
    "logFault with a static template tag": "try { a(); } catch (e) { logFault(`x: failed`, e); }",
    "the declaration": `export function logFault(tag: string, fault: unknown): void { console.error(faultLine(tag, fault)); }`,
  };

  for (const [name, code] of Object.entries(MUST_BE_CAUGHT)) {
    it(`CONTROL: refuses ${name}`, () => {
      expect(offencesIn("fixture.ts", code), code).not.toEqual([]);
    });
  }
  for (const [name, code] of Object.entries(MUST_PASS)) {
    it(`CONTROL: passes ${name}`, () => {
      expect(offencesIn("fixture.ts", code), code).toEqual([]);
    });
  }

  it("scans a real number of server files (a scan of nothing passes)", () => {
    expect(serverFiles().length).toBeGreaterThan(100);
    const calls = serverFiles().reduce((n, f) => n + logArgLists(readSource(f)).length, 0);
    expect(calls).toBeGreaterThan(15);
    const tags = serverFiles().reduce((n, f) => n + logFaultTags(readSource(f)).length, 0);
    expect(tags).toBeGreaterThan(40);
  });

  it("no server log call carries a raw error, message, stack, cause, meta, String(err) or template of one", () => {
    const found = serverFiles()
      .filter((f) => !(f in ALLOWLIST))
      .flatMap(offences);
    expect(found, `Use logFault(tag, err, ctx) from src/lib/safe-log.ts:\n${found.join("\n")}`).toEqual([]);
  });

  it("every allowlisted file exists and still needs its entry", () => {
    for (const file of Object.keys(ALLOWLIST)) {
      expect(existsSync(path.join(ROOT, file)), `${file} is gone: remove its entry`).toBe(true);
      expect(offences(file).length, `${file} is clean now: remove its entry (${ALLOWLIST[file]})`).toBeGreaterThan(0);
    }
  });

  it("sms.ts prints a number and a message body only in development", () => {
    const src = readSource("src/lib/sms.ts");
    const at = src.indexOf("would have sent to ${to}: ${body}");
    expect(at).toBeGreaterThan(0);
    expect(src.slice(Math.max(0, at - 200), at)).toMatch(/NODE_ENV === "development"/);
  });
});
