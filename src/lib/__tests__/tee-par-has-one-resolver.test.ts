import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * ONE RESOLVER FOR THE PAR A COURSE HANDICAP IS WORKED FROM (F1, 7 Dec 2026). The board reads
 * `cardParOf` = `scoredCardPar(teeCard(Tee.pars, course.pars), tee)`. A screen that hands
 * `courseHandicap` a bare `<x>.par` (the typed box) disagrees with the board, and a screen that composes
 * `scoredCardPar` without `teeCard` forgets the set's own card. The F1 defect was the first; its first
 * fix was the second.
 */
const COMPONENTS = join(process.cwd(), "src", "components");

/**
 * Widened 7 Dec 2026 (QA gate on #1529, placed for 14 Dec): the sweep reads EVERY source file under
 * src/components and src/app, not only the three course-library components, so a second copy of the
 * rule written in any screen is refused. Tests and fixtures beside the code are not screens.
 */
function sourceFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules") continue;
      out.push(...sourceFilesUnder(p));
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.(test|spec|audit\.test)\.(ts|tsx)$/.test(e.name)) {
      out.push(p);
    }
  }
  return out;
}

/** Calls of courseHandicap(Exact)(...) whose `par:` is a bare member read. */
function parsTakenOutsideTheResolver(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/courseHandicap(?:Exact)?\(/g)) {
    const body = src.slice(m.index!, m.index! + 400);
    const par = /\bpar:\s*([^,}\n]+)/.exec(body);
    if (!par) continue;
    const expr = par[1].trim();
    if (/^\w+(\.\w+)*\.par$/.test(expr) || /^par$/.test(expr)) out.push(expr);
  }
  return out;
}

describe("no course-library component works a par outside the resolver", () => {
  const files = [...sourceFilesUnder(COMPONENTS), ...sourceFilesUnder(join(process.cwd(), "src", "app"))].map((p) =>
    relative(process.cwd(), p),
  );

  it("the files are found: the course-library components and the app screens, a wide net", () => {
    expect(files).toContain(join("src", "components", "TeeEditor.tsx"));
    expect(files).toContain(join("src", "components", "CourseLibrary.tsx"));
    expect(files.some((f) => f.startsWith(join("src", "app")))).toBe(true);
    expect(files.length).toBeGreaterThan(200);
  });

  it("none hands courseHandicap a typed par", () => {
    for (const f of files) {
      expect(parsTakenOutsideTheResolver(readSource(f)), f).toEqual([]);
    }
  });

  it("TeeEditor composes the board's expression: teeCard, then scoredCardPar", () => {
    const src = readSource(join("src", "components", "TeeEditor.tsx"));
    expect(src).toMatch(/teeCard\(own, cardPars\)/);
    expect(src).toMatch(/scoredCardPar\(cardOfSet\(t\.pars\), t\)/);
  });

  it("CONTROL: the sweep catches an a7c96a0d-style call (the typed par handed straight in)", () => {
    const old = `courseHandicap(14, {\n slopeRating: t.slopeRating,\n courseRating: t.courseRating,\n par: t.par,\n })`;
    expect(parsTakenOutsideTheResolver(old)).toEqual(["t.par"]);
    const ok = `courseHandicap(14, { slopeRating: s, courseRating: c, par: parOfSet(t) })`;
    expect(parsTakenOutsideTheResolver(ok)).toEqual([]);
  });
});
