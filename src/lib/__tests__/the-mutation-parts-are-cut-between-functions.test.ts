import { describe, it, expect } from "vitest";
import ts from "typescript";
import { readVerbatim } from "./source";
// Plain JavaScript on purpose: the ratchet runs on a bare runner (scripts/mutation.mjs).
import { ARITHMETIC_CORE, MODULE_CUTS, MUTATION_PARTS, linesOfPiece, mutateArgOf, piecesOf } from "../../../scripts/qa/mutation-ratchet.mjs";

/**
 * EVERY LINE OF THE ARITHMETIC CORE IS IN ONE SHARE, AND NOTHING LIES ACROSS TWO (23 Dec 2026).
 *
 * The nightly breaks `round-allowance.ts` on three machines, each given a range of its lines. Stryker breaks a
 * piece of code only when ALL of it is inside the range it was given, and says nothing about one it left out. So a
 * range that ended in the middle of a function would leave that function's own mutants untried on both machines,
 * and the score, a share of fewer, could even go up. The cuts are therefore at functions, and this reads the real
 * files with TypeScript's own parser: every statement at the top of the file is whole, in one share.
 *
 * It reads the text of modules under mutation, so it is held out of Stryker's sandbox (vitest.mutation.config.ts).
 */
const cutFiles = Object.keys(MODULE_CUTS);
const lineCount = (source: string) => source.split(/\r?\n/).length;

/** The first and last line of every statement at the top level of a file, without the comment above it. */
function statements(source: string): { start: number; end: number; name: string }[] {
  const file = ts.createSourceFile("x.ts", source, ts.ScriptTarget.Latest, true);
  const line = (at: number) => file.getLineAndCharacterOfPosition(at).line + 1;
  return file.statements.map((s) => ({ start: line(s.getStart(file)), end: line(s.getEnd()), name: s.getText(file).slice(0, 60) }));
}

describe("the shares of a module that is cut", () => {
  it("only modules of the core are cut, and every one of them is cut in two or more", () => {
    expect(cutFiles.length).toBeGreaterThan(0);
    for (const file of cutFiles) {
      expect(ARITHMETIC_CORE, file).toContain(file);
      expect(piecesOf(file).length, file).toBe(MODULE_CUTS[file].length + 1);
      expect(piecesOf(file).length, file).toBeGreaterThan(1);
    }
  });

  it("hold every line of it, first to last, once", () => {
    for (const file of cutFiles) {
      const source = readVerbatim(file);
      const shares = piecesOf(file).map((piece) => linesOfPiece(piece, source)!);
      expect(shares[0].start, file).toBe(1);
      expect(shares[shares.length - 1].end, file).toBe(lineCount(source));
      for (let i = 1; i < shares.length; i += 1) expect(shares[i].start, `${file}, share ${i + 1}`).toBe(shares[i - 1].end + 1);
    }
  });

  it("cut nothing in two: each statement at the top of the file is whole in one share, and each share has work in it", () => {
    for (const file of cutFiles) {
      const source = readVerbatim(file);
      const all = statements(source);
      expect(all.length, "CONTROL: the parser read the file").toBeGreaterThan(10);
      const shares = piecesOf(file).map((piece) => linesOfPiece(piece, source)!);
      type Lines = { start: number; end: number };
      const whole = (s: Lines, ranges: Lines[]) => ranges.filter((r) => s.start >= r.start && s.end <= r.end).length;
      expect(all.filter((s) => whole(s, shares) !== 1).map((s) => `${file}:${s.start}-${s.end} ${s.name}`)).toEqual([]);
      for (const [i, r] of shares.entries()) expect(all.some((s) => s.start >= r.start && s.end <= r.end && /function/.test(s.name)), `${file}, share ${i + 1} is empty`).toBe(true);
      // CONTROL: two shares that meet inside a function are seen to have neither of them the whole of it.
      const long = all.find((s) => s.end - s.start > 3)!;
      expect(whole(long, [{ start: 1, end: long.start + 1 }, { start: long.start + 2, end: lineCount(source) }])).toBe(0);
    }
  });

  it("every part's order to Stryker can be worked out from the files as they stand", () => {
    for (const part of MUTATION_PARTS as { name: string; holds: string[] }[]) {
      const asked = mutateArgOf(part.holds, (file: string) => readVerbatim(file)).split(",");
      expect(asked).toHaveLength(part.holds.length);
      for (const [i, one] of asked.entries()) {
        const cut = part.holds[i].includes("#");
        expect(one, part.name).toMatch(cut ? /^src\/[\w/-]+\.ts:\d+-\d+$/ : /^src\/[\w/-]+\.ts$/);
      }
    }
  });
});
