import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A MATCH OFF THE 10TH IS NEVER READ FROM THE 1ST WITHOUT ANYBODY NOTICING (QS1, 2026-12-09).
 *
 * `resolveMatch`, `matchIsOver`, `matchIsOverAfter`, `countedHoles` and `storedMatchIsOver` count a match in the
 * order it was PLAYED from an OPTIONAL start hole (domain/match.ts). Optional, defaulting to the 1st, so that the
 * domain half could ship without touching the keepers held by other work. The price is that a new reader written
 * `resolveMatch(holes)` for a group sent off the 10th type-checks and is silently wrong: cell A2 of
 * `matrix-match-from-the-tenth.test.ts` then settles a "2&1" for a match won 8&6, through the money gate too.
 *
 * So this is a RATCHET, both ways. It counts, per file, every call that passes no start hole and holds the count
 * to the frozen list below, taken on the day the argument arrived.
 *   - A NEW call that omits it is red: pass the group's startHole, or add the file here with a reason it is
 *     always the 1st (a nine-hole slice of a Nassau, a card `marginToHoles` built from a typed result).
 *   - A count that FALLS is red too until the list is lowered, so wiring one reader shrinks the list for good.
 *   - A rename or a namespace import of the names is refused outright, since the count could not see its calls.
 * The wiring item's exit is this list EMPTY and the parameter made REQUIRED (the Principal Engineer's ruling on
 * #1699), at which point this file is deleted in favour of the type checker.
 */

const FUNCTIONS = ["resolveMatch", "matchIsOver", "matchIsOverAfter", "countedHoles", "countedOnTheCard", "storedMatchIsOver", "storedMatchLine", "playNassau", "nassauIsDecided"] as const;
/** Arguments each takes WITHOUT the start hole. One more is a call that passes it. */
const ARITY_WITHOUT_START: Record<(typeof FUNCTIONS)[number], number> = {
  resolveMatch: 1,
  matchIsOver: 1,
  matchIsOverAfter: 2,
  countedHoles: 1,
  countedOnTheCard: 1,
  storedMatchIsOver: 1,
  storedMatchLine: 3,
  playNassau: 1,
  nassauIsDecided: 1,
};

/** The number of top-level arguments in the call whose "(" is at `open`, or null if it never closes. */
function argumentCount(src: string, open: number): number | null {
  let depth = 0;
  let commas = 0;
  let sawAnything = false;
  let quote: string | null = null;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      sawAnything = true;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      if (depth > 1) sawAnything = true;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      depth -= 1;
      if (depth === 0) return sawAnything ? commas + 1 : 0;
      continue;
    }
    if (depth === 1 && ch === ",") {
      // a trailing comma before ")" is not another argument
      const rest = src.slice(i + 1).match(/^\s*\)/);
      if (!rest) commas += 1;
      continue;
    }
    if (depth >= 1 && !/\s/.test(ch)) sawAnything = true;
  }
  return null;
}

const NAMES = FUNCTIONS.join("|");
/**
 * A call: the name, then an optional type argument (`resolveMatch<X>(`) and an optional chain (`resolveMatch?.(`),
 * then "(". A dotted call (`M.resolveMatch(`, a namespace or a dynamic import's module) is a call too.
 */
const CALL = new RegExp(`(?<![\\w$])(${NAMES})\\s*(?:<[^<>()]*>\\s*)?(?:\\?\\.\\s*)?\\(`, "g");
/** The name standing alone, followed by `;`, `,`, a closing bracket or the end of the line: handed on, not called. */
const BARE = new RegExp(`(?<![\\w$\`"'])(${NAMES})(?=\\s*[;,)\\]}]|[ \\t\\r]*$)`, "gm");

/**
 * THE NAMES MUST STAY THE NAMES, or the count above is blind (the Principal Engineer's MUST 3 on #1699): a reader
 * that renames one (`resolveMatch as readMatch`, `{ matchIsOver: over }`, `export { storedMatchIsOver as isOver }`)
 * or takes the whole module as a namespace (`import * as M`, `const M = await import(...)`) calls it under a
 * name this file does not know. So each of those is REFUSED outright, from either module the names come out of:
 * domain/match.ts and the barrel domain/index.ts (`export * from "./match"`).
 */
function isMatchModule(spec: string, file: string): boolean {
  if (/(^|\/)domain(\/(match|index))?$/.test(spec)) return true; // @/lib/domain, ../domain/match, ...
  // inside src/lib/domain the two modules are ./match and . / ./index
  return file.includes("/lib/domain/") && /^\.(\/(match|index))?\/?$/.test(spec);
}
function aliasRefusals(src: string, file = "src/x.ts"): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(new RegExp(`(?<![\\w$])(${NAMES})\\s+as\\s+[\\w$]+`, "g"))) out.push(`${m[1]} renamed with "as"`);
  for (const m of src.matchAll(new RegExp(`(?<=[{,]\\s*)(${NAMES})\\s*:(?!:)`, "g"))) out.push(`${m[1]} renamed in a destructuring`);
  for (const m of src.matchAll(/import\s*\*\s*as\s+[\w$]+\s+from\s*["']([^"']+)["']/g)) {
    if (isMatchModule(m[1], file)) out.push(`namespace import of ${m[1]}`);
  }
  for (const m of src.matchAll(/(?<![\w$])(?:const|let|var)\s+[\w$]+\s*=\s*(?:await\s+)?import\(\s*["']([^"']+)["']\s*\)/g)) {
    if (isMatchModule(m[1], file)) out.push(`module object of ${m[1]}`);
  }
  return out;
}

/** Every call in `src` that passes no start hole, by function name. Definitions are not calls. */
function callsWithoutStart(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(CALL)) {
    const name = m[1] as (typeof FUNCTIONS)[number];
    const before = src.slice(Math.max(0, m.index - 12), m.index);
    if (/function\s+$/.test(before)) continue;
    const n = argumentCount(src, m.index + m[0].length - 1);
    if (n !== null && n <= ARITY_WITHOUT_START[name]) out.push(name);
  }
  // A function handed on by NAME (`const roundMatchIsOver = storedMatchIsOver`, `.filter(matchIsOver)`) is a
  // reader the call count above cannot see — and a callback's index would land in the start hole — so each
  // counts as one. Import and re-export lists are names, not readers, and are taken out first.
  const code = src
    .replace(/\bimport\s[\s\S]*?\bfrom\s*["'][^"']+["']/g, "")
    .replace(/\bexport\s*\{[^}]*\}\s*from\s*["'][^"']+["']/g, "");
  for (const m of code.matchAll(BARE)) out.push(`${m[1]} (by name)`);
  return out;
}

function sources(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue;
      sources(rel, out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

/**
 * NOTHING IS LEFT, 12 Dec 2026: every board, pad, table, closing check, save, bet and cup point reads its match from the
 * hole its group went off (`matchStartsIn`, `services/match-start.ts`; `state.matches` carries `startHole`). The money
 * gate and `matchBetNets` were switched together, so a match cannot be over for one and in play for the other. An entry
 * here needs the reason written beside it.
 */
const NOT_YET_PASSING_THE_START: Record<string, number> = {};

/** Readers handed a match as an OBJECT: each call in the app names the start among its fields. */
const TOLD_IN_AN_OBJECT = ["matchLine", "myMatchView"] as const;

describe("a match's start hole is passed, or the reader is on the list", () => {
  it("CONTROL: the counter sees an omitted start hole, and not a passed one or a definition", () => {
    expect(callsWithoutStart("const r = resolveMatch(holes);")).toEqual(["resolveMatch"]);
    expect(callsWithoutStart("const r = resolveMatch(holes, group.startHole);")).toEqual([]);
    expect(callsWithoutStart("matchIsOverAfter(h, 18)")).toEqual(["matchIsOverAfter"]);
    expect(callsWithoutStart("matchIsOverAfter(h, 18, start)")).toEqual([]);
    expect(callsWithoutStart("resolveMatch(parse(a, b))")).toEqual(["resolveMatch"]);
    expect(callsWithoutStart("countedHoles(Array.from({ length: n }, (_, i) => h[i] ?? null))")).toEqual([
      "countedHoles",
    ]);
    expect(callsWithoutStart("countedHoles(Array.from({ length: n }, (_, i) => h[i] ?? null), s)")).toEqual([]);
    expect(callsWithoutStart('storedMatchIsOver({ holes: "[]", forfeitedBy: null })')).toEqual(["storedMatchIsOver"]);
    expect(callsWithoutStart("matchIsOver(\n  holes,\n)")).toEqual(["matchIsOver"]);
    expect(callsWithoutStart("export function resolveMatch(holes: HoleResult[], startHole = 1)")).toEqual([]);
    expect(callsWithoutStart("type R = ReturnType<typeof resolveMatch>;")).toEqual([]);
    expect(callsWithoutStart("unresolveMatch(holes)")).toEqual([]);
    // the call forms a plain "name(" would miss (MUST 3)
    expect(callsWithoutStart("resolveMatch?.(holes)")).toEqual(["resolveMatch"]);
    expect(callsWithoutStart("resolveMatch<HoleResult[]>(holes)")).toEqual(["resolveMatch"]);
    expect(callsWithoutStart("resolveMatch<HoleResult[]>?.(holes, start)")).toEqual([]);
    expect(callsWithoutStart("M.resolveMatch(holes)")).toEqual(["resolveMatch"]);
    expect(callsWithoutStart("M.matchIsOverAfter(h, n, start)")).toEqual([]);
    // handed on by name: a reader the call count cannot see
    expect(callsWithoutStart("const roundMatchIsOver = storedMatchIsOver;")).toEqual(["storedMatchIsOver (by name)"]);
    expect(callsWithoutStart("const over = rows.filter(matchIsOver);")).toEqual(["matchIsOver (by name)"]);
    expect(callsWithoutStart("const fns = [resolveMatch, countedHoles]")).toEqual([
      "resolveMatch (by name)",
      "countedHoles (by name)",
    ]);
    // import and re-export lists are names, not readers
    expect(callsWithoutStart('import {\n  matchIsOver,\n  resolveMatch,\n} from "@/lib/domain/match";')).toEqual([]);
    expect(callsWithoutStart('import { storedMatchIsOver } from "../domain/match";\r\n')).toEqual([]);
    expect(callsWithoutStart('export { countedHoles } from "./match";')).toEqual([]);
    expect(callsWithoutStart('const s = "matchIsOver";')).toEqual([]);
  });

  it("CONTROL: a renamed or namespaced import of the names is refused, from match.ts or the barrel", () => {
    const one = (src: string, file?: string) => aliasRefusals(src, file).length;
    // each form the re-read found slipping the count
    expect(one('import { resolveMatch as readMatch } from "@/lib/domain/match";')).toBe(1);
    expect(one('import { matchIsOver as over } from "@/lib/domain";')).toBe(1); // the barrel
    expect(one('import * as M from "@/lib/domain/match";')).toBe(1);
    expect(one('import * as D from "@/lib/domain";')).toBe(1);
    expect(one('import * as D from "../domain";')).toBe(1);
    expect(one('import * as M from "./match";', "src/lib/domain/cup.ts")).toBe(1);
    expect(one('import * as I from ".";', "src/lib/domain/cup.ts")).toBe(1);
    expect(one('const M = await import("@/lib/domain/match");')).toBe(1);
    expect(one('const { matchIsOver: over } = await import("@/lib/domain/match");')).toBe(1);
    expect(one("const { countedHoles: counted, resolveMatch } = mod;")).toBe(1);
    expect(one('export { storedMatchIsOver as isOver } from "./match";')).toBe(1);
    expect(one('export { matchIsOverAfter as overAfter };')).toBe(1);
    // and what is NOT refused: the plain names, other modules, a look-alike module, a type position
    expect(one('import { resolveMatch, matchIsOver } from "@/lib/domain/match";')).toBe(0);
    expect(one('const { matchIsOver } = await import("@/lib/domain/match");')).toBe(0);
    expect(one('import * as cards from "@/lib/domain/match-cards";')).toBe(0);
    expect(one('import * as M from "./match";', "src/lib/services/x.ts")).toBe(0);
    expect(one('const t = await import("@/lib/domain/stroke");')).toBe(0);
    expect(one("type R = ReturnType<typeof resolveMatch>;")).toBe(0);
    expect(one("const r = { complete: matchIsOver(holes) };")).toBe(0);
  });

  it("no source renames the names or takes their module whole", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = sources("src");
    expect(files.length).toBeGreaterThan(200);
    const found = files.flatMap((f) => aliasRefusals(readSource(f), f).map((why) => `${f}: ${why}`));
    expect(
      found,
      "import resolveMatch, matchIsOver, matchIsOverAfter, countedHoles and storedMatchIsOver by their own names, " +
        "so the start-hole count below can see every call",
    ).toEqual([]);
  });

  it("a reader handed the match as an object is told its start", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const calls = sources("src").flatMap((f) => {
      const src = readSource(f);
      return TOLD_IN_AN_OBJECT.flatMap((name) =>
        [...src.matchAll(new RegExp(`(?<!function\\s)(?<![\\w$])${name}\\(\\{`, "g"))].map((m) => {
          let depth = 0;
          let end = m.index;
          do {
            if (src[end] === "(") depth += 1;
            if (src[end] === ")") depth -= 1;
            end += 1;
          } while (end < src.length && (depth > 0 || end <= m.index + name.length));
          return { where: `${f}: ${name}`, told: /\bstartHole\b/.test(src.slice(m.index, end)) };
        }),
      );
    });
    expect(calls.length, "CONTROL: the sweep finds the casual board's two lines and the player's own").toBe(3);
    expect(calls.filter((c) => !c.told).map((c) => c.where)).toEqual([]);
  });

  /**
   * The play-off for third is read off a list of ROWS, each with its start on it (`thirdPlaceCard`, `thirdPlaceFrom`), and a row
   * without one type-checks, for the start is optional there. The tournament's own `state.matches` carry it; a row read alone has to be
   * given it. The take-back's own read asked the database for a column that is not there (24 Dec 2026), and leaving the start out
   * instead would have passed everything here.
   */
  const ROWS_WITH_A_START = ["thirdPlaceCard", "thirdPlaceFrom"] as const;
  const readsOfThePlayOff = (src: string) =>
    ROWS_WITH_A_START.flatMap((name) =>
      [...src.matchAll(new RegExp(`(?<!function\\s)(?<![\\w$])${name}\\(`, "g"))].map((m) => {
        const first = src.slice(m.index + name.length + 1, m.index + name.length + 200);
        return { name, told: /^(state\.matches,|\[\{ \.\.\.\w+, startHole \}\],)/.test(first) };
      }),
    );

  it("CONTROL: a play-off read off a row with no start is seen, and one that has it, or is the tournament's own, passes", () => {
    const told = (src: string) => readsOfThePlayOff(src).map((r) => r.told);
    expect(told("const card = thirdPlaceCard([row], nameOf, false);")).toEqual([false]);
    expect(told("thirdPlaceFrom(rows, false)")).toEqual([false]);
    expect(told("thirdPlaceCard([{ ...row, startHole }], nameOf, false); thirdPlaceFrom(state.matches, false)")).toEqual([true, true]);
    expect(told("export function thirdPlaceCard(\n  matches: readonly Row[],")).toEqual([]);
  });

  it("the play-off for third is read off rows that carry their start", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // `knockout-ties.ts` is the two readers' own file: the one hands the other the very row it was handed.
    const reads = sources("src")
      .filter((f) => f !== "src/lib/domain/knockout-ties.ts")
      .flatMap((f) => readsOfThePlayOff(readSource(f)).map((r) => ({ where: `${f}: ${r.name}`, told: r.told })));
    expect(reads.length, "CONTROL: the sweep finds the board, Score entry, the finishing order, the hold and the take-back").toBe(5);
    expect(reads.filter((r) => !r.told).map((r) => r.where), "give the row the hole its group went off (`matchStartsFor`)").toEqual([]);
  });

  it(
    "every call that omits it is on the frozen list, and the list holds no call that has been wired",
    { timeout: WHOLE_TREE_SWEEP_TIMEOUT },
    () => {
      const files = sources("src");
      expect(files.length).toBeGreaterThan(200);
      const found: Record<string, number> = {};
      for (const f of files) {
        const n = callsWithoutStart(readSource(f)).length;
        if (n > 0) found[f] = n;
      }
      expect(
        found,
        "a match read with no start hole: pass the group's startHole (QS1 wiring item), or add the file to " +
          "NOT_YET_PASSING_THE_START with a reason it is always the 1st. A count that fell: lower the list.",
      ).toEqual(NOT_YET_PASSING_THE_START);
    },
  );
});
