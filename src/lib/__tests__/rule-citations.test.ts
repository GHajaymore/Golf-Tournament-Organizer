import { describe, it, expect } from "vitest";
import { CITE } from "@/lib/domain/figure-working";
import { RULES, RULE_SOURCE_LABEL } from "@/lib/rules";
import { readSource, readVerbatim } from "./source";

/**
 * THE RULE LETTERS A PERSON READS (B160, 2026-12-05).
 *
 * The Golf Pro checked every Rule citation in `src/` against the current
 * books (Rules of Golf, Committee Procedures, Rules of Handicapping) and found
 * four on a screen or on paper with the wrong letter:
 *
 *   - the working under a card that stopped short cited Rule 3.2b (a
 *     concession) for a match that was OVER; that is 3.2a(3), winning a match;
 *   - the foursomes scorecard said "either partner may sign" under Rule 22.1
 *     (the overview); one partner acting for the side is 22.2;
 *   - the four-ball scorecard said "one partner's signature is enough" under
 *     Rule 23.6 (the side's order of play); the side's card is 23.2b;
 *   - the Rules screen named tie-deciding "5A" (Setting the Terms of the
 *     Competition); how ties will be decided is 5A(6).
 *
 * This table is every citation the app prints, with the reference the book
 * gives it. A letter that changes here changes on a screen or on a card, so it
 * changes on a Golf Pro's word, with the book's heading beside it.
 */

/** The working under a figure (`figure-working.ts`, shown when somebody taps a number). */
const WORKING: Record<keyof typeof CITE, string> = {
  allocation: "Rules of Handicapping, Appendix E", // Stroke Index Allocation
  playing: "Rules of Handicapping, Rule 6.2a and Appendix C", // Playing Handicap; Handicap Allowances
  playingWithPars: "Rules of Handicapping, Rules 6.2a and 6.2b, Appendix C", // and the par difference across tees
  stableford: "Rules of Golf, Rule 21.1b", // Stableford scoring
  modified: "the tournament's Modified Stableford table",
  countback: "Committee Procedures, Section 5A", // the countback ladder, by name
  disqualified: "Rules of Golf, Rule 1.3c", // penalties, disqualification
  noReturn: "Rules of Golf, Rule 3.3b", // scoring in stroke play; returning the card
  stoppedShort: "Rules of Golf, Rule 3.2a(3)", // Winning a Match: the holes after it are not played
  terms: "the terms of the competition",
};

/** The Rules screen's references (`rules.ts`, shown as "<book> <number> — <title>"). */
const RULES_SCREEN: Record<string, { book: string; number: string; title: string }> = {
  scorecardCertification: { book: "Rules of Golf", number: "3.3b", title: "Scoring in Stroke Play" },
  decidingTies: { book: "Committee Procedures", number: "5A(6)", title: "How Ties Will Be Decided" },
  fourBall: { book: "Rules of Golf", number: "23", title: "Four-Ball" },
  foursomes: { book: "Rules of Golf", number: "22", title: "Foursomes (Alternate Shot)" },
  stableford: { book: "Rules of Golf", number: "21.1", title: "Stableford" },
  matchPlay: { book: "Rules of Golf", number: "3.2", title: "Match Play" },
  handicapAllowance: { book: "Rules of Handicapping", number: "Appendix C", title: "Handicap Allowances" },
  courseHandicap: { book: "Rules of Handicapping", number: "Rule 6", title: "Course Handicap and Playing Handicap" },
};

/** The words printed under a scorecard's grid (`print-kit.ts`), and the letters they once carried. */
const SIGN_NOTES: { format: string; prints: string; never?: string }[] = [
  {
    format: "foursomes (a shared ball)",
    prints: "Either partner may sign for the side (Rule 22.2).",
    never: "(Rule 22.1)",
  },
  {
    format: "four-ball and other team rounds",
    prints: "One partner's signature is enough for the side (Rule 23.2b).",
    never: "(Rule 23.6)",
  },
  {
    format: "an individual card",
    prints: "The marker certifies the hole scores; the player signs the card (Rule 3.3b).",
  },
];

describe("the working under a figure cites the Rule the book gives it", () => {
  it.each(Object.entries(WORKING))("%s: %s", (key, cite) => {
    expect(CITE[key as keyof typeof CITE]).toBe(cite);
  });

  it("names no working this table does not know", () => {
    expect(Object.keys(CITE).sort()).toEqual(Object.keys(WORKING).sort());
  });

  it("never calls a match that ended early a concession (Rule 3.2b)", () => {
    expect(Object.values(CITE)).not.toContain("Rules of Golf, Rule 3.2b");
  });
});

describe("the Rules screen names each reference as the book heads it", () => {
  it.each(Object.entries(RULES_SCREEN))("%s", (key, want) => {
    const r = RULES[key];
    expect(r, `${key} is gone from rules.ts`).toBeTruthy();
    expect(`${RULE_SOURCE_LABEL[r.source]} ${r.number} — ${r.title}`).toBe(`${want.book} ${want.number} — ${want.title}`);
  });

  it("names no reference this table does not know", () => {
    expect(Object.keys(RULES).sort()).toEqual(Object.keys(RULES_SCREEN).sort());
  });
});

describe("the words under a printed scorecard cite who certifies it", () => {
  const src = readSource("src/lib/services/print-kit.ts");

  it.each(SIGN_NOTES)("$format: $prints", ({ prints, never }) => {
    expect(src).toContain(`"${prints}"`);
    if (never) expect(src).not.toContain(never);
  });
});

describe("the cut's note on a fixed-size draw cites 5G(1) for the draw", () => {
  const src = readVerbatim("src/lib/domain/cut.ts"); // the cite is in a comment

  it("cut.ts names 5G(1) for the draw and 5A(6) for a tie at the line", () => {
    expect(src).toContain('Committee Procedures 5G(1), "The Draw")');
    expect(src).toContain("Committee Procedures 5A(6) and 5G(1)");
    expect(src).not.toContain("5A(7), the draw");
    expect(src).not.toContain("Section 5A), so");
  });
});
