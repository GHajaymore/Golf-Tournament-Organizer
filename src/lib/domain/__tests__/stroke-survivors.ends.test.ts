/**
 * Tests written to kill the survivors and timeouts of a Stryker run on `domain/stroke.ts`
 * (nightly run 48798733972, exit condition 4 of the QA & Test Director's ruling of 12 Dec 2026).
 *
 * Figures are worked BY HAND from the Rules of Handicapping (6.2, Appendix E: strokes go on the holes by
 * stroke index, the lowest index first) on the small cards written out beside each case.
 *
 * Several mutants here turn a loop endless (a counter that counts down, a loop that never advances), and an
 * endless loop cannot be failed by an assertion; every call is held to a deadline (`endsWithin`).
 */
import { describe, it, expect } from "vitest";
import * as spoken from "../spoken-figures";
import * as stroke from "../stroke";
import { endsWithin } from "../../__tests__/ends-within";

const strokesReceivedOnHolesPlayed = (...a: Parameters<typeof stroke.strokesReceivedOnHolesPlayed>) =>
  endsWithin(() => stroke.strokesReceivedOnHolesPlayed(...a));
const computeStrokeCard = (...a: Parameters<typeof stroke.computeStrokeCard>) => endsWithin(() => stroke.computeStrokeCard(...a));
const parseStrokesTranscript = (...a: Parameters<typeof spoken.parseStrokesTranscript>) => endsWithin(() => spoken.parseStrokesTranscript(...a));
const readScoreToken = (...a: Parameters<typeof spoken.readScoreToken>) => endsWithin(() => spoken.readScoreToken(...a));
const rankStrokeIndex = (...a: Parameters<typeof stroke.rankStrokeIndex>) => endsWithin(() => stroke.rankStrokeIndex(...a));

describe("strokes received so far, over the holes of the round and no further (stroke.ts 89)", () => {
  // A nine-hole round, off 4: one stroke on stroke indexes 1 to 4 (Appendix E). The card's index list has a
  // tenth entry (1) and the player has a score on a tenth hole, which is NOT a hole of this round.
  //   holes 1-9: SI 1..9, a 4 on each: strokes on SI 1, 2, 3, 4 = 4
  const si = [1, 2, 3, 4, 5, 6, 7, 8, 9, 1];
  const fours = Array<number>(10).fill(4);

  it("counts the nine holes of a nine-hole round and nothing past them", () => {
    expect(strokesReceivedOnHolesPlayed(4, fours, si, 9)).toBe(4);
  });

  it("a hole with no score, a nought or a score that is not a number gives no stroke", () => {
    // Only holes 1 (SI 1) and 4 (SI 4) have a real score: two strokes. Hole 2 blank, hole 3 a nought, hole 5 NaN.
    expect(strokesReceivedOnHolesPlayed(4, [4, null, 0, 4, Number.NaN, null, null, null, null], si.slice(0, 9), 9)).toBe(2);
  });
});

describe("the card's totals walk the scores that are there (stroke.ts 208)", () => {
  it("adds a short card hole by hole, with the strokes of the holes played only", () => {
    // Off 2 on an eighteen-hole card, index 1..18: strokes on SI 1 and 2.
    // Holes 1 to 3 played, par 4 each: 5 (SI 1, one stroke), 4 (SI 2, one stroke), 6 (SI 3, none).
    //   gross 15    strokes 2    net 13    to par 15 - 12 = +3
    //   points: 2-(4-4)=2 ; 2-(3-4)=3 ; 2-(6-4)=0 = 5
    const card = computeStrokeCard([5, 4, 6], [4, 4, 4], 2, Array.from({ length: 18 }, (_, i) => i + 1));
    expect(card).toEqual({ gross: 15, front: 15, back: 0, played: 3, net: 13, toPar: 3, points: 5 });
  });
});

describe("a card read out loud (spoken-figures.ts, out of stroke.ts since 26 Dec 2026)", () => {
  const pars = [4, 4, 4, 4];

  it("a transcript shorter than the card reads what was said and stops", () => {
    expect(parseStrokesTranscript("4 5", pars, 0)).toEqual([4, 5]);
  });

  it("a transcript longer than the card stops at the card's last hole", () => {
    expect(parseStrokesTranscript("4 5 4 3 6 7", pars, 0)).toEqual([4, 5, 4, 3]);
  });

  it("starts at the hole it is told to", () => {
    expect(parseStrokesTranscript("5 6", pars, 2)).toEqual([5, 6]);
    expect(parseStrokesTranscript("5 6 7", pars, 2)).toEqual([5, 6]);
  });

  it("words that are not scores are skipped and the next score is the next hole", () => {
    expect(parseStrokesTranscript("par and then bogey", pars, 0)).toEqual([4, 5]);
  });

  it("'double bogey' is two words and ONE score, a par and two on a par 4 (a 6), and reading goes on after both", () => {
    // par 4: "par" 4, "double bogey" 6, "birdie" 3
    expect(parseStrokesTranscript("par double bogey birdie", pars, 0)).toEqual([4, 6, 3]);
    expect(readScoreToken(["double", "bogey", "five"], 0, 4)).toEqual({ value: 6, next: 2 });
    expect(readScoreToken(["triple", "bogey"], 0, 4)).toEqual({ value: 7, next: 2 });
  });
});

describe("a spoken word that is only an inherited name is not a score", () => {
  it("'constructor', 'toString' and '__proto__' read as nothing, and 'five' still reads as 5", () => {
    for (const w of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
      expect(readScoreToken([w], 0, 4)).toBeNull();
    }
    expect(readScoreToken(["five"], 0, 4)).toEqual({ value: 5, next: 1 });
  });
});

describe("a stroke index ranked for the holes played (stroke.ts 382)", () => {
  it("holes sharing a stroke index keep their order: rank 1 to 4, first to last", () => {
    // The guarantee in the function's comment: a duplicated index still yields distinct ranks, in card order.
    expect(rankStrokeIndex([5, 5, 5, 5])).toEqual([1, 2, 3, 4]);
    expect(rankStrokeIndex([3, 1, 3, 2, 3, 1])).toEqual([4, 1, 5, 3, 6, 2]);
  });

  it("the front nine of a normal card, 1,3,5..17, is ranked 1 to 9 in order of difficulty", () => {
    expect(rankStrokeIndex([7, 1, 9, 3, 17, 5, 11, 15, 13])).toEqual([4, 1, 5, 2, 9, 3, 6, 8, 7]);
  });
});

/**
 * A HOLE WITH NO SCORE, ON THE MODIFIED TABLE (12 Dec 2026, mutation run 49018731707). Rules 21.1b and 21.1c: a player who
 * does not hole out gets the worst result the form can give, which on the Modified table is -3 (a double bogey or worse).
 */
describe("a hole not holed out on a finished Modified Stableford card (stroke.ts 174, 273, 274, 276)", () => {
  const blankHolePoints = (...a: Parameters<typeof stroke.blankHolePoints>) => endsWithin(() => stroke.blankHolePoints(...a));
  // Three par 4s, off scratch, on the Modified table: a par is 0 points, a birdie 2, a double bogey or worse -3.
  const points = (strokes: (number | null)[], over: boolean, table: "standard" | "modified" = "modified") =>
    computeStrokeCard(strokes, [4, 4, 4], 0, [1, 2, 3], {
      pointsForHole: table === "modified" ? stroke.modifiedStablefordForHole : undefined,
      unholed: { table, over, pickedUp: [false, false, false], holes: 3 },
    }).points;

  it("is -3 once no more holes are coming and the card is begun, and nothing otherwise", () => {
    expect(blankHolePoints("modified", true, true)).toBe(-3);
    expect(blankHolePoints("modified", false, true)).toBeNull();
    expect(blankHolePoints("modified", true, false)).toBeNull();
    expect(blankHolePoints("standard", true, true)).toBeNull();
  });

  it("a par, then two holes blank: 0 - 3 - 3 = -6 when the round is over, 0 while it is being played", () => {
    expect(points([4, null, null], true)).toBe(-6);
    expect(points([4, null, null], false)).toBe(0);
  });

  it("a birdie, a blank and a figure that is not a number: 2 - 3 - 3 = -4, and only the birdie is played", () => {
    expect(points([3, null, Number.NaN], true)).toBe(-4);
    const card = computeStrokeCard([3, null, Number.NaN], [4, 4, 4], 0, [1, 2, 3]);
    expect(card).toEqual({ gross: 3, front: 3, back: 0, played: 1, net: 3, toPar: -1, points: 3 });
  });

  it("no score on any hole is no card, not a round of -3s; on the standard table a blank is nothing", () => {
    expect(points([null, null, null], true)).toBe(0);
    expect(points([4, null, null], true, "standard")).toBe(2);
  });
});

describe("a scratch player gets no stroke and gives none back, whatever the index on the hole (stroke.ts 60)", () => {
  it("off 0 over nine holes of an eighteen-hole card: nothing on index 1, nothing on index 18", () => {
    const on = (si: number) => endsWithin(() => stroke.holeStrokesReceived(0, si, 9));
    expect([on(1), on(9), on(18)]).toEqual([0, 0, 0]);
  });
});
