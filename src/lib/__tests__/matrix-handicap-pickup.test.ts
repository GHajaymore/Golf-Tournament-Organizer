import { describe, it, expect } from "vitest";
import { handicapRecordFrom, type RoundForRecord } from "../domain/handicap-record";
import { feedsClubHandicap } from "../domain/handicap-feed";
import { pickedUpHoles, stablefordPickUp } from "../domain/card-points";
import { offersPickUp } from "../domain/points-table";
import { stablefordPointsForHole } from "../domain/stroke";
import { courseHandicap, courseHandicapExact, NO_PAR_STROKES } from "../domain/handicap";
import { playingHandicapInRound } from "../round-allowance";
import type { PickUpMark } from "../domain/pick-up-mark";

/**
 * A PICK-UP THE CARD RECORDS IS PRICED OFF THE COURSE HANDICAP IN THE CLUB HANDICAP RECORD (9 Dec 2026).
 *
 * The cell `matrix.test.ts` would carry, in its own file as the other `matrix-*.test.ts` do (that one is
 * held by several open PRs). The second reader of #1665 (SHOULD 4): the cards write a Stableford pick-up
 * as `stablefordPickUp(par, shots)` with the shots of the PLAYING handicap, after the allowance. The club
 * handicap record read that stored figure as a played score, capped at net double bogey off the COURSE
 * handicap. Index 18.0 at 95% (course 19, playing 18): a pick-up on stroke index 1 was stored 7 and counted
 * 7, where Rule 3.1b gives 8, and the differential came out 0.9 low. Always downward, one hole for each
 * stroke the allowance removes.
 *
 * Worked from the Rules, never from the code:
 *
 *   Rule 6.1   Course Handicap = Index x Slope / 113 + (Course Rating - Par), to the nearest whole number.
 *   Rule 6.2a  Playing Handicap = the allowance taken of the UNROUNDED Course Handicap, rounded once.
 *              Stableford gets no strokes for the pars (6.2b).
 *   Rule 21.1b A player who cannot score a point picks up; the card records net double bogey off the
 *              strokes the competition gives, the figure worth zero points (`stablefordPickUp`).
 *   Rule 3.1b  For handicap a hole counts at most par + 2 + the strokes received off the COURSE handicap;
 *              Rule 3.3: a hole not holed out counts that figure (row 16: a blank on a Stableford card).
 *   App. E     strokes are dealt by stroke index, one at a time round the ring.
 *   Rule 5.1   differential = (113 / Slope) x (Adjusted Gross - Course Rating), to one decimal.
 *
 * By a route the code does not take: handicaps in WHOLE NUMBERS (1130ths of a stroke for 6.1, 113000ths
 * for 6.2a), strokes DEALT one at a time (the code works them by floor and remainder), and the
 * differential in tenths by integer arithmetic. The card's recorded figure is worked by hand too; the code
 * is asked only to read it back (`pickedUpHoles`) and price the round (`handicapRecordFrom`).
 */

/** Row 16's own card (`which-rounds-feed-a-handicap.audit.test.ts`): par 72, stroke index in order, 71.0 / 125. */
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const CR10 = 710;
const PAR10 = 720;
const SLOPE = 125;
const TEE = { courseRating: 71.0, slopeRating: SLOPE, par: 72 };
const STABLEFORD = feedsClubHandicap({ format: "Stableford", scoringBasis: "net", entryStatus: "confirmed", country: "GB" });

/** Rule 6.1 in 1130ths of a stroke. `index10` in tenths. */
const courseN = (index10: number) => index10 * SLOPE + (CR10 - PAR10) * 113;

/** Nearest whole number of `n / d` (d > 0, n >= 0 here), or null on an exact half (not this cell's question). */
function nearest(n: number, d: number): number | null {
  const r = ((n % d) + d) % d;
  if (2 * r === d) return null;
  const below = (n - r) / d;
  return 2 * r > d ? below + 1 : below;
}

/** Appendix E, dealt by hand: one stroke at a time round the ring, hardest first. */
function dealt(strokes: number, si: readonly number[] = SI): number[] {
  const out = si.map(() => 0);
  const ring = si.map((index, hole) => ({ index, hole })).sort((a, b) => a.index - b.index);
  for (let k = 0; k < strokes; k += 1) out[ring[k % ring.length].hole] += 1;
  return out;
}

/** Rule 5.1 in tenths, a half up (adjusted gross above the rating in every case here). */
const differentialByHand = (adjusted: number) => Math.floor((2 * 113 * (adjusted * 10 - CR10) + SLOPE) / (2 * SLOPE)) / 10;

/** A card at par but for the holes given, as the record's caller (`memberHandicapRecord`) builds it. */
function roundFor(strokes: (number | null)[], playing: number, si: readonly number[] = SI, marks: readonly PickUpMark[] = []): RoundForRecord {
  return {
    playedOn: "2026-05-01",
    strokes,
    pars: PARS,
    strokeIndex: si,
    holes: 18,
    courseHandicap: 0, // set by the caller
    tee: TEE,
    feed: STABLEFORD,
    // What the service reads back: the card's marks, and its figures off the playing handicap where it says nothing.
    pickedUp: pickedUpHoles(strokes, PARS, si, playing, 18, marks, "standard"),
  };
}

describe("the second reader's case, worked by hand: index 18.0 off 71.0 / 125, par 72, at 95%", () => {
  // Rule 6.1: 180 x 125 + (710 - 720) x 113 = 22500 - 1130 = 21370 1130ths = 18.912, so 19.
  // Rule 6.2a: 21370 x 95 = 2030150 113000ths = 17.966, so 18. (Rounded first, 19 x 0.95 = 18.05, also 18.)
  // Course 19 deals one stroke to every hole and a second to stroke index 1; playing 18 one to every hole.
  // Hole 1 (par 4, stroke index 1): the card records a pick-up as 4 + 2 + 1 = 7 (net 6, zero points);
  // Rule 3.1b with course 19: 4 + 2 + 2 = 8. Adjusted 72 - 4 + 8 = 76; (113 / 125) x 5 = 4.52, so 4.5.
  // At face value: 75, (113 / 125) x 4 = 3.616, so 3.6. The 0.9 the reader found.
  const C = nearest(courseN(180), 1130)!;
  const P = nearest(courseN(180) * 95, 113000)!;
  const recorded = [...PARS];
  recorded[0] = 7;

  it("the figures, by hand, and the code's own handicaps agree with them", () => {
    expect([C, P]).toEqual([19, 18]);
    expect(courseHandicap(18.0, TEE)).toBe(19);
    const round = { format: "Stableford", type: "Stroke Play Round", scoringBasis: "net", handicapAllowance: 95 };
    expect(
      playingHandicapInRound(round, null, { whole: 19, exact: courseHandicapExact(18.0, TEE), parStrokes: NO_PAR_STROKES }),
      "the playing handicap the record reads the card with",
    ).toBe(18);
    expect(dealt(C)[0]).toBe(2);
    expect(dealt(P)[0]).toBe(1);
    expect(stablefordPickUp(4, dealt(P)[0]), "what the card writes").toBe(7);
    expect(stablefordPointsForHole(7, 4, dealt(P)[0]), "a pick-up is worth nothing in the competition").toBe(0);
  });

  it("the record counts the recorded 7 as 8: adjusted 76, differential 4.5, not 3.6", () => {
    const round = { ...roundFor(recorded, P), courseHandicap: C };
    expect(round.pickedUp[0], "hole 1 reads as picked up").toBe(true);
    expect(round.pickedUp.filter(Boolean)).toHaveLength(1);
    const r = handicapRecordFrom([round]);
    expect(r.differentials).toEqual([differentialByHand(76)]);
    expect(r.differentials).toEqual([4.5]);
  });

  it("is priced exactly as a blank there is (one rule for a pick-up, however the card stored it)", () => {
    const blank = [...PARS] as (number | null)[];
    blank[0] = null;
    const asBlank = handicapRecordFrom([{ ...roundFor(blank, P), courseHandicap: C }]);
    const asRecorded = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C }]);
    expect(asRecorded.differentials).toEqual(asBlank.differentials);
  });

  it("a 7 on a Stroke Play card is a holed score and stands: no pick-up is read there", () => {
    expect(offersPickUp("net", "Stroke Play")).toBe(false);
    const stroke = feedsClubHandicap({ format: "Stroke Play", scoringBasis: "net", entryStatus: "confirmed", country: "GB" });
    // Even handed a pick-up on hole 1, a Stroke Play card's 7 is the holed score: 75, (113 / 125) x 4 = 3.616, so 3.6.
    const marked = [true, ...new Array(17).fill(false)];
    const r = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C, feed: stroke, pickedUp: marked }]);
    expect(r.differentials).toEqual([3.6]);
  });
});

describe("a 100% round: the two handicaps are one, so the card's pick-up IS the Rule's figure", () => {
  it("index 18.0 at 100%: the card records 8 on stroke index 1, the record counts 8, 4.5", () => {
    // Rule 6.2a at 100%: 18.912, so 19, the course handicap itself. Pick-up 4 + 2 + 2 = 8 = the Rule 3.1b cap.
    const C = nearest(courseN(180), 1130)!;
    const P = nearest(courseN(180) * 100, 113000)!;
    expect(P).toBe(C);
    const recorded = [...PARS];
    recorded[0] = 4 + 2 + dealt(P)[0];
    expect(recorded[0]).toBe(8);
    const asPickUp = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C }]);
    const atFace = handicapRecordFrom([{ ...roundFor(recorded, P), courseHandicap: C, pickedUp: [] }]);
    expect(asPickUp.differentials).toEqual([4.5]);
    expect(atFace.differentials, "at 100% the card's figure and the Rule's are the same number").toEqual(asPickUp.differentials);
  });
});

describe("a recorded pick-up is a hole PLAYED, not a missing one: seven or eight of them post (Rule 3.3 sets no limit)", () => {
  /**
   * Rule 3.3: a hole started and not holed out counts its most likely score, at most net double bogey; the
   * Rules set no limit on how many. The limit a card is held to (six of eighteen) is the app's own, for holes
   * NOT PLAYED (Rule 3.2 leaves the number to the association), so only an EMPTY box counts towards it.
   *
   * Index 18.0 off 71.0 / 125 (course 19: one a hole, two on stroke index 1). Pick-ups on holes 1 to N (stroke
   * index 1 to N), the card otherwise at par. Each counts par + 2 + the course handicap's strokes: hole 1
   * par + 4, the rest par + 3. Seven: 72 + 7 x 3 + 1 = 94, (113 / 125) x 23 = 20.792, so 20.8. Eight: 72 + 8 x 3
   * + 1 = 97, (113 / 125) x 26 = 23.504, so 23.5. The same at 95% (written off 18) and 100% (written off 19).
   */
  const C = nearest(courseN(180), 1130)!;
  for (const allowance of [95, 100]) {
    for (const [n, adjusted, differential] of [
      [7, 94, 20.8],
      [8, 97, 23.5],
    ] as const) {
      it(`${n} recorded pick-ups at ${allowance}%, no empty box: the card posts ${differential}`, () => {
        const P = nearest(courseN(180) * allowance, 113000)!;
        const recorded = PARS.map((p, h) => (h < n ? p + 2 + dealt(P)[h] : p));
        const round = { ...roundFor(recorded, P), courseHandicap: C };
        expect(round.pickedUp.filter(Boolean), "every one reads as picked up").toHaveLength(n);
        const r = handicapRecordFrom([round]);
        expect(r.skipped.incomplete, "not refused as incomplete").toBe(0);
        expect(r.differentials).toEqual([differentialByHand(adjusted)]);
        expect(r.differentials).toEqual([differential]);
      });
    }
  }

  it("the contrast: seven EMPTY boxes are seven holes not played, and that card is refused", () => {
    const blanks = PARS.map((p, h) => (h < 7 ? null : p));
    const r = handicapRecordFrom([{ ...roundFor(blanks, 18), courseHandicap: C }]);
    expect(r.differentials).toEqual([]);
    expect(r.skipped.incomplete).toBe(1);
  });
});

describe("the accepted limit, on an UNMARKED card: a hole HOLED in the pick-up figure reads as a pick-up", () => {
  /**
   * A card from before the mark (A063), or from a client that sends none, says nothing: it is still read from its
   * figure, and nothing is filled in afterwards. Worked by hand: index 17.1 off 71.0 / 125,
   * par 72. Rule 6.1: 171 x 125 + (710 - 720) x 113 = 21375 - 1130 = 20245 1130ths = 17.916, so CH 18.
   * Rule 6.2a at 95%: 20245 x 95 = 1923275 113000ths = 17.020, so PH 17. A card whose par 4 at hole 17 is
   * stroke index 18: PH 17 gives it no stroke, CH 18 gives it one. A HOLED 6 there is the pick-up figure off
   * 17 (4 + 2 + 0), so it is read as a pick-up and counts 4 + 2 + 1 = 7 where the Rules give the 6 holed:
   * adjusted 75 against 74, (113 / 125) x 4 = 3.616 so 3.6 against (113 / 125) x 3 = 2.712 so 2.7, 0.9 high.
   * It can happen only where CH gives a stroke PH does not: on at most CH - PH holes, here one.
   */
  const SI_17_IS_18 = [...SI.slice(0, 16), 18, 17];
  const C = nearest(courseN(171), 1130)!;
  const P = nearest(courseN(171) * 95, 113000)!;

  it("CH 18 and PH 17, by hand", () => {
    expect([C, P]).toEqual([18, 17]);
    expect(courseHandicap(17.1, TEE)).toBe(18);
    expect(PARS[16]).toBe(4);
  });

  it("a holed 6 on the par 4 at stroke index 18 counts 7: the differential is 3.6 where the Rules give 2.7", () => {
    const holed = [...PARS];
    holed[16] = 6;
    const round = { ...roundFor(holed, P, SI_17_IS_18), courseHandicap: C };
    expect(round.pickedUp[16], "read as a pick-up: the card does not say").toBe(true);
    const r = handicapRecordFrom([round]);
    expect(r.differentials).toEqual([differentialByHand(75)]);
    expect(r.differentials).toEqual([3.6]);
    expect(differentialByHand(74), "what the Rules give for the 6 holed").toBe(2.7);
  });

  it("on at most CH - PH holes: only where the course handicap gives a stroke the playing one does not", () => {
    const toCourse = dealt(C, SI_17_IS_18);
    const toPlaying = dealt(P, SI_17_IS_18);
    const differs = toCourse.filter((s, h) => s !== toPlaying[h]).length;
    expect(differs).toBe(C - P);
    expect(differs).toBe(1);
  });
});

describe("the mark on the card decides (A063): holed and picked up in the SAME figure are two different scores", () => {
  // The design's worked examples, each from the Rules in whole numbers as above.
  /** `strokes` at par but for `changes` (hole 1-based); `marks` null but for the holes given. */
  const card = (changes: Record<number, number>) => PARS.map((p, i) => changes[i + 1] ?? p);
  const said = (marks: Record<number, boolean>): PickUpMark[] => PARS.map((_, i) => marks[i + 1] ?? null);
  const differentialOf = (strokes: number[], marks: PickUpMark[], course: number, playing: number, si: readonly number[]) =>
    handicapRecordFrom([{ ...roundFor(strokes, playing, si, marks), courseHandicap: course }]).differentials[0];

  describe("A. index 17.1 at 95%: CH 18, PH 17, a 6 on the par 4 at stroke index 18", () => {
    const SI_17_IS_18 = [...SI.slice(0, 16), 18, 17];
    const C = nearest(courseN(171), 1130)!;
    const P = nearest(courseN(171) * 95, 113000)!;
    const six = card({ 17: 6 });

    it("HOLED in 6: the score is 6, adjusted 74, (113 / 125) x 3 = 2.712, so 2.7", () => {
      expect(differentialOf(six, said({ 17: false }), C, P, SI_17_IS_18)).toBe(2.7);
      expect(differentialByHand(74)).toBe(2.7);
    });
    it("PICKED UP: net double bogey off the course handicap 18 is 4 + 2 + 1 = 7, adjusted 75, 3.616, so 3.6", () => {
      expect(differentialOf(six, said({ 17: true }), C, P, SI_17_IS_18)).toBe(3.6);
      expect(differentialByHand(75)).toBe(3.6);
    });
    it("NOTHING SAID: read from the figure, 3.6, exactly as before the mark", () => {
      expect(differentialOf(six, said({}), C, P, SI_17_IS_18)).toBe(3.6);
    });
  });

  it("B. index 36.0 at 95%: two 8s holed at stroke index 2 and 3 count 16, not 18: 1.8 lower", () => {
    // Rule 6.1: 360 x 125 - 1130 = 43870 1130ths = 38.82, so 39. Rule 6.2a: x 95 = 36.88, so 37.
    // 39 deals two a hole and a third on stroke index 1 to 3; 37 a third on stroke index 1 alone.
    const C = nearest(courseN(360), 1130)!;
    const P = nearest(courseN(360) * 95, 113000)!;
    expect([C, P]).toEqual([39, 37]);
    // Two par 4s (holes 1 and 4) given stroke index 2 and 3; hole 2 takes 1 and hole 3 takes 4.
    const si = [2, 1, 4, 3, ...SI.slice(4)];
    expect([PARS[0], PARS[3]]).toEqual([4, 4]);
    expect([dealt(P, si)[0], dealt(P, si)[3], dealt(C, si)[0], dealt(C, si)[3]]).toEqual([2, 2, 3, 3]);
    const eights = card({ 1: 8, 4: 8 }); // 4 + 2 + 2: the card's pick-up figure off 37
    // Holed: 72 - 8 + 16 = 80, (113 / 125) x 9 = 8.136, so 8.1. Read as pick-ups: 9 each, 82, x 11 = 9.944, so 9.9.
    expect(differentialOf(eights, said({ 1: false, 4: false }), C, P, si)).toBe(8.1);
    expect([differentialByHand(80), differentialByHand(82)]).toEqual([8.1, 9.9]);
    expect(differentialOf(eights, said({}), C, P, si)).toBe(9.9);
  });

  it("C. at 100% the two handicaps are one, so a holed and a picked-up pick-up figure count alike", () => {
    const C = nearest(courseN(171), 1130)!;
    const si = [...SI.slice(0, 16), 18, 17];
    const seven = card({ 17: 7 }); // 4 + 2 + 1 off 18
    for (const mark of [true, false]) expect(differentialOf(seven, said({ 17: mark }), C, C, si)).toBe(differentialByHand(75));
  });

  it("E. the handicap corrected after play (17 to 20): a 6 said to be picked up stays one; unsaid, it turns into a score", () => {
    // Playing 20 deals two strokes to stroke index 1 and 2 and one elsewhere, so the pick-up figure at stroke
    // index 18 is now 4 + 2 + 1 = 7 and the stored 6 no longer equals it. Committee's figure, at 100%: CH 20, cap 7.
    const si = [...SI.slice(0, 16), 18, 17];
    expect(dealt(20, si)[16]).toBe(1);
    const six = card({ 17: 6 });
    expect(differentialOf(six, said({ 17: true }), 20, 20, si), "picked up: 7 counts, adjusted 75").toBe(differentialByHand(75));
    expect(differentialOf(six, said({}), 20, 20, si), "nothing said: read as a holed 6, adjusted 74").toBe(differentialByHand(74));
  });

  it("every tenth of an index to 36.0 at 95%: a hole HOLED in the pick-up figure counts that figure, never more", () => {
    let walked = 0;
    for (let index10 = 0; index10 <= 360; index10 += 1) {
      const C = nearest(courseN(index10), 1130);
      const P = nearest(courseN(index10) * 95, 113000);
      if (C === null || P === null || C < 0 || P < 0) continue;
      const toPlaying = dealt(P);
      for (let h = 0; h < 18; h += 1) {
        const holed = PARS[h] + 2 + toPlaying[h]; // at or under the cap off C, since C >= P here
        const strokes = card({ [h + 1]: holed });
        expect(differentialOf(strokes, said({ [h + 1]: false }), C, P, SI), `index ${index10 / 10} hole ${h + 1}`).toBe(differentialByHand(72 - PARS[h] + holed));
        walked += 1;
      }
    }
    expect(walked).toBeGreaterThan(5000);
  });
});

describe("the sweep: every tenth of an index from 0.0 to 36.0, five allowances, a pick-up on each hole", () => {
  const ALLOWANCES = [100, 95, 90, 85, 80];

  it("the record counts each recorded pick-up par + 2 + the COURSE handicap's strokes, and differs from face value on exactly C - P holes", () => {
    let walked = 0;
    let moved = 0;
    for (let index10 = 0; index10 <= 360; index10 += 1) {
      const C = nearest(courseN(index10), 1130);
      if (C === null || C < 0) continue;
      const toCourse = dealt(C);
      for (const allowance of ALLOWANCES) {
        const P = nearest(courseN(index10) * allowance, 113000);
        if (P === null || P < 0) continue;
        const toPlaying = dealt(P);
        let differs = 0;
        for (let h = 0; h < 18; h += 1) {
          const recorded = [...PARS] as (number | null)[];
          recorded[h] = PARS[h] + 2 + toPlaying[h]; // what the card writes (Rule 21.1b)
          const round = { ...roundFor(recorded, P), courseHandicap: C };
          const r = handicapRecordFrom([round]);
          const counted = PARS[h] + 2 + toCourse[h]; // Rule 3.1b, off the course handicap
          const expected = differentialByHand(72 - PARS[h] + counted);
          if (r.differentials[0] !== expected) {
            expect.fail(`index ${index10 / 10} at ${allowance}%: hole ${h + 1} (stroke index ${SI[h]}), course ${C}, playing ${P}: record ${r.differentials[0]}, Rule ${expected}`);
          }
          if (counted !== recorded[h]) differs += 1;
          walked += 1;
        }
        // One hole for each stroke the allowance removes (C - P < 18 everywhere here).
        expect(differs, `index ${index10 / 10} at ${allowance}%`).toBe(C - P);
        moved += differs;
      }
    }
    // The sweep reached the cases it is for: thousands of cards, and hundreds where face value was wrong.
    expect(walked).toBeGreaterThan(30000);
    expect(moved).toBeGreaterThan(1000);
  });
});
