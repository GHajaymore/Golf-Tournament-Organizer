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
 * The wiring item's exit is this list EMPTY and the parameter made REQUIRED (the Principal Engineer's ruling on
 * #1699), at which point this file is deleted in favour of the type checker.
 */

const FUNCTIONS = ["resolveMatch", "matchIsOver", "matchIsOverAfter", "countedHoles", "storedMatchIsOver"] as const;
/** Arguments each takes WITHOUT the start hole. One more is a call that passes it. */
const ARITY_WITHOUT_START: Record<(typeof FUNCTIONS)[number], number> = {
  resolveMatch: 1,
  matchIsOver: 1,
  matchIsOverAfter: 2,
  countedHoles: 1,
  storedMatchIsOver: 1,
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

const CALL = new RegExp(`(?<![\\w$.])(${FUNCTIONS.join("|")})\\s*\\(`, "g");
/** The name standing alone, followed by `;`, `,`, a closing bracket or the end of the line: handed on, not called. */
const BARE = new RegExp(`(?<![\\w$.\`"'])(${FUNCTIONS.join("|")})(?=\\s*[;,)\\]}]|[ \\t\\r]*$)`, "gm");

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
 * FROZEN 2026-12-09, on the day the start hole arrived: every reader below still reads its match from the 1st.
 * Lower a count when you wire a reader; never raise one without a reason written beside it.
 */
const NOT_YET_PASSING_THE_START: Record<string, number> = {
  "src/app/(app)/entry/page.tsx": 3,
  "src/app/(player)/me/match/page.tsx": 1,
  "src/app/actions/play.ts": 2,
  "src/app/actions/tournament.ts": 3,
  "src/app/play/page.tsx": 1,
  "src/components/LeagueMeetings.tsx": 2,
  "src/components/MatchKeeper.tsx": 4, // held by #1659 #1578 when frozen
  "src/components/MatchStrokeKeeper.tsx": 1, // held by #1604 and others when frozen
  "src/components/PlayGroupKeeping.tsx": 1,
  "src/components/ScoreEntryClient.tsx": 3,
  "src/lib/domain/cup.ts": 1,
  "src/lib/domain/derived-games.ts": 1,
  "src/lib/domain/knockout-ties.ts": 2,
  "src/lib/domain/league-meeting.ts": 2,
  "src/lib/domain/match-cards.ts": 1,
  "src/lib/domain/match-entry.ts": 1,
  "src/lib/domain/match-line.ts": 2,
  "src/lib/domain/my-match.ts": 1,
  "src/lib/domain/nassau.ts": 1, // a nine's slice: the front nine is holes 1-9 as numbered (Golf Pro to confirm)
  "src/lib/domain/single-match.ts": 1,
  "src/lib/domain/standings.ts": 4, // holesDiffOn indexes countedHoles by hole number: map back before passing
  "src/lib/domain/team-match-standings.ts": 2,
  "src/lib/services/expenses.ts": 1, // the money gate
  "src/lib/services/finish-order.ts": 1,
  "src/lib/services/head-to-head.ts": 1,
  "src/lib/services/league.ts": 1,
  "src/lib/services/live-board.ts": 1, // by name: `roundMatchIsOver = storedMatchIsOver`
  "src/lib/services/match-from-cards.ts": 2,
  "src/lib/services/single-match.ts": 2,
  "src/lib/services/tournament-facts.ts": 2,
  "src/lib/services/tournament-result.ts": 2,
  "src/lib/services/tournament.ts": 5,
};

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
    expect(callsWithoutStart("state.resolveMatch(holes)")).toEqual([]);
    expect(callsWithoutStart("unresolveMatch(holes)")).toEqual([]);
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
