import { describe, it, expect } from "vitest";
import { roundUnit, holesToWinRound, holesForASideToWinRound, ballsForASideToCompleteHole } from "../round-unit";

/**
 * A STABLEFORD ROUND IS NOT WON BY THE LOWEST SCORE.
 *
 * The case that produced this, read off the seeded club's Thursday league on
 * 2026-09-19: seven rounds of format "Stableford" with `scoringBasis: "net"`.
 * A reader that asks the BASIS sees "net" and ranks ascending — so the winner
 * of a points competition was whoever scored fewest. The board two lines above
 * said "Ranked by Stableford points" and was right.
 *
 * Asserted against golf, not against the code: points are won by the most,
 * strokes by the fewest, and no basis can change which.
 */

describe("what a round is ranked in", () => {
  it("is points for a Stableford round, however its basis is filed", () => {
    for (const basis of ["net", "gross", "stableford", "", undefined]) {
      const u = roundUnit({ format: "Stableford", scoringBasis: basis });
      expect(u.label, String(basis)).toBe("pts");
      expect(u.higherWins, String(basis)).toBe(true);
    }
  });

  it("is points for modified Stableford too", () => {
    const u = roundUnit({ format: "Modified Stableford", scoringBasis: "net" });
    expect(u.label).toBe("pts");
    expect(u.higherWins).toBe(true);
  });

  it("is strokes for a medal, and the basis decides which strokes", () => {
    expect(roundUnit({ format: "Stroke Play", scoringBasis: "net" })).toEqual({
      label: "net",
      higherWins: false,
    });
    expect(roundUnit({ format: "Stroke Play", scoringBasis: "gross" })).toEqual({
      label: "gross",
      higherWins: false,
    });
  });

  it("treats a missing basis as net, which is what every club plays", () => {
    // @ts-expect-error the basis is a required key (B65); omitting it no longer compiles
    expect(roundUnit({ format: "Stroke Play" }).label).toBe("net");
    expect(roundUnit({ format: "Stroke Play", scoringBasis: null }).label).toBe("net");
  });

  it("ranks a team round by points only when it is played for points", () => {
    // A four-ball is a match or a medal depending on its round; the basis is
    // what says which, and `standingsUnit` already draws that line.
    expect(roundUnit({ format: "Four-Ball", scoringBasis: "stableford" }).higherWins).toBe(true);
    expect(roundUnit({ format: "Four-Ball", scoringBasis: "net" }).higherWins).toBe(false);
  });

  it("never says a round is won by the fewest points", () => {
    // The invariant the whole file exists for, over every format the app
    // offers: a points unit and an ascending sort cannot both be true.
    for (const format of ["Stableford", "Modified Stableford", "Stroke Play", "Four-Ball", "Best Ball"]) {
      for (const basis of ["net", "gross", "stableford"]) {
        const u = roundUnit({ format, scoringBasis: basis });
        expect(u.label === "pts" ? u.higherWins : !u.higherWins, `${format}/${basis}`).toBe(true);
      }
    }
  });
});

/**
 * WHO MAY WIN A CLOSED ROUND PLAYED BY SIDES (B65 for sides, 9 Dec 2026), from the Rules: on standard Stableford a
 * hole nobody on the side holed out is 0 points and the card stands (Rule 21.1b, Rule 23.2), so any card at all may
 * win; on strokes a side with a hole not completed has no score for the round (Rule 3.3c), so it owes every hole.
 * The round line asks this; `round-winner-is-the-boards.audit.test.ts` holds it to the team board on real rows.
 */
describe("how many holes a side's card must hold to win a closed round", () => {
  it("standard Stableford sides: one, whatever the format of side or the length of the round", () => {
    for (const format of ["Scramble", "Four-Ball", "Best Ball", "Shamble"]) {
      for (const holes of [9, 18]) {
        expect(holesForASideToWinRound({ format, holes, scoringBasis: "stableford" }), `${format}/${holes}`).toBe(1);
      }
    }
  });

  it("stroke sides, gross or net: every hole of the round", () => {
    for (const format of ["Scramble", "Four-Ball", "Best Ball", "Shamble"]) {
      for (const basis of ["gross", "net", "", null]) {
        expect(holesForASideToWinRound({ format, holes: 18, scoringBasis: basis }), `${format}/${basis}`).toBe(18);
        expect(holesForASideToWinRound({ format, holes: 9, scoringBasis: basis }), `${format}/${basis}`).toBe(9);
      }
    }
  });

  it("is not the player's answer on a stroke side, which is one hole (a partner's blank is a pick-up)", () => {
    // The reason the side has its own question: `holesToWinRound` reads a partner's OWN card, where one hole is right.
    const round = { type: "Stroke Play Round", format: "Scramble", holes: 18, scoringBasis: "gross" };
    expect(holesToWinRound(round)).toBe(1);
    expect(holesForASideToWinRound(round)).toBe(18);
  });

  it("asks the player's Stableford exemption: the two agree on every standard Stableford round", () => {
    for (const format of ["Stableford", "Scramble", "Four-Ball"]) {
      const round = { type: "Stroke Play Round", format, holes: 18, scoringBasis: "stableford" };
      expect(holesForASideToWinRound(round), format).toBe(holesToWinRound(round));
    }
  });
});

describe("how many of a side's balls complete a hole (9 Dec 2026)", () => {
  it("strokes, gross or net: every ball the round counts", () => {
    for (const basis of ["gross", "net", "", null]) {
      expect(ballsForASideToCompleteHole({ format: "Best Ball", scoringBasis: basis }, 2), String(basis)).toBe(2);
      expect(ballsForASideToCompleteHole({ format: "Best Ball", scoringBasis: basis }, 3), String(basis)).toBe(3);
      // Best one (Rule 23.2b's four-ball): one ball is enough, and a count of 0 means the format's own, one.
      expect(ballsForASideToCompleteHole({ format: "Four-Ball", scoringBasis: basis }, 1), String(basis)).toBe(1);
      expect(ballsForASideToCompleteHole({ format: "Four-Ball", scoringBasis: basis }, 0), String(basis)).toBe(1);
    }
  });

  it("standard Stableford: one, whatever the count (a ball not holed is 0 points and the hole stands)", () => {
    for (const n of [1, 2, 3]) {
      expect(ballsForASideToCompleteHole({ format: "Best Ball", scoringBasis: "stableford" }, n), String(n)).toBe(1);
    }
  });
});
