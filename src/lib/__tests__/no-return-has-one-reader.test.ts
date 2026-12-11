import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { stripComments } from "./source";

/**
 * THE NR MARK HAS ONE READER AND ONE WRITER (the Golf Pro's ruling "started-mark", 8 Dec 2026).
 *
 * "Started the round" is one predicate, `startedTheRound` in `domain/started.ts`: a hole entered OR the card
 * marked NR. A screen or service that read `noReturnAt` itself would be a second answer to that question, and
 * the first one to forget the holes (or the mark) would size a cut differently from the board. So the field is
 * spelled, in code that ships, only where it is read (`domain/started.ts`) and where it is written
 * (`services/no-return.ts`). Comments do not count (`stripComments`).
 */

const SRC = join(process.cwd(), "src");
const files = (d: string): string[] =>
  readdirSync(d).flatMap((e) => {
    const p = join(d, e);
    if (statSync(p).isDirectory()) return e === "__tests__" || e === "generated" ? [] : files(p);
    return /\.(ts|tsx|mjs|js)$/.test(p) ? [p] : [];
  });

// The writer, `lib/services/no-return.ts`, joins this list in slice 2 with its door.
const MAY_SPELL_IT = new Set(["lib/domain/started.ts"]);
const FIELD = /\bnoReturn(At|By)\b/;

export function spellsTheMark(code: string): boolean {
  return FIELD.test(stripComments(code));
}

describe("the NR mark has one reader", () => {
  const all = files(SRC).map((f) => ({ rel: relative(SRC, f).split(sep).join("/"), code: readFileSync(f, "utf8") }));

  it("only domain/started.ts reads it (and, from slice 2, only services/no-return.ts writes it)", () => {
    const hits = all.filter((f) => !MAY_SPELL_IT.has(f.rel) && spellsTheMark(f.code)).map((f) => f.rel);
    expect(hits, "ask startedTheRound (domain/started.ts); write through services/no-return.ts").toEqual([]);
  });

  it("CONTROL: the sweep finds the field where it is, and sees through a comment", () => {
    const where = all.filter((f) => spellsTheMark(f.code)).map((f) => f.rel).sort();
    expect(where).toEqual([...MAY_SPELL_IT].sort());
    expect(spellsTheMark("const at = card.noReturnAt;")).toBe(true);
    expect(spellsTheMark("data: { noReturnBy: null }")).toBe(true);
    expect(spellsTheMark("// card.noReturnAt is read in started.ts")).toBe(false);
  });
});
