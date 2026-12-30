import { describe, expect, it } from "vitest";
import { cardBlanksCharged, cardPoints } from "../card-points";
import { cardWorking } from "../figure-working";

/**
 * A CARD WITH NO STROKE INDEX SHOWS NO POINTS, NEVER "0" (golf ruling of 24 Dec 2026, no. 7; row 24o-7).
 *
 * A player off 18 who made eighteen bogeys read "0 points" on his own card: with no stroke index nobody can say which holes
 * his strokes fall on, so every hole added nothing. The answer is no figure at all: the dash, and the ruled words behind it.
 *
 * Worked by another route than the code's: off 18 a player receives one stroke on every hole whatever the index says, so a
 * bogey is a net par and scores 2 (Rules of Golf 21.1b). Eighteen of them are 36, nine are 18. Off 0 nobody receives a
 * stroke, so no index is needed: eighteen pars are 36.
 */
const PARS = new Array<number>(18).fill(4);
const BOGEYS = new Array<number | null>(18).fill(5);
const NINE_IN = BOGEYS.map((s, i) => (i < 9 ? s : null));
const LEVEL = new Array<number | null>(18).fill(4);
/** A real card's shape: odd indexes going out, even coming home. */
const INDEX = [1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18];
const ONE_EACH = new Array<number>(18).fill(1);
const NONE = new Array<number>(18).fill(0);
const going = { pickedUp: [] as boolean[], over: false };
const SAID = "No points yet. The card for zz links has no stroke index, so nobody can say which holes your strokes fall on. Your scores are kept.";

const working = (over: Partial<Parameters<typeof cardWorking>[0]>) =>
  cardWorking({ holes: 18, pars: PARS, strokeIndex: [], strokes: BOGEYS, shotsPerHole: NONE, playingHandicap: 18, pointsTable: "standard", pickedUp: [], roundOver: false, courseName: "zz links", ...over });

describe("a card's points where nobody can say which holes the strokes fall on", () => {
  // The index stored as nothing, and stored as a nought on every hole: the two ways a card holds none.
  for (const [name, noIndex] of [["no index stored", [] as number[]], ["a nought on every hole", NONE]] as const) {
    it(`eighteen bogeys off 18, ${name}: no figure, never 0; with the index, 36`, () => {
      expect(cardPoints(BOGEYS, PARS, noIndex, NONE, 18, 18, "standard", going)).toBeNull();
      expect(cardPoints(BOGEYS, PARS, INDEX, ONE_EACH, 18, 18, "standard", going)).toBe(36);
    });

    it(`nine holes in off 18, ${name}: no figure; with the index, 18`, () => {
      expect(cardPoints(NINE_IN, PARS, noIndex, NONE, 18, 18, "standard", going)).toBeNull();
      expect(cardPoints(NINE_IN, PARS, INDEX, ONE_EACH, 18, 18, "standard", going)).toBe(18);
    });

    it(`eighteen pars off 0, ${name}: 36, as nobody needs an index to be given nothing`, () => {
      expect(cardPoints(LEVEL, PARS, noIndex, NONE, 0, 18, "standard", going)).toBe(36);
      // 0.4 plays off 0 as well.
      expect(cardPoints(LEVEL, PARS, noIndex, NONE, 0.4, 18, "standard", going)).toBe(36);
    });

    it(`a plus 2, ${name}: no figure either, as the strokes given back fall on holes too`, () => {
      expect(cardPoints(LEVEL, PARS, noIndex, NONE, -2, 18, "standard", going)).toBeNull();
    });

    it(`a card priced by nobody, ${name}: par alone decides, as before (a bogey is 1)`, () => {
      expect(cardPoints(BOGEYS, PARS, noIndex, NONE, null, 18, "standard", going)).toBe(18);
    });
  }

  it("the index missing on SOME holes is counted over the holes the card can score, as before", () => {
    const short = INDEX.map((v, i) => (i === 15 ? 0 : v));
    const drawn = ONE_EACH.map((v, i) => (i === 15 ? 0 : v));
    // Seventeen net pars: 34. Hole 16 scores nothing, and is named.
    expect(cardPoints(BOGEYS, PARS, short, drawn, 18, 18, "standard", going)).toBe(34);
    const cw = working({ strokeIndex: short, shotsPerHole: drawn });
    expect(cw.points).toBe(34);
    expect(cw.pointsWhy?.says).toContain("34 points over the 17 holes the round's card can score. Hole 16 has no stroke index on it");
    expect(cw.pointsWhy?.says).not.toContain("No points yet");
  });

  it("the Modified table is the same: no figure, and no blank charged against a total there is not", () => {
    const over = { pickedUp: [] as boolean[], over: true };
    expect(cardPoints(NINE_IN, PARS, [], NONE, 18, 18, "modified", over)).toBeNull();
    expect(cardBlanksCharged(NINE_IN, PARS, [], NONE, 18, 18, "modified", over)).toBe(0);
    // CONTROL: with the index the nine blanks of a round that is over are charged (-3 each), and nine net pars score 0.
    expect(cardBlanksCharged(NINE_IN, PARS, INDEX, ONE_EACH, 18, 18, "modified", over)).toBe(9);
    expect(cardPoints(NINE_IN, PARS, INDEX, ONE_EACH, 18, 18, "modified", over)).toBe(-27);
  });

  it("a blank on the one hole with no index is not charged: nobody can say what that hole was worth", () => {
    const over = { pickedUp: [] as boolean[], over: true };
    const short = INDEX.map((v, i) => (i === 15 ? 0 : v));
    const drawn = ONE_EACH.map((v, i) => (i === 15 ? 0 : v));
    // Off 18, a bogey is a net par and scores 0 on the Modified table. The 9th and the 16th are blank and the round is over.
    const twoBlank = BOGEYS.map((s, i) => (i === 8 || i === 15 ? null : s));
    // By hand: sixteen net pars are 0, the 9th's blank is -3, and the 16th has no index, so it adds nothing and is not counted.
    expect(cardBlanksCharged(twoBlank, PARS, short, drawn, 18, 18, "modified", over)).toBe(1);
    expect(cardPoints(twoBlank, PARS, short, drawn, 18, 18, "modified", over)).toBe(-3);
    // CONTROL: with the 16th's index on the card both blanks are charged.
    expect(cardBlanksCharged(twoBlank, PARS, INDEX, ONE_EACH, 18, 18, "modified", over)).toBe(2);
    expect(cardPoints(twoBlank, PARS, INDEX, ONE_EACH, 18, 18, "modified", over)).toBe(-6);
  });
});

describe("what the card says behind its dash", () => {
  it("no total, and the ruled words with the course's name", () => {
    const cw = working({});
    expect(cw.points).toBeNull();
    expect(cw.pointsWhy?.says).toBe(SAID);
    // His strokes and his gross are kept: 18 holes played, 90.
    expect(cw.figures.played).toBe(18);
    expect(cw.figures.gross).toBe(90);
  });

  it("nine holes in says the same", () => {
    const cw = working({ strokes: NINE_IN });
    expect(cw.points).toBeNull();
    expect(cw.pointsWhy?.says).toBe(SAID);
  });

  it("the tournament's own course has no name to say: the round's card", () => {
    expect(working({ courseName: "" }).pointsWhy?.says).toBe(
      "No points yet. The round's card has no stroke index, so nobody can say which holes your strokes fall on. Your scores are kept.",
    );
  });

  it("off 0 the card keeps its 36 and its usual sentence", () => {
    const cw = working({ strokes: LEVEL, playingHandicap: 0 });
    expect(cw.points).toBe(36);
    expect(cw.pointsWhy?.says).not.toContain("No points yet");
  });

  it("with the index the same card reads 36 (CONTROL)", () => {
    const cw = working({ strokeIndex: INDEX, shotsPerHole: ONE_EACH });
    expect(cw.points).toBe(36);
    expect(cw.pointsWhy?.says).not.toContain("No points yet");
  });

  it("a round not won on points has no points to explain", () => {
    const cw = working({ pointsTable: null });
    expect(cw.points).toBe(0);
    expect(cw.pointsWhy).toBeNull();
  });
});
