import { describe, it, expect } from "vitest";
import { sideCardState, sideHasNoScore, type SideRound } from "../side-card";
import { SIDE_HAS_NO_SCORE, sideCardWords } from "../side-figures-words";

/**
 * A SIDE'S CARD: HOW FAR ROUND, IS IT IN, IS IT A SCORE (12 Dec 2026). Expectations by hand from the Rules, which
 * `domain/side-card.ts` quotes: 3.3c, 22.2, 23.2b, 21.1b. The sweep over every format is in `matrix.test.ts`.
 */
const round = (over: Partial<SideRound> = {}): SideRound => ({
  type: "Stroke Play Round",
  format: "Four-Ball",
  scoringBasis: "gross",
  scoreInput: "",
  countBest: 0,
  holes: 18,
  ...over,
});
const fours = (blank: number[] = []) => Array.from({ length: 18 }, (_, i) => (blank.includes(i + 1) ? null : 4));
const on = (...ids: string[]) => ids.map((playerId) => ({ playerId, left: false }));
const CLOSED = { cardsReturned: true, missedARoundPlayed: true };
const OPEN = { cardsReturned: false, missedARoundPlayed: false };

describe("one side's card", () => {
  it("four-ball: one partner picks up at the 5th and the other holes out: a full card (Rule 23.2b)", () => {
    const s = sideCardState(round(), on("a", "b"), [{ playerId: "a", strokes: fours([5]) }, { playerId: "b", strokes: fours() }]);
    expect(s).toEqual({ begun: 18, complete: 18, cardIn: true, holdsAScore: true });
    expect(sideHasNoScore(round(), s, CLOSED)).toBe(false);
  });

  it("four-ball: both pick up at the 5th: seventeen holes, no score once the round is closed (Rule 3.3c), provisional before", () => {
    const s = sideCardState(round(), on("a", "b"), [{ playerId: "a", strokes: fours([5]) }, { playerId: "b", strokes: fours([5]) }]);
    expect(s).toEqual({ begun: 17, complete: 17, cardIn: false, holdsAScore: false });
    expect(sideHasNoScore(round(), s, CLOSED)).toBe(true);
    expect(sideHasNoScore(round(), s, OPEN)).toBe(false);
  });

  it("the same two cards on Stableford are a return of seventeen holes' points (Rule 21.1b)", () => {
    const points = round({ scoringBasis: "stableford" });
    const s = sideCardState(points, on("a", "b"), [{ playerId: "a", strokes: fours([5]) }, { playerId: "b", strokes: fours([5]) }]);
    expect(s.holdsAScore).toBe(true);
    expect(sideHasNoScore(points, s, CLOSED)).toBe(false);
  });

  it("a shared ball: one blank on the side's one card is no score (Rule 22.2), and a partner's stray card covers nothing", () => {
    for (const format of ["Scramble", "Foursomes", "Greensomes"]) {
      const s = sideCardState(round({ format }), on("a", "b"), [{ playerId: "", strokes: fours([9]) }, { playerId: "a", strokes: fours() }]);
      expect([s.begun, s.holdsAScore], format).toEqual([17, false]);
    }
  });

  it("a gross four-ball kept on one card a side reads that card and no other", () => {
    const one = round({ scoreInput: "side-only" });
    expect(sideCardState(one, on("a", "b"), [{ playerId: "", strokes: fours() }]).cardIn).toBe(true);
    expect(sideCardState(one, on("a", "b"), [{ playerId: "a", strokes: fours() }]).begun).toBe(0);
  });

  it("best two of three: one ball at the 18th is begun, not complete, not in", () => {
    const best2 = round({ format: "Best Ball", countBest: 2 });
    const s = sideCardState(best2, on("a", "b", "c"), [
      { playerId: "a", strokes: fours() },
      { playerId: "b", strokes: fours([18]) },
      { playerId: "c", strokes: fours([18]) },
    ]);
    expect(s).toEqual({ begun: 18, complete: 17, cardIn: false, holdsAScore: false });
  });

  it("a pair on a best-two round that lost one at the turn: nothing more is coming, and it has no score", () => {
    const best2 = round({ format: "Best Ball", countBest: 2 });
    const s = sideCardState(best2, [{ playerId: "a", left: false }, { playerId: "b", left: true }], [
      { playerId: "a", strokes: fours() },
      { playerId: "b", strokes: fours([10, 11, 12, 13, 14, 15, 16, 17, 18]) },
    ]);
    expect(s).toEqual({ begun: 18, complete: 9, cardIn: true, holdsAScore: false });
    expect(sideHasNoScore(best2, s, OPEN), "even before the round is closed").toBe(true);
  });

  it("a side nobody is left on is not waited for", () => {
    const s = sideCardState(round(), [{ playerId: "a", left: true }, { playerId: "b", left: true }], [{ playerId: "a", strokes: fours([17, 18]) }]);
    expect([s.cardIn, s.holdsAScore]).toEqual([true, false]);
  });

  it("a round of matches is decided on its matches: no card refuses a side there", () => {
    const match = round({ type: "Team Session" });
    const s = sideCardState(match, on("a", "b"), [{ playerId: "a", strokes: fours([17, 18]) }]);
    expect(sideHasNoScore(match, s, CLOSED)).toBe(false);
  });

  it("a nine-hole round owes nine", () => {
    const s = sideCardState(round({ holes: 9 }), on("a", "b"), [{ playerId: "a", strokes: fours().slice(0, 9) }]);
    expect([s.begun, s.cardIn, s.holdsAScore]).toEqual([9, true, true]);
  });
});

describe("what the side's own players read", () => {
  const side = { gross: 65, net: 63, points: 0, played: 17 };
  it("thru, in, or no score, and no figures beside no score", () => {
    expect(sideCardWords({ ...side, cardIn: false }, false)).toBe("Your side is thru 17: 65 gross, 63 net.");
    expect(sideCardWords({ ...side, played: 18, cardIn: true }, false)).toBe("Your side's card is in: 65 gross, 63 net.");
    expect(sideCardWords({ ...side, noScore: true }, false)).toBe(SIDE_HAS_NO_SCORE);
    expect(SIDE_HAS_NO_SCORE).not.toMatch(/\d/);
  });
});
