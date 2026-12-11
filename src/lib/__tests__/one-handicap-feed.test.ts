import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { FORMATS_THAT_FEED_IN_WORDS } from "../domain/handicap-feed";
import { GUIDE_STEPS } from "../guide-steps";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * ONE RULE, ONE PLACE: WHICH APPROVED CARDS FEED A MEMBER'S CLUB HANDICAP (GPL row 16).
 *
 * The rule is `feedsClubHandicap` (`domain/handicap-feed.ts`). Until 8 Dec 2026 the record never
 * asked it, and every format, a scramble included, fed a member's handicap. This sweep makes a
 * second reader of approved cards for handicap impossible to add without asking the rule:
 *
 *   1. `feedsClubHandicap` is declared once, in `domain/handicap-feed.ts`.
 *   2. The record's arithmetic (`handicapRecordFrom`, `adjustedGrossScore`, `scoreDifferential`,
 *      `clubHandicapFrom`) is called by `services/handicap-record.ts` alone, outside the file that
 *      defines it; everything else asks `memberHandicapRecord`.
 *   3. Every file that builds a record also asks `feedsClubHandicap`, of the ROUND's format and
 *      basis (`stage.format`, `stage.scoringBasis`) and the ENTRY's standing (`entry.status`), and
 *      selects all three.
 *   4. No other file holds its own copy of the feeding set (a list naming Stroke Play, Stableford
 *      and Modified Stableford and not the rest). The control proves the pattern finds the one copy
 *      there is.
 *
 * Comments are stripped (`readSource`), so prose naming the rule satisfies nothing.
 */

const SRC = join(process.cwd(), "src");
const RULE_FILE = "src/lib/domain/handicap-feed.ts";
const ARITHMETIC_FILE = "src/lib/domain/handicap-record.ts";
const THE_READER = "src/lib/services/handicap-record.ts";

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      sourceFiles(p, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) {
      out.push(relative(process.cwd(), p).split("\\").join("/"));
    }
  }
  return out;
}

/**
 * Brace or bracket bodies with no nesting that hold all three feeding names as CODE tokens (a quoted
 * name on its own, or an object key) and no other format: a list or table of the feeding set. A
 * sentence in the guide that names them is words, not a copy of the rule.
 */
function feedingSetCopies(code: string): string[] {
  const token = (name: string) => new RegExp(`["'\`]${name}["'\`]|(^|[\\s{,])${name}\\s*:`);
  const bodies = code.match(/[[{][^[\]{}]*[\]}]/g) ?? [];
  return bodies.filter(
    (b) =>
      token("Stroke Play").test(b) &&
      token("Stableford").test(b) &&
      token("Modified Stableford").test(b) &&
      !/Match Play|Scramble|Four-Ball|Skins/.test(b),
  );
}

describe("one place says which approved cards feed a club handicap", () => {
  it("is declared once, and read once, of the round's format and the entry's standing", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = sourceFiles(SRC);
    expect(files).toContain(RULE_FILE);
    expect(files).toContain(THE_READER);

    const declared = files.filter((f) => /function\s+feedsClubHandicap\b|feedsClubHandicap\s*=/.test(readSource(f)));
    expect(declared, "feedsClubHandicap is declared in one file").toEqual([RULE_FILE]);

    const arithmetic = /\b(handicapRecordFrom|adjustedGrossScore|scoreDifferential|clubHandicapFrom)\s*\(/;
    const callers = files.filter((f) => f !== ARITHMETIC_FILE && arithmetic.test(readSource(f)));
    expect(callers, "a second reader of cards for handicap: ask memberHandicapRecord instead").toEqual([THE_READER]);

    for (const f of files.filter((g) => /\bhandicapRecordFrom\s*\(/.test(readSource(g)) && g !== ARITHMETIC_FILE)) {
      const code = readSource(f);
      expect(code, `${f} builds a record and must ask feedsClubHandicap`).toMatch(
        /feedsClubHandicap\(\s*\{[^}]*format:\s*stage\.format[^}]*scoringBasis:\s*stage\.scoringBasis[^}]*entryStatus:\s*entry\.status[^}]*country:/,
      );
      expect(code, `${f} selects the round's format`).toMatch(/format:\s*true/);
      // The round's basis too: a legacy "stableford" basis makes it a points round, as the boards read it.
      expect(code, `${f} selects the round's basis`).toMatch(/scoringBasis:\s*true/);
      expect(code, `${f} selects the entry's standing`).toMatch(/status:\s*true/);
    }
  });

  it("no file but the rule's holds a copy of the feeding set; the control finds the one there is", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // Control: the pattern recognises the rule's own table, so a sweep that finds nothing elsewhere means something.
    expect(feedingSetCopies(readSource(RULE_FILE)), "control: the rule's own table").toHaveLength(1);
    expect(feedingSetCopies(`const X = new Set(["Stroke Play", "Stableford", "Modified Stableford"]);`), "control: a Set copy").toHaveLength(1);
    expect(feedingSetCopies(`const ALL = ["Match Play", "Stroke Play", "Stableford", "Modified Stableford"];`), "a list of every format is not a copy").toHaveLength(0);
    expect(feedingSetCopies(`{ text: "Only Stroke Play, Stableford and Modified Stableford rounds count." }`), "a sentence is words, not a copy").toHaveLength(0);

    const copies = sourceFiles(SRC)
      .filter((f) => f !== RULE_FILE)
      .filter((f) => feedingSetCopies(readSource(f)).length > 0);
    expect(copies, "a second copy of which formats feed a handicap: import feedsClubHandicap").toEqual([]);
  });
});

describe("the organizer's guide says the rule the record keeps", () => {
  it("names the formats that count, from the rule itself, and the cards that never do", () => {
    const lines = JSON.stringify(GUIDE_STEPS);
    expect(lines).toContain(`A suggestion counts only approved cards from ${FORMATS_THAT_FEED_IN_WORDS} rounds`);
    expect(lines).toContain("never a disqualified player's card, and never a Stroke Play card with a hole left blank");
  });
});
