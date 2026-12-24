import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource, readVerbatim, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A DRAW THAT COULD NOT BE CHECKED IS SAID IN ONE SENTENCE (Golf Product Lead, 24 Dec 2026, section 3), after a card, a match and a
 * cut alike, and it names the one press there is for it: Check the draw, on the Bracket.
 *
 * "Save this card again to check it" was written before that button existed, and a match has no such press. "Because something else
 * on this tournament was being saved" gave the person nothing to do. Neither is said anywhere.
 *
 * The words themselves are held where they are answered: `a-draw-owed-a-question.test.ts` and the two audit files. This is the
 * sweep, over every source file and with the comments out.
 */
const root = process.cwd();
function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__tests__" || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(join(root, "src")).map((p) => relative(root, p).split("\\").join("/"));
/** A sentence wrapped over two lines of a screen is the same sentence. */
const oneLine = (text: string) => text.replace(/\s+/g, " ");
const times = (text: string, words: RegExp) => [...oneLine(text).matchAll(words)].length;
/** Every place that says it: the file, once for each time. */
const saying = (words: RegExp) => files.flatMap((f) => Array.from({ length: times(readSource(f), words) }, () => f));

const SAVE_AGAIN = /save th(?:is|e same) (?:card|match) again/gi;

describe("a draw that could not be checked is said in one sentence", () => {
  it("CONTROL: the sweep finds a sentence that is there, in the one file that has it, and sees through a line break and not a comment", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(files.length, "the sweep reads no files").toBeGreaterThan(500);
    expect(saying(/The draw has not been checked against the latest scores\./g)).toEqual(["src/lib/domain/bracket.ts"]);
    expect(times(stripComments('const said = "Not checked. Save this card again to check it.";'), SAVE_AGAIN)).toBe(1);
    expect(times(stripComments("const screen = <p>Save this card\n  again to check it.</p>;"), SAVE_AGAIN)).toBe(1);
    expect(times(stripComments("// Save this card again to check it.\nconst said = 1;"), SAVE_AGAIN)).toBe(0);
  });

  it("no source says Save this card again", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(saying(SAVE_AGAIN), "the press is Check the draw, on the Bracket").toEqual([]);
  });

  it("nor that something else was being saved, which gives the person nothing to do", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(saying(/something else on this tournament was being saved/gi)).toEqual([]);
  });

  it("the sentence is written once, for a card and a cut both", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(saying(/\bdraw could not be checked just now\b/gi)).toEqual(["src/lib/domain/bracket.ts"]);
  });

  /** Saving the same card again still asks the draw, unsaid (the ruling), so the note beside `savedAgain` does not say she was told to. */
  it("the note beside the second save does not say the person was told to press it", () => {
    expect(times(readVerbatim("src/app/actions/tournament.ts"), SAVE_AGAIN)).toBe(0);
  });
});
