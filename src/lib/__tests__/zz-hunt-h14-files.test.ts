import { describe, it, expect } from "vitest";
import { toCsv, csvCell } from "../domain/csv-export";
import { playNassau, nassauWithEndings } from "../domain/nassau";
import { aggregateStats } from "../domain/standings";
import { DEFAULT_SCORING } from "../domain/types";
import type { HoleResult } from "../domain/types";
import { readSource, readVerbatim } from "./source";

/**
 * HUNT H14, the files that leave the app. Invented names only.
 * Each test says whether it is expected RED (a fault) or GREEN (a control).
 */

const holes18 = (s: string): HoleResult[] =>
  Array.from({ length: 18 }, (_, i) => {
    const c = s[i] ?? ".";
    return c === "A" || c === "B" || c === "H" ? c : null;
  });

describe("H14 F1: a result file has no byte-order mark, so Excel garbles the accent", () => {
  // CONTROL, expected GREEN: the file's quoting is right for a name with a comma, an accent and an apostrophe.
  it("control: a name with a comma, an accent and an apostrophe is one quoted cell", () => {
    expect(toCsv([["Séan O'Brien, Jr.", "-2"]])).toBe(`"Séan O'Brien, Jr.",-2`);
    expect(csvCell("+1")).toBe("+1");
    expect(csvCell("=1+1")).toBe("'=1+1");
  });

  // CONTROL, expected GREEN: the app KNOWS about the mark (it strips it when it reads a file).
  it("control: the importer strips a byte-order mark", () => {
    expect(readVerbatim("src", "lib", "csv.ts")).toContain(String.fromCharCode(0xfeff));
  });

  // EXPECTED RED. The download is `new Blob([csv], { type: "text/csv;charset=utf-8;" })` with no mark in front:
  // Excel on Windows opens such a file as ANSI, and "Séan" reads "SÃ©an" in the newspaper's copy.
  it("a downloaded CSV starts with a byte-order mark (U+FEFF)", () => {
    const code = readSource("src", "components", "ReportsClient.tsx") + readSource("src", "lib", "domain", "csv-export.ts");
    const writesAMark = /\\uFEFF|\\ufeff|0xFEFF|0xfeff/.test(code) || code.includes(String.fromCharCode(0xfeff));
    expect(writesAMark).toBe(true);
  });
});

describe("H14 F2: the Nassau result file", () => {
  // The page builds each leg's cell as `s.result?.resultText || "in play"` (reports/page.tsx, the nassau branch).
  const cell = (s: { result: { resultText: string } | null }) => s.result?.resultText || "in play";

  // CONTROL, expected GREEN: a leg played out says its margin.
  it("control: a leg played out says its margin", () => {
    // A wins holes 1-5 and halves 6-9: 5 up with 4 to play = 5&4 on the front nine.
    const n = playNassau(holes18("AAAAAHHHH" + "HHHHHHHHH"));
    const front = n.segments.find((s) => s.key === "front")!;
    expect(front.result?.complete).toBe(true);
    expect(cell(front)).toBe("5&4");
  });

  // EXPECTED RED. A match conceded by A after four holes: every leg goes to B (Rule 3.2b), all three are DECIDED, and
  // the file says "in play" against each, because a given leg has no margin text ("").
  it("a leg that is decided is never written 'in play'", () => {
    const out = nassauWithEndings(holes18("AAHH"), 1, null, { concededBy: "A", roundClosed: false });
    const decided = out.segments.filter((s) => s.result?.complete);
    expect(decided.length).toBe(3);
    for (const s of decided) expect(cell(s)).not.toBe("in play");
  });

  // EXPECTED RED. The board names who won each leg ("Bea 5&4"); the file gives only the margin, so "5&4" cannot be
  // read without knowing which side A is. The nassau branch of the page never reads the winner.
  it("the nassau export says who won each leg", () => {
    const src = readSource("src", "app", "(app)", "reports", "page.tsx");
    const from = src.indexOf('kind === "nassau"');
    const to = src.indexOf('kind === "modified-stableford"');
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    expect(src.slice(from, to)).toMatch(/winner/);
  });
});

describe("H14 F3: a drafted announcement quotes the stage's points, the board ranks on the total", () => {
  // CONTROL, expected GREEN: a player carried in 3 points from the stage before has points 0 and totalPoints 3,
  // and the board prints and ranks on totalPoints (`standingRows`: `pts: fmtPts(r.stats.totalPoints)`).
  it("control: points and totalPoints differ once points are carried in", () => {
    const stats = aggregateStats([{ id: "zz-p1" } as never], [], DEFAULT_SCORING, { "zz-p1": 3 });
    const s = stats.get("zz-p1")!;
    expect(s.totalPoints - s.points).toBe(3);
  });

  // EXPECTED RED. draft-facts.ts writes `${st.points} pts from ${st.played} played` for a match-play board. The
  // message goes to the members under "Where things stand", so a later week's leader reads as 2 pts when the board says 5.
  it("the match-play fact line reads totalPoints, as the board does", () => {
    const src = readSource("src", "lib", "services", "draft-facts.ts");
    expect(src).toMatch(/totalPoints/);
  });
});
