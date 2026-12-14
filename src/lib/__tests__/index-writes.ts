/**
 * EVERY WRITE OF A `Player` OR A `Member`, AND HOW IT WRITES THE INDEX: the reader behind
 * `an-index-is-stored-with-its-kind.test.ts`. It takes source with the comments already removed.
 */
// The call may stand on the next line (`db.member` then `.create(`), as `upsertMember`'s does.
const WRITE = /\.(player|member)\s*\.(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert)\(/g;
const INDEX_KEY = /^(handicap|handicapType|handicapSource)$/;
/** The two functions that hand over the whole index, and the roster form's own use of the first. */
const WHOLE = /\b(storedIndex|heldIndex|cleanIndex)\(/;

export interface IndexWrite {
  op: string;
  /** Index columns written by hand. */
  byHand: string[];
  /** The whole index comes from `storedIndex` / `heldIndex`. */
  whole: boolean;
  /** Anything handed over that this cannot see into: a variable, a spread. */
  opaque: string[];
}

/** The text from `at` to the bracket that closes the one before it, strings and templates skipped. */
export function balanced(code: string, at: number): string {
  let depth = 0;
  for (let i = at; i < code.length; i += 1) {
    const c = code[i];
    if (c === '"' || c === "'" || c === "`") {
      i += 1;
      while (i < code.length && code[i] !== c) i += code[i] === "\\" ? 2 : 1;
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth += 1;
    else if (c === ")" || c === "}" || c === "]") {
      if (depth === 0) return code.slice(at, i);
      depth -= 1;
    }
  }
  return code.slice(at);
}

/** An object literal's entries, split at its own commas: `{ a, b: c, ...d }` is "a", "b: c", "...d". */
export function entriesOf(literal: string): string[] {
  const inner = balanced(literal, literal.indexOf("{") + 1);
  const out: string[] = [];
  let from = 0;
  for (let i = 0; i <= inner.length; i += 1) {
    const c = inner[i];
    if (c === "(" || c === "{" || c === "[") {
      i += balanced(inner, i + 1).length + 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      i += 1;
      while (i < inner.length && inner[i] !== c) i += inner[i] === "\\" ? 2 : 1;
      continue;
    }
    if (c === "," || i === inner.length) {
      const entry = inner.slice(from, i).trim();
      if (entry) out.push(entry);
      from = i + 1;
    }
  }
  return out;
}

const keyOf = (entry: string) => entry.match(/^["']?(\w+)["']?/)?.[1] ?? "";

/** What one `{ … }` or expression handed to `data` writes. */
function read(value: string, into: IndexWrite): void {
  if (!value.startsWith("{")) {
    if (WHOLE.test(value)) into.whole = true;
    else into.opaque.push(value);
    return;
  }
  for (const entry of entriesOf(value)) {
    if (entry.startsWith("...")) {
      const spread = entry.slice(3).trim();
      if (WHOLE.test(spread)) into.whole = true;
      else into.opaque.push(spread);
    } else if (INDEX_KEY.test(keyOf(entry))) into.byHand.push(keyOf(entry));
  }
}

export function indexWrites(code: string): IndexWrite[] {
  return [...code.matchAll(WRITE)].map((m) => {
    const args = balanced(code, m.index + m[0].length).trim();
    const write: IndexWrite = { op: `${m[1]}.${m[2]}`, byHand: [], whole: false, opaque: [] };
    if (!args.startsWith("{")) {
      write.opaque.push(args);
      return write;
    }
    for (const entry of entriesOf(args)) {
      const key = keyOf(entry);
      if (key === "data" || (m[2] === "upsert" && (key === "create" || key === "update"))) {
        read(entry === key ? key : entry.slice(entry.indexOf(":") + 1).trim(), write);
      }
    }
    return write;
  });
}

/** `x.handicap = …`, the way past a write that only hands over `x`. */
export function indexAssignments(code: string): string[] {
  return [...code.matchAll(/\b\w+\.(handicap|handicapType|handicapSource)\s*=(?![=>])/g)].map((m) => m[0]);
}

/** Every `const <name> = …;` in a file that puts an index column in by hand. */
export function builtByHand(code: string, name: string): string[] {
  return [...code.matchAll(new RegExp(`\\b(?:const|let)\\s+${name}\\b[^=;]*=`, "g"))]
    .map((m) => balanced(code, m.index + m[0].length).split(";")[0])
    .filter((text) => /\b(handicap|handicapType|handicapSource)\s*:/.test(text));
}
