import { describe, it, expect } from "vitest";
import { matchTermsLine, type MatchTerms } from "@/lib/domain/match-terms";
import { readSource } from "./source";

/**
 * THE LINE A PLAYER READS ON THE TEE: how the round is scored and what it is "off".
 *
 * Each expected line is written out by hand from the Rules (Four-Ball 85% medal,
 * 90% in a match, a shared ball names no percentage, singles say "the lower"),
 * not built by the same joins the function uses.
 */
const round = (over: Partial<MatchTerms>): MatchTerms => ({
  format: "Four-Ball",
  allowance: 85,
  teams: true,
  sharedBall: false,
  countBest: 1,
  matchPlay: false,
  ...over,
});

describe("matchTermsLine", () => {
  it("is empty on an individual round", () => {
    expect(matchTermsLine(null)).toBe("");
  });

  it("a medal four-ball at 85% says best score and the allowance, and nothing about the match", () => {
    expect(matchTermsLine(round({}))).toBe("Four-Ball · best 1 score on each hole · 85% handicap");
  });

  it("a four-ball where two scores count says scores", () => {
    expect(matchTermsLine(round({ countBest: 2 }))).toBe("Four-Ball · best 2 scores on each hole · 85% handicap");
  });

  it("a four-ball MATCH says match play and that the shots come off the lowest in the match", () => {
    expect(matchTermsLine(round({ allowance: 90, matchPlay: true }))).toBe(
      "Four-Ball match play · best 1 score on each hole · 90% handicap · shots off the lowest handicap in the match",
    );
  });

  it("a shared ball names one ball and NO percentage", () => {
    const line = matchTermsLine(round({ format: "Foursomes", sharedBall: true, allowance: 50 }));
    expect(line).toBe("Foursomes · one ball between the side");
    expect(line).not.toContain("%");
  });

  it("singles match play at 100% says the lower of two, and is not called 'Match Play match play'", () => {
    const line = matchTermsLine(round({ format: "Match Play", teams: false, allowance: 100, matchPlay: true }));
    expect(line).toBe("Match Play · 100% handicap · shots off the lower handicap");
    expect(line).not.toContain("Match Play match play");
    expect(line).not.toContain("lowest");
  });
});

describe("the tee sheet card", () => {
  it("asks matchTermsLine rather than keeping its own copy", () => {
    const src = readSource("src/components/TeeSheetPrint.tsx");
    expect(src).toContain("matchTermsLine(teamRound)");
    expect(src).not.toContain("on each hole");
  });
});
