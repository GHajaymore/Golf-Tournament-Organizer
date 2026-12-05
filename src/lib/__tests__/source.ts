import { readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/**
 * Reading a source file in order to ASSERT something about it.
 *
 * A guard that reads source has one failure mode that looks exactly like
 * success: the string it searches for is present in a COMMENT rather than in
 * the code. The comment above a guard almost always names the guard, so
 * `expect(src).toMatch(/checkRateLimit\(/)` goes on passing after the call it
 * pins has been deleted — the prose describing the guard satisfies the
 * assertion instead.
 *
 * That happened twice on 2026-09-05, the second time in a test written by
 * somebody who had just been bitten by the first. It is not a thing to
 * remember; it is a thing to make impossible at the point the file is read.
 *
 * So `readSource` returns code with the comments removed, and is the only way
 * a test should obtain source it intends to search. `readVerbatim` exists for
 * the cases that genuinely want the whole file, and is named so that choosing
 * it is visible in review rather than implied by a bare `readFileSync`.
 *
 * Absence assertions are not the danger and are still worth writing: a
 * `not.toMatch` fails LOUDLY when a comment mentions the banned thing, so it
 * corrects itself. It is the positive ones that rot silently.
 */

/**
 * Comments out, strings intact.
 *
 * The naive version of this — replace block comments, then replace `//` to
 * end of line — is what several of these tests grew up with, and it eats the
 * back half of every URL in the file. `"https://tourneyhq.club"` becomes
 * `"https:`, so a test asserting on a link fails for a reason that has nothing
 * to do with the link. Any file with a URL in it therefore could not adopt the
 * safe reader, which is the wrong way round: the files most worth guarding
 * would have been the ones excused.
 *
 * A single pass that knows it is inside a quote costs almost nothing and
 * removes that objection.
 *
 * It must know a REGULAR-EXPRESSION literal too (B196). Before it did, the
 * apostrophe in `/You're signing in/` opened a "string" that ran to the next
 * quote in the file, so every comment after it survived, and a guard that
 * glues comment lines to the next statement could no longer see that
 * statement. A `/` opens a regex where an expression may begin (after an
 * operator, an opening bracket, `,` `;` `:` `?` `{` `}`, `=>`, a keyword such
 * as `return`, or at the start); after a name, a number, `)` or `]` it is
 * division. `<` and a bare `>` count as division so a JSX closing tag
 * (`</p>`) is never read as a regex, and `/>` straight after a `}` is a JSX
 * tag closing itself (`<Row {...p} />`), not a regex. A regex is copied through whole: its
 * escapes, a `/` inside a `[...]` class, and its flags. One that does not
 * close on its own line was never a regex, and the `/` is left alone.
 *
 * Template literals are followed into their `${...}` holes, which are code:
 * a string, a regex or a nested template in a hole is read as such, and the
 * template resumes at the `}` that closes the hole.
 *
 * JSX is read as JSX: where an expression may begin, `<div`, `<Row` or `<>`
 * opens an element. Its tag's attributes may hold strings, `{...}` holes and
 * comments; its children are TEXT, copied as they stand (an apostrophe in
 * "this course's details" is a word, and so is a `//`), with `{...}` holes and
 * nested elements, up to its closing tag. Something that only looked like an
 * element (a cast `<T>x`, a generic arrow `<T,>(x) =>`) never closes, and what
 * it wrote is taken back.
 */
const EXPRESSION_KEYWORDS = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "instanceof",
  "yield",
  "await",
]);

function isWordChar(c: string): boolean {
  const k = c.charCodeAt(0);
  return (
    (k >= 48 && k <= 57) || // 0-9
    (k >= 65 && k <= 90) || // A-Z
    (k >= 97 && k <= 122) || // a-z
    k === 95 || // _
    k === 36 || // $
    k >= 128
  );
}

/** The last character of code written so far, past any whitespace. */
function lastCodeChar(out: string): string {
  let k = out.length - 1;
  while (k >= 0 && (out[k] === " " || out[k] === "\t" || out[k] === "\n" || out[k] === "\r")) k -= 1;
  return k >= 0 ? out[k] : "";
}

/** Where the regex literal opening at `start` ends (after its flags), or -1 if it is not one. */
function regexEnd(src: string, start: number): number {
  let j = start + 1;
  let inClass = false;
  while (j < src.length) {
    const ch = src[j];
    if (ch === "\n" || ch === "\r") return -1;
    if (ch === "\\") {
      if (src[j + 1] === "\n" || src[j + 1] === "\r") return -1;
      j += 2;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
    } else if (ch === "[") {
      inClass = true;
    } else if (ch === "/") {
      j += 1;
      while (j < src.length && /[a-z]/i.test(src[j])) j += 1;
      return j;
    }
    j += 1;
  }
  return -1;
}

/** A character that may open a JSX tag name (`<div`, `<Row`, `<_x`). */
function isTagStart(c: string | undefined): boolean {
  return c !== undefined && /[A-Za-z_$]/.test(c);
}

/** A character a JSX tag name or attribute name may hold. */
function isTagNameChar(c: string): boolean {
  return isWordChar(c) || c === "-" || c === "." || c === ":";
}

const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r";

export function stripComments(src: string): string {
  const n = src.length;
  let out = "";

  /** A quoted string opening at `i`, copied whole with its escapes; the index after it. */
  const quoted = (i: number): number => {
    const quote = src[i];
    out += quote;
    i += 1;
    while (i < n) {
      if (src[i] === "\\") {
        out += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      out += src[i];
      if (src[i] === quote) return i + 1;
      i += 1;
    }
    return i;
  };

  const lineComment = (i: number): number => {
    while (i < n && src[i] !== "\n") i += 1;
    return i;
  };

  const blockComment = (i: number): number => {
    i += 2;
    while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
      // Newlines are kept so line numbers survive: a failure message that
      // names a line is worth more than a compact string.
      if (src[i] === "\n") out += "\n";
      i += 1;
    }
    return i + 2;
  };

  /** A `{...}` hole (template, JSX attribute or JSX child) opening at `i`; the index after its `}`, or -1. */
  const hole = (i: number, opener: string): number => {
    out += opener;
    i = code(i + opener.length, true);
    if (i >= n) return -1;
    out += "}";
    return i + 1;
  };

  /** A template literal opening at `i`; the index after its closing backtick. */
  const template = (i: number): number => {
    out += "`";
    i += 1;
    while (i < n) {
      const c = src[i];
      if (c === "\\") {
        out += src.slice(i, i + 2);
        i += 2;
      } else if (c === "`") {
        out += c;
        return i + 1;
      } else if (c === "$" && src[i + 1] === "{") {
        const end = hole(i, "${");
        if (end < 0) return n;
        i = end;
      } else {
        out += c;
        i += 1;
      }
    }
    return i;
  };

  /**
   * The opening tag of a JSX element at `i` (a `<`): the index after it and whether it closed itself,
   * or null if what follows is not a tag (a cast, a generic arrow, a comparison).
   */
  const jsxTag = (i: number): { end: number; selfClosing: boolean } | null => {
    out += "<";
    i += 1;
    while (i < n && isTagNameChar(src[i])) out += src[i++];
    while (i < n) {
      const c = src[i];
      const next = src[i + 1];
      if (c === "/" && next === ">") {
        out += "/>";
        return { end: i + 2, selfClosing: true };
      }
      if (c === ">") {
        out += c;
        return { end: i + 1, selfClosing: false };
      }
      if (c === "/" && next === "/") i = lineComment(i);
      else if (c === "/" && next === "*") i = blockComment(i);
      else if (c === "{") {
        i = hole(i, "{");
        if (i < 0) return null;
      } else if (c === '"' || c === "'") {
        // An attribute string has no escapes: it ends at the same quote.
        const close = src.indexOf(c, i + 1);
        if (close < 0) return null;
        out += src.slice(i, close + 1);
        i = close + 1;
      } else if (isTagNameChar(c) || c === "=" || isSpace(c)) {
        out += c;
        i += 1;
      } else return null;
    }
    return null;
  };

  /** A JSX element at `i` (a `<`), children and all; the index after it, or -1 if it is not one. */
  const jsxElement = (i: number): number => {
    const tag = jsxTag(i);
    if (!tag) return -1;
    if (tag.selfClosing) return tag.end;
    i = tag.end;
    // Children: text copied as it stands (an apostrophe or a `//` in it is words), `{...}` holes,
    // nested elements, until this element's closing tag.
    while (i < n) {
      const c = src[i];
      if (c === "{") {
        i = hole(i, "{");
        if (i < 0) return -1;
      } else if (c === "<" && src[i + 1] === "/") {
        let j = i + 2;
        while (j < n && (isTagNameChar(src[j]) || isSpace(src[j]))) j += 1;
        if (src[j] !== ">") return -1;
        out += src.slice(i, j + 1);
        return j + 1;
      } else if (c === "<") {
        if (!(isTagStart(src[i + 1]) || src[i + 1] === ">")) return -1;
        i = jsxElement(i);
        if (i < 0) return -1;
      } else {
        out += c;
        i += 1;
      }
    }
    return -1;
  };

  /**
   * Code from `i` to the end, or (in a hole) to the `}` that closes the hole, which is returned
   * unconsumed.
   */
  function code(i: number, inHole: boolean): number {
    // Whether a `/` here would begin an expression (a regex) rather than divide.
    let regexMayStart = true;
    let braces = 0;
    while (i < n) {
      const c = src[i];
      const next = src[i + 1];

      if (c === "`") {
        i = template(i);
        regexMayStart = false;
        continue;
      }
      if (c === '"' || c === "'") {
        i = quoted(i);
        regexMayStart = false;
        continue;
      }
      if (c === "/" && next === "/") {
        i = lineComment(i);
        continue;
      }
      if (c === "/" && next === "*") {
        i = blockComment(i);
        continue;
      }
      if (c === "/" && regexMayStart && !(next === ">" && lastCodeChar(out) === "}")) {
        const end = regexEnd(src, i);
        if (end > 0) {
          out += src.slice(i, end);
          i = end;
          regexMayStart = false;
          continue;
        }
      }
      // A JSX element where an expression may begin. Read as one only if it closes; otherwise
      // (a cast `<T>x`, a generic arrow `<T,>(x) =>`) everything it wrote is taken back.
      if (c === "<" && regexMayStart && (isTagStart(next) || next === ">")) {
        const mark = out.length;
        const end = jsxElement(i);
        if (end > 0) {
          i = end;
          regexMayStart = false;
          continue;
        }
        out = out.slice(0, mark);
      }
      if (isSpace(c)) {
        out += c;
        i += 1;
        continue;
      }
      if (isWordChar(c)) {
        let j = i;
        while (j < n && isWordChar(src[j])) j += 1;
        const word = src.slice(i, j);
        out += word;
        i = j;
        regexMayStart = EXPRESSION_KEYWORDS.has(word);
        continue;
      }
      if (c === "{") braces += 1;
      else if (c === "}") {
        if (braces === 0 && inHole) return i;
        if (braces > 0) braces -= 1;
      }

      out += c;
      i += 1;
      if (c === ")" || c === "]" || c === "<") regexMayStart = false;
      else if (c === ">") regexMayStart = src[i - 2] === "=";
      else regexMayStart = true;
    }
    return i;
  }

  code(0, false);
  return out;
}

/**
 * The deadline for a test that walks the whole repository tree (src, e2e, scripts, prisma) and reads
 * every file in it with synchronous fs calls. Alone these take 3-10 s; MEASURED 5 Dec 2026, with five full
 * `vitest run`s on one machine they took 29-89 s (89 s worst) and failed the global 30 s with
 * "Test timed out in 30000ms" while each passed alone. 240 s is 2.7x that worst loaded figure. Every
 * other test keeps the global 30 s, so a hang still shows quickly; no assertion moved.
 * Use it as `it("...", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => { ... })`.
 */
export const WHOLE_TREE_SWEEP_TIMEOUT = 240_000;

/**
 * A source file, comments removed, for a test that searches it.
 *
 * Takes path segments relative to the repository root, the same way the tests
 * that read source already build their paths.
 */
export function readSource(...parts: string[]): string {
  const path = join(process.cwd(), ...parts);
  return cached("s:" + path, path, () => stripComments(readFileSync(path, "utf8")));
}

/**
 * One read per file per worker (B111): whole-source sweeps walk src many times, and a loaded full run
 * took the repeated reads past the 30 s deadline. An entry is served only while the file's size,
 * modified time and change time (all to the nanosecond) and inode are unchanged, AND only for a file
 * last written more than two seconds before it was cached: a rewrite inside the clock's resolution
 * (ext4 stamps in jiffies, so two writes a few ms apart can share a time) is never trusted, the same
 * "racy" rule git applies to its index. A file that was just written is simply read again.
 */
type Entry = { key: string; text: string };
const MEMO = new Map<string, Entry>();
const SETTLED_MS = 2000;
function cached(id: string, path: string, make: () => string): string {
  const st = statSync(path, { bigint: true });
  const key = [st.size, st.mtimeNs, st.ctimeNs, st.ino].join(":");
  const hit = MEMO.get(id);
  if (hit && hit.key === key) return hit.text;
  const text = make();
  if (Date.now() - Number(st.mtimeMs) > SETTLED_MS) MEMO.set(id, { key, text });
  else MEMO.delete(id);
  return text;
}

/**
 * A file read the way `readSource` reads it, from a path that may be absolute (as the tree walkers return
 * them) or relative to the repository root. The same cache entry as `readSource`, so the two never read a
 * file twice between them.
 */
export function readRepoFile(path: string): string {
  const abs = isAbsolute(path) ? path : join(process.cwd(), path);
  return cached("s:" + abs, abs, () => stripComments(readFileSync(abs, "utf8")));
}

type DirEntry = { name: string; isDirectory: boolean };
const LISTINGS: Map<string, DirEntry[]> = ((globalThis as { __tourneyhqDirListings?: Map<string, DirEntry[]> })
  .__tourneyhqDirListings ??= new Map());

/**
 * One directory's entries, in the order `readdirSync` gives them, each with whether it is a directory
 * (a link is followed, as `statSync` does). Listed once per process and kept: a sweep that walks `src`
 * again for every rule it checks used to list the same folders and `stat` every entry each time.
 * Trusted for the life of the test process only; nothing is written to disk.
 */
function listDir(dir: string): DirEntry[] {
  const hit = LISTINGS.get(dir);
  if (hit) return hit;
  const out = readdirSync(dir, { withFileTypes: true }).map((e) => ({
    name: e.name,
    isDirectory: e.isSymbolicLink() ? statSync(join(dir, e.name)).isDirectory() : e.isDirectory(),
  }));
  LISTINGS.set(dir, out);
  return out;
}

/**
 * Every file under `dir`, listed once per process and shared by every sweep that asks the same way.
 * Paths are `join(dir, name)`, in the order the old hand-written walkers produced them, so a sweep moved
 * onto this sees EXACTLY the files it saw before: `keep` says which file names count and `skipDir` which
 * folders are not entered (a sweep passes its own old exclusions; there is no default, so nothing is
 * excluded that the sweep did not already exclude). A `dir` that cannot be read lists nothing when
 * `missingOk` is set (the walkers that wrapped `readdirSync` in a try), and throws otherwise.
 */
export function repoFiles(
  dir: string,
  opts: { keep: (name: string) => boolean; skipDir?: (name: string) => boolean; missingOk?: boolean },
  out: string[] = [],
): string[] {
  let entries: DirEntry[];
  try {
    entries = listDir(dir);
  } catch (e) {
    if (opts.missingOk) return out;
    throw e;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory) {
      if (opts.skipDir?.(e.name)) continue;
      repoFiles(p, opts, out);
    } else if (opts.keep(e.name)) out.push(p);
  }
  return out;
}

/**
 * A source file exactly as it is on disk, comments and all.
 *
 * For the tests whose subject IS the whole file — the control-byte sweep, the
 * encoding checks, anything counting lines. Deliberately not the default: a
 * test that reaches for this is saying it means to see the prose.
 */
export function readVerbatim(...parts: string[]): string {
  const path = join(process.cwd(), ...parts);
  return cached("v:" + path, path, () => readFileSync(path, "utf8"));
}
