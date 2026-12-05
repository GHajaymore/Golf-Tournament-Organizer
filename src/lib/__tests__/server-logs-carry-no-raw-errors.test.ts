import { readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * NO SERVER LOG CARRIES A RAW ERROR (5 Dec 2026, from the #1409 gate finding).
 *
 * A caught error's message or object can embed what the database or a provider refused: an email, a phone number, a
 * code, a token. Logs are kept by third parties. So a server `console.error|warn|info|log` never receives an error
 * identifier, `.message`, `String(err)` or a template holding one; it goes through `logFault` (`src/lib/safe-log.ts`),
 * which writes the tag, the class name, a Prisma code and masked ids.
 *
 * Scans server code: `src/lib/**`, every `actions/` folder under `src/app`, every `route.ts`, and the middleware.
 */

const ROOT = path.resolve(__dirname, "../../..");

/** file (relative to the repository) -> why it may still log a raw error. Each entry must still be NEEDED. */
const ALLOWLIST: Record<string, string> = {
  "src/lib/services/push.ts": "until #1409 merges (#1404 and #1409 hold this file)",
};

const NAMES = "err|e|error";

/** The index just past a string or template literal that opens at `i` (a `${...}` inside is skipped as code). */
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

/** The text of every argument list of a `console.(error|warn|info|log)(` call in `src`. */
export function consoleArgLists(src: string): string[] {
  const out: string[] = [];
  const open = /console\s*\.\s*(?:error|warn|info|log)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = open.exec(src))) {
    const start = m.index + m[0].length;
    let depth = 1;
    let j = start;
    for (; j < src.length && depth > 0; j++) {
      const c = src[j];
      if (c === '"' || c === "'" || c === "`") j = skipQuoted(src, j);
      else if (c === "(") depth++;
      else if (c === ")") depth--;
    }
    out.push(src.slice(start, j - 1));
  }
  return out;
}

/** Why an argument list carries a raw error, or null when it does not. */
export function rawErrorIn(args: string): string | null {
  if (/\.message\b/.test(args)) return "`.message`";
  if (new RegExp(`String\\(\\s*(?:${NAMES})\\b`).test(args)) return "`String(err)`";
  if (new RegExp(`\\$\\{\\s*(?:${NAMES})\\b`).test(args)) return "a template holding the error";
  // Bare identifier: take the strings and templates out first, so words inside a message are not read as code.
  let bare = "";
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === '"' || c === "'" || c === "`") i = skipQuoted(args, i);
    else bare += c;
  }
  if (new RegExp(`(?<![\\w$.])(?:${NAMES})(?![\\w$.])`).test(bare)) return "a bare error identifier";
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

function serverFiles(): string[] {
  const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
  const files = walk(path.join(ROOT, "src/lib")).map(rel);
  for (const f of walk(path.join(ROOT, "src/app")).map(rel)) {
    if (f.includes("/actions/") || f.endsWith("/route.ts")) files.push(f);
  }
  for (const m of ["src/middleware.ts", "middleware.ts"]) if (existsSync(path.join(ROOT, m))) files.push(m);
  return files;
}

function offences(file: string): string[] {
  const src = readSource(file);
  return consoleArgLists(src).flatMap((args) => {
    const why = rawErrorIn(args);
    return why ? [`${file}: console call with ${why}: ${args.replace(/\s+/g, " ").slice(0, 100)}`] : [];
  });
}

describe("server logs carry no raw errors", () => {
  it("CONTROL: the scanner catches each raw form, and passes the safe ones", () => {
    const bad = [
      `console.error(err)`,
      `console.error("x failed", e)`,
      `console.warn("x", error)`,
      `console.error(\`x: \${e.message}\`)`,
      `console.error(\`x: \${e instanceof Error ? "a" : "b"}\`)`,
      `console.error("x", err instanceof Error ? err.message : err)`,
      `console.info("x", String(err))`,
      `console.log(\`code \${error}\`)`,
      `console.error("x (", err.message)`,
    ];
    for (const call of bad) {
      const lists = consoleArgLists(call);
      expect(lists, call).toHaveLength(1);
      expect(rawErrorIn(lists[0]), call).not.toBeNull();
    }
    const good = [
      `console.error("[rate-limit] sweep failed (the e and err words are fine)")`,
      `console.error(\`[x] \${maskEmail(to)} \${kind}\`)`,
      `console.warn("[email] not sent: the demo club sends nothing.")`,
    ];
    for (const call of good) {
      const lists = consoleArgLists(call);
      expect(lists, call).toHaveLength(1);
      expect(rawErrorIn(lists[0]), call).toBeNull();
    }
  });

  it("scans a real number of server files (a scan of nothing passes)", () => {
    expect(serverFiles().length).toBeGreaterThan(100);
    const calls = serverFiles().reduce((n, f) => n + consoleArgLists(readSource(f)).length, 0);
    expect(calls).toBeGreaterThan(15);
  });

  it("no server log call carries a raw error, message, String(err) or template of one", () => {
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
