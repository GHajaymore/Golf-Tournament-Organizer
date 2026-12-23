import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { indexToFreeze, playersInMatch, rowForMatch } from "@/lib/domain/round-handicap";

/**
 * A MATCH AT ITS OWN COURSE IS PRICED ONE WAY, ONCE THE ROUND HAS FROZEN (13 Dec 2026).
 *
 * The first card in a round writes down everybody's Course Handicap at the ROUND's course, and every reader then preferred
 * that figure to the match's own course: 15.2 v 9.6 at the away course was seven strokes until somebody's card came in and
 * six after it. `playersInMatch` is the one answer, and both halves of it matter: the players at the index the round froze,
 * and their rows without the course figures it froze. The figures by hand are in
 * `match-strokes-between-sides-by-hand.test.ts`; this is the rule itself, and the sweep that refuses a pricer without it.
 */
const FROZEN = { frozen: 16, frozenExact: 15.98, frozenParStrokes: 2, frozenIndex: 15.2, override: null, sideAllowance: 85 };
const ELSEWHERE = { courseId: "away", teeId: null, courseKept: false };
const P = { id: "x", handicap: 24.8, handicapType: "9", teeId: "t" };

describe("the rule", () => {
  // The round itself is played at "home"; "away" is another course.
  const read = (row: typeof FROZEN | undefined, match: Parameters<typeof rowForMatch>[1], roundCourse: string | null = "home") => {
    const r = playersInMatch([P], () => row, match, roundCourse);
    return { player: r.players[0], row: r.rowOf("x") };
  };
  it("the round's own course named by the match, and no tees of its own: the figures the round froze, whatever the tees are today (n7)", () => {
    const r = read(FROZEN, { courseId: "home", teeId: null, courseKept: false });
    expect(r.player).toBe(P);
    expect(r.row).toBe(FROZEN);
    // Its own tees there are its own answer, and a round that names no course has no course to be the same as.
    expect(read(FROZEN, { courseId: "home", teeId: "aw", courseKept: false }).row).toEqual({ ...FROZEN, frozen: null, frozenExact: null, frozenParStrokes: null });
    expect(read(FROZEN, { courseId: "home", teeId: null, courseKept: false }, null).row).toEqual({ ...FROZEN, frozen: null, frozenExact: null, frozenParStrokes: null });
  });
  it("a course or a set of tees of its own: the frozen index, at that course, and none of the round's course figures", () => {
    // The last: its course was only kept, and somebody then named the tees.
    for (const match of [ELSEWHERE, { courseId: null, teeId: "aw", courseKept: false }, { courseId: "away", teeId: "aw", courseKept: false }, { courseId: "away", teeId: "aw", courseKept: true }]) {
      expect(read(FROZEN, match)).toEqual({
        player: { ...P, handicap: 15.2, handicapType: "18" },
        row: { ...FROZEN, frozen: null, frozenExact: null, frozenParStrokes: null },
      });
    }
  });
  it("no course and no tees named, or no match at all: exactly what was handed in", () => {
    for (const match of [null, { courseKept: false }, { courseId: null, teeId: null, courseKept: false }, { courseId: "", teeId: "", courseKept: false }]) {
      const r = read(FROZEN, match);
      expect(r.player).toBe(P);
      expect(r.row).toBe(FROZEN);
    }
  });
  it("a course the app only kept, once it was played there: exactly what was handed in, the figures the round froze", () => {
    const r = read(FROZEN, { courseId: "home", teeId: null, courseKept: true });
    expect(r.player).toBe(P);
    expect(r.row).toBe(FROZEN);
  });
  it("a committee's figure, a round frozen before the index was kept, and a round not yet frozen are left alone", () => {
    // A frozen index of nought is an index: a scratch player is worked again like anybody.
    expect(read({ ...FROZEN, frozenIndex: 0 }, ELSEWHERE).player.handicap).toBe(0);
    const rows = [{ ...FROZEN, override: 12 as never }, { ...FROZEN, frozenIndex: null as never }, { ...FROZEN, frozen: null as never }, undefined];
    for (const row of rows) {
      const r = read(row, ELSEWHERE);
      expect(r.player).toBe(P);
      expect(r.row).toBe(row);
    }
  });
  it("the index kept is the eighteen-hole one, and a match is priced off the committee's figure with it kept", () => {
    expect(indexToFreeze({ handicap: 9.3, handicapType: "18" })).toBe(9.3);
    expect(indexToFreeze({ handicap: 7.6, handicapType: "9" })).toBe(15.2);
    expect(indexToFreeze({ handicap: -1.8, handicapType: "18" })).toBe(-1.8);
    const given = { ...FROZEN, override: 12 as never, frozen: 12, frozenIndex: indexToFreeze({ handicap: 9.3, handicapType: "18" })! };
    expect(read(given, ELSEWHERE)).toEqual({ player: P, row: given });
  });
});

describe("every pricer of a match asks it", () => {
  function sources(dir = "src", out: string[] = []): string[] {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "__tests__" && e.name !== "node_modules") sources(rel, out);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
    }
    return out;
  }
  /** The argument text of each call of `name(` in `code`, to its closing bracket. */
  function callsOf(code: string, name: string): string[] {
    const out: string[] = [];
    for (let at = code.indexOf(`${name}(`); at !== -1; at = code.indexOf(`${name}(`, at + 1)) {
      if (/[\w$.]/.test(code[at - 1] ?? "") || code.slice(Math.max(0, at - 9), at) === "function ") continue;
      let depth = 0;
      let i = at + name.length;
      do {
        if (code[i] === "(") depth += 1;
        if (code[i] === ")") depth -= 1;
        i += 1;
      } while (depth > 0 && i < code.length);
      out.push(code.slice(at, i));
    }
    return out;
  }
  /**
   * The places in a file that work a Course Handicap for ONE MATCH: `roundCourseHandicaps` handed a match, and tees
   * resolved from a match's own. `asks` is how often it asks the rule, `bare` a match priced off the roster's players.
   */
  function pricers(code: string) {
    const forAMatch = callsOf(code, "roundCourseHandicaps").filter((c) => /[,{\s]match\s*[:,]/.test(c) && !/match:\s*null/.test(c));
    const tees = callsOf(code, "teeForPlay").filter((c) => /matchTeeId:/.test(c));
    return { prices: forAMatch.length + tees.length, asks: callsOf(code, "playersInMatch").length };
  }

  it("CONTROL: a pricer that forgets is seen, and one for the whole round is not asked", () => {
    const forgot = "const h = roundCourseHandicaps({ tees, players, match, stage });";
    expect(pricers(forgot)).toEqual({ prices: 1, asks: 0 });
    expect(pricers("roundCourseHandicaps({ tees, players, match: at, stage })").prices).toBe(1);
    expect(pricers("teeForPlay(tees, { matchTeeId: m.teeId }, c)").prices).toBe(1);
    expect(pricers("roundCourseHandicaps({ tees, players, field: f(x), stage })").prices).toBe(0);
    expect(pricers(`const p = playersInMatch(a, b, match); ${forgot}`)).toEqual({ prices: 1, asks: 1 });
  });

  it("each place a match is priced asks the rule once, in the files known to", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(400);
    const found = files
      .filter((f) => f !== "src/lib/services/handicaps.ts") // `roundCourseHandicaps` and `teeForPlay` themselves
      .filter((f) => f !== "src/lib/services/print-matches.ts") // the NAME of the tees on paper; its figures are asked of two of these (below)
      .map((f) => ({ f, ...pricers(readSource(f)) }))
      .filter((x) => x.prices > 0);
    expect(found.filter((x) => x.asks < x.prices)).toEqual([]);
    expect(found.map((x) => x.f).sort()).toEqual([
      "src/lib/services/league.ts",
      "src/lib/services/match-from-cards.ts",
      "src/lib/services/teams.ts",
      "src/lib/services/tournament.ts",
    ]);
  });

  it("and each of them, and the printed card, prices it as a match, whatever its round was left on", () => {
    // `matchPricing`: one left on points or on strokes is still won hole by hole (Rule 6.2b(i), Appendix C).
    for (const f of ["league", "match-from-cards", "teams", "tournament"]) {
      expect(callsOf(readSource(`src/lib/services/${f}.ts`), "matchPricing").length, f).toBeGreaterThan(0);
    }
    // The printed card works none out: each match's figures are asked of the last two (`print-matches.ts`).
    const paper = readSource("src/lib/services/print-matches.ts");
    expect(callsOf(paper, "teamsByMatch")).toHaveLength(1);
    expect(paper).toMatch(/state\.matchHandicapFor\(id, m\.id\)/);
    expect(paper).not.toMatch(/playingHandicapInRound|playingHandicapPartsInRound|courseHandicaps/);
    // Both halves of the stored result: one player against another, and side against side.
    expect(callsOf(readSource("src/lib/services/match-from-cards.ts"), "matchPricing")).toHaveLength(2);
  });

  it("and none of them prices that match off the round's own rows", () => {
    // The row a match is priced with comes back from the rule. Read straight from the round's map it still holds the course
    // figure the round froze.
    const read = (f: string) => readSource(f);
    expect(read("src/lib/services/match-from-cards.ts")).not.toMatch(/(playingHandicapInRound|roundHandicapExactOf|roundParStrokesOf)\([^;]*?(netRound|teamRound)\.get/);
    expect(read("src/lib/services/league.ts")).not.toMatch(/(playingHandicapInRound|roundHandicapExactOf|roundParStrokesOf)\([^;]*?teamRound\.get/);
    expect(read("src/lib/services/teams.ts")).not.toMatch(/(playingHandicapPartsInRound|roundParStrokesOf)\([^;]*?frozen\.get/);
    const state = read("src/lib/services/tournament.ts");
    expect(state.slice(state.indexOf("matchHandicapFor: (playerId: string, matchId: string) => {")).slice(0, 1400)).toMatch(/playingHandicapInRound\(pricing, rowInMatch\(m, playerId\)/);
  });
});
