import { posix } from "node:path";

/**
 * WHAT A PART LOADED LATE BRINGS WITH IT, read from source (`late-parts-bring-no-style.test.ts`).
 *
 * A late part is whatever a run-time `import("…")` names: the bundler cuts it, and all it imports, into a file of its own. A style
 * sheet anywhere in that is a style sheet fetched late. Sources are handed in with their comments out (`readSource`), so a planted
 * tree can be read by the same code.
 */
export type Tree = ReadonlyMap<string, string>;

/** One late part: who loads it, what it names, and the style sheet it leads to, by the files on the way. */
export type LateStyle = { loader: string; asks: string; way: string[] };

const SHEET = /\.(?:css|scss|sass|less)$/;
/** What stands between `import` or `export` and `from`: a name, `* as x`, `{ … }`, or a name and one of those. */
const CLAUSE = String.raw`[\w$]+(?:\s*,\s*(?:\{[^{}]*\}|\*\s*as\s+[\w$]+))?|\{[^{}]*\}|\*(?:\s*as\s+[\w$]+)?`;
const NAMED = new RegExp(String.raw`\b(?:import|export)\s*(\btype\s+(?!from\b))?(${CLAUSE})\s*from\s*["']([^"']+)["']`, "g");
const BARE = /\bimport\s*["']([^"']+)["']/g;
const RUN_TIME = /\bimport\s*\(\s*["'`]([^"'`]+)["'`]/g;

/** `{ type A, type B }`: every name in it is a type, so the compiler takes the whole import out. */
const onlyTypes = (clause: string) => {
  const names = /^\{([^{}]*)\}$/.exec(clause)?.[1].split(",").map((n) => n.trim()).filter(Boolean) ?? [];
  return names.length > 0 && names.every((n) => /^type\s/.test(n));
};

/** The modules a source brings with it wherever it goes: its imports and what it hands on, types left out. */
export function broughtBy(source: string): string[] {
  const named = [...source.matchAll(NAMED)].filter((m) => !m[1] && !onlyTypes(m[2])).map((m) => m[3]);
  return [...named, ...[...source.matchAll(BARE)].map((m) => m[1])];
}

/** The modules a source asks for while it runs. */
export function askedLaterBy(source: string): string[] {
  return [...source.matchAll(RUN_TIME)].map((m) => m[1]);
}

/** The file a specifier names in this tree, or null when it is a package's. */
export function fileOf(from: string, spec: string, tree: Tree): string | null {
  const at = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? posix.join(posix.dirname(from), spec) : null;
  if (at === null) return null;
  return [at, `${at}.tsx`, `${at}.ts`, `${at}/index.tsx`, `${at}/index.ts`].find((f) => SHEET.test(f) || tree.has(f)) ?? null;
}

/**
 * Every `dynamic(` and `lazy(` of a source: the words of the call, up to its own closing bracket. A call that names no `import("…")`
 * inside it cannot be followed, and the test refuses it rather than pass over it.
 */
export function lateCalls(source: string): string[] {
  return [...source.matchAll(/\b(?:dynamic|lazy)\s*(?:<[^<>()]*>)?\s*\(/g)].map((m) => {
    const at = m.index ?? 0;
    let open = 0;
    for (let i = at + m[0].length - 1; i < source.length; i += 1) {
      if (source[i] === "(") open += 1;
      else if (source[i] === ")") open -= 1;
      if (open === 0) return source.slice(at, i + 1);
    }
    return source.slice(at);
  });
}

/** Every style sheet a late part leads to, near or far, with the way there. Empty is right. */
export function lateStyles(tree: Tree): LateStyle[] {
  const brings = new Map<string, string[]>();
  const next = (file: string): string[] => {
    const known = brings.get(file);
    if (known) return known;
    const source = tree.get(file) ?? "";
    // A "use server" file is a set of doors to the browser: it is sent their names, never the file or what it imports.
    const found = /^\s*["']use server["']/.test(source) ? [] : broughtBy(source).flatMap((spec) => fileOf(file, spec, tree) ?? []);
    brings.set(file, found);
    return found;
  };
  const faults: LateStyle[] = [];
  for (const [loader, source] of tree) {
    for (const asks of new Set(askedLaterBy(source))) {
      const first = fileOf(loader, asks, tree);
      if (first === null) continue;
      const cameFrom = new Map<string, string | null>([[first, null]]);
      const waiting = [first];
      for (let file = waiting.shift(); file !== undefined; file = waiting.shift()) {
        if (SHEET.test(file)) {
          const way: string[] = [];
          for (let at: string | null = file; at !== null; at = cameFrom.get(at) ?? null) way.unshift(at);
          faults.push({ loader, asks, way });
          continue;
        }
        for (const to of next(file)) {
          if (cameFrom.has(to)) continue;
          cameFrom.set(to, file);
          waiting.push(to);
        }
      }
    }
  }
  return faults;
}
